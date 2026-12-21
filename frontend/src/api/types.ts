// Types mirroring the backend Models (entities) and API responses.

export type Role = 'FINANCE_ADMIN' | 'FINANCE_MANAGER' | 'DEPARTMENT_MANAGER' | 'EMPLOYEE';
export type CardType = 'STANDARD' | 'SINGLE_USE' | 'SUBSCRIPTION';
export type CardStatus = 'ACTIVE' | 'FROZEN' | 'TERMINATED' | 'EXPIRED' | 'BURNED';
export type MerchantCategory = 'SAAS' | 'CLOUD' | 'ADVERTISING' | 'TRAVEL' | 'OFFICE_SUPPLIES' | 'FOOD' | 'ELECTRONICS' | 'OTHER';

export const ROLES: Role[] = ['FINANCE_ADMIN', 'FINANCE_MANAGER', 'DEPARTMENT_MANAGER', 'EMPLOYEE'];
export const ROLE_LABEL: Record<Role, string> = {
  FINANCE_ADMIN: 'Finance Admin',
  FINANCE_MANAGER: 'Finance Manager',
  DEPARTMENT_MANAGER: 'Department Manager',
  EMPLOYEE: 'Employee',
};
export const ROLE_RANK: Record<Role, number> = { FINANCE_ADMIN: 4, FINANCE_MANAGER: 3, DEPARTMENT_MANAGER: 2, EMPLOYEE: 1 };

export const CATEGORIES: MerchantCategory[] = ['SAAS', 'CLOUD', 'ADVERTISING', 'TRAVEL', 'OFFICE_SUPPLIES', 'FOOD', 'ELECTRONICS', 'OTHER'];
export const CATEGORY_LABEL: Record<MerchantCategory, string> = {
  SAAS: 'Software / SaaS', CLOUD: 'Cloud hosting', ADVERTISING: 'Advertising', TRAVEL: 'Travel & lodging',
  OFFICE_SUPPLIES: 'Office supplies', FOOD: 'Food & dining', ELECTRONICS: 'Electronics', OTHER: 'Other',
};
export const CARD_TYPE_LABEL: Record<CardType, string> = { STANDARD: 'Standard', SINGLE_USE: 'Single-use', SUBSCRIPTION: 'Subscription' };
export const WEEKDAYS = [
  { n: 1, label: 'Mon' }, { n: 2, label: 'Tue' }, { n: 3, label: 'Wed' }, { n: 4, label: 'Thu' },
  { n: 5, label: 'Fri' }, { n: 6, label: 'Sat' }, { n: 7, label: 'Sun' },
];

export interface Me {
  id: string; tenantId: string; name: string; email: string; role: Role;
  departmentId: string | null; departmentName: string | null; mustChangePassword: boolean;
}
export interface Company {
  id: string; name: string; baseCurrency: string; timezone: string; limitEscalationThreshold: number; createdAt: string;
  /** F14 */ receiptRequiredAbove: number; receiptDeadlineDays: number;
}

export interface DepartmentRow {
  id: string; name: string; code: string; status: 'ACTIVE' | 'ARCHIVED';
  managerId: string | null; managerName: string | null; walletId: string; walletBalance: number;
  memberCount: number; activeCardCount: number; createdAt: string;
}

export interface UserRow {
  id: string; name: string; email: string; role: Role; departmentId: string | null; departmentName: string | null;
  isActive: boolean; mustChangePassword: boolean; createdAt: string;
}

export interface WalletRow {
  id: string; type: 'TREASURY' | 'DEPARTMENT'; departmentId: string | null; departmentName: string | null;
  departmentCode: string | null; departmentStatus: string | null; balance: number; currency: string; updatedAt: string;
}
export interface LedgerRow {
  id: string; direction: 'CREDIT' | 'DEBIT'; kind: string; amount: number; balanceAfter: number; note: string | null;
  transactionId: string | null; createdAt: string; createdBy: string | null; counterparty: string | null;
}

