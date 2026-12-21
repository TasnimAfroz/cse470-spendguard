import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { CardRuleHistory } from '../cards/card-history.entities';
import { CardRulesValidator } from '../cards/card-rules.validator';
import { VirtualCard } from '../cards/virtual-card.entity';
import { AuthUser } from '../common/auth.decorators';
import { CardStatus, DriftKind, DriftStatus, Role } from '../common/enums';
import { isFinance } from '../common/scope';
import { SubscriptionDriftEvent } from './subscription-drift.entity';

/** A subscription with no approved charge for this many days is flagged as possibly unused. */
export const UNUSED_AFTER_DAYS = 35;
const LIVE = [CardStatus.ACTIVE, CardStatus.FROZEN];

/** F16 – Subscription Drift Detection (business logic). */
@Injectable()
export class SubscriptionsService {
  private readonly rulesValidator = new CardRulesValidator(); // F6 rules, reused

  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  // ================= queries =================

  /** Every subscription card in scope with its agreed price, spending and detection flags. */
  async overview(user: AuthUser) {
    const params: unknown[] = [user.tenantId];
    let scope = '';
    if (user.role === Role.EMPLOYEE) { params.push(user.userId); scope = `AND c.holder_id = $2`; }
    else if (user.role === Role.DEPARTMENT_MANAGER) { params.push(user.departmentId, user.userId); scope = `AND (c.department_id = $2 OR c.holder_id = $3)`; }
    const rows: OverviewRow[] = await this.dataSource.query(
      `SELECT c.id AS "cardId", c.nickname, c.last4, c.status, c.created_at AS "issuedAt",
              c.rules->'allowedMerchants'->>0 AS merchant, (c.rules->>'perTransactionLimit')::float AS "agreedPrice",
              c.holder_id AS "holderId", h.name AS "holderName", c.department_id AS "departmentId", d.name AS "departmentName",
              s.charges, s.spent, s.last_at AS "lastChargedAt", la.amount AS "lastAmount",
              (SELECT COUNT(*)::int FROM subscription_drift_events e WHERE e.card_id = c.id AND e.status = 'OPEN') AS "openDrift"
         FROM virtual_cards c
         JOIN users h ON h.id = c.holder_id
         JOIN departments d ON d.id = c.department_id
         LEFT JOIN LATERAL (SELECT COUNT(*)::int AS charges, COALESCE(SUM(t.amount), 0)::float AS spent, MAX(t.created_at) AS last_at
                              FROM card_transactions t WHERE t.card_id = c.id AND t.status = 'APPROVED') s ON true
         LEFT JOIN LATERAL (SELECT t.amount::float AS amount FROM card_transactions t
                             WHERE t.card_id = c.id AND t.status = 'APPROVED' ORDER BY t.created_at DESC LIMIT 1) la ON true
        WHERE c.tenant_id = $1 AND c.type = 'SUBSCRIPTION' ${scope}
        ORDER BY (c.status IN ('ACTIVE', 'FROZEN')) DESC, c.nickname`,
      params,
    );
    const now = Date.now();
    return rows.map((r) => {
      const since = new Date(r.lastChargedAt ?? r.issuedAt).getTime();
      const idleDays = Math.floor((now - since) / 86_400_000);
      const flags: string[] = [];
      if (r.openDrift > 0) flags.push('PRICE_CHANGED');
      if (r.status === CardStatus.ACTIVE && idleDays > UNUSED_AFTER_DAYS) flags.push('UNUSED');
      return { ...r, idleDays, annualCost: r.agreedPrice ? Math.round(r.agreedPrice * 12 * 100) / 100 : null, flags };
    });
  }

  async events(user: AuthUser, status?: DriftStatus) {
    const params: unknown[] = [user.tenantId];
    const where = ['e.tenant_id = $1'];
    if (user.role === Role.EMPLOYEE) { params.push(user.userId); where.push(`c.holder_id = $${params.length}`); }
    else if (user.role === Role.DEPARTMENT_MANAGER) { params.push(user.departmentId, user.userId); where.push(`(e.department_id = $${params.length - 1} OR c.holder_id = $${params.length})`); }
    if (status) { params.push(status); where.push(`e.status = $${params.length}`); }
    const rows: (EventRow & Record<string, unknown>)[] = await this.dataSource.query(
      `SELECT e.id, e.kind, e.status, e.expected_amount::float AS "expectedAmount", e.charged_amount::float AS "chargedAmount",
              ROUND(100.0 * (e.charged_amount - e.expected_amount) / NULLIF(e.expected_amount, 0), 1)::float AS "changePercent",
              e.attempts, e.note, e.resolved_at AS "resolvedAt", ru.name AS "resolvedBy", e.created_at AS "detectedAt", e.last_seen_at AS "lastSeenAt",
              e.card_id AS "cardId", c.nickname AS "cardNickname", c.last4 AS "cardLast4", c.status AS "cardStatus",
              c.rules->'allowedMerchants'->>0 AS merchant, c.holder_id AS "holderId", h.name AS "holderName",
              e.department_id AS "departmentId", d.name AS "departmentName", t.status AS "chargeStatus"
         FROM subscription_drift_events e
         JOIN virtual_cards c ON c.id = e.card_id
         JOIN users h ON h.id = c.holder_id
         JOIN departments d ON d.id = e.department_id
         JOIN card_transactions t ON t.id = e.transaction_id
         LEFT JOIN users ru ON ru.id = e.resolved_by_id
        WHERE ${where.join(' AND ')}
        ORDER BY (e.status = 'OPEN') DESC, e.last_seen_at DESC
        LIMIT 200`,
      params,
    );
    return rows.map((r) => {
      const can = r.status === DriftStatus.OPEN && this.canDecide(user, r);
      return { ...r, actions: { accept: can && LIVE.includes(r.cardStatus), dismiss: can } };
    });
  }

