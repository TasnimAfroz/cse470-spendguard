import { EntityManager } from 'typeorm';
import { AlertSeverity, AnomalyRuleCode } from '../../common/enums';

/**
 * DESIGN PATTERN: Strategy (F17).
 * Each anomaly rule is one interchangeable strategy with the same method `evaluate`.
 * The detector runs every strategy on every charge attempt; adding a rule = adding one class.
 */

/** What a rule may look at: the charge attempt that was just saved (inside its database transaction). */
export interface ChargeFacts {
  m: EntityManager;
  tenantId: string;
  timezone: string;
  transactionId: string;
  cardId: string;
  approved: boolean;
  declineCode: string | null;
  amount: number; // base currency
  merchantName: string;
  /** The moment used for the day/time rule (the simulator may pass a test time). */
  evaluatedAt: Date;
  override: { reason: string; createdByName: string } | null;
}

export interface Finding {
  rule: AnomalyRuleCode;
  severity: AlertSeverity;
  message: string;
  /** Minutes in which a repeat of the same rule on the same card updates the open alert instead of opening a new one. */
  dedupMinutes: number;
  /** The detector should freeze the card right away. */
  freezeCard?: boolean;
}

export interface AnomalyRule {
  readonly code: AnomalyRuleCode;
  evaluate(f: ChargeFacts): Promise<Finding | null>;
}

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const WINDOW_MIN = 10;

/** A charge far above what this card usually spends (needs at least 3 earlier charges to know "usual"). */
export class UnusualAmountRule implements AnomalyRule {
  readonly code = AnomalyRuleCode.UNUSUAL_AMOUNT;
  static readonly MEDIUM_FACTOR = 3;
  static readonly HIGH_FACTOR = 5;
  async evaluate(f: ChargeFacts): Promise<Finding | null> {
    if (!f.approved || f.amount < 1000) return null;
    const [h] = await f.m.query(
      `SELECT COUNT(*)::int AS n, AVG(amount)::float AS avg FROM (
         SELECT amount FROM card_transactions
          WHERE card_id = $1 AND status = 'APPROVED' AND id <> $2
          ORDER BY created_at DESC LIMIT 10) x`,
      [f.cardId, f.transactionId],
    );
    if (h.n < 3 || !h.avg) return null;
    const factor = f.amount / h.avg;
    if (factor < UnusualAmountRule.MEDIUM_FACTOR) return null;
    return {
      rule: this.code,
      severity: factor >= UnusualAmountRule.HIGH_FACTOR ? AlertSeverity.HIGH : AlertSeverity.MEDIUM,
      message: `${fmt(f.amount)} at ${f.merchantName} is ${factor.toFixed(1)}× this card's usual charge (average ${fmt(h.avg)} over its last ${h.n} charges)`,
      dedupMinutes: 0,
    };
  }
}

/** Several declines on one card in a short time: someone may be guessing the CVV or testing a stolen number. */
export class RepeatedDeclinesRule implements AnomalyRule {
  readonly code = AnomalyRuleCode.REPEATED_DECLINES;
  static readonly ALERT_AT = 3;
  static readonly FREEZE_AT = 5;
  async evaluate(f: ChargeFacts): Promise<Finding | null> {
    if (f.approved) return null;
    const rows: { code: string; n: number }[] = await f.m.query(
      `SELECT decline_code AS code, COUNT(*)::int AS n FROM card_transactions
        WHERE card_id = $1 AND status = 'DECLINED' AND created_at > now() - make_interval(mins => $2)
        GROUP BY decline_code ORDER BY n DESC`,
      [f.cardId, WINDOW_MIN],
    );
    const total = rows.reduce((t, r) => t + r.n, 0);
    if (total < RepeatedDeclinesRule.ALERT_AT) return null;
    const reasons = rows.map((r) => `${r.code.replace(/_/g, ' ').toLowerCase()} ×${r.n}`).join(', ');
    const freeze = total >= RepeatedDeclinesRule.FREEZE_AT;
    return {
      rule: this.code,
      severity: AlertSeverity.HIGH,
      message: `${total} declined attempts in ${WINDOW_MIN} minutes (${reasons})${freeze ? '. The card was frozen automatically' : ''}`,
      dedupMinutes: WINDOW_MIN,
      freezeCard: freeze,
    };
  }
}

/** Many approved charges on one card in a short time. */
export class RapidSpendingRule implements AnomalyRule {
  readonly code = AnomalyRuleCode.RAPID_SPENDING;
  static readonly COUNT = 4;
  async evaluate(f: ChargeFacts): Promise<Finding | null> {
    if (!f.approved) return null;
    const [r] = await f.m.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::float AS total FROM card_transactions
        WHERE card_id = $1 AND status = 'APPROVED' AND created_at > now() - make_interval(mins => $2)`,
      [f.cardId, WINDOW_MIN],
    );
    if (r.n < RapidSpendingRule.COUNT) return null;
    return {
      rule: this.code,
      severity: AlertSeverity.MEDIUM,
      message: `${r.n} approved charges in ${WINDOW_MIN} minutes, ${fmt(r.total)} in total`,
      dedupMinutes: WINDOW_MIN,
    };
  }
}

/** Approved in the middle of the night (company timezone). */
export class OddHourRule implements AnomalyRule {
  readonly code = AnomalyRuleCode.ODD_HOUR;
  async evaluate(f: ChargeFacts): Promise<Finding | null> {
    if (!f.approved) return null;
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: f.timezone, hour: 'numeric', hourCycle: 'h23' }).format(f.evaluatedAt));
    if (hour >= 5) return null;
    return {
      rule: this.code,
      severity: AlertSeverity.LOW,
      message: `${fmt(f.amount)} at ${f.merchantName} was approved at ${String(hour).padStart(2, '0')}:xx at night (${f.timezone})`,
      dedupMinutes: 60,
    };
  }
}

/** Every use of an emergency override (F13) is reported, so it is reviewed after the emergency. */
export class OverrideUsedRule implements AnomalyRule {
  readonly code = AnomalyRuleCode.OVERRIDE_USED;
  async evaluate(f: ChargeFacts): Promise<Finding | null> {
    if (!f.approved || !f.override) return null;
    return {
      rule: this.code,
      severity: AlertSeverity.LOW,
      message: `Emergency override from ${f.override.createdByName} used for ${fmt(f.amount)} at ${f.merchantName}: "${f.override.reason}"`,
      dedupMinutes: 0,
    };
  }
}

export const DEFAULT_RULES: AnomalyRule[] = [
  new RepeatedDeclinesRule(), new UnusualAmountRule(), new RapidSpendingRule(), new OddHourRule(), new OverrideUsedRule(),
];