export interface CardRules {
  perTransactionLimit?: number | null; dailyLimit?: number | null; monthlyLimit?: number | null; lifetimeLimit?: number | null;
  allowedCategories?: MerchantCategory[]; allowedMerchants?: string[]; allowedDays?: number[];
  allowedHours?: { start: number; end: number } | null;
}
export interface CardRow {
  id: string; nickname: string; type: CardType; last4: string; status: CardStatus; expiryMonth: number; expiryYear: number;
  expiresAt: string; rules: CardRules; createdAt: string; holderId: string; holderName: string;
  departmentId: string; departmentName: string; spentThisMonth: number;
}
export interface CardDetail extends Omit<CardRow, 'spentThisMonth'> {
  maskedNumber: string; issuedById: string; spend: { today: number; thisMonth: number; lifetime: number };
}
export interface CardSecrets { pan: string; cvv: string; expiryMonth: number; expiryYear: number }

export interface CheckResult { check: string; passed: boolean; detail: string; overridden?: boolean }
export interface ChargeResult {
  transactionId: string; status: 'APPROVED' | 'DECLINED'; declineCode: string | null; message: string; amount: number; currency: string;
  originalAmount: number | null; originalCurrency: string | null; fxRate: number | null;
  merchantName: string; cardStatusAfter: CardStatus | null; walletBalanceAfter: number | null; checkTrace: CheckResult[];
  chainLength: number; createdAt: string;
  /** F13 */ overrideUsed: boolean; overriddenChecks: string[];
  /** F16 */ priceDrift: { kind: DriftKind; expected: number; charged: number } | null;
  /** F17 */ alerts: { rule: AnomalyRule; severity: AlertSeverity; message: string }[];
}
export interface TransactionRow {
  id: string; cardLast4: string; cardNickname: string | null; holderName: string | null; departmentName: string | null;
  merchantName: string; merchantCategory: MerchantCategory; amount: number; currency: string; status: 'APPROVED' | 'DECLINED';
  declineCode: string | null; declineMessage: string | null; checkTrace: CheckResult[]; createdAt: string;
  originalAmount?: number | null; originalCurrency?: string | null;
}

// ---------- Sprint 3 ----------

export const DECLINE_CODES = [
  'CARD_NOT_FOUND', 'INVALID_CARD_DETAILS', 'CARD_NOT_ACTIVE', 'CARD_EXPIRED', 'OUTSIDE_TIME_WINDOW', 'CATEGORY_NOT_ALLOWED',
  'MERCHANT_NOT_ALLOWED', 'FX_RATE_UNAVAILABLE', 'FX_RATE_STALE', 'EXCEEDS_TRANSACTION_LIMIT', 'EXCEEDS_DAILY_LIMIT',
  'EXCEEDS_MONTHLY_LIMIT', 'EXCEEDS_LIFETIME_LIMIT', 'EXCEEDS_DEPARTMENT_BUDGET', 'INSUFFICIENT_DEPARTMENT_FUNDS',
  'OVERRIDE_CODE_INVALID', 'RECEIPTS_OVERDUE', 'SUBSCRIPTION_PRICE_CHANGED',
] as const;

/** F9 – one row of the transaction history. */
export interface HistoryRow {
  id: string; createdAt: string; status: 'APPROVED' | 'DECLINED'; declineCode: string | null; declineMessage: string | null;
  amount: number; currency: string; originalAmount: number | null; originalCurrency: string | null;
  merchantName: string; merchantCategory: MerchantCategory; cardId: string | null; cardLast4: string; cardNickname: string | null;
  holderId: string | null; holderName: string | null; departmentId: string | null; departmentName: string | null;
}
export interface HistoryPage {
  items: HistoryRow[]; page: number; pageSize: number; total: number; totalPages: number;
  summary: { approvedCount: number; approvedAmount: number; declinedCount: number };
}
export interface HistoryDetail extends HistoryRow {
  checkTrace: CheckResult[]; fxRate: number | null; requestedBy: string | null; cardType: CardType | null; cardStatus: CardStatus | null;
  ledgerEntry: { id: string; amount: number; balanceAfter: number; createdAt: string } | null;
  /** F13 */ override: { id: string; reason: string; maxAmount: number; createdBy: string } | null;
  /** F14/F15 */ receipt: { id: string; status: ReceiptStatus; matchScore: number; uploadedAt: string } | null;
}
export interface HistoryFilter {
  from?: string; to?: string; status?: string; declineCode?: string; departmentId?: string; cardId?: string; merchant?: string;
  category?: string; minAmount?: string; maxAmount?: string; currency?: string; sort?: string; page?: string; pageSize?: string;
}

