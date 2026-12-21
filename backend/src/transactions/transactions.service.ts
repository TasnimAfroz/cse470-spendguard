import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthUser } from '../common/auth.decorators';
import { Role } from '../common/enums';
import { TransactionQueryDto } from './transactions.dto';

const ORDER: Record<NonNullable<TransactionQueryDto['sort']>, string> = {
  newest: 't.created_at DESC',
  oldest: 't.created_at ASC',
  amount_desc: 't.amount DESC, t.created_at DESC',
  amount_asc: 't.amount ASC, t.created_at DESC',
};

/** Columns returned for one row of the list (no check trace – that is in the detail view). */
const LIST_COLUMNS = `
  t.id, t.created_at AS "createdAt", t.status, t.decline_code AS "declineCode", t.decline_message AS "declineMessage",
  t.amount::float AS amount, t.currency, t.original_amount::float AS "originalAmount", t.original_currency AS "originalCurrency",
  t.merchant_name AS "merchantName", t.merchant_category AS "merchantCategory",
  t.card_id AS "cardId", t.card_last4 AS "cardLast4", c.nickname AS "cardNickname",
  t.holder_id AS "holderId", u.name AS "holderName", t.department_id AS "departmentId", d.name AS "departmentName"`;

const JOINS = `
  FROM card_transactions t
  JOIN tenants tn ON tn.id = t.tenant_id
  LEFT JOIN virtual_cards c ON c.id = t.card_id
  LEFT JOIN users u ON u.id = t.holder_id
  LEFT JOIN departments d ON d.id = t.department_id`;

/** F9 – Transaction History & Search (read-only Model logic over the F8 transactions). */
@Injectable()
export class TransactionsService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Role scoping is ALWAYS applied first and cannot be widened by filters:
   * employee = own cards' charges, department manager = own department, finance = whole company.
   */
  async search(user: AuthUser, q: TransactionQueryDto) {
    if (q.from && q.to && q.from > q.to) throw new BadRequestException('"from" must be on or before "to"');
    if (q.minAmount !== undefined && q.maxAmount !== undefined && q.minAmount > q.maxAmount) {
      throw new BadRequestException('Minimum amount must not be larger than maximum amount');
    }
    const params: unknown[] = [user.tenantId];
    const where = ['t.tenant_id = $1'];
    const add = (sql: string, ...values: unknown[]) => {
      let s = sql;
      for (const v of values) { params.push(v); s = s.replace('?', `$${params.length}`); }
      where.push(s);
    };

    this.scope(user, add);
    // Day filters use the company's timezone, so "1 December" means 1 December in Dhaka.
    if (q.from) add(`t.created_at >= (?::date)::timestamp AT TIME ZONE tn.timezone`, q.from);
    if (q.to) add(`t.created_at < ((?::date + 1))::timestamp AT TIME ZONE tn.timezone`, q.to);
    if (q.status) add('t.status = ?', q.status);
    if (q.declineCode) add('t.decline_code = ?', q.declineCode);
    if (q.departmentId) add('t.department_id = ?', q.departmentId);
    if (q.cardId) add('t.card_id = ?', q.cardId);
    if (q.holderId) add('t.holder_id = ?', q.holderId);
    if (q.merchant) add(`t.merchant_name ILIKE ?`, `%${q.merchant.replace(/[%_\\]/g, (ch) => '\\' + ch)}%`);
    if (q.category) add('t.merchant_category = ?', q.category);
    if (q.minAmount !== undefined) add('t.amount >= ?', q.minAmount);
    if (q.maxAmount !== undefined) add('t.amount <= ?', q.maxAmount);
    if (q.currency) add('t.original_currency = ?', q.currency);

    const whereSql = where.join(' AND ');
    const pageSize = q.pageSize ?? 20;
    const page = q.page ?? 1;

    const [summary] = await this.dataSource.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE t.status = 'APPROVED')::int AS "approvedCount",
              COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'APPROVED'), 0)::float AS "approvedAmount",
              COUNT(*) FILTER (WHERE t.status = 'DECLINED')::int AS "declinedCount"
         ${JOINS} WHERE ${whereSql}`,
      params,
    );
    const items = await this.dataSource.query(
      `SELECT ${LIST_COLUMNS} ${JOINS} WHERE ${whereSql}
        ORDER BY ${ORDER[q.sort ?? 'newest']}
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    return {
      items,
      page,
      pageSize,
      total: summary.total,
      totalPages: Math.max(1, Math.ceil(summary.total / pageSize)),
      summary: { approvedCount: summary.approvedCount, approvedAmount: summary.approvedAmount, declinedCount: summary.declinedCount },
    };
  }

  /** One transaction with its full check trace and the wallet movement it caused. Out of scope = 404. */
  async detail(user: AuthUser, id: string) {
    const params: unknown[] = [user.tenantId, id];
    const where = ['t.tenant_id = $1', 't.id = $2'];
    this.scope(user, (sql, ...values) => {
      let s = sql;
      for (const v of values) { params.push(v); s = s.replace('?', `$${params.length}`); }
      where.push(s);
    });
    const [row] = await this.dataSource.query(
      `SELECT ${LIST_COLUMNS}, t.check_trace AS "checkTrace", t.fx_rate::float AS "fxRate",
              rb.name AS "requestedBy", c.type AS "cardType", c.status AS "cardStatus"
         ${JOINS}
         LEFT JOIN users rb ON rb.id = t.requested_by_id
        WHERE ${where.join(' AND ')}`,
      params,
    );
    if (!row) throw new NotFoundException('Transaction not found');
    const [ledger] = await this.dataSource.query(
      `SELECT l.id, l.amount::float AS amount, l.balance_after::float AS "balanceAfter", l.created_at AS "createdAt"
         FROM ledger_entries l WHERE l.transaction_id = $1 LIMIT 1`,
      [id],
    );
    // F13: the emergency override used for this charge, if any.
    const [override] = await this.dataSource.query(
      `SELECT o.id, o.reason, o.max_amount::float AS "maxAmount", u.name AS "createdBy"
         FROM card_transactions t JOIN emergency_overrides o ON o.id = t.override_id JOIN users u ON u.id = o.created_by_id
        WHERE t.id = $1`,
      [id],
    );
    // F14/F15: the latest receipt uploaded for this charge, if any.
    const [receipt] = await this.dataSource.query(
      `SELECT r.id, r.status, r.match_score AS "matchScore", r.created_at AS "uploadedAt"
         FROM receipts r WHERE r.transaction_id = $1 ORDER BY r.created_at DESC LIMIT 1`,
      [id],
    );
    return { ...row, ledgerEntry: ledger ?? null, override: override ?? null, receipt: receipt ?? null };
  }

  private scope(user: AuthUser, add: (sql: string, ...values: unknown[]) => void) {
    if (user.role === Role.EMPLOYEE) add('t.holder_id = ?', user.userId);
    else if (user.role === Role.DEPARTMENT_MANAGER) add('t.department_id = ?', user.departmentId);
  }
}
