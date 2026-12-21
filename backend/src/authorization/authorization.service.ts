import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AnomaliesService } from '../anomalies/anomalies.service';
import { AuditService } from '../audit/audit.service';
import { BudgetsService } from '../budgets/budgets.service';
import { CardsService } from '../cards/cards.service';
import { AuthUser } from '../common/auth.decorators';
import { CardType, DriftKind, Role, TransactionStatus } from '../common/enums';
import { FxService } from '../fx/fx.service';
import { OverridesService } from '../overrides/overrides.service';
import { ReceiptsService } from '../receipts/receipts.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { WalletsService } from '../wallets/wallets.service';
import { ChargeDto } from './authorization.dto';
import { CardTransaction, CheckResult } from './card-transaction.entity';
import { AuthorizationContext, AuthorizationHandler, Decision } from './handlers/authorization-handler';
import {
  CardDetailsHandler, CardExistsHandler, CardStatusHandler, DepartmentFundsHandler, MerchantCategoryHandler,
  MerchantLockHandler, PeriodLimitHandler, TimeWindowHandler, TransactionLimitHandler,
} from './handlers/handlers';
import { CurrencyConversionHandler } from './handlers/currency-conversion.handler';
import { DepartmentBudgetHandler } from './handlers/department-budget.handler';
import { OverrideCodeHandler } from './handlers/override-code.handler';
import { ReceiptComplianceHandler } from './handlers/receipt-compliance.handler';
import { SubscriptionPriceHandler } from './handlers/subscription-price.handler';

