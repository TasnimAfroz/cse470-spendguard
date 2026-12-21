/**
 * Acceptance tests for F9–F12 (Sprint 3): transaction search, multi-currency, budget periods, limit requests.
 *
 *   1. Start the API:   cd backend && npm run start:dev
 *   2. Run:             node acceptance/acceptance-f9-f12.mjs   (or node acceptance/run-all.mjs)
 *
 * Registers its own new company each run, so it can be run any number of times.
 */
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(HERE, '..', 'backend', 'package.json'));
const { Client } = require('pg');
require('dotenv').config({ path: join(HERE, '..', 'backend', '.env') });

const API = process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 3000}/api`;
const fixture = (f) => readFileSync(join(HERE, 'fixtures', f)).toString('base64');

// ---------------- tiny test helpers ----------------
let passed = 0; const failures = []; let section = '';
const title = (s) => { section = s; console.log(`\n${s}`); };
function check(name, ok, info) {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(`${section}: ${name}`); console.log(`  ✗ ${name}${info !== undefined ? `  → ${typeof info === 'string' ? info : JSON.stringify(info).slice(0, 300)}` : ''}`); }
}
async function call(token, method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, type };
}
const login = async (email, password) => (await call(null, 'POST', '/auth/login', { email, password })).data.accessToken;
const msg = (r) => JSON.stringify(r.data?.message ?? r.data);

const db = new Client({
  host: process.env.DB_HOST ?? 'localhost', port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.DB_USER ?? 'postgres', password: process.env.DB_PASSWORD ?? 'postgres', database: process.env.DB_NAME ?? 'virtual_card_db',
});


async function main() {
  await db.connect();
  const run = Date.now().toString(36);
  const PW = 'Accept@2026';

  // ================= setup: a fresh company =================
  title('Setup');
  const reg = await call(null, 'POST', '/companies/register', { companyName: `F9-F12 Co ${run}`, adminName: 'Ada Admin', adminEmail: `admin.${run}@f912.test`, adminPassword: PW });
  check('company registered', reg.status === 201, reg.data);
  const admin = reg.data.accessToken;
  const dept = async (name, code) => (await call(admin, 'POST', '/departments', { name, code })).data;
  const eng = await dept('Engineering', `E${run.slice(-4)}`.toUpperCase());
  const mkt = await dept('Marketing', `M${run.slice(-4)}`.toUpperCase());
  const person = async (name, role, departmentId) => {
    const email = `${name.toLowerCase()}.${run}@f912.test`;
    const r = await call(admin, 'POST', '/users', { name, email, role, departmentId });
    return { id: r.data.user.id, email, password: r.data.tempPassword, token: await login(email, r.data.tempPassword) };
  };
  const fin = await person('Fiona', 'FINANCE_MANAGER');
  const mgr = await person('Manu', 'DEPARTMENT_MANAGER');
  await call(admin, 'POST', `/departments/${eng.id}/manager`, { managerId: mgr.id });
  mgr.token = await login(mgr.email, mgr.password);
  const emp = await person('Emil', 'EMPLOYEE', eng.id);
  const other = await person('Olga', 'EMPLOYEE', mkt.id);
  await call(admin, 'POST', '/wallets/treasury/deposit', { amount: 500000, reference: `F912-${run}` });
  await call(admin, 'POST', '/wallets/allocate', { departmentId: eng.id, amount: 200000 });
  await call(admin, 'POST', '/wallets/allocate', { departmentId: mkt.id, amount: 50000 });
  const issue = async (body) => (await call(admin, 'POST', '/cards', body)).data;
  const std = await issue({ type: 'STANDARD', holderId: emp.id, nickname: 'Dev tools', rules: { perTransactionLimit: 30000, dailyLimit: 40000, monthlyLimit: 150000 } });
  const ads = await issue({ type: 'STANDARD', holderId: other.id, nickname: 'Ads', rules: { perTransactionLimit: 30000 } });
  check('setup done (people, money, two cards)', Boolean(std?.card && ads?.card && emp.token && other.token));
  const pay = (card, merchantName, merchantCategory, amount, extra = {}) => call(admin, 'POST', '/simulator/charge', {
    cardNumber: card.secrets.pan, expiryMonth: card.secrets.expiryMonth, expiryYear: card.secrets.expiryYear, cvv: card.secrets.cvv,
    merchantName, merchantCategory, amount, ...extra,
  });

  // ================= F9 =================
  title('F9 – Transaction history & search');
  await pay(std, 'GitHub', 'SAAS', 800);
  await pay(std, 'Amazon Web Services', 'CLOUD', 2500);
  await pay(std, 'GitHub', 'SAAS', 35000); // declined: per-transaction limit
  await pay(ads, 'Meta Ads', 'ADVERTISING', 1200);
  let r = await call(emp.token, 'GET', '/transactions');
  check('an employee sees only their own card\'s attempts', r.status === 200 && r.data.total === 3 && r.data.items.every((t) => t.holderId === emp.id), r.data.total);
  r = await call(other.token, 'GET', '/transactions');
  check('another department\'s employee sees none of them', r.data.items.every((t) => t.holderId === other.id) && r.data.total === 1, r.data.total);
  r = await call(mgr.token, 'GET', '/transactions');
  check('a manager sees only their department', r.data.items.every((t) => t.departmentId === eng.id) && r.data.total === 3, r.data.total);
  r = await call(mgr.token, 'GET', `/transactions?departmentId=${mkt.id}`);
  check('a manager cannot widen the scope with another department\'s id', r.data.total === 0, r.data.total);
  r = await call(admin, 'GET', '/transactions');
  check('finance sees every department', r.data.total === 4, r.data.total);
  check('summary: approved count, amount and declined count', r.data.summary.approvedCount === 3 && r.data.summary.approvedAmount === 4500 && r.data.summary.declinedCount === 1, r.data.summary);
  r = await call(admin, 'GET', '/transactions?status=DECLINED');
  check('filter by status', r.data.total === 1 && r.data.items[0].declineCode === 'EXCEEDS_TRANSACTION_LIMIT', r.data.items);
  r = await call(admin, 'GET', '/transactions?merchant=web%20serv');
  check('merchant search finds part of a name, ignoring case', r.data.total === 1 && r.data.items[0].merchantName === 'Amazon Web Services', r.data.total);
  r = await call(admin, 'GET', '/transactions?merchant=%25');
  check('a typed % is searched literally, not as a wildcard', r.data.total === 0, r.data.total);
  r = await call(admin, 'GET', '/transactions?minAmount=1000&maxAmount=3000');
  check('filter by amount range', r.data.total === 2, r.data.total);
  r = await call(admin, 'GET', '/transactions?sort=amount_desc');
  check('sort by amount, highest first', r.status === 200 && r.data.items[0].amount === 35000, r.data.items?.map((t) => t.amount));
  r = await call(admin, 'GET', '/transactions?pageSize=2&page=2');
  check('paging: page 2 of 2 with 2 per page', r.data.items.length === 2 && r.data.totalPages === 2, { n: r.data.items?.length, p: r.data.totalPages });
  r = await call(admin, 'GET', '/transactions?from=2026-12-10&to=2026-12-01');
  check('"from" after "to" is refused (400)', r.status === 400, r.status);
  const declinedId = (await call(admin, 'GET', '/transactions?status=DECLINED')).data.items[0].id;
  r = await call(admin, 'GET', `/transactions/${declinedId}`);
  check('detail shows all 14 checks with the failing one marked', r.status === 200 && r.data.checkTrace.some((c) => c.passed === false && c.check === 'Per-transaction limit'), r.data.checkTrace?.length);
  r = await call(other.token, 'GET', `/transactions/${declinedId}`);
  check('detail outside your scope is not found (404)', r.status === 404, r.status);

  // ================= F10 =================
  title('F10 – Multi-currency conversion');
  r = await call(emp.token, 'PUT', '/fx-rates/USD', { rateToBase: 120 });
  check('an employee cannot set exchange rates (403)', r.status === 403, r.status);
  r = await call(admin, 'PUT', '/fx-rates/BDT', { rateToBase: 1 });
  check('the base currency needs no rate (400)', r.status === 400, r.status);
  r = await call(admin, 'PUT', '/fx-rates/USD', { rateToBase: 120, markupPercent: 2 });
  check('finance sets USD at 120 with a 2% fee', r.status === 200 && r.data.effectiveRate === 122.4, r.data);
  r = await call(admin, 'PUT', '/fx-rates/EUR', { rateToBase: 130, asOf: new Date(Date.now() + 86400000).toISOString() });
  check('a rate dated in the future is refused (400)', r.status === 400, r.status);
  r = await pay(std, 'Vercel', 'CLOUD', 100, { currency: 'USD' });
  check('USD 100 is charged as BDT 12,240 (100 × 120 × 1.02)', r.data.status === 'APPROVED' && r.data.amount === 12240 && r.data.originalAmount === 100 && r.data.originalCurrency === 'USD', r.data);
  check('the trace explains the conversion', /USD 100\.00 × 120/.test(r.data.checkTrace.find((c) => c.check === 'Currency conversion')?.detail ?? ''), r.data.checkTrace?.[3]);
  r = await pay(std, 'Vercel', 'CLOUD', 300, { currency: 'USD' });
  check('limits are checked on the BDT amount (USD 300 = BDT 36,720 > 30,000)', r.data.declineCode === 'EXCEEDS_TRANSACTION_LIMIT', r.data.declineCode);
  await call(admin, 'PUT', '/fx-rates/GBP', { rateToBase: 150, validForHours: 24, asOf: new Date(Date.now() - 30 * 3600000).toISOString() });
  r = await pay(std, 'Figma', 'SAAS', 10, { currency: 'GBP' });
  check('a rate older than its validity is declined FX_RATE_STALE', r.data.declineCode === 'FX_RATE_STALE', r.data.declineCode);
  r = await pay(std, 'Figma', 'SAAS', 10, { currency: 'JPY' });
  check('a currency with no rate is declined FX_RATE_UNAVAILABLE', r.data.declineCode === 'FX_RATE_UNAVAILABLE', r.data.declineCode);
  await db.query(`UPDATE card_transactions SET created_at = created_at - interval '15 minutes' WHERE card_id = $1 AND status = 'DECLINED'`, [std.card.id]); // keep F17 out of the way

  // ================= F11 =================
  title('F11 – Department budget periods & rollover');
  r = await call(mgr.token, 'PUT', `/budgets/${mkt.id}`, { periodType: 'MONTHLY', capAmount: 5000, rolloverMode: 'CARRY_OVER' });
  check('a manager cannot set a budget (403)', r.status === 403, r.status);
  r = await call(admin, 'PUT', `/budgets/${mkt.id}`, { periodType: 'MONTHLY', capAmount: 5000, rolloverMode: 'CARRY_OVER' });
  check('finance sets Marketing to 5,000 a month with carry over', r.status === 200 && r.data.capAmount === 5000, r.data);
  r = await pay(ads, 'Google Ads', 'ADVERTISING', 3000);
  check('a charge within the budget is approved', r.data.status === 'APPROVED', r.data.declineCode);
  r = await pay(ads, 'Google Ads', 'ADVERTISING', 2500);
  check('a charge over the budget is declined EXCEEDS_DEPARTMENT_BUDGET', r.data.declineCode === 'EXCEEDS_DEPARTMENT_BUDGET', r.data.declineCode);
  check('…even though the wallet still has money', (await call(admin, 'GET', '/wallets')).data.find((w) => w.departmentId === mkt.id).balance > 2500);
  r = await call(admin, 'GET', '/budgets');
  let b = r.data.find((x) => x.departmentId === mkt.id)?.budget ?? r.data.find((x) => x.departmentId === mkt.id);
  check('the budget shows spent 4,200 (1,200 + 3,000) and 800 remaining', b && b.spent === 4200 && b.remaining === 800, b);
  r = await call(admin, 'POST', `/budgets/${mkt.id}/close-period`);
  check('closing with carry over passes the 800 leftover on (next period allows 5,800)', (r.status === 200 || r.status === 201) && r.data.closed.carriedOut === 800 && r.data.budget.carriedIn === 800 && r.data.budget.allowed === 5800, r.data);
  await call(admin, 'PUT', `/budgets/${mkt.id}`, { periodType: 'MONTHLY', capAmount: 5000, rolloverMode: 'RESET' });
  r = await call(admin, 'POST', `/budgets/${mkt.id}/close-period`);
  check('closing with reset carries nothing over', r.data.closed.carriedOut === 0 && r.data.budget.carriedIn === 0, r.data.closed);
  r = await call(admin, 'GET', `/budgets/${mkt.id}/history`);
  check('closed periods are kept in the history', r.status === 200 && r.data.length >= 2, r.data?.length);

  // ================= F12 =================
  title('F12 – Limit increase requests (State pattern)');
  const ends = (days) => new Date(Date.now() + days * 86400000).toISOString();
  r = await call(emp.token, 'POST', '/limit-requests', { cardId: std.card.id, limitType: 'DAILY', requestedLimit: 30000, justification: 'Conference booking this week', endsAt: ends(3) });
  check('asking for a limit lower than the current one is refused (400)', r.status === 400, r.status);
  r = await call(emp.token, 'POST', '/limit-requests', { cardId: std.card.id, limitType: 'DAILY', requestedLimit: 45000, justification: 'Conference booking this week', endsAt: ends(120) });
  check('an end date more than 90 days ahead is refused (400)', r.status === 400, r.status);
  r = await call(emp.token, 'POST', '/limit-requests', { cardId: std.card.id, limitType: 'DAILY', requestedLimit: 45000, justification: 'short', endsAt: ends(3) });
  check('a justification under 10 characters is refused (400)', r.status === 400, r.status);
  r = await call(emp.token, 'POST', '/limit-requests', { cardId: std.card.id, limitType: 'DAILY', requestedLimit: 45000, justification: 'Conference booking this week', endsAt: ends(3) });
  check('employee asks for a daily limit of 45,000 → PENDING_MANAGER', r.status === 201 && r.data.status === 'PENDING_MANAGER', r.data);
  const lr1 = r.data.id;
  r = await call(emp.token, 'POST', '/limit-requests', { cardId: std.card.id, limitType: 'DAILY', requestedLimit: 46000, justification: 'Conference booking this week', endsAt: ends(3) });
  check('a second open request for the same limit is refused (409)', r.status === 409, r.status);
  r = await call(emp.token, 'POST', `/limit-requests/${lr1}/approve`, {});
  check('the requester cannot approve their own request (403)', r.status === 403, r.status);
  r = await call(mgr.token, 'POST', `/limit-requests/${lr1}/reject`, {});
  check('rejecting needs a reason (400)', r.status === 400, r.status);
  r = await call(mgr.token, 'POST', `/limit-requests/${lr1}/approve`, {});
  check('below the threshold the manager\'s approval is enough → APPROVED', r.status === 200 && r.data.status === 'APPROVED', r.data.status);
  let card = (await call(admin, 'GET', `/cards/${std.card.id}`)).data;
  check('the card\'s daily limit is now 45,000', card.rules.dailyLimit === 45000, card.rules);
  r = await call(mgr.token, 'POST', `/limit-requests/${lr1}/approve`, {});
  check('approving twice is refused (400)', r.status === 400, r.status);
  r = await call(emp.token, 'POST', `/limit-requests/${lr1}/end`, {});
  check('ending early → REVERTED', r.status === 200 && r.data.status === 'REVERTED', r.data.status);
  card = (await call(admin, 'GET', `/cards/${std.card.id}`)).data;
  check('the old daily limit 40,000 is back', card.rules.dailyLimit === 40000, card.rules);
  r = await call(emp.token, 'POST', '/limit-requests', { cardId: std.card.id, limitType: 'MONTHLY', requestedLimit: 250000, justification: 'Annual licence renewal', endsAt: ends(10) });
  const lr2 = r.data.id;
  r = await call(mgr.token, 'POST', `/limit-requests/${lr2}/approve`, {});
  check('above the 50,000 threshold the manager\'s approval escalates → PENDING_FINANCE', r.data.status === 'PENDING_FINANCE', r.data.status);
  r = await call(mgr.token, 'POST', `/limit-requests/${lr2}/approve`, {});
  check('the manager cannot give the finance approval (403)', r.status === 403, r.status);
  r = await call(fin.token, 'POST', `/limit-requests/${lr2}/reject`, { note: 'Use a single-use card instead' });
  check('finance rejects → REJECTED, and the card is unchanged', r.data.status === 'REJECTED' && (await call(admin, 'GET', `/cards/${std.card.id}`)).data.rules.monthlyLimit === 150000, r.data.status);
  r = await call(emp.token, 'POST', '/limit-requests', { cardId: std.card.id, limitType: 'PER_TRANSACTION', requestedLimit: 35000, justification: 'Laptop for the new hire', endsAt: ends(5) });
  const lr3 = r.data.id;
  r = await call(emp.token, 'POST', `/limit-requests/${lr3}/cancel`, {});
  check('the requester can cancel while it is pending → CANCELLED', r.data.status === 'CANCELLED', r.data.status);
  r = await call(mgr.token, 'POST', `/limit-requests/${lr3}/approve`, {});
  check('a cancelled request cannot be approved (400)', r.status === 400, r.status);

  // audit
  const audit = await db.query(`SELECT action FROM audit_logs WHERE tenant_id = (SELECT tenant_id FROM users WHERE id = $1)`, [emp.id]);
  const acts = new Set(audit.rows.map((x) => x.action));
  check('rate changes, budget closes and request decisions are in the audit log (F20)', ['FX_RATE_SET', 'BUDGET_PERIOD_CLOSED', 'LIMIT_INCREASE_APPROVED'].every((a) => acts.has(a)), [...acts]);

  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log('\nFailed:'); failures.forEach((f) => console.log('  - ' + f)); process.exit(1); }
}

main().catch(async (e) => { console.error(e); try { await db.end(); } catch {} process.exit(1); });
