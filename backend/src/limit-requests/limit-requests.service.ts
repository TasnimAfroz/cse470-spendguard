import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { DataSource, EntityManager, In, LessThan } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { CardRules } from '../cards/card-rules';
import { CardRulesValidator } from '../cards/card-rules.validator';
import { CardRuleHistory } from '../cards/card-history.entities';
import { VirtualCard } from '../cards/virtual-card.entity';
import { AuthUser } from '../common/auth.decorators';
import { CardStatus, LimitRequestStatus, LimitType, Role } from '../common/enums';
import { isFinance } from '../common/scope';
import { Tenant } from '../tenants/tenant.entity';
import { CreateLimitRequestDto, LimitRequestQueryDto } from './limit-requests.dto';
import { LimitRequest } from './limit-request.entity';
import { limitRequestStateOf } from './patterns/limit-request-state';

const FIELD: Record<LimitType, 'perTransactionLimit' | 'dailyLimit' | 'monthlyLimit'> = {
  PER_TRANSACTION: 'perTransactionLimit',
  DAILY: 'dailyLimit',
  MONTHLY: 'monthlyLimit',
};
const LABEL: Record<LimitType, string> = { PER_TRANSACTION: 'per-transaction', DAILY: 'daily', MONTHLY: 'monthly' };
const OPEN = [LimitRequestStatus.PENDING_MANAGER, LimitRequestStatus.PENDING_FINANCE, LimitRequestStatus.APPROVED];
const LIVE = [CardStatus.ACTIVE, CardStatus.FROZEN];
const MAX_DAYS = 90;

