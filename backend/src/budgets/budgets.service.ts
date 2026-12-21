import { ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.decorators';
import { BudgetPeriodType, DeclineCode, DepartmentStatus, Role, RolloverMode } from '../common/enums';
import { addMoney, subMoney } from '../common/money';
import { assertDepartmentAccess, isFinance } from '../common/scope';
import { Department } from '../departments/department.entity';
import { Tenant } from '../tenants/tenant.entity';
import { BudgetPeriod, DepartmentBudget } from './budget.entities';
import { SetBudgetDto } from './budgets.dto';

const UNIT: Record<BudgetPeriodType, 'month' | 'quarter'> = { MONTHLY: 'month', QUARTERLY: 'quarter' };
const STEP: Record<BudgetPeriodType, string> = { MONTHLY: '1 month', QUARTERLY: '3 months' };
const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export type BudgetCheck = { passed: true; detail: string } | { passed: false; code: DeclineCode; detail: string };

/** F11 – Department Budget Periods & Rollover (business logic). */
@Injectable()
export class BudgetsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BudgetsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  // ================= queries for the View =================

  /** Finance sees every active department (with or without a budget); a manager sees only their own. */
  async list(user: AuthUser) {
    if (user.role === Role.EMPLOYEE) throw new ForbiddenException('Only managers and finance can view budgets');
    return this.dataSource.transaction(async (m) => {
      const tz = await this.timezone(m, user.tenantId);
      const depts = await m.find(Department, {
        where: isFinance(user) ? { tenantId: user.tenantId, status: DepartmentStatus.ACTIVE } : { tenantId: user.tenantId, id: user.departmentId ?? '00000000-0000-0000-0000-000000000000' },
        order: { name: 'ASC' },
      });
      const out = [];
      for (const d of depts) {
        const budget = await this.lockBudget(m, d.id);
        out.push({ departmentId: d.id, departmentName: d.name, departmentCode: d.code, budget: budget ? await this.view(m, budget, tz) : null });
      }
      return out;
    });
  }

  async history(user: AuthUser, departmentId: string) {
    await this.department(this.dataSource.manager, user, departmentId);
    return this.dataSource.manager.find(BudgetPeriod, { where: { departmentId }, order: { periodStart: 'DESC' }, take: 24 });
  }

  // ================= commands (finance) =================

  async set(user: AuthUser, departmentId: string, dto: SetBudgetDto) {
    if (!isFinance(user)) throw new ForbiddenException('Only finance can set budgets');
    return this.dataSource.transaction(async (m) => {
      const dept = await this.department(m, user, departmentId);
      const tz = await this.timezone(m, user.tenantId);
      const now = new Date();
      let budget = await this.lockBudget(m, dept.id);
      const before = budget ? { periodType: budget.periodType, capAmount: budget.capAmount, rolloverMode: budget.rolloverMode } : null;

      if (!budget) {
        budget = m.create(DepartmentBudget, {
          tenantId: user.tenantId, departmentId: dept.id, periodType: dto.periodType, capAmount: dto.capAmount,
          rolloverMode: dto.rolloverMode, carriedIn: 0, periodStart: await this.calendarStart(m, tz, now, dto.periodType), updatedById: user.userId,
        });
      } else if (budget.periodType !== dto.periodType) {
        // Switching monthly <-> quarterly closes the running period now and starts a fresh calendar period.
        await this.closePeriod(m, budget, now, 'CHANGED', RolloverMode.RESET);
        budget.periodType = dto.periodType;
        budget.periodStart = await this.calendarStart(m, tz, now, dto.periodType);
        budget.carriedIn = 0;
      }
      budget.capAmount = dto.capAmount;
      budget.rolloverMode = dto.rolloverMode;
      budget.updatedById = user.userId;
      budget = await m.save(budget);

      await this.audit.log({
        tenantId: user.tenantId, actorId: user.userId, action: before ? 'BUDGET_CHANGED' : 'BUDGET_SET', entityType: 'DepartmentBudget', entityId: budget.id,
        details: { department: dept.code, before, after: { ...dto } },
      }, m);
      return this.view(m, budget, tz);
    });
  }

  async remove(user: AuthUser, departmentId: string) {
    if (!isFinance(user)) throw new ForbiddenException('Only finance can remove budgets');
    return this.dataSource.transaction(async (m) => {
      const dept = await this.department(m, user, departmentId);
      const budget = await this.lockBudget(m, dept.id);
      if (!budget) throw new NotFoundException('This department has no budget');
      await m.delete(DepartmentBudget, { id: budget.id });
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'BUDGET_REMOVED', entityType: 'DepartmentBudget', entityId: budget.id, details: { department: dept.code } }, m);
      return { removed: true };
    });
  }

  /**
   * Closes the running period immediately (finance action, also handy in the demo to show rollover
   * without waiting for the end of the month). The next period runs until the next calendar boundary.
   */
  async closeNow(user: AuthUser, departmentId: string) {
    if (!isFinance(user)) throw new ForbiddenException('Only finance can close a budget period');
    return this.dataSource.transaction(async (m) => {
      const dept = await this.department(m, user, departmentId);
      const tz = await this.timezone(m, user.tenantId);
      const budget = await this.lockBudget(m, dept.id);
      if (!budget) throw new NotFoundException('This department has no budget');
      await this.rollForward(m, budget, tz, new Date());
      const closed = await this.closePeriod(m, budget, new Date(), 'MANUAL', budget.rolloverMode);
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'BUDGET_PERIOD_CLOSED', entityType: 'DepartmentBudget', entityId: budget.id, details: { department: dept.code, spent: closed.spent, carriedOut: closed.carriedOut } }, m);
      return { closed, budget: await this.view(m, budget, tz) };
    });
  }

  // ================= used by the authorization engine (F8 chain) =================

  /**
   * Called inside the charge transaction. Locks the budget row so two charges of the same department
   * are checked one after another, rolls the period forward if a month/quarter ended, then compares.
   */
  async checkCharge(m: EntityManager, departmentId: string, timezone: string, amount: number): Promise<BudgetCheck> {
    const budget = await this.lockBudget(m, departmentId);
    if (!budget) return { passed: true, detail: 'No budget cap for this department' };
    await this.rollForward(m, budget, timezone, new Date());
    const spent = await this.spent(m, departmentId, budget.periodStart, null);
    const allowed = addMoney(budget.capAmount, budget.carriedIn);
    const label = budget.periodType === BudgetPeriodType.MONTHLY ? 'this month' : 'this quarter';
    if (addMoney(spent, amount) > allowed) {
      return {
        passed: false, code: DeclineCode.EXCEEDS_DEPARTMENT_BUDGET,
        detail: `Department has spent ${fmt(spent)} of its ${fmt(allowed)} budget ${label}; ${fmt(amount)} more would exceed it`,
      };
    }
    return { passed: true, detail: `${fmt(subMoney(allowed, addMoney(spent, amount)))} of ${fmt(allowed)} left ${label} after this payment` };
  }

  // ================= period engine =================

  /** Closes every period whose calendar end has passed (handles several missed periods in a row). */
  private async rollForward(m: EntityManager, budget: DepartmentBudget, tz: string, now: Date) {
    for (let i = 0; i < 48; i++) {
      const end = await this.periodEnd(m, budget, tz);
      if (now < end) return;
      await this.closePeriod(m, budget, end, 'AUTO', budget.rolloverMode);
    }
  }

  /** Writes the history row and starts the next period at `end`. */
  private async closePeriod(m: EntityManager, budget: DepartmentBudget, end: Date, closedBy: BudgetPeriod['closedBy'], mode: RolloverMode) {
    const spent = await this.spent(m, budget.departmentId, budget.periodStart, end);
    const allowed = addMoney(budget.capAmount, budget.carriedIn);
    const leftover = Math.max(0, subMoney(allowed, spent));
    const carriedOut = mode === RolloverMode.CARRY_OVER ? leftover : 0;
    const row = await m.save(m.create(BudgetPeriod, {
      tenantId: budget.tenantId, departmentId: budget.departmentId, periodType: budget.periodType,
      periodStart: budget.periodStart, periodEnd: end, capAmount: budget.capAmount, carriedIn: budget.carriedIn,
      spent, leftover, carriedOut, rolloverMode: mode, closedBy,
    }));
    budget.carriedIn = carriedOut;
    budget.periodStart = end;
    await m.save(budget);
    return row;
  }

  /** Next calendar boundary after the period start, in the company timezone. */
  private async periodEnd(m: EntityManager, budget: DepartmentBudget, tz: string): Promise<Date> {
    const [r] = await m.query(
      `SELECT ((date_trunc($1, $2::timestamptz AT TIME ZONE $3) + $4::interval) AT TIME ZONE $3) AS "end"`,
      [UNIT[budget.periodType], budget.periodStart, tz, STEP[budget.periodType]],
    );
    return new Date(r.end);
  }

  private async calendarStart(m: EntityManager, tz: string, at: Date, type: BudgetPeriodType): Promise<Date> {
    const [r] = await m.query(`SELECT (date_trunc($1, $2::timestamptz AT TIME ZONE $3) AT TIME ZONE $3) AS "start"`, [UNIT[type], at, tz]);
    return new Date(r.start);
  }

  /** Approved card spend of the department in [from, to). */
  private async spent(m: EntityManager, departmentId: string, from: Date, to: Date | null): Promise<number> {
    const [r] = await m.query(
      `SELECT COALESCE(SUM(amount), 0)::float AS s FROM card_transactions
        WHERE department_id = $1 AND status = 'APPROVED' AND created_at >= $2 AND ($3::timestamptz IS NULL OR created_at < $3)`,
      [departmentId, from, to],
    );
    return Number(r.s);
  }

  private async view(m: EntityManager, budget: DepartmentBudget, tz: string) {
    await this.rollForward(m, budget, tz, new Date());
    const spent = await this.spent(m, budget.departmentId, budget.periodStart, null);
    const allowed = addMoney(budget.capAmount, budget.carriedIn);
    return {
      id: budget.id, periodType: budget.periodType, capAmount: budget.capAmount, rolloverMode: budget.rolloverMode,
      carriedIn: budget.carriedIn, allowed, spent, remaining: Math.max(0, subMoney(allowed, spent)),
      percentUsed: allowed > 0 ? Math.round((spent / allowed) * 1000) / 10 : 0,
      periodStart: budget.periodStart, periodEnd: await this.periodEnd(m, budget, tz),
    };
  }

  // ================= helpers =================

  private lockBudget(m: EntityManager, departmentId: string) {
    return m.findOne(DepartmentBudget, { where: { departmentId }, lock: { mode: 'pessimistic_write' } });
  }

  private async timezone(m: EntityManager, tenantId: string) {
    return (await m.findOneByOrFail(Tenant, { id: tenantId })).timezone;
  }

  /** Tenant scoping (404 outside the company) + department scoping for managers. */
  private async department(m: EntityManager, user: AuthUser, id: string) {
    const dept = await m.findOneBy(Department, { id, tenantId: user.tenantId });
    if (!dept) throw new NotFoundException('Department not found');
    assertDepartmentAccess(user, dept.id);
    return dept;
  }

  /** Background job: roll every budget into its current period (also happens on demand at charge time). */
  async rollAll(): Promise<number> {
    const budgets = await this.dataSource.query(`SELECT b.id, t.timezone FROM department_budgets b JOIN tenants t ON t.id = b.tenant_id`);
    let closed = 0;
    for (const b of budgets) {
      closed += await this.dataSource.transaction(async (m) => {
        const budget = await m.findOne(DepartmentBudget, { where: { id: b.id }, lock: { mode: 'pessimistic_write' } });
        if (!budget) return 0;
        const before = budget.periodStart.getTime();
        await this.rollForward(m, budget, b.timezone, new Date());
        return budget.periodStart.getTime() !== before ? 1 : 0;
      });
    }
    return closed;
  }

  onApplicationBootstrap() {
    const run = () => this.rollAll().then((n) => n && this.logger.log(`Rolled ${n} budget period(s)`)).catch((e) => this.logger.error(e));
    run();
    this.timer = setInterval(run, 60 * 60 * 1000);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }
}
