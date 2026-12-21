/**
 * Shared enumerations used by Models (entities), Controllers (DTO validation)
 * and the React View (copied into frontend/src/types.ts).
 */

/** Role hierarchy, highest first. The numeric rank is used to stop users granting roles above their own. */
export enum Role {
  FINANCE_ADMIN = 'FINANCE_ADMIN',
  FINANCE_MANAGER = 'FINANCE_MANAGER',
  DEPARTMENT_MANAGER = 'DEPARTMENT_MANAGER',
  EMPLOYEE = 'EMPLOYEE',
}

export const ROLE_RANK: Record<Role, number> = {
  [Role.FINANCE_ADMIN]: 4,
  [Role.FINANCE_MANAGER]: 3,
  [Role.DEPARTMENT_MANAGER]: 2,
  [Role.EMPLOYEE]: 1,
};

/** Roles that can act across the whole company (not limited to one department). */
export const FINANCE_ROLES = [Role.FINANCE_ADMIN, Role.FINANCE_MANAGER];

export enum DepartmentStatus {
  ACTIVE = 'ACTIVE',
  ARCHIVED = 'ARCHIVED',
}

export enum WalletType {
  TREASURY = 'TREASURY',
  DEPARTMENT = 'DEPARTMENT',
}

export enum LedgerDirection {
  CREDIT = 'CREDIT', // money in
  DEBIT = 'DEBIT', // money out
}

export enum LedgerKind {
  DEPOSIT = 'DEPOSIT',
  ALLOCATION = 'ALLOCATION',
  RECLAIM = 'RECLAIM',
  CARD_CHARGE = 'CARD_CHARGE',
}

export enum CardType {
  STANDARD = 'STANDARD',
  SINGLE_USE = 'SINGLE_USE',
  SUBSCRIPTION = 'SUBSCRIPTION',
}

export enum CardStatus {
  ACTIVE = 'ACTIVE',
  FROZEN = 'FROZEN',
  TERMINATED = 'TERMINATED',
  EXPIRED = 'EXPIRED',
  BURNED = 'BURNED',
}

export enum MerchantCategory {
  SAAS = 'SAAS',
  CLOUD = 'CLOUD',
  ADVERTISING = 'ADVERTISING',
  TRAVEL = 'TRAVEL',
  OFFICE_SUPPLIES = 'OFFICE_SUPPLIES',
  FOOD = 'FOOD',
  ELECTRONICS = 'ELECTRONICS',
  OTHER = 'OTHER',
}

export enum TransactionStatus {
  APPROVED = 'APPROVED',
  DECLINED = 'DECLINED',
}

export enum DeclineCode {
  CARD_NOT_FOUND = 'CARD_NOT_FOUND',
  INVALID_CARD_DETAILS = 'INVALID_CARD_DETAILS',
  CARD_NOT_ACTIVE = 'CARD_NOT_ACTIVE',
  CARD_EXPIRED = 'CARD_EXPIRED',
  OUTSIDE_TIME_WINDOW = 'OUTSIDE_TIME_WINDOW',
  CATEGORY_NOT_ALLOWED = 'CATEGORY_NOT_ALLOWED',
  MERCHANT_NOT_ALLOWED = 'MERCHANT_NOT_ALLOWED',
  EXCEEDS_TRANSACTION_LIMIT = 'EXCEEDS_TRANSACTION_LIMIT',
  EXCEEDS_DAILY_LIMIT = 'EXCEEDS_DAILY_LIMIT',
  EXCEEDS_MONTHLY_LIMIT = 'EXCEEDS_MONTHLY_LIMIT',
  EXCEEDS_LIFETIME_LIMIT = 'EXCEEDS_LIFETIME_LIMIT',
  INSUFFICIENT_DEPARTMENT_FUNDS = 'INSUFFICIENT_DEPARTMENT_FUNDS',
  // F10 – multi-currency
  FX_RATE_UNAVAILABLE = 'FX_RATE_UNAVAILABLE',
  FX_RATE_STALE = 'FX_RATE_STALE',
  // F11 – department budget periods
  EXCEEDS_DEPARTMENT_BUDGET = 'EXCEEDS_DEPARTMENT_BUDGET',
  // F13 – emergency admin override
  OVERRIDE_CODE_INVALID = 'OVERRIDE_CODE_INVALID',
  // F14 – receipt compliance
  RECEIPTS_OVERDUE = 'RECEIPTS_OVERDUE',
  // F16 – subscription drift
  SUBSCRIPTION_PRICE_CHANGED = 'SUBSCRIPTION_PRICE_CHANGED',
}