/** F10 – exchange rates. */
export interface FxRateRow {
  id: string; currency: string; rateToBase: number; markupPercent: number; effectiveRate: number;
  asOf: string; validForHours: number; expiresAt: string; stale: boolean; updatedAt: string;
}
export interface FxQuote {
  currency: string; amount: number; baseCurrency: string; stale: boolean; message?: string;
  baseAmount?: number; rate?: number; markupPercent?: number; effectiveRate?: number;
}

/** F11 – department budgets. */
export type BudgetPeriodType = 'MONTHLY' | 'QUARTERLY';
export type RolloverMode = 'RESET' | 'CARRY_OVER';
export interface BudgetView {
  id: string; periodType: BudgetPeriodType; capAmount: number; rolloverMode: RolloverMode; carriedIn: number;
  allowed: number; spent: number; remaining: number; percentUsed: number; periodStart: string; periodEnd: string;
}
export interface BudgetRow { departmentId: string; departmentName: string; departmentCode: string; budget: BudgetView | null }
export interface BudgetPeriodRow {
  id: string; periodType: BudgetPeriodType; periodStart: string; periodEnd: string; capAmount: number; carriedIn: number;
  spent: number; leftover: number; carriedOut: number; rolloverMode: RolloverMode; closedBy: 'AUTO' | 'MANUAL' | 'CHANGED'; closedAt: string;
}

/** F12 – limit increase requests. */
export type LimitType = 'PER_TRANSACTION' | 'DAILY' | 'MONTHLY';
export type LimitRequestStatus = 'PENDING_MANAGER' | 'PENDING_FINANCE' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'REVERTED';
export const LIMIT_TYPE_LABEL: Record<LimitType, string> = { PER_TRANSACTION: 'Per transaction', DAILY: 'Daily', MONTHLY: 'Monthly' };
export const LIMIT_FIELD: Record<LimitType, 'perTransactionLimit' | 'dailyLimit' | 'monthlyLimit'> = {
  PER_TRANSACTION: 'perTransactionLimit', DAILY: 'dailyLimit', MONTHLY: 'monthlyLimit',
};
export interface LimitRequestRow {
  id: string; status: LimitRequestStatus; limitType: LimitType; originalLimit: number; requestedLimit: number;
  justification: string; endsAt: string; escalated: boolean; decisionNote: string | null;
  managerDecisionAt: string | null; financeDecisionAt: string | null; appliedAt: string | null; revertedAt: string | null; createdAt: string;
  cardId: string; cardNickname: string; cardLast4: string; holderId: string; holderName: string;
  departmentId: string; departmentName: string; requesterId: string; requesterName: string;
  managerDecisionBy: string | null; financeDecisionBy: string | null;
  actions: { approve: boolean; reject: boolean; cancel: boolean; end: boolean };
}

// ---------- Sprint 3 (F13–F16) ----------

/** F13 – emergency admin override. The code itself is never listed; it is returned once, at creation. */
export type OverrideStatus = 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED';
export interface OverrideRow {
  id: string; status: OverrideStatus; reason: string; maxAmount: number; merchantName: string | null; expiresAt: string;
  failedAttempts: number; usedAt: string | null; usedTransactionId: string | null; usedMerchant: string | null; usedAmount: number | null;
  revokedAt: string | null; revokeNote: string | null; revokedBy: string | null; createdAt: string; createdBy: string;
  cardId: string; cardNickname: string; cardLast4: string; holderName: string; departmentName: string; canRevoke: boolean;
}
export interface CreatedOverride {
  override: { id: string; cardId: string; cardNickname: string; cardLast4: string; maxAmount: number; merchantName: string | null; expiresAt: string; status: OverrideStatus };
  code: string;
}

