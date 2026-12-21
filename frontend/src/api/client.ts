import type {
  AlertOutcome, AlertRow, AlertSeverity, AlertStatus, Analytics, AuditPage, AuditVerify, PeriodPreview, PeriodRow, PeriodVerify,
  BudgetPeriodRow, BudgetPeriodType, ComplianceRow, CreatedOverride, DriftEventRow, DriftStatus, OverrideRow, OverrideStatus,
  ReceiptDetail, ReceiptList, ReceiptState, SubscriptionRow, BudgetRow, BudgetView, CardDetail, CardRow, CardRules, CardSecrets, CardStatus, CardType, ChargeResult,
  Company, DepartmentRow, FxQuote, FxRateRow, HistoryDetail, HistoryFilter, HistoryPage, LedgerRow, LimitRequestRow, LimitRequestStatus,
  LimitType, Me, MerchantCategory, Role, RolloverMode, TransactionRow, UserRow, WalletRow,
} from './types';

/**
 * The only place the View talks to the backend Controllers.
 * Pages call these typed functions; they never build URLs or headers themselves.
 */

const TOKEN_KEY = 'vc_token';
export const tokenStore = {
  get: () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set: (t: string) => { try { localStorage.setItem(TOKEN_KEY, t); } catch { /* storage unavailable */ } },
  clear: () => { try { localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ } },
};

export class ApiError extends Error {
  constructor(public status: number, public messages: string[]) {
    super(messages.join(' · '));
  }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    const msg = data?.message ?? res.statusText;
    throw new ApiError(res.status, Array.isArray(msg) ? msg : [String(msg)]);
  }
  return data as T;
}

/** Downloads a file from a protected route (the login token must be sent, so a plain link would not work). */
async function download(path: string, filename: string) {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const msg = data?.message ?? res.statusText;
    throw new ApiError(res.status, Array.isArray(msg) ? msg : [String(msg)]);
  }
  saveText(await res.text(), filename);
}
export function saveText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const qs = (params: Record<string, string | undefined | boolean>) => {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== false);
  return p.length ? '?' + p.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&') : '';
};