/** F8 – Real-Time Authorization Engine. */
@Injectable()
export class AuthorizationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly cards: CardsService,
    private readonly wallets: WalletsService,
    private readonly audit: AuditService,
    private readonly fx: FxService,
    private readonly budgets: BudgetsService,
    private readonly overrides: OverridesService, // F13
    private readonly receipts: ReceiptsService, // F14
    private readonly subscriptions: SubscriptionsService, // F16
    private readonly anomalies: AnomaliesService, // F17
  ) {}

  /**
   * Builds the chain in the order the checks must run. Safety checks first, then company policy, money last.
   * Sprint 3 added links without changing the others: currency conversion (F10) right after the card checks,
   * so every amount check and the override use BDT; the emergency override code (F13) before every policy rule;
   * receipts (F14); the subscription price (F16) before the limits; the department budget (F11) before the wallet.
   */
  private buildChain(): AuthorizationHandler {
    const head = new CardExistsHandler();
    head
      .setNext(new CardDetailsHandler())
      .setNext(new CardStatusHandler(this.cards))
      .setNext(new CurrencyConversionHandler(this.fx))
      .setNext(new OverrideCodeHandler(this.overrides))
      .setNext(new ReceiptComplianceHandler(this.receipts))
      .setNext(new TimeWindowHandler())
      .setNext(new MerchantCategoryHandler())
      .setNext(new MerchantLockHandler())
      .setNext(new SubscriptionPriceHandler())
      .setNext(new TransactionLimitHandler())
      .setNext(new PeriodLimitHandler(this.cards))
      .setNext(new DepartmentBudgetHandler(this.budgets))
      .setNext(new DepartmentFundsHandler());
    return head;
  }

  /** Number of checks in the chain (the View uses it to explain a stopped chain). */
  static readonly CHAIN_LENGTH = 14;

  /**
   * Runs the whole decision inside ONE database transaction (ACID):
   * the card row and wallet row are locked, so two charges at the same moment are processed one after another
   * and can never overspend a limit or a wallet. A decline is saved too, but moves no money.
   */
  async charge(actor: AuthUser, dto: ChargeDto) {
    return this.dataSource.transaction(async (m) => {
      const [tenant] = await m.query('SELECT timezone, base_currency AS "baseCurrency" FROM tenants WHERE id = $1', [actor.tenantId]);
      const currency = (dto.currency ?? tenant.baseCurrency).toUpperCase();
      const ctx: AuthorizationContext = {
        m,
        tenantId: actor.tenantId,
        timezone: tenant.timezone,
        baseCurrency: tenant.baseCurrency,
        amount: dto.amount, // replaced by the converted amount for foreign charges (F10)
        evaluatedAt: dto.simulatedAt ? new Date(dto.simulatedAt) : new Date(),
        request: { ...dto, currency, merchantName: dto.merchantName.trim() },
        overriddenChecks: [],
      };
      const trace: CheckResult[] = [];
      const decision: Decision = await this.buildChain().handle(ctx, trace);
      const card = ctx.card;

      const tx = await m.save(
        m.create(CardTransaction, {
          tenantId: actor.tenantId,
          cardId: card?.id ?? null,
          departmentId: card?.departmentId ?? null,
          holderId: card?.holderId ?? null,
          cardLast4: dto.cardNumber.slice(-4),
          merchantName: ctx.request.merchantName,
          merchantCategory: dto.merchantCategory,
          // F10: amount in base currency once converted; a foreign charge declined before conversion keeps its own currency.
          amount: ctx.fx || currency === tenant.baseCurrency ? ctx.amount : dto.amount,
          currency: ctx.fx || currency === tenant.baseCurrency ? tenant.baseCurrency : currency,
          originalAmount: currency === tenant.baseCurrency ? null : dto.amount,
          originalCurrency: currency === tenant.baseCurrency ? null : currency,
          fxRate: ctx.fx?.effectiveRate ?? null,
          status: decision.approved ? TransactionStatus.APPROVED : TransactionStatus.DECLINED,
          declineCode: decision.approved ? null : decision.code,
          declineMessage: decision.approved ? null : decision.message,
          checkTrace: trace,
          overrideId: ctx.override?.id ?? null,
          requestedById: actor.userId,
        }),
      );

      let walletBalanceAfter: number | null = null;
      if (decision.approved && card && ctx.wallet) {
        await this.wallets.debitForCardCharge(m, ctx.wallet, ctx.amount, tx.id, `${ctx.request.merchantName} – card •••• ${card.last4}`, actor.userId);
        walletBalanceAfter = ctx.wallet.balance;
        if (card.type === CardType.SINGLE_USE) {
          await this.cards.applyTransition(m, card, 'burn', null, 'Single-use card was used');
        }
        if (ctx.override) await this.overrides.markUsed(m, ctx.override.id, tx.id); // F13: one-time code
      }
      // F16: a price increase is recorded even when declined; a decrease only when the charge went through.
      if (card && ctx.drift && (ctx.drift.kind === 'PRICE_INCREASE' || decision.approved)) {
        await this.subscriptions.record(m, card, { kind: ctx.drift.kind as DriftKind, expected: ctx.drift.expected, charged: ctx.drift.charged }, tx.id);
      }

      await this.audit.log(
        {
          tenantId: actor.tenantId,
          actorId: actor.userId,
          action: decision.approved ? 'CHARGE_APPROVED' : 'CHARGE_DECLINED',
          entityType: 'CardTransaction',
          entityId: tx.id,
          details: { amount: tx.amount, currency: tx.currency, originalAmount: tx.originalAmount, originalCurrency: tx.originalCurrency, merchant: ctx.request.merchantName, code: decision.approved ? null : decision.code, override: ctx.override?.id ?? null, overriddenChecks: ctx.overriddenChecks },
        },
        m,
      );

      // F17: every attempt on a known card is checked by the anomaly rules (may freeze the card).
      const alerts = card
        ? await this.anomalies.inspect({
            m, tenantId: actor.tenantId, timezone: tenant.timezone, transactionId: tx.id, cardId: card.id,
            approved: decision.approved, declineCode: tx.declineCode, amount: tx.amount, merchantName: tx.merchantName,
            evaluatedAt: ctx.evaluatedAt, override: decision.approved && ctx.override ? { reason: ctx.override.reason, createdByName: ctx.override.createdByName } : null,
          }, card)
        : [];

      return {
        transactionId: tx.id,
        status: tx.status,
        declineCode: tx.declineCode,
        message: decision.approved ? 'Approved' : decision.message,
        amount: tx.amount,
        currency: tx.currency,
        originalAmount: tx.originalAmount,
        originalCurrency: tx.originalCurrency,
        fxRate: tx.fxRate,
        merchantName: tx.merchantName,
        cardStatusAfter: card?.status ?? null,
        walletBalanceAfter,
        checkTrace: trace,
        overrideUsed: Boolean(decision.approved && ctx.override),
        overriddenChecks: ctx.overriddenChecks,
        priceDrift: ctx.drift ?? null,
        alerts,
        chainLength: AuthorizationService.CHAIN_LENGTH,
        createdAt: tx.createdAt,
      };
    });
  }

  /** Recent attempts for the simulator page, scoped by role (the full search screen is F9, /api/transactions). */
  async recent(actor: AuthUser, limit = 25) {
    const params: unknown[] = [actor.tenantId];
    let scope = '';
    if (actor.role === Role.EMPLOYEE) { params.push(actor.userId); scope = `AND t.holder_id = $2`; }
    else if (actor.role === Role.DEPARTMENT_MANAGER) { params.push(actor.departmentId); scope = `AND t.department_id = $2`; }
    params.push(Math.min(limit, 200));
    return this.dataSource.query(
      `SELECT t.id, t.card_last4 AS "cardLast4", c.nickname AS "cardNickname", u.name AS "holderName", d.name AS "departmentName",
              t.merchant_name AS "merchantName", t.merchant_category AS "merchantCategory", t.amount::float AS amount, t.currency,
              t.original_amount::float AS "originalAmount", t.original_currency AS "originalCurrency",
              t.status, t.decline_code AS "declineCode", t.decline_message AS "declineMessage", t.check_trace AS "checkTrace",
              t.created_at AS "createdAt"
         FROM card_transactions t
         LEFT JOIN virtual_cards c ON c.id = t.card_id
         LEFT JOIN users u ON u.id = t.holder_id
         LEFT JOIN departments d ON d.id = t.department_id
        WHERE t.tenant_id = $1 ${scope}
        ORDER BY t.created_at DESC
        LIMIT $${params.length}`,
      params,
    );
  }
}