/** F14 – receipts and compliance. */
export type ReceiptStatus = 'AUTO_MATCHED' | 'NEEDS_REVIEW' | 'APPROVED' | 'REJECTED';
export type ReceiptState = 'MISSING' | 'OVERDUE' | 'IN_REVIEW' | 'ACCEPTED' | 'REJECTED';
export interface ReceiptRowItem {
  transactionId: string; chargedAt: string; amount: number; currency: string; originalAmount: number | null; originalCurrency: string | null;
  merchantName: string; merchantCategory: MerchantCategory; cardId: string; cardNickname: string; cardLast4: string;
  holderId: string; holderName: string; departmentId: string; departmentName: string; dueAt: string;
  receiptId: string | null; receiptStatus: ReceiptStatus | null; matchScore: number | null; uploadedAt: string | null; reviewNote: string | null;
  state: ReceiptState; actions: { upload: boolean; review: boolean; view: boolean };
}
export interface ReceiptList { settings: { requiredAbove: number; deadlineDays: number }; rows: ReceiptRowItem[] }
export interface ComplianceRow {
  holderId: string; holderName: string; departmentName: string; required: number; accepted: number;
  inReview: number; missing: number; overdue: number; compliancePercent: number;
}
/** F15 – OCR score breakdown. */
export interface ScorePart { score: number; max: number; note: string }
export interface ScoreBreakdown {
  amount: ScorePart & { found: number | null }; merchant: ScorePart; date: ScorePart & { found: string | null };
  total: number; threshold: number; autoMatched: boolean;
}
export interface ReceiptDetail {
  id: string; status: ReceiptStatus; fileName: string; mimeType: string; sizeBytes: number;
  ocrText: string; ocrConfidence: number; ocrAmount: number | null; ocrDate: string | null; matchScore: number; scoreBreakdown: ScoreBreakdown | null;
  reviewNote: string | null; reviewedAt: string | null; reviewedBy: string | null; uploadedAt: string; uploadedBy: string;
  transactionId: string; chargedAt: string; amount: number; currency: string; originalAmount: number | null; originalCurrency: string | null;
  merchantName: string; cardLast4: string; cardNickname: string; holderName: string; departmentName: string;
  actions: { approve: boolean; reject: boolean };
}

/** F16 – subscription drift. */
export type DriftKind = 'PRICE_INCREASE' | 'PRICE_DECREASE';
export type DriftStatus = 'OPEN' | 'ACCEPTED' | 'DISMISSED';
export interface SubscriptionRow {
  cardId: string; nickname: string; last4: string; status: CardStatus; issuedAt: string; merchant: string; agreedPrice: number | null;
  holderName: string; departmentName: string; charges: number; spent: number; lastChargedAt: string | null; lastAmount: number | null;
  openDrift: number; idleDays: number; annualCost: number | null; flags: ('PRICE_CHANGED' | 'UNUSED')[];
}
export interface DriftEventRow {
  id: string; kind: DriftKind; status: DriftStatus; expectedAmount: number; chargedAmount: number; changePercent: number;
  attempts: number; note: string | null; resolvedAt: string | null; resolvedBy: string | null; detectedAt: string; lastSeenAt: string;
  cardId: string; cardNickname: string; cardLast4: string; cardStatus: CardStatus; merchant: string; holderName: string;
  departmentName: string; chargeStatus: 'APPROVED' | 'DECLINED'; actions: { accept: boolean; dismiss: boolean };
}

// ---------- Sprint 4 (F17–F20) ----------