export const api = {
  // auth (supporting)
  login: (email: string, password: string) => request<{ accessToken: string; user: Me }>('POST', '/auth/login', { email, password }),
  me: () => request<Me>('GET', '/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) => request('POST', '/users/me/password', { currentPassword, newPassword }),

  // F1
  registerCompany: (body: { companyName: string; baseCurrency: string; timezone: string; adminName: string; adminEmail: string; adminPassword: string }) =>
    request<{ accessToken: string; company: Company; user: Me }>('POST', '/companies/register', body),
  company: () => request<Company>('GET', '/companies/me'),
  updateCompany: (body: { name?: string; timezone?: string; limitEscalationThreshold?: number; receiptRequiredAbove?: number; receiptDeadlineDays?: number }) => request<Company>('PATCH', '/companies/me', body),

  // F2
  departments: (includeArchived = false) => request<DepartmentRow[]>('GET', '/departments' + qs({ includeArchived })),
  createDepartment: (body: { name: string; code: string; managerId?: string }) => request('POST', '/departments', body),
  updateDepartment: (id: string, body: { name?: string; code?: string }) => request('PATCH', `/departments/${id}`, body),
  assignManager: (id: string, managerId: string) => request('POST', `/departments/${id}/manager`, { managerId }),
  archiveDepartment: (id: string) => request('POST', `/departments/${id}/archive`),

  // F3
  users: (f: { departmentId?: string; role?: Role; includeInactive?: boolean } = {}) => request<UserRow[]>('GET', '/users' + qs(f)),
  createUser: (body: { name: string; email: string; role: Role; departmentId?: string }) =>
    request<{ user: UserRow; tempPassword: string }>('POST', '/users', body),
  updateUser: (id: string, body: { name?: string; role?: Role; departmentId?: string }) => request('PATCH', `/users/${id}`, body),
  deactivateUser: (id: string) => request<{ frozenCards: number }>('POST', `/users/${id}/deactivate`),
  reactivateUser: (id: string) => request('POST', `/users/${id}/reactivate`),

  // F4
  wallets: () => request<WalletRow[]>('GET', '/wallets'),
  ledger: (walletId: string) => request<{ entries: LedgerRow[] }>('GET', `/wallets/${walletId}/ledger`),
  deposit: (amount: number, reference: string) => request('POST', '/wallets/treasury/deposit', { amount, reference }),
  allocate: (departmentId: string, amount: number, note?: string) => request('POST', '/wallets/allocate', { departmentId, amount, note }),
  reclaim: (departmentId: string, amount: number, note?: string) => request('POST', '/wallets/reclaim', { departmentId, amount, note }),

  // F5 / F6 / F7
  cards: (f: { status?: CardStatus; departmentId?: string; holderId?: string } = {}) => request<CardRow[]>('GET', '/cards' + qs(f)),
  card: (id: string) => request<CardDetail>('GET', `/cards/${id}`),
  issueCard: (body: { type: CardType; holderId: string; nickname: string; amount?: number; merchantName?: string; rules?: CardRules }) =>
    request<{ card: CardDetail; secrets: CardSecrets }>('POST', '/cards', body),
  revealCard: (id: string) => request<{ pan: string; expiryMonth: number; expiryYear: number }>('POST', `/cards/${id}/reveal`),
  updateRules: (id: string, rules: CardRules) => request('PATCH', `/cards/${id}/rules`, rules),
  ruleHistory: (id: string) => request<{ id: string; oldRules: CardRules | null; newRules: CardRules; createdAt: string; changedBy: string }[]>('GET', `/cards/${id}/rule-history`),
  freezeCard: (id: string, reason?: string) => request('POST', `/cards/${id}/freeze`, { reason }),
  unfreezeCard: (id: string, reason?: string) => request('POST', `/cards/${id}/unfreeze`, { reason }),
  terminateCard: (id: string, reason: string) => request('POST', `/cards/${id}/terminate`, { reason }),
  statusHistory: (id: string) => request<{ id: string; fromStatus: CardStatus | null; toStatus: CardStatus; reason: string | null; createdAt: string; actor: string }[]>('GET', `/cards/${id}/status-history`),

  // F8 (+ F10 currency)
  charge: (body: { cardNumber: string; expiryMonth: number; expiryYear: number; cvv: string; merchantName: string; merchantCategory: MerchantCategory; amount: number; currency?: string; simulatedAt?: string; overrideCode?: string }) =>
    request<ChargeResult>('POST', '/simulator/charge', body),
  transactions: (limit = 25) => request<TransactionRow[]>('GET', `/simulator/transactions?limit=${limit}`),

  // F9
  history: (f: HistoryFilter) => request<HistoryPage>('GET', '/transactions' + qs({ ...f })),
  historyDetail: (id: string) => request<HistoryDetail>('GET', `/transactions/${id}`),

  // F10
  fxRates: () => request<{ baseCurrency: string; rates: FxRateRow[] }>('GET', '/fx-rates'),
  setFxRate: (currency: string, body: { rateToBase: number; markupPercent?: number; asOf?: string; validForHours?: number }) =>
    request<FxRateRow>('PUT', `/fx-rates/${encodeURIComponent(currency)}`, body),
  removeFxRate: (currency: string) => request('DELETE', `/fx-rates/${encodeURIComponent(currency)}`),
  fxQuote: (currency: string, amount: number) => request<FxQuote>('GET', '/fx-rates/quote' + qs({ currency, amount: String(amount) })),

  // F11
  budgets: () => request<BudgetRow[]>('GET', '/budgets'),
  setBudget: (departmentId: string, body: { periodType: BudgetPeriodType; capAmount: number; rolloverMode: RolloverMode }) =>
    request<BudgetView>('PUT', `/budgets/${departmentId}`, body),
  removeBudget: (departmentId: string) => request('DELETE', `/budgets/${departmentId}`),
  closeBudgetPeriod: (departmentId: string) => request<{ closed: BudgetPeriodRow; budget: BudgetView }>('POST', `/budgets/${departmentId}/close-period`),
  budgetHistory: (departmentId: string) => request<BudgetPeriodRow[]>('GET', `/budgets/${departmentId}/history`),

  // F12
  limitRequests: (f: { status?: LimitRequestStatus; cardId?: string } = {}) =>
    request<{ escalationThreshold: number; requests: LimitRequestRow[] }>('GET', '/limit-requests' + qs(f)),
  createLimitRequest: (body: { cardId: string; limitType: LimitType; requestedLimit: number; justification: string; endsAt: string }) =>
    request<LimitRequestRow>('POST', '/limit-requests', body),
  approveLimitRequest: (id: string, note?: string) => request('POST', `/limit-requests/${id}/approve`, { note }),
  rejectLimitRequest: (id: string, note: string) => request('POST', `/limit-requests/${id}/reject`, { note }),
  cancelLimitRequest: (id: string) => request('POST', `/limit-requests/${id}/cancel`),
  endLimitRequest: (id: string, note?: string) => request('POST', `/limit-requests/${id}/end`, { note }),

  // F13
  overrides: (status?: OverrideStatus) => request<OverrideRow[]>('GET', '/overrides' + qs({ status })),
  createOverride: (body: { cardId: string; reason: string; maxAmount: number; merchantName?: string; validForHours: number; confirmPassword: string }) =>
    request<CreatedOverride>('POST', '/overrides', body),
  revokeOverride: (id: string, note?: string) => request('POST', `/overrides/${id}/revoke`, { note }),

  // F14 + F15
  receipts: (state?: ReceiptState) => request<ReceiptList>('GET', '/receipts' + qs({ state })),
  receiptCompliance: () => request<ComplianceRow[]>('GET', '/receipts/compliance'),
  uploadReceipt: (body: { transactionId: string; fileName: string; mimeType: string; dataBase64: string }) => request<ReceiptDetail>('POST', '/receipts', body),
  receipt: (id: string) => request<ReceiptDetail>('GET', `/receipts/${id}`),
  approveReceipt: (id: string, note?: string) => request<ReceiptDetail>('POST', `/receipts/${id}/approve`, { note }),
  rejectReceipt: (id: string, note: string) => request<ReceiptDetail>('POST', `/receipts/${id}/reject`, { note }),
  /** The image needs the login token, so it is fetched as a blob and shown through an object URL. */
  receiptImageUrl: async (id: string) => {
    const token = tokenStore.get();
    const res = await fetch(`/api/receipts/${id}/file`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new ApiError(res.status, ['Could not load the receipt image']);
    return URL.createObjectURL(await res.blob());
  },

  // F16
  subscriptions: () => request<SubscriptionRow[]>('GET', '/subscriptions'),
  driftEvents: (status?: DriftStatus) => request<DriftEventRow[]>('GET', '/subscriptions/drift' + qs({ status })),
  acceptDrift: (id: string, note?: string) => request('POST', `/subscriptions/drift/${id}/accept`, { note }),
  dismissDrift: (id: string, note?: string) => request('POST', `/subscriptions/drift/${id}/dismiss`, { note }),

  // F17
  alerts: (f: { status?: AlertStatus; severity?: AlertSeverity } = {}) => request<AlertRow[]>('GET', '/alerts' + qs(f)),
  alertSummary: () => request<{ open: number; high: number }>('GET', '/alerts/summary'),
  acknowledgeAlert: (id: string, note?: string) => request('POST', `/alerts/${id}/acknowledge`, { note }),
  resolveAlert: (id: string, outcome: AlertOutcome, note: string) => request<{ cardFrozen: boolean }>('POST', `/alerts/${id}/resolve`, { outcome, note }),

  // F18
  analytics: (f: { from?: string; to?: string; departmentId?: string }) => request<Analytics>('GET', '/analytics' + qs(f)),

  // F19
  periods: () => request<PeriodRow[]>('GET', '/accounting/periods'),
  periodPreview: (period: string) => request<PeriodPreview>('GET', `/accounting/periods/${period}`),
  closePeriod: (period: string, acknowledgeWarnings: boolean, note?: string) => request('POST', `/accounting/periods/${period}/close`, { acknowledgeWarnings, note }),
  reopenPeriod: (period: string, reason: string) => request('POST', `/accounting/periods/${period}/reopen`, { reason }),
  verifyPeriod: (period: string) => request<PeriodVerify>('GET', `/accounting/periods/${period}/verify`),
  exportJournal: (from: string, to: string) => download('/accounting/export' + qs({ from, to }), `spendguard-journal-${from}-to-${to}.csv`),

  // F20
  audit: (f: { action?: string; entityType?: string; from?: string; to?: string; page?: string }) => request<AuditPage>('GET', '/audit' + qs(f)),
  verifyAudit: () => request<AuditVerify>('GET', '/audit/verify'),
  saveCheckpoint: (note?: string) => request('POST', '/audit/checkpoints', { note }),
  exportAudit: (f: { action?: string; entityType?: string; from?: string; to?: string }) => download('/audit/export' + qs(f), 'spendguard-audit-trail.csv'),
};