// ---------- F11 – department budget periods ----------
export enum BudgetPeriodType {
  MONTHLY = 'MONTHLY',
  QUARTERLY = 'QUARTERLY',
}

/** What happens to unspent budget when a period ends. */
export enum RolloverMode {
  RESET = 'RESET', // leftover is dropped; next period starts at the cap
  CARRY_OVER = 'CARRY_OVER', // leftover is added on top of next period's cap
}

// ---------- F12 – limit increase requests ----------
export enum LimitType {
  PER_TRANSACTION = 'PER_TRANSACTION',
  DAILY = 'DAILY',
  MONTHLY = 'MONTHLY',
}

export enum LimitRequestStatus {
  PENDING_MANAGER = 'PENDING_MANAGER',
  PENDING_FINANCE = 'PENDING_FINANCE',
  APPROVED = 'APPROVED', // the higher limit is active on the card
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
  REVERTED = 'REVERTED', // the end date passed (or ended early) and the old limit is back
}

// ---------- F13 – emergency admin override ----------
export enum OverrideStatus {
  ACTIVE = 'ACTIVE', // code can be used once
  USED = 'USED', // an approved charge consumed it
  EXPIRED = 'EXPIRED', // validity time passed unused
  REVOKED = 'REVOKED', // cancelled by an admin, or locked after too many wrong codes
}

// ---------- F14 / F15 – receipts ----------
/** Status of one uploaded receipt file. */
export enum ReceiptStatus {
  AUTO_MATCHED = 'AUTO_MATCHED', // F15: OCR score high enough, accepted without a person
  NEEDS_REVIEW = 'NEEDS_REVIEW', // F15: OCR score too low, a manager must look
  APPROVED = 'APPROVED', // accepted by a manager / finance
  REJECTED = 'REJECTED', // refused; the holder must upload another one
}

/** Receipt situation of one approved charge (derived, not stored). */
export enum ReceiptState {
  NOT_REQUIRED = 'NOT_REQUIRED',
  MISSING = 'MISSING', // still inside the deadline
  OVERDUE = 'OVERDUE', // deadline passed: the holder's cards are blocked
  IN_REVIEW = 'IN_REVIEW',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED', // last upload rejected and deadline not passed yet
}

// ---------- F16 – subscription drift ----------
export enum DriftKind {
  PRICE_INCREASE = 'PRICE_INCREASE', // charge above the agreed price: declined
  PRICE_DECREASE = 'PRICE_DECREASE', // charge below the agreed price: approved but flagged
}

export enum DriftStatus {
  OPEN = 'OPEN',
  ACCEPTED = 'ACCEPTED', // the new price became the card's agreed price
  DISMISSED = 'DISMISSED', // the old price stays; increases keep being declined
}

// ---------- F17 – anomaly detection & alerts ----------
export enum AnomalyRuleCode {
  UNUSUAL_AMOUNT = 'UNUSUAL_AMOUNT', // far above this card's usual charge
  REPEATED_DECLINES = 'REPEATED_DECLINES', // many declines in a short time (card testing / guessing)
  RAPID_SPENDING = 'RAPID_SPENDING', // many approvals in a short time
  ODD_HOUR = 'ODD_HOUR', // approved between 00:00 and 05:00 company time
  OVERRIDE_USED = 'OVERRIDE_USED', // an emergency override (F13) let a charge through
}

export enum AlertSeverity {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
}

export enum AlertStatus {
  OPEN = 'OPEN',
  ACKNOWLEDGED = 'ACKNOWLEDGED', // someone is looking at it
  RESOLVED = 'RESOLVED', // closed with an outcome
}

export enum AlertOutcome {
  LEGITIMATE = 'LEGITIMATE', // false alarm: the spending was fine
  FRAUD = 'FRAUD', // confirmed misuse: the card is frozen
}

// ---------- F19 – accounting period close ----------
export enum PeriodStatus {
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
  REOPENED = 'REOPENED',
}