/** F12 – Limit Increase Request Workflow (business logic). */
@Injectable()
export class LimitRequestsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(LimitRequestsService.name);
  private readonly rulesValidator = new CardRulesValidator(); // F6 cross-field rules, reused as-is
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  // ================= queries =================

  /** Employee: requests on their own cards. Manager: their department. Finance: everything. */
  async list(user: AuthUser, q: LimitRequestQueryDto) {
    const params: unknown[] = [user.tenantId];
    const where = ['r.tenant_id = $1'];
    const add = (sql: string, ...values: unknown[]) => {
      let s = sql;
      for (const v of values) { params.push(v); s = s.replace('?', `$${params.length}`); }
      where.push(s);
    };
    if (user.role === Role.EMPLOYEE) add('(r.requester_id = ? OR c.holder_id = ?)', user.userId, user.userId);
    else if (user.role === Role.DEPARTMENT_MANAGER) add('(r.department_id = ? OR c.holder_id = ?)', user.departmentId, user.userId);
    if (q.status) add('r.status = ?', q.status);
    if (q.cardId) add('r.card_id = ?', q.cardId);

    const rows: (LimitRequestRow & { holderId: string })[] = await this.dataSource.query(
      `SELECT r.id, r.status, r.limit_type AS "limitType", r.original_limit::float AS "originalLimit", r.requested_limit::float AS "requestedLimit",
              r.justification, r.ends_at AS "endsAt", r.escalated, r.decision_note AS "decisionNote",
              r.manager_decision_at AS "managerDecisionAt", r.finance_decision_at AS "financeDecisionAt",
              r.applied_at AS "appliedAt", r.reverted_at AS "revertedAt", r.created_at AS "createdAt",
              r.card_id AS "cardId", c.nickname AS "cardNickname", c.last4 AS "cardLast4", c.holder_id AS "holderId", h.name AS "holderName",
              r.department_id AS "departmentId", d.name AS "departmentName",
              r.requester_id AS "requesterId", rq.name AS "requesterName", mu.name AS "managerDecisionBy", fu.name AS "financeDecisionBy"
         FROM limit_requests r
         JOIN virtual_cards c ON c.id = r.card_id
         JOIN users h ON h.id = c.holder_id
         JOIN departments d ON d.id = r.department_id
         JOIN users rq ON rq.id = r.requester_id
         LEFT JOIN users mu ON mu.id = r.manager_decision_by_id
         LEFT JOIN users fu ON fu.id = r.finance_decision_by_id
        WHERE ${where.join(' AND ')}
        ORDER BY (r.status IN ('PENDING_MANAGER', 'PENDING_FINANCE')) DESC, r.created_at DESC
        LIMIT 200`,
      params,
    );
    const [tenant] = await this.dataSource.query('SELECT limit_escalation_threshold::float AS t FROM tenants WHERE id = $1', [user.tenantId]);
    return {
      escalationThreshold: tenant.t,
      requests: rows.map((r) => ({ ...r, actions: this.allowedActions(user, r) })),
    };
  }

  // ================= commands =================

  async create(user: AuthUser, dto: CreateLimitRequestDto) {
    return this.dataSource.transaction(async (m) => {
      const card = await this.cardInScope(m, user, dto.cardId);
      if (!LIVE.includes(card.status)) throw new BadRequestException(`The card is ${card.status}`);
      const field = FIELD[dto.limitType];
      const current = card.rules[field];
      if (current === null || current === undefined) {
        throw new BadRequestException(`This card has no ${LABEL[dto.limitType]} limit, so there is nothing to increase`);
      }
      if (dto.requestedLimit <= current) {
        throw new BadRequestException(`The requested limit must be higher than the current ${LABEL[dto.limitType]} limit (${current})`);
      }
      const endsAt = new Date(dto.endsAt);
      const now = Date.now();
      if (endsAt.getTime() <= now + 60_000) throw new BadRequestException('The end date must be in the future');
      if (endsAt.getTime() > now + MAX_DAYS * 86_400_000) throw new BadRequestException(`A temporary increase can last at most ${MAX_DAYS} days`);

      const open = await m.findOne(LimitRequest, { where: { cardId: card.id, limitType: dto.limitType, status: In(OPEN) } });
      if (open) throw new ConflictException(`There is already an open ${LABEL[dto.limitType]} limit request for this card`);
      this.validateRules(card, { ...card.rules, [field]: dto.requestedLimit });

      const tenant = await m.findOneByOrFail(Tenant, { id: user.tenantId });
      let req = m.create(LimitRequest, {
        tenantId: user.tenantId, cardId: card.id, departmentId: card.departmentId, requesterId: user.userId,
        limitType: dto.limitType, originalLimit: current, requestedLimit: dto.requestedLimit,
        justification: dto.justification.trim(), endsAt, status: LimitRequestStatus.PENDING_MANAGER,
        escalated: dto.requestedLimit > tenant.limitEscalationThreshold,
      });
      req = await m.save(req);
      await this.audit.log({
        tenantId: user.tenantId, actorId: user.userId, action: 'LIMIT_REQUEST_CREATED', entityType: 'LimitRequest', entityId: req.id,
        details: { card: card.last4, limitType: dto.limitType, from: current, to: dto.requestedLimit, escalated: req.escalated },
      }, m);

      // A manager or finance person filing for SOMEONE ELSE's card has already given the manager-level approval.
      if (card.holderId !== user.userId && this.canDecideAt(user, req)) {
        await this.decide(m, user, req, card, 'Filed by an approver');
      }
      return req;
    });
  }

  async approve(user: AuthUser, id: string, note?: string) {
    return this.dataSource.transaction(async (m) => {
      const { req, card } = await this.lockRequest(m, user, id);
      this.assertCanDecide(user, req, card, 'approve');
      if (req.endsAt.getTime() <= Date.now()) throw new BadRequestException('The requested period has already ended');
      await this.decide(m, user, req, card, note ?? null);
      return req;
    });
  }

  async reject(user: AuthUser, id: string, note: string) {
    return this.dataSource.transaction(async (m) => {
      const { req, card } = await this.lockRequest(m, user, id);
      this.assertCanDecide(user, req, card, 'reject');
      const from = req.status;
      req.status = limitRequestStateOf(req.status).reject();
      this.stamp(req, from, user.userId);
      req.decisionNote = note.trim();
      await m.save(req);
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'LIMIT_REQUEST_REJECTED', entityType: 'LimitRequest', entityId: req.id, details: { from, note } }, m);
      return req;
    });
  }

  async cancel(user: AuthUser, id: string) {
    return this.dataSource.transaction(async (m) => {
      const { req } = await this.lockRequest(m, user, id);
      if (req.requesterId !== user.userId) throw new ForbiddenException('Only the person who made the request can cancel it');
      const from = req.status;
      req.status = limitRequestStateOf(req.status).cancel();
      await m.save(req);
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'LIMIT_REQUEST_CANCELLED', entityType: 'LimitRequest', entityId: req.id, details: { from } }, m);
      return req;
    });
  }

  /** Ends an active increase before its end date (finance, the department manager, or the requester). */
  async endEarly(user: AuthUser, id: string, note?: string) {
    return this.dataSource.transaction(async (m) => {
      const { req, card } = await this.lockRequest(m, user, id);
      const managesDept = user.role === Role.DEPARTMENT_MANAGER && user.departmentId === req.departmentId;
      if (!isFinance(user) && !managesDept && req.requesterId !== user.userId) {
        throw new ForbiddenException('Only finance, the department manager or the requester can end this increase');
      }
      await this.revert(m, req, card, user.userId, note?.trim() || 'Ended early');
      return req;
    });
  }

  // ================= the workflow core =================

  /** Runs the State-pattern transition for an approval and applies the higher limit when the request becomes APPROVED. */
  private async decide(m: EntityManager, user: AuthUser, req: LimitRequest, card: VirtualCard, note: string | null) {
    const from = req.status;
    const to = limitRequestStateOf(from).approve({ needsFinance: req.escalated, byFinance: isFinance(user) });
    req.status = to;
    this.stamp(req, from, user.userId, to === LimitRequestStatus.APPROVED && isFinance(user));
    if (note) req.decisionNote = note;
    if (to === LimitRequestStatus.APPROVED) await this.applyLimit(m, req, card, user.userId);
    await m.save(req);
    await this.audit.log({
      tenantId: req.tenantId, actorId: user.userId, action: to === LimitRequestStatus.APPROVED ? 'LIMIT_INCREASE_APPROVED' : 'LIMIT_REQUEST_ESCALATED',
      entityType: 'LimitRequest', entityId: req.id, details: { from, to, note },
    }, m);
  }

  private async applyLimit(m: EntityManager, req: LimitRequest, card: VirtualCard, actorId: string) {
    if (!LIVE.includes(card.status)) throw new BadRequestException(`The card is ${card.status}; the limit cannot be raised`);
    const field = FIELD[req.limitType];
    const oldRules = card.rules;
    const newRules = this.validateRules(card, { ...card.rules, [field]: req.requestedLimit });
    await m.update(VirtualCard, { id: card.id }, { rules: newRules });
    card.rules = newRules;
    await m.insert(CardRuleHistory, { tenantId: card.tenantId, cardId: card.id, oldRules, newRules, changedById: actorId });
    req.appliedAt = new Date();
  }

  /**
   * Puts the original limit back. If someone changed that limit by hand meanwhile, their value is kept
   * (the request is still closed), so a manual decision is never silently overwritten.
   */
  private async revert(m: EntityManager, req: LimitRequest, card: VirtualCard, actorId: string | null, note: string) {
    const from = req.status;
    req.status = limitRequestStateOf(from).revert();
    req.revertedAt = new Date();
    req.decisionNote = note;
    const field = FIELD[req.limitType];
    let restored = false;
    if (LIVE.includes(card.status) && card.rules[field] === req.requestedLimit) {
      const oldRules = card.rules;
      try {
        const newRules = this.validateRules(card, { ...card.rules, [field]: req.originalLimit });
        await m.update(VirtualCard, { id: card.id }, { rules: newRules });
        // The history table needs a person; system reverts are recorded under the approver who granted the increase.
        const recorder = actorId ?? req.financeDecisionById ?? req.managerDecisionById ?? req.requesterId;
        await m.insert(CardRuleHistory, { tenantId: card.tenantId, cardId: card.id, oldRules, newRules, changedById: recorder });
        restored = true;
      } catch {
        req.decisionNote = `${note}; the card's other limits changed meanwhile, so the limit was left as it is`;
      }
    } else {
      req.decisionNote = `${note}; the limit had already been changed, so it was left as it is`;
    }
    await m.save(req);
    await this.audit.log({
      tenantId: req.tenantId, actorId, action: 'LIMIT_INCREASE_REVERTED', entityType: 'LimitRequest', entityId: req.id,
      details: { restored, to: req.originalLimit, note },
    }, m);
  }

  // ================= permissions =================

  /** Who may approve/reject at the CURRENT step (ignores the self-approval rule, see assertCanDecide). */
  private canDecideAt(user: AuthUser, req: Pick<LimitRequest, 'status' | 'departmentId'>) {
    if (req.status === LimitRequestStatus.PENDING_FINANCE) return isFinance(user);
    if (req.status === LimitRequestStatus.PENDING_MANAGER) {
      return isFinance(user) || (user.role === Role.DEPARTMENT_MANAGER && user.departmentId === req.departmentId);
    }
    return false;
  }

  /**
   * First the State object refuses actions that are illegal in the current status (e.g. approving an approved request → 400),
   * then the four-eyes rule: nobody decides on a request they made or one for their own card.
   */
  private assertCanDecide(user: AuthUser, req: LimitRequest, card: VirtualCard, action: 'approve' | 'reject') {
    const state = limitRequestStateOf(req.status);
    if (!state.isPending) {
      if (action === 'approve') state.approve({ needsFinance: req.escalated, byFinance: isFinance(user) });
      else state.reject();
    }
    if (req.requesterId === user.userId || card.holderId === user.userId) {
      throw new ForbiddenException('You cannot decide on your own request or on a request for your own card');
    }
    if (!this.canDecideAt(user, req)) {
      throw new ForbiddenException(req.status === LimitRequestStatus.PENDING_FINANCE ? 'Waiting for a finance decision' : 'Only the department manager or finance can decide');
    }
  }

  /** Same rules as the commands, so the View only shows buttons that will work. */
  private allowedActions(user: AuthUser, r: { status: LimitRequestStatus; departmentId: string; requesterId: string; holderId: string }) {
    const self = r.requesterId === user.userId || r.holderId === user.userId;
    const state = limitRequestStateOf(r.status);
    const managesDept = user.role === Role.DEPARTMENT_MANAGER && user.departmentId === r.departmentId;
    return {
      approve: state.isPending && !self && this.canDecideAt(user, r),
      reject: state.isPending && !self && this.canDecideAt(user, r),
      cancel: state.isPending && r.requesterId === user.userId,
      end: r.status === LimitRequestStatus.APPROVED && (isFinance(user) || managesDept || r.requesterId === user.userId),
    };
  }

  // ================= helpers =================

  private validateRules(card: VirtualCard, rules: CardRules): CardRules {
    try {
      return this.rulesValidator.validate(card.type, rules);
    } catch (e) {
      const msg = (e as { response?: { message?: string[] | string } }).response?.message;
      const list = Array.isArray(msg) ? msg : [String(msg ?? 'Invalid limits')];
      throw new BadRequestException(list.map((x) => `The new limit conflicts with the card's other limits: ${x}`));
    }
  }

  /** Records who decided at which step. */
  private stamp(req: LimitRequest, from: LimitRequestStatus, userId: string, alsoFinance = false) {
    const now = new Date();
    if (from === LimitRequestStatus.PENDING_MANAGER) {
      req.managerDecisionById = userId; req.managerDecisionAt = now;
      if (alsoFinance) { req.financeDecisionById = userId; req.financeDecisionAt = now; }
    } else if (from === LimitRequestStatus.PENDING_FINANCE) {
      req.financeDecisionById = userId; req.financeDecisionAt = now;
    }
  }

  /** Card in the caller's scope (404 outside it, like F5–F7). */
  private async cardInScope(m: EntityManager, user: AuthUser, cardId: string) {
    const card = await m.findOne(VirtualCard, { where: { id: cardId, tenantId: user.tenantId }, lock: { mode: 'pessimistic_write' } });
    if (!card) throw new NotFoundException('Card not found');
    if (user.role === Role.EMPLOYEE && card.holderId !== user.userId) throw new NotFoundException('Card not found');
    if (user.role === Role.DEPARTMENT_MANAGER && card.departmentId !== user.departmentId && card.holderId !== user.userId) throw new NotFoundException('Card not found');
    return card;
  }

  /** Locks the request and its card; same visibility rules as the list. */
  private async lockRequest(m: EntityManager, user: AuthUser, id: string) {
    const req = await m.findOne(LimitRequest, { where: { id, tenantId: user.tenantId }, lock: { mode: 'pessimistic_write' } });
    if (!req) throw new NotFoundException('Request not found');
    const card = await m.findOne(VirtualCard, { where: { id: req.cardId }, lock: { mode: 'pessimistic_write' } });
    if (!card) throw new NotFoundException('Request not found');
    const visible = isFinance(user)
      || (user.role === Role.DEPARTMENT_MANAGER && (req.departmentId === user.departmentId || card.holderId === user.userId))
      || req.requesterId === user.userId || card.holderId === user.userId;
    if (!visible) throw new NotFoundException('Request not found');
    return { req, card };
  }

  // ================= background job =================

  /** Reverts increases whose end date passed and closes requests that were never decided in time. */
  async processExpired(): Promise<number> {
    const due = await this.dataSource.manager.find(LimitRequest, {
      where: { status: In([...OPEN]), endsAt: LessThan(new Date()) },
      select: { id: true },
    });
    for (const { id } of due) {
      await this.dataSource.transaction(async (m) => {
        const req = await m.findOne(LimitRequest, { where: { id }, lock: { mode: 'pessimistic_write' } });
        if (!req || !OPEN.includes(req.status) || req.endsAt.getTime() > Date.now()) return;
        if (req.status === LimitRequestStatus.APPROVED) {
          const card = await m.findOneOrFail(VirtualCard, { where: { id: req.cardId }, lock: { mode: 'pessimistic_write' } });
          await this.revert(m, req, card, null, 'End date reached');
        } else {
          const from = req.status;
          req.status = limitRequestStateOf(from).cancel();
          req.decisionNote = 'The requested period ended before a decision was made';
          await m.save(req);
          await this.audit.log({ tenantId: req.tenantId, actorId: null, action: 'LIMIT_REQUEST_EXPIRED', entityType: 'LimitRequest', entityId: req.id, details: { from } }, m);
        }
      });
    }
    return due.length;
  }

  onApplicationBootstrap() {
    const run = () => this.processExpired().then((n) => n && this.logger.log(`Closed ${n} limit request(s)`)).catch((e) => this.logger.error(e));
    run();
    this.timer = setInterval(run, 5 * 60 * 1000);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }
}

export interface LimitRequestRow {
  id: string; status: LimitRequestStatus; departmentId: string; requesterId: string;
}
