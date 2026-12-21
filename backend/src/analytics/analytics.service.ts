import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthUser } from '../common/auth.decorators';
import { Role } from '../common/enums';
import { isFinance } from '../common/scope';
import { AnalyticsQueryDto } from './analytics.dto';

const DAY = 86_400_000;
const MAX_DAYS = 366;
const iso = (d: Date) => (Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10));
const addDays = (s: string, n: number) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

/**
 * F18 – Spend Analytics Dashboard (read-only reporting).
 * Every figure comes from card_transactions (approved = money that left a wallet) in the company timezone.
 * Finance sees the whole company (optionally one department); a manager always sees only their department.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly dataSource: DataSource) {}

  async dashboard(user: AuthUser, q: AnalyticsQueryDto) {
    if (!isFinance(user) && user.role !== Role.DEPARTMENT_MANAGER) throw new ForbiddenException('Only managers and finance can see analytics');
    if (user.role === Role.DEPARTMENT_MANAGER && q.departmentId && q.departmentId !== user.departmentId) {
      throw new ForbiddenException('You can only see your own department');
    }
    const departmentId = user.role === Role.DEPARTMENT_MANAGER ? user.departmentId : q.departmentId ?? null;
    const [tenant] = await this.dataSource.query(
      `SELECT timezone, base_currency AS "baseCurrency", to_char(now() AT TIME ZONE timezone, 'YYYY-MM-DD') AS today FROM tenants WHERE id = $1`,
      [user.tenantId],
    );
    for (const d of [q.from, q.to]) {
      if (d && iso(new Date(`${d}T00:00:00Z`)) !== d) throw new BadRequestException(`${d} is not a real date`);
    }
    const to = q.to ?? tenant.today;
    const from = q.from ?? `${to.slice(0, 7)}-01`; // default: this month so far
    const days = daysBetween(from, to) + 1;
    if (days < 1) throw new BadRequestException('"from" must be on or before "to"');
    if (days > MAX_DAYS) throw new BadRequestException(`Choose at most ${MAX_DAYS} days`);
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(from, -days);

    // $1 tenant, $2 from, $3 to, $4 department (or null), $5 timezone
    const p = [user.tenantId, from, to, departmentId, tenant.timezone];
    const scope = `t.tenant_id = $1 AND ($4::uuid IS NULL OR t.department_id = $4)
                   AND (t.created_at AT TIME ZONE $5)::date BETWEEN $2::date AND $3::date`;
    const q1 = <T = Record<string, unknown>>(sql: string, params: unknown[] = p) => this.dataSource.query(sql, params) as Promise<T[]>;

    const [totals] = await q1<Record<string, number>>(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED'), 0)::float AS "approvedAmount",
              COUNT(*) FILTER (WHERE status = 'APPROVED')::int AS "approvedCount",
              COUNT(*) FILTER (WHERE status = 'DECLINED')::int AS "declinedCount",
              COUNT(DISTINCT card_id) FILTER (WHERE status = 'APPROVED')::int AS "cardsUsed"
         FROM card_transactions t WHERE ${scope}`,
    );
    const [prev] = await q1<{ amount: number }>(
      `SELECT COALESCE(SUM(amount), 0)::float AS amount FROM card_transactions t WHERE ${scope} AND status = 'APPROVED'`,
      [user.tenantId, prevFrom, prevTo, departmentId, tenant.timezone],
    );
    const attempts = totals.approvedCount + totals.declinedCount;

    const daily = await q1<{ date: string; approved: number; declined: number }>(
      `SELECT to_char(d, 'YYYY-MM-DD') AS date,
              COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'APPROVED'), 0)::float AS approved,
              COUNT(t.id) FILTER (WHERE t.status = 'DECLINED')::int AS declined
         FROM generate_series($2::date, $3::date, interval '1 day') d
         LEFT JOIN card_transactions t ON (t.created_at AT TIME ZONE $5)::date = d::date
              AND t.tenant_id = $1 AND ($4::uuid IS NULL OR t.department_id = $4)
        GROUP BY d ORDER BY d`,
    );
    const byDepartment = await q1(
      `SELECT d.id AS "departmentId", d.name, COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'APPROVED'), 0)::float AS amount,
              COUNT(t.id) FILTER (WHERE t.status = 'APPROVED')::int AS count, w.balance::float AS "walletBalance"
         FROM departments d
         LEFT JOIN wallets w ON w.department_id = d.id
         LEFT JOIN card_transactions t ON t.department_id = d.id AND ${scope.replace(/\bt\.tenant_id = \$1 AND /, '')}
        WHERE d.tenant_id = $1 AND d.status = 'ACTIVE' AND ($4::uuid IS NULL OR d.id = $4)
        GROUP BY d.id, d.name, w.balance ORDER BY amount DESC, d.name`,
    );
    const byCategory = await q1(
      `SELECT merchant_category AS category, SUM(amount)::float AS amount, COUNT(*)::int AS count
         FROM card_transactions t WHERE ${scope} AND status = 'APPROVED' GROUP BY 1 ORDER BY amount DESC`,
    );
    const topMerchants = await q1(
      `SELECT merchant_name AS merchant, SUM(amount)::float AS amount, COUNT(*)::int AS count
         FROM card_transactions t WHERE ${scope} AND status = 'APPROVED' GROUP BY 1 ORDER BY amount DESC LIMIT 8`,
    );
    const topSpenders = await q1(
      `SELECT h.id AS "holderId", h.name, d.name AS "departmentName", SUM(t.amount)::float AS amount, COUNT(*)::int AS count
         FROM card_transactions t JOIN users h ON h.id = t.holder_id JOIN departments d ON d.id = t.department_id
        WHERE ${scope} AND t.status = 'APPROVED' GROUP BY h.id, h.name, d.name ORDER BY amount DESC LIMIT 5`,
    );
    const declineReasons = await q1(
      `SELECT decline_code AS code, COUNT(*)::int AS count FROM card_transactions t
        WHERE ${scope} AND status = 'DECLINED' GROUP BY 1 ORDER BY count DESC`,
    );
    const foreign = await q1(
      `SELECT original_currency AS currency, SUM(original_amount)::float AS "originalAmount", SUM(amount)::float AS amount, COUNT(*)::int AS count
         FROM card_transactions t WHERE ${scope} AND status = 'APPROVED' AND original_currency IS NOT NULL GROUP BY 1 ORDER BY amount DESC`,
    );

    return {
      baseCurrency: tenant.baseCurrency,
      range: { from, to, days },
      previousRange: { from: prevFrom, to: prevTo },
      departmentId,
      totals: {
        ...totals,
        declineRate: attempts ? Math.round((1000 * totals.declinedCount) / attempts) / 10 : 0,
        averageCharge: totals.approvedCount ? Math.round((100 * totals.approvedAmount) / totals.approvedCount) / 100 : 0,
        previousApprovedAmount: prev.amount,
        changePercent: prev.amount ? Math.round((1000 * (totals.approvedAmount - prev.amount)) / prev.amount) / 10 : null,
      },
      daily, byDepartment, byCategory, topMerchants, topSpenders, declineReasons, foreign,
    };
  }
}
