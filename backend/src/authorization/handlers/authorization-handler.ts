import { EntityManager } from 'typeorm';
import { DeclineCode } from '../../common/enums';
import { VirtualCard } from '../../cards/virtual-card.entity';
import { Wallet } from '../../wallets/wallet.entity';
import { CheckResult } from '../card-transaction.entity';
import { ChargeDto } from '../authorization.dto';

/** Everything the handlers share while one charge is being evaluated. Handlers fill it in as they go. */
export interface AuthorizationContext {
  m: EntityManager; // the open database transaction
  tenantId: string;
  timezone: string;
  /** Moment used for the time-window rule (the simulator may pass a test time). */
  evaluatedAt: Date;
  request: ChargeDto;
  /** Company base currency (BDT). Card limits and wallets are kept in this currency. */
  baseCurrency: string;
  /**
   * The charge amount in the BASE currency. Starts equal to request.amount and is replaced by the
   * converted value when the merchant charges in a foreign currency (F10). Limit and balance checks use this.
   */
  amount: number;
  /** Filled by CurrencyConversionHandler for foreign charges (F10). */
  fx?: { currency: string; originalAmount: number; rate: number; markupPercent: number; effectiveRate: number };
  card?: VirtualCard & { pan: string; cvvHash: string };
  wallet?: Wallet;
  spend?: { today: number; thisMonth: number; lifetime: number };
  /** F13: set by OverrideCodeHandler when a valid emergency code was given. */
  override?: { id: string; reason: string; maxAmount: number; createdByName: string };
  /** F13: names of the checks that failed but were let through by the override. */
  overriddenChecks: string[];
  /** F16: set by SubscriptionPriceHandler when a subscription charge differs from the agreed price. */
  drift?: { kind: 'PRICE_INCREASE' | 'PRICE_DECREASE'; expected: number; charged: number };
}

export type CheckOutcome = { passed: true; detail: string } | { passed: false; code: DeclineCode; detail: string };

export type Decision = { approved: true } | { approved: false; code: DeclineCode; message: string };

/**
 * DESIGN PATTERN: Chain of Responsibility (F8).
 * Each handler checks ONE rule. If it passes, the request goes to the next handler;
 * the first failure stops the chain and becomes the decline reason.
 * New rules (FX in F10, budget periods in F11, override F13, receipts F14, drift F16) are added as new handlers
 * without touching the existing ones.
 *
 * F13: a handler marked `overridable` is a company POLICY rule (limits, time, category...).
 * When an emergency override code was accepted earlier in the chain, a failure of such a rule is recorded
 * as "overridden" and the chain continues. Safety rules (card, CVV, status, wallet balance) are never overridable.
 */
export abstract class AuthorizationHandler {
  private next?: AuthorizationHandler;
  abstract readonly name: string;
  /** F13: may an emergency override let this check's failure through? */
  readonly overridable: boolean = false;

  setNext(handler: AuthorizationHandler): AuthorizationHandler {
    this.next = handler;
    return handler; // allows a.setNext(b).setNext(c)
  }

  async handle(ctx: AuthorizationContext, trace: CheckResult[]): Promise<Decision> {
    const outcome = await this.check(ctx);
    if (!outcome.passed && this.overridable && ctx.override) {
      trace.push({ check: this.name, passed: true, overridden: true, detail: `Overridden (F13): ${outcome.detail}` });
      ctx.overriddenChecks.push(this.name);
      return this.next ? this.next.handle(ctx, trace) : { approved: true };
    }
    trace.push({ check: this.name, passed: outcome.passed, detail: outcome.detail });
    if (!outcome.passed) return { approved: false, code: outcome.code, message: outcome.detail };
    return this.next ? this.next.handle(ctx, trace) : { approved: true };
  }

  protected abstract check(ctx: AuthorizationContext): Promise<CheckOutcome>;
}
