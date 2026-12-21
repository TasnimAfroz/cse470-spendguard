import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.decorators';
import { PeriodStatus, Role } from '../common/enums';
import { isFinance } from '../common/scope';
import { AccountingPeriod } from './accounting-period.entity';
import { PERIOD_PATTERN } from './accounting.dto';

export interface JournalLine {
  entry: string; date: string; account: string; debit: number; credit: number; kind: string;
  department: string; card: string; holder: string; merchant: string; category: string;
  originalAmount: string; originalCurrency: string; receipt: string; reference: string;
}

const CATEGORY: Record<string, string> = {
  SAAS: 'Software / SaaS', CLOUD: 'Cloud hosting', ADVERTISING: 'Advertising', TRAVEL: 'Travel',
  OFFICE_SUPPLIES: 'Office supplies', FOOD: 'Food & meals', ELECTRONICS: 'Electronics', OTHER: 'Other',
};
const CSV_HEAD = ['entry_no', 'date', 'account', 'debit', 'credit', 'kind', 'department', 'card', 'holder', 'merchant', 'category', 'original_amount', 'original_currency', 'receipt', 'reference'];
const csvCell = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const money = (n: number) => (n ? n.toFixed(2) : '');
const lastDay = (period: string) => { const [y, m] = period.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const label = (period: string) => new Date(`${period}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** F19 – Accounting Export & Period Close (business logic). */
@Injectable()
export class AccountingService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  // ================= the journal =================

  /**
   * Turns the wallet ledger (F4) into a double-entry journal: every entry has a debit line and a credit line of the same amount.
   *   deposit        Dr Treasury            Cr Bank (outside SpendGuard)
   *   allocation     Dr Department wallet   Cr Treasury          (reclaim: the other way round)
   *   card charge    Dr Expense: category   Cr Department wallet
   */
  async journal(tenantId: string, from: string, to: string, m: EntityManager = this.dataSource.manager): Promise<JournalLine[]> {
    const rows = await m.query(
      `SELECT l.id, to_char(l.created_at AT TIME ZONE tn.timezone, 'YYYY-MM-DD HH24:MI') AS date, l.kind, l.direction, l.amount::float AS amount,
              l.note, w.type AS "walletType", wd.name AS "walletDept", cw.type AS "counterType", cd.name AS "counterDept",
              t.id AS "txId", t.merchant_name AS merchant, t.merchant_category AS category, t.original_amount::float AS "originalAmount",
              t.original_currency AS "originalCurrency", t.card_last4 AS last4, h.name AS holder,
              (SELECT r.status FROM receipts r WHERE r.transaction_id = t.id AND r.status <> 'REJECTED' ORDER BY r.created_at DESC LIMIT 1) AS receipt
         FROM ledger_entries l
         JOIN tenants tn ON tn.id = l.tenant_id
         JOIN wallets w ON w.id = l.wallet_id
         LEFT JOIN departments wd ON wd.id = w.department_id
         LEFT JOIN wallets cw ON cw.id = l.counterparty_wallet_id
         LEFT JOIN departments cd ON cd.id = cw.department_id
         LEFT JOIN card_transactions t ON t.id = l.transaction_id
         LEFT JOIN users h ON h.id = t.holder_id
        WHERE l.tenant_id = $1 AND (l.created_at AT TIME ZONE tn.timezone)::date BETWEEN $2::date AND $3::date
        ORDER BY l.created_at, l.id`,
      [tenantId, from, to],
    );
    const account = (type: string, dept: string | null) => (type === 'TREASURY' ? 'Treasury' : `Wallet: ${dept}`);
    const lines: JournalLine[] = [];
    let n = 0;
    for (const r of rows) {
      let debit: string, credit: string;
      if (r.kind === 'CARD_CHARGE' && r.direction === 'DEBIT') { debit = `Expense: ${CATEGORY[r.category] ?? r.category}`; credit = account(r.walletType, r.walletDept); }
      else if (r.kind === 'DEPOSIT' && r.direction === 'CREDIT') { debit = 'Treasury'; credit = 'Bank (outside SpendGuard)'; }
      else if ((r.kind === 'ALLOCATION' || r.kind === 'RECLAIM') && r.direction === 'CREDIT') { debit = account(r.walletType, r.walletDept); credit = account(r.counterType, r.counterDept); }
      else continue; // the mirror row of a transfer: already covered by its CREDIT row
      n++;
      const entry = `J${from.slice(0, 7).replace('-', '')}-${String(n).padStart(4, '0')}`;
      const common = {
        entry, date: r.date, kind: r.kind, department: r.kind === 'CARD_CHARGE' ? r.walletDept ?? '' : '',
        card: r.last4 ? `**** ${r.last4}` : '', holder: r.holder ?? '', merchant: r.merchant ?? '', category: r.category ? CATEGORY[r.category] ?? r.category : '',
        originalAmount: r.originalAmount ? r.originalAmount.toFixed(2) : '', originalCurrency: r.originalCurrency ?? '',
        receipt: r.kind === 'CARD_CHARGE' ? (r.receipt ?? 'MISSING') : '', reference: r.note ?? '',
      };
      lines.push({ ...common, account: debit, debit: r.amount, credit: 0 });
      lines.push({ ...common, account: credit, debit: 0, credit: r.amount });
    }
    return lines;
  }

  toCsv(lines: JournalLine[]) {
    const body = lines.map((l) => [l.entry, l.date, l.account, money(l.debit), money(l.credit), l.kind, l.department, l.card, l.holder, l.merchant, l.category, l.originalAmount, l.originalCurrency, l.receipt, l.reference].map(csvCell).join(','));
    return [CSV_HEAD.join(','), ...body].join('\n') + '\n';
  }

  summarise(lines: JournalLine[]) {
    const sum = (f: (l: JournalLine) => boolean, k: 'debit' | 'credit') => Math.round(lines.filter(f).reduce((t, l) => t + l[k], 0) * 100) / 100;
    const debits = sum(() => true, 'debit');
    const credits = sum(() => true, 'credit');
    const byCategory: Record<string, number> = {};
    for (const l of lines) if (l.kind === 'CARD_CHARGE' && l.debit) byCategory[l.category] = Math.round(((byCategory[l.category] ?? 0) + l.debit) * 100) / 100;
    return {
      entries: lines.length / 2,
      debits, credits, balanced: Math.abs(debits - credits) < 0.005,
      deposits: sum((l) => l.kind === 'DEPOSIT', 'debit'),
      allocations: sum((l) => l.kind === 'ALLOCATION', 'debit'),
      reclaims: sum((l) => l.kind === 'RECLAIM', 'debit'),
      cardSpend: sum((l) => l.kind === 'CARD_CHARGE', 'debit'),
      cardCharges: lines.filter((l) => l.kind === 'CARD_CHARGE' && l.debit).length,
      byCategory,
    };
  }

  // ================= queries =================

  /** The last 6 months (newest first) with their status. */
  async list(user: AuthUser) {
    this.assertFinance(user);
    const [t] = await this.dataSource.query(`SELECT to_char(now() AT TIME ZONE timezone, 'YYYY-MM') AS current FROM tenants WHERE id = $1`, [user.tenantId]);
    const months: string[] = [];
    let [y, m] = t.current.split('-').map(Number);
    for (let i = 0; i < 6; i++) { months.push(`${y}-${String(m).padStart(2, '0')}`); m--; if (m === 0) { m = 12; y--; } }
    const rows: (AccountingPeriod & { closedBy: string; reopenedBy: string | null })[] = await this.dataSource.query(
      `SELECT p.*, p.closed_at AS "closedAt", p.entry_count AS "entryCount", p.reopened_at AS "reopenedAt", p.reopen_reason AS "reopenReason",
              cu.name AS "closedBy", ru.name AS "reopenedBy"
         FROM accounting_periods p JOIN users cu ON cu.id = p.closed_by_id LEFT JOIN users ru ON ru.id = p.reopened_by_id
        WHERE p.tenant_id = $1 AND p.period = ANY($2)`,
      [user.tenantId, months],
    );
    const out = [];
    for (const period of months) {
      const row = rows.find((r) => r.period === period);
      const summary = row && row.status === PeriodStatus.CLOSED ? row.snapshot : this.summarise(await this.journal(user.tenantId, `${period}-01`, `${period}-${lastDay(period)}`));
      out.push({
        period, label: label(period), current: period === t.current, status: row?.status ?? PeriodStatus.OPEN, summary,
        closedBy: row?.closedBy ?? null, closedAt: row?.closedAt ?? null, checksum: row?.checksum ?? null,
        reopenedBy: row?.reopenedBy ?? null, reopenedAt: row?.reopenedAt ?? null, reopenReason: row?.reopenReason ?? null,
      });
    }
    return out;
  }

  /** What closing this month would record, and what (if anything) stops it. */
  async preview(user: AuthUser, period: string) {
    this.assertFinance(user);
    this.assertPeriod(period);
    const from = `${period}-01`, to = `${period}-${lastDay(period)}`;
    const lines = await this.journal(user.tenantId, from, to);
    const issues = await this.issues(this.dataSource.manager, user.tenantId, period);
    const row = await this.dataSource.manager.findOneBy(AccountingPeriod, { tenantId: user.tenantId, period });
    return {
      period, label: label(period), from, to, status: row?.status ?? PeriodStatus.OPEN,
      summary: this.summarise(lines), issues, canClose: row?.status !== PeriodStatus.CLOSED && issues.blocking.length === 0,
    };
  }

  /** Same journal as a CSV file, for any date range (open months are exported as they are right now). */
  async exportRange(user: AuthUser, from: string, to: string) {
    this.assertFinance(user);
    for (const d of [from, to]) {
      const t = new Date(`${d}T00:00:00Z`);
      if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== d) throw new BadRequestException(`${d} is not a real date`);
    }
    if (from > to) throw new BadRequestException('"from" must be on or before "to"');
    const csv = this.toCsv(await this.journal(user.tenantId, from, to));
    await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'JOURNAL_EXPORTED', entityType: 'Tenant', entityId: user.tenantId, details: { from, to } });
    return { filename: `spendguard-journal-${from}-to-${to}.csv`, csv };
  }

  /** Re-builds a month's journal and compares its checksum with the one stored when it was closed. */
  async verify(user: AuthUser, period: string) {
    this.assertFinance(user);
    this.assertPeriod(period);
    const row = await this.dataSource.manager.findOneBy(AccountingPeriod, { tenantId: user.tenantId, period });
    if (!row || row.status !== PeriodStatus.CLOSED) throw new NotFoundException(`${label(period)} is not closed`);
    const csv = this.toCsv(await this.journal(user.tenantId, `${period}-01`, `${period}-${lastDay(period)}`));
    const current = createHash('sha256').update(csv).digest('hex');
    return { period, stored: row.checksum, current, match: current === row.checksum, csv, filename: `spendguard-journal-${period}.csv` };
  }

  // ================= commands =================

  async close(user: AuthUser, period: string, acknowledgeWarnings = false, note?: string) {
    this.assertFinance(user);
    this.assertPeriod(period);
    return this.dataSource.transaction(async (m) => {
      await m.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`period:${user.tenantId}`]);
      const existing = await m.findOne(AccountingPeriod, { where: { tenantId: user.tenantId, period }, lock: { mode: 'pessimistic_write' } });
      if (existing?.status === PeriodStatus.CLOSED) throw new ConflictException(`${label(period)} is already closed`);
      const issues = await this.issues(m, user.tenantId, period);
      if (issues.blocking.length) throw new BadRequestException(issues.blocking);
      if (issues.warnings.length && !acknowledgeWarnings) {
        throw new BadRequestException(['Confirm the warnings before closing:', ...issues.warnings]);
      }
      const lines = await this.journal(user.tenantId, `${period}-01`, `${period}-${lastDay(period)}`, m);
      const summary = this.summarise(lines);
      if (!summary.balanced) throw new BadRequestException('The journal does not balance; the month cannot be closed');
      const checksum = createHash('sha256').update(this.toCsv(lines)).digest('hex');
      const values = {
        status: PeriodStatus.CLOSED, closedById: user.userId, closedAt: new Date(), snapshot: summary, entryCount: summary.entries,
        checksum, acknowledgedWarnings: issues.warnings, note: note?.trim() || null, reopenedById: null, reopenedAt: null, reopenReason: null,
      };
      const saved = existing ? await m.save(Object.assign(existing, values)) : await m.save(m.create(AccountingPeriod, { tenantId: user.tenantId, period, ...values }));
      await this.audit.log({
        tenantId: user.tenantId, actorId: user.userId, action: 'PERIOD_CLOSED', entityType: 'AccountingPeriod', entityId: saved.id,
        details: { period, checksum, entries: summary.entries, cardSpend: summary.cardSpend, warnings: issues.warnings },
      }, m);
      return { period, status: saved.status, checksum, summary };
    });
  }

  /** Only the Finance Admin can re-open a closed month, with a reason. Receipts in it can then change again. */
  async reopen(user: AuthUser, period: string, reason: string) {
    if (user.role !== Role.FINANCE_ADMIN) throw new ForbiddenException('Only the Finance Admin can re-open a closed month');
    this.assertPeriod(period);
    return this.dataSource.transaction(async (m) => {
      const row = await m.findOne(AccountingPeriod, { where: { tenantId: user.tenantId, period }, lock: { mode: 'pessimistic_write' } });
      if (!row || row.status !== PeriodStatus.CLOSED) throw new BadRequestException(`${label(period)} is not closed`);
      row.status = PeriodStatus.REOPENED;
      row.reopenedById = user.userId;
      row.reopenedAt = new Date();
      row.reopenReason = reason.trim();
      await m.save(row);
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'PERIOD_REOPENED', entityType: 'AccountingPeriod', entityId: row.id, details: { period, reason: row.reopenReason, checksumAtClose: row.checksum } }, m);
      return { period, status: row.status };
    });
  }

  // ================= used by other features =================

  /** True when the month of this moment (company timezone) is closed. Receipts (F14) use it to refuse changes. */
  async isClosedAt(m: EntityManager, tenantId: string, at: Date | string): Promise<string | null> {
    const [r] = await m.query(
      `SELECT p.period FROM accounting_periods p JOIN tenants tn ON tn.id = p.tenant_id
        WHERE p.tenant_id = $1 AND p.status = 'CLOSED' AND p.period = to_char($2::timestamptz AT TIME ZONE tn.timezone, 'YYYY-MM')`,
      [tenantId, at],
    );
    return r ? label(r.period) : null;
  }

  // ================= helpers =================

  /** Blocking issues stop the close; warnings must be confirmed and are stored with the period. */
  private async issues(m: EntityManager, tenantId: string, period: string) {
    const blocking: string[] = [];
    const warnings: string[] = [];
    const [t] = await m.query(`SELECT to_char(now() AT TIME ZONE timezone, 'YYYY-MM') AS current FROM tenants WHERE id = $1`, [tenantId]);
    if (period >= t.current) blocking.push(`${label(period)} has not ended yet. Only finished months can be closed.`);
    const inMonth = `t.tenant_id = $1 AND to_char(t.created_at AT TIME ZONE tn.timezone, 'YYYY-MM') = $2`;
    const [r] = await m.query(
      `SELECT COUNT(*) FILTER (WHERE x.status = 'NEEDS_REVIEW')::int AS review,
              COUNT(*) FILTER (WHERE x.status IS NULL AND t.amount >= tn.receipt_required_above)::int AS missing
         FROM card_transactions t JOIN tenants tn ON tn.id = t.tenant_id
         LEFT JOIN LATERAL (SELECT status FROM receipts r WHERE r.transaction_id = t.id AND r.status <> 'REJECTED' ORDER BY r.created_at DESC LIMIT 1) x ON true
        WHERE ${inMonth} AND t.status = 'APPROVED'`,
      [tenantId, period],
    );
    if (r.review) blocking.push(`${r.review} receipt${r.review > 1 ? 's are' : ' is'} still waiting for a manager's review (F14). Review ${r.review > 1 ? 'them' : 'it'} first.`);
    if (r.missing) warnings.push(`${r.missing} charge${r.missing > 1 ? 's have' : ' has'} no receipt (F14).`);
    const [a] = await m.query(
      `SELECT COUNT(*)::int AS n FROM anomaly_alerts al JOIN card_transactions t ON t.id = al.transaction_id JOIN tenants tn ON tn.id = t.tenant_id
        WHERE ${inMonth} AND al.status <> 'RESOLVED'`,
      [tenantId, period],
    );
    if (a.n) warnings.push(`${a.n} anomaly alert${a.n > 1 ? 's are' : ' is'} not resolved (F17).`);
    return { blocking, warnings };
  }

  private assertFinance(user: AuthUser) {
    if (!isFinance(user)) throw new ForbiddenException('Only finance can use accounting');
  }

  private assertPeriod(period: string) {
    if (!PERIOD_PATTERN.test(period)) throw new BadRequestException('The month must be written YYYY-MM');
  }
}