/** F17 – anomaly alerts. */
export type AnomalyRule = 'UNUSUAL_AMOUNT' | 'REPEATED_DECLINES' | 'RAPID_SPENDING' | 'ODD_HOUR' | 'OVERRIDE_USED';
export type AlertSeverity = 'LOW' | 'MEDIUM' | 'HIGH';
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
export type AlertOutcome = 'LEGITIMATE' | 'FRAUD';
export const RULE_LABEL: Record<AnomalyRule, string> = {
  UNUSUAL_AMOUNT: 'Unusual amount', REPEATED_DECLINES: 'Repeated declines', RAPID_SPENDING: 'Rapid spending',
  ODD_HOUR: 'Night-time charge', OVERRIDE_USED: 'Override used',
};
export interface AlertRow {
  id: string; rule: AnomalyRule; severity: AlertSeverity; status: AlertStatus; outcome: AlertOutcome | null; message: string;
  occurrences: number; autoFrozeCard: boolean; note: string | null; acknowledgedAt: string | null; resolvedAt: string | null; handledBy: string | null;
  createdAt: string; lastSeenAt: string; transactionId: string; merchantName: string; amount: number; currency: string; chargeStatus: 'APPROVED' | 'DECLINED';
  cardId: string; cardNickname: string; cardLast4: string; cardStatus: CardStatus; holderId: string; holderName: string; departmentId: string; departmentName: string;
  actions: { acknowledge: boolean; resolve: boolean };
}

/** F18 – analytics. */
export interface Analytics {
  baseCurrency: string; range: { from: string; to: string; days: number }; previousRange: { from: string; to: string }; departmentId: string | null;
  totals: { approvedAmount: number; approvedCount: number; declinedCount: number; cardsUsed: number; declineRate: number; averageCharge: number; previousApprovedAmount: number; changePercent: number | null };
  daily: { date: string; approved: number; declined: number }[];
  byDepartment: { departmentId: string; name: string; amount: number; count: number; walletBalance: number | null }[];
  byCategory: { category: MerchantCategory; amount: number; count: number }[];
  topMerchants: { merchant: string; amount: number; count: number }[];
  topSpenders: { holderId: string; name: string; departmentName: string; amount: number; count: number }[];
  declineReasons: { code: string; count: number }[];
  foreign: { currency: string; originalAmount: number; amount: number; count: number }[];
}

/** F19 – accounting periods. */
export type PeriodStatus = 'OPEN' | 'CLOSED' | 'REOPENED';
export interface PeriodSummary {
  entries: number; debits: number; credits: number; balanced: boolean; deposits: number; allocations: number; reclaims: number;
  cardSpend: number; cardCharges: number; byCategory: Record<string, number>;
}
export interface PeriodRow {
  period: string; label: string; current: boolean; status: PeriodStatus; summary: PeriodSummary;
  closedBy: string | null; closedAt: string | null; checksum: string | null; reopenedBy: string | null; reopenedAt: string | null; reopenReason: string | null;
}
export interface PeriodPreview {
  period: string; label: string; from: string; to: string; status: PeriodStatus; summary: PeriodSummary;
  issues: { blocking: string[]; warnings: string[] }; canClose: boolean;
}
export interface PeriodVerify { period: string; stored: string; current: string; match: boolean; csv: string; filename: string }

/** F20 – audit trail. */
export interface AuditEntry {
  seq: string; action: string; entityType: string; entityId: string | null; details: Record<string, unknown>;
  actorId: string | null; actorName: string; prevHash: string; hash: string; createdAt: string;
}
export interface AuditPage { items: AuditEntry[]; page: number; pageSize: number; total: number; totalPages: number; actions: string[]; entityTypes: string[] }
export interface AuditVerify {
  intact: boolean; entries: number; head: { seq: string; hash: string; createdAt: string } | null;
  problems: { seq: string; action: string; createdAt: string; problem: 'HASH_MISMATCH' | 'BROKEN_LINK'; explanation: string }[]; problemCount: number;
  checkpoints: { id: string; seq: string; hash: string; note: string | null; createdAt: string; createdBy: string; ok: boolean }[];
  checkedAt: string; tookMs: number;
}
