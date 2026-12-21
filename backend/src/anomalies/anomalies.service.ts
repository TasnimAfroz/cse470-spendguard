import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager, MoreThan } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { CardsService } from '../cards/cards.service';
import { VirtualCard } from '../cards/virtual-card.entity';
import { AuthUser } from '../common/auth.decorators';
import { AlertOutcome, AlertSeverity, AlertStatus, CardStatus, Role } from '../common/enums';
import { isFinance } from '../common/scope';
import { AnomalyAlert } from './anomaly-alert.entity';
import { ChargeFacts, DEFAULT_RULES, Finding } from './rules/anomaly-rules';

/** F17 – Anomaly Detection & Alerts (business logic). */
@Injectable()
export class AnomaliesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly cards: CardsService,
  ) {}

  // ================= detection (called by the authorization engine, F8) =================

  /**
   * Runs every rule (Strategy pattern) on a charge attempt that was just saved, inside the same database transaction.
   * Returns the alerts raised or updated, so the simulator can show them at once.
   */
  async inspect(f: ChargeFacts, card: VirtualCard): Promise<{ rule: string; severity: AlertSeverity; message: string }[]> {
    const raised: { rule: string; severity: AlertSeverity; message: string }[] = [];
    for (const rule of DEFAULT_RULES) {
      const finding = await rule.evaluate(f);
      if (!finding) continue;
      const frozeNow = finding.freezeCard && card.status === CardStatus.ACTIVE;
      if (frozeNow) await this.cards.applyTransition(f.m, card, 'freeze', null, `F17: ${finding.message}`);
      await this.save(f, card, finding, Boolean(frozeNow));
      raised.push({ rule: finding.rule, severity: finding.severity, message: finding.message });
    }
    return raised;
  }

  private async save(f: ChargeFacts, card: VirtualCard, finding: Finding, autoFroze: boolean) {
    const m = f.m;
    if (finding.dedupMinutes > 0) {
      const open = await m.findOne(AnomalyAlert, {
        where: { cardId: card.id, rule: finding.rule, status: AlertStatus.OPEN, lastSeenAt: MoreThan(new Date(Date.now() - finding.dedupMinutes * 60_000)) },
        lock: { mode: 'pessimistic_write' },
      });
      if (open) {
        await m.update(AnomalyAlert, { id: open.id }, {
          occurrences: open.occurrences + 1, transactionId: f.transactionId, message: finding.message,
          severity: finding.severity, lastSeenAt: new Date(), autoFrozeCard: open.autoFrozeCard || autoFroze,
        });
        if (autoFroze) await this.logAutoFreeze(m, f, card, open.id);
        return;
      }
    }
    const alert = await m.save(m.create(AnomalyAlert, {
      tenantId: f.tenantId, cardId: card.id, departmentId: card.departmentId, holderId: card.holderId, transactionId: f.transactionId,
      rule: finding.rule, severity: finding.severity, message: finding.message, autoFrozeCard: autoFroze, status: AlertStatus.OPEN,
    }));
    await this.audit.log({ tenantId: f.tenantId, actorId: null, action: 'ANOMALY_DETECTED', entityType: 'AnomalyAlert', entityId: alert.id, details: { rule: finding.rule, severity: finding.severity, card: card.last4 } }, m);
    if (autoFroze) await this.logAutoFreeze(m, f, card, alert.id);
  }

  private logAutoFreeze(m: EntityManager, f: ChargeFacts, card: VirtualCard, alertId: string) {
    return this.audit.log({ tenantId: f.tenantId, actorId: null, action: 'CARD_AUTO_FROZEN', entityType: 'VirtualCard', entityId: card.id, details: { alertId, card: card.last4 } }, m);
  }

  // ================= queries =================

  /** Finance: all alerts. Manager: their department. Employee: alerts on their own cards (read only). */
  async list(user: AuthUser, q: { status?: AlertStatus; severity?: AlertSeverity }) {
    const params: unknown[] = [user.tenantId];
    const where = ['a.tenant_id = $1', ...this.scope(user, params)];
    if (q.status) { params.push(q.status); where.push(`a.status = $${params.length}`); }
    if (q.severity) { params.push(q.severity); where.push(`a.severity = $${params.length}`); }
    const rows: (AlertRow & Record<string, unknown>)[] = await this.dataSource.query(
      `SELECT a.id, a.rule, a.severity, a.status, a.outcome, a.message, a.occurrences, a.auto_froze_card AS "autoFrozeCard",
              a.note, a.acknowledged_at AS "acknowledgedAt", a.resolved_at AS "resolvedAt", hb.name AS "handledBy",
              a.created_at AS "createdAt", a.last_seen_at AS "lastSeenAt", a.transaction_id AS "transactionId",
              t.merchant_name AS "merchantName", t.amount::float AS amount, t.currency, t.status AS "chargeStatus",
              a.card_id AS "cardId", c.nickname AS "cardNickname", c.last4 AS "cardLast4", c.status AS "cardStatus",
              a.holder_id AS "holderId", h.name AS "holderName", a.department_id AS "departmentId", d.name AS "departmentName"
         FROM anomaly_alerts a
         JOIN virtual_cards c ON c.id = a.card_id
         JOIN users h ON h.id = a.holder_id
         JOIN departments d ON d.id = a.department_id
         JOIN card_transactions t ON t.id = a.transaction_id
         LEFT JOIN users hb ON hb.id = a.handled_by_id
        WHERE ${where.join(' AND ')}
        ORDER BY (a.status = 'RESOLVED') ASC, CASE a.severity WHEN 'HIGH' THEN 0 WHEN 'MEDIUM' THEN 1 ELSE 2 END, a.last_seen_at DESC
        LIMIT 300`,
      params,
    );
    return rows.map((r) => ({ ...r, actions: this.actions(user, r) }));
  }

  /** Counts for the menu badge and the overview page. */
  async summary(user: AuthUser) {
    const params: unknown[] = [user.tenantId];
    const where = ['a.tenant_id = $1', `a.status <> 'RESOLVED'`, ...this.scope(user, params)];
    const [r] = await this.dataSource.query(
      `SELECT COUNT(*)::int AS open, COUNT(*) FILTER (WHERE a.severity = 'HIGH')::int AS high
         FROM anomaly_alerts a JOIN virtual_cards c ON c.id = a.card_id WHERE ${where.join(' AND ')}`,
      params,
    );
    return r;
  }

  // ================= commands =================

  async acknowledge(user: AuthUser, id: string, note?: string) {
    return this.dataSource.transaction(async (m) => {
      const a = await this.lockForAction(m, user, id);
      if (a.status !== AlertStatus.OPEN) throw new BadRequestException(`The alert is already ${a.status.toLowerCase()}`);
      a.status = AlertStatus.ACKNOWLEDGED;
      a.acknowledgedAt = new Date();
      a.handledById = user.userId;
      if (note?.trim()) a.note = note.trim();
      await m.save(a);
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'ALERT_ACKNOWLEDGED', entityType: 'AnomalyAlert', entityId: a.id, details: { note: a.note } }, m);
      return { id: a.id, status: a.status };
    });
  }

  /** Closes the alert. FRAUD freezes the card (if it is still active); LEGITIMATE leaves the card as it is. */
  async resolve(user: AuthUser, id: string, outcome: AlertOutcome, note: string) {
    return this.dataSource.transaction(async (m) => {
      const a = await this.lockForAction(m, user, id);
      if (a.status === AlertStatus.RESOLVED) throw new BadRequestException('The alert is already resolved');
      let froze = false;
      if (outcome === AlertOutcome.FRAUD) {
        const card = await m.findOneOrFail(VirtualCard, { where: { id: a.cardId }, lock: { mode: 'pessimistic_write' } });
        if (card.status === CardStatus.ACTIVE) {
          await this.cards.applyTransition(m, card, 'freeze', user.userId, `F17: confirmed misuse (${note.trim()})`);
          froze = true;
        }
      }
      a.status = AlertStatus.RESOLVED;
      a.outcome = outcome;
      a.resolvedAt = new Date();
      a.handledById = user.userId;
      a.note = note.trim();
      await m.save(a);
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'ALERT_RESOLVED', entityType: 'AnomalyAlert', entityId: a.id, details: { outcome, note: a.note, cardFrozen: froze } }, m);
      return { id: a.id, status: a.status, outcome, cardFrozen: froze };
    });
  }

  // ================= helpers =================

  private scope(user: AuthUser, params: unknown[]): string[] {
    if (user.role === Role.EMPLOYEE) { params.push(user.userId); return [`a.holder_id = $${params.length}`]; }
    if (user.role === Role.DEPARTMENT_MANAGER) { params.push(user.departmentId, user.userId); return [`(a.department_id = $${params.length - 1} OR a.holder_id = $${params.length})`]; }
    return [];
  }

  private canHandle(user: AuthUser, r: { holderId: string; departmentId: string }) {
    if (r.holderId === user.userId) return false; // nobody clears alerts about their own card
    return isFinance(user) || (user.role === Role.DEPARTMENT_MANAGER && r.departmentId === user.departmentId);
  }

  private actions(user: AuthUser, r: AlertRow) {
    const can = this.canHandle(user, r);
    return { acknowledge: can && r.status === AlertStatus.OPEN, resolve: can && r.status !== AlertStatus.RESOLVED };
  }

  private async lockForAction(m: EntityManager, user: AuthUser, id: string) {
    const a = await m.findOne(AnomalyAlert, { where: { id, tenantId: user.tenantId }, lock: { mode: 'pessimistic_write' } });
    const visible = a && (isFinance(user) || a.holderId === user.userId || (user.role === Role.DEPARTMENT_MANAGER && a.departmentId === user.departmentId));
    if (!a || !visible) throw new NotFoundException('Alert not found');
    if (!this.canHandle(user, a)) {
      throw new ForbiddenException(a.holderId === user.userId ? 'You cannot handle an alert about your own card' : 'Only the department manager or finance can handle alerts');
    }
    return a;
  }
}

interface AlertRow { status: AlertStatus; holderId: string; departmentId: string }