  // ================= commands =================

  /** The new price becomes the card's agreed price: per-transaction and monthly limits move to it. */
  async accept(user: AuthUser, id: string, note?: string) {
    return this.dataSource.transaction(async (m) => {
      const e = await this.lockOpen(m, user, id);
      const card = await m.findOneOrFail(VirtualCard, { where: { id: e.cardId }, lock: { mode: 'pessimistic_write' } });
      if (!LIVE.includes(card.status)) throw new BadRequestException(`The card is ${card.status}`);
      const oldRules = card.rules;
      let newRules;
      try {
        newRules = this.rulesValidator.validate(card.type, { ...card.rules, perTransactionLimit: e.chargedAmount, monthlyLimit: e.chargedAmount });
      } catch (err) {
        const msg = (err as { response?: { message?: string[] | string } }).response?.message;
        throw new BadRequestException((Array.isArray(msg) ? msg : [String(msg)]).map((x) => `The new price conflicts with the card's other limits: ${x}`));
      }
      await m.update(VirtualCard, { id: card.id }, { rules: newRules });
      await m.insert(CardRuleHistory, { tenantId: card.tenantId, cardId: card.id, oldRules, newRules, changedById: user.userId });
      this.resolve(e, DriftStatus.ACCEPTED, user.userId, note?.trim() || null);
      await m.save(e);
      // Other open events of the same card are about older prices: close them.
      await m.createQueryBuilder().update(SubscriptionDriftEvent)
        .set({ status: DriftStatus.DISMISSED, resolvedById: user.userId, resolvedAt: new Date(), note: 'Superseded: another price was accepted' })
        .where('card_id = :c AND status = :s AND id <> :id', { c: card.id, s: DriftStatus.OPEN, id: e.id }).execute();
      await this.audit.log({
        tenantId: user.tenantId, actorId: user.userId, action: 'SUBSCRIPTION_PRICE_ACCEPTED', entityType: 'SubscriptionDriftEvent', entityId: e.id,
        details: { card: card.last4, from: e.expectedAmount, to: e.chargedAmount, note: e.note },
      }, m);
      return { id: e.id, status: e.status, newPrice: e.chargedAmount };
    });
  }

  /** Keeps the agreed price. Increases keep being declined; a new attempt opens a new event. */
  async dismiss(user: AuthUser, id: string, note?: string) {
    return this.dataSource.transaction(async (m) => {
      const e = await this.lockOpen(m, user, id);
      this.resolve(e, DriftStatus.DISMISSED, user.userId, note?.trim() || null);
      await m.save(e);
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'SUBSCRIPTION_DRIFT_DISMISSED', entityType: 'SubscriptionDriftEvent', entityId: e.id, details: { note: e.note } }, m);
      return { id: e.id, status: e.status };
    });
  }

  // ================= used by the authorization chain (F8) =================

  /** Records a price change seen at charge time (same OPEN price → the attempt count goes up). */
  async record(m: EntityManager, card: VirtualCard, drift: { kind: DriftKind; expected: number; charged: number }, transactionId: string) {
    const existing = await m.findOne(SubscriptionDriftEvent, {
      where: { cardId: card.id, kind: drift.kind, chargedAmount: drift.charged, status: DriftStatus.OPEN },
      lock: { mode: 'pessimistic_write' },
    });
    if (existing) {
      await m.update(SubscriptionDriftEvent, { id: existing.id }, { attempts: existing.attempts + 1, transactionId, lastSeenAt: new Date() });
      return;
    }
    await m.insert(SubscriptionDriftEvent, {
      tenantId: card.tenantId, cardId: card.id, departmentId: card.departmentId, transactionId,
      kind: drift.kind, expectedAmount: drift.expected, chargedAmount: drift.charged, status: DriftStatus.OPEN,
    });
  }

  // ================= helpers =================

  private canDecide(user: AuthUser, r: { holderId: string; departmentId: string }) {
    if (r.holderId === user.userId) return false; // four-eyes rule
    return isFinance(user) || (user.role === Role.DEPARTMENT_MANAGER && r.departmentId === user.departmentId);
  }

  private async lockOpen(m: EntityManager, user: AuthUser, id: string) {
    const e = await m.findOne(SubscriptionDriftEvent, { where: { id, tenantId: user.tenantId }, lock: { mode: 'pessimistic_write' } });
    if (!e) throw new NotFoundException('Price change not found');
    const card = await m.findOneOrFail(VirtualCard, { where: { id: e.cardId } });
    const visible = isFinance(user) || card.holderId === user.userId || (user.role === Role.DEPARTMENT_MANAGER && e.departmentId === user.departmentId);
    if (!visible) throw new NotFoundException('Price change not found');
    if (!this.canDecide(user, { holderId: card.holderId, departmentId: e.departmentId })) {
      throw new ForbiddenException(card.holderId === user.userId ? 'You cannot decide on your own card' : 'Only the department manager or finance can decide');
    }
    if (e.status !== DriftStatus.OPEN) throw new BadRequestException(`This price change is already ${e.status.toLowerCase()}`);
    return e;
  }

  private resolve(e: SubscriptionDriftEvent, status: DriftStatus, userId: string, note: string | null) {
    e.status = status;
    e.resolvedById = userId;
    e.resolvedAt = new Date();
    e.note = note;
  }
}

interface OverviewRow {
  cardId: string; status: CardStatus; issuedAt: string; agreedPrice: number | null; lastChargedAt: string | null; openDrift: number;
}
interface EventRow { status: DriftStatus; holderId: string; departmentId: string; cardStatus: CardStatus }
