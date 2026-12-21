/**
 * Acceptance tests for Sprint 4 (F17–F20).
 *
 *   1. Start the API:   cd backend && npm run start:dev
 *   2. Run:             node acceptance/acceptance-f17-f20.mjs
 *
 * Registers its OWN new company each run. Where a check needs time to pass (last month's data for F19)
 * or needs someone to break the rules on purpose (F20 tampering), it changes the database directly
 * with the settings in backend/.env, and puts everything back afterwards.
 */
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(HERE, '..', 'backend', 'package.json'));
const { Client } = require('pg');
require('dotenv').config({ path: join(HERE, '..', 'backend', '.env'), quiet: true });

const API = process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 3000}/api`;
const fixture = (f) => readFileSync(join(HERE, 'fixtures', f)).toString('base64');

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
  const data = type.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, type };
}
const login = async (email, password) => (await call(null, 'POST', '/auth/login', { email, password })).data.accessToken;

const db = new Client({
  host: process.env.DB_HOST ?? 'localhost', port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.DB_USER ?? 'postgres', password: process.env.DB_PASSWORD ?? 'postgres', database: process.env.DB_NAME ?? 'virtual_card_db',
});

async function main() {
  await db.connect();
  const run = Date.now().toString(36);
  const PW = 'Accept@2026';

  // ================= setup =================
  title('Setup');
  const reg = await call(null, 'POST', '/companies/register', { companyName: `Sprint4 Co ${run}`, adminName: 'Ada Admin', adminEmail: `admin.${run}@s4.test`, adminPassword: PW });
  check('company registered', reg.status === 201, reg.data);
  const admin = reg.data.accessToken;
  const tenantId = reg.data.company.id;
  const dept = async (name, code) => (await call(admin, 'POST', '/departments', { name, code })).data;
  const eng = await dept('Engineering', `E${run.slice(-4)}`.toUpperCase());
  const mkt = await dept('Marketing', `M${run.slice(-4)}`.toUpperCase());
  const person = async (name, role, departmentId) => {
    const email = `${name.toLowerCase()}.${run}@s4.test`;
    const r = await call(admin, 'POST', '/users', { name, email, role, departmentId });
    return { id: r.data.user.id, email, password: r.data.tempPassword, token: await login(email, r.data.tempPassword) };
  };
  const fin = await person('Fiona', 'FINANCE_MANAGER');
  const mgr = await person('Manu', 'DEPARTMENT_MANAGER');
  await call(admin, 'POST', `/departments/${eng.id}/manager`, { managerId: mgr.id });
  mgr.token = await login(mgr.email, mgr.password);
  const emp = await person('Emil', 'EMPLOYEE', eng.id);
  const other = await person('Olga', 'EMPLOYEE', mkt.id);
  await call(admin, 'POST', '/wallets/treasury/deposit', { amount: 300000, reference: `S4-${run}` });
  await call(admin, 'POST', '/wallets/allocate', { departmentId: eng.id, amount: 150000 });
  await call(admin, 'POST', '/wallets/allocate', { departmentId: mkt.id, amount: 50000 });
  const issue = async (body) => (await call(admin, 'POST', '/cards', body)).data;
  const std = await issue({ type: 'STANDARD', holderId: emp.id, nickname: 'Dev tools', rules: { perTransactionLimit: 30000 } });
  const guess = await issue({ type: 'STANDARD', holderId: emp.id, nickname: 'Guessed card', rules: {} });
  const ads = await issue({ type: 'STANDARD', holderId: other.id, nickname: 'Ads', rules: {} });
  check('cards issued', Boolean(std.secrets && guess.secrets && ads.secrets));
  const pay = (card, merchantName, merchantCategory, amount, extra = {}) => call(admin, 'POST', '/simulator/charge', {
    cardNumber: card.secrets.pan, expiryMonth: card.secrets.expiryMonth, expiryYear: card.secrets.expiryYear, cvv: card.secrets.cvv,
    merchantName, merchantCategory, amount, ...extra,
  });
  const wrongCvv = (card) => ({ ...card, secrets: { ...card.secrets, cvv: card.secrets.cvv === '000' ? '111' : '000' } });
  const alerts = async (token = admin) => (await call(token, 'GET', '/alerts')).data;

  // ================= F17 =================
  title('F17 – Anomaly detection & alerts');
  let r = await pay(std, 'AWS', 'CLOUD', 1000);
  check('a normal first charge raises no alert', r.data.status === 'APPROVED' && r.data.alerts.length === 0, r.data.alerts);
  await pay(std, 'AWS', 'CLOUD', 1000); await pay(std, 'GitHub', 'SAAS', 1000);
  r = await pay(std, 'Star Tech', 'ELECTRONICS', 3500);
  const unusual = r.data.alerts.find((a) => a.rule === 'UNUSUAL_AMOUNT');
  check('3.5× the usual charge → UNUSUAL_AMOUNT (medium)', unusual?.severity === 'MEDIUM' && /3\.5×/.test(unusual.message), r.data.alerts);
  check('4 approvals in 10 minutes → RAPID_SPENDING', r.data.alerts.some((a) => a.rule === 'RAPID_SPENDING'), r.data.alerts.map((a) => a.rule));
  r = await pay(std, 'Star Tech', 'ELECTRONICS', 12000);
  check('5× or more → UNUSUAL_AMOUNT is high', r.data.alerts.find((a) => a.rule === 'UNUSUAL_AMOUNT')?.severity === 'HIGH', r.data.alerts);
  const rapid = (await alerts()).filter((a) => a.rule === 'RAPID_SPENDING' && a.cardId === std.card.id);
  check('repeated rapid spending updates ONE open alert', rapid.length === 1 && rapid[0].occurrences === 2, rapid.map((a) => a.occurrences));

  for (let i = 1; i <= 2; i++) r = await pay(wrongCvv(guess), 'Daraz', 'ELECTRONICS', 500);
  check('2 wrong CVVs: no alert yet', r.data.alerts.length === 0, r.data.alerts);
  r = await pay(wrongCvv(guess), 'Daraz', 'ELECTRONICS', 500);
  check('3rd decline in 10 minutes → REPEATED_DECLINES (high)', r.data.alerts.some((a) => a.rule === 'REPEATED_DECLINES' && a.severity === 'HIGH'), r.data.alerts);
  r = await pay(wrongCvv(guess), 'Daraz', 'ELECTRONICS', 500);
  check('…card still active at 4', r.data.cardStatusAfter === 'ACTIVE', r.data.cardStatusAfter);
  r = await pay(wrongCvv(guess), 'Daraz', 'ELECTRONICS', 500);
  check('5th decline freezes the card automatically', r.data.cardStatusAfter === 'FROZEN' && /frozen automatically/.test(r.data.alerts[0]?.message), r.data);
  r = await pay(guess, 'Daraz', 'ELECTRONICS', 500);
  check('even the right CVV is now declined (card frozen)', r.data.declineCode === 'CARD_NOT_ACTIVE', r.data.declineCode);
  const rd = (await alerts()).filter((a) => a.rule === 'REPEATED_DECLINES' && a.cardId === guess.card.id);
  check('one alert, counted 4 times, marked "card frozen automatically"', rd.length === 1 && rd[0].occurrences === 4 && rd[0].autoFrozeCard, rd);
  const hist = (await call(admin, 'GET', `/cards/${guess.card.id}/status-history`)).data;
  check('the freeze is in the card status history (F7), by the system', hist.some((h) => h.toStatus === 'FROZEN' && h.actor === 'System' && /F17/.test(h.reason)), hist);

  r = await pay(ads, 'Meta Ads', 'ADVERTISING', 2000, { simulatedAt: '2026-12-10T20:30:00Z' }); // 02:30 in Dhaka
  check('approved at 02:30 company time → ODD_HOUR (low)', r.data.alerts.some((a) => a.rule === 'ODD_HOUR' && a.severity === 'LOW'), r.data.alerts);
  const ov = (await call(admin, 'POST', '/overrides', { cardId: ads.card.id, reason: 'Testing the override alert rule', maxAmount: 5000, validForHours: 1, confirmPassword: PW })).data;
  r = await pay(ads, 'Meta Ads', 'ADVERTISING', 3000, { overrideCode: ov.code });
  check('a used emergency override (F13) → OVERRIDE_USED (low)', r.data.alerts.some((a) => a.rule === 'OVERRIDE_USED'), r.data.alerts);

  let list = await alerts(emp.token);
  check('the employee sees only alerts on their own cards', list.length > 0 && list.every((a) => a.holderId === emp.id), list.length);
  check('…and cannot act on them', list.every((a) => !a.actions.acknowledge && !a.actions.resolve));
  list = await alerts(mgr.token);
  check("the manager sees their department's alerts, not Marketing's", list.every((a) => a.departmentId === eng.id) && list.length > 0);
  const rdId = rd[0].id;
  r = await call(emp.token, 'POST', `/alerts/${rdId}/resolve`, { outcome: 'LEGITIMATE', note: 'it was me' });
  check('the holder cannot resolve an alert about their own card (403)', r.status === 403, r.status);
  r = await call(other.token, 'POST', `/alerts/${rdId}/acknowledge`, {});
  check("another department's employee cannot even see it (404)", r.status === 404, r.status);
  r = await call(mgr.token, 'POST', `/alerts/${rdId}/acknowledge`, { note: 'Calling Emil' });
  check('the manager acknowledges', r.status === 200 && r.data.status === 'ACKNOWLEDGED', r.data);
  r = await call(mgr.token, 'POST', `/alerts/${rdId}/acknowledge`, {});
  check('acknowledging twice is refused (400)', r.status === 400, r.status);
  r = await call(mgr.token, 'POST', `/alerts/${rdId}/resolve`, { outcome: 'LEGITIMATE' });
  check('resolving needs a note (400)', r.status === 400, r.status);
  r = await call(mgr.token, 'POST', `/alerts/${rdId}/resolve`, { outcome: 'LEGITIMATE', note: 'Emil mistyped his CVV' });
  check('the manager resolves it as legitimate', r.status === 200 && r.data.status === 'RESOLVED' && r.data.cardFrozen === false, r.data);
  const unusualAlert = (await alerts()).find((a) => a.rule === 'UNUSUAL_AMOUNT' && a.severity === 'HIGH');
  r = await call(fin.token, 'POST', `/alerts/${unusualAlert.id}/resolve`, { outcome: 'FRAUD', note: 'Emil did not buy this laptop' });
  check('finance resolves as FRAUD → the card is frozen', r.data.cardFrozen === true && (await call(admin, 'GET', `/cards/${std.card.id}`)).data.status === 'FROZEN', r.data);
  r = await call(fin.token, 'POST', `/alerts/${unusualAlert.id}/resolve`, { outcome: 'FRAUD', note: 'again' });
  check('resolving twice is refused (400)', r.status === 400, r.status);
  await call(admin, 'POST', `/cards/${std.card.id}/unfreeze`, { reason: 'test continues' });
  r = await call(mgr.token, 'GET', '/alerts/summary');
  check('summary counts the open alerts in scope', typeof r.data.open === 'number' && r.data.open === (await alerts(mgr.token)).filter((a) => a.status !== 'RESOLVED').length, r.data);
  const auditActions = (await db.query(`SELECT action FROM audit_logs WHERE tenant_id = $1`, [tenantId])).rows.map((x) => x.action);
  check('detections, the auto-freeze and the decisions are audited', ['ANOMALY_DETECTED', 'CARD_AUTO_FROZEN', 'ALERT_ACKNOWLEDGED', 'ALERT_RESOLVED'].every((a) => auditActions.includes(a)));

  // ================= F18 =================
  title('F18 – Spend analytics dashboard');
  r = await call(emp.token, 'GET', '/analytics');
  check('employees cannot open analytics (403)', r.status === 403, r.status);
  r = await call(admin, 'GET', '/analytics');
  const a = r.data;
  const dbTotal = Number((await db.query(`SELECT COALESCE(SUM(amount), 0) AS s FROM card_transactions WHERE tenant_id = $1 AND status = 'APPROVED'`, [tenantId])).rows[0].s);
  const dbDeclined = Number((await db.query(`SELECT COUNT(*) AS n FROM card_transactions WHERE tenant_id = $1 AND status = 'DECLINED'`, [tenantId])).rows[0].n);
  check('total spent matches the database', Math.abs(a.totals.approvedAmount - dbTotal) < 0.01, { api: a.totals.approvedAmount, dbTotal });
  check('declined count matches the database', a.totals.declinedCount === dbDeclined, { api: a.totals.declinedCount, dbDeclined });
  check('the default range is this month so far, one point per day', a.range.from.endsWith('-01') && a.daily.length === a.range.days, a.range);
  check('daily points add up to the total', Math.abs(a.daily.reduce((s, d) => s + d.approved, 0) - a.totals.approvedAmount) < 0.01);
  check('categories add up to the total', Math.abs(a.byCategory.reduce((s, c) => s + c.amount, 0) - a.totals.approvedAmount) < 0.01, a.byCategory);
  check('departments add up to the total', Math.abs(a.byDepartment.reduce((s, d) => s + d.amount, 0) - a.totals.approvedAmount) < 0.01, a.byDepartment);
  check('decline reasons include the wrong CVVs', a.declineReasons.find((d) => d.code === 'INVALID_CARD_DETAILS')?.count === 5, a.declineReasons);
  check('the top spender is Emil', a.topSpenders[0]?.name === 'Emil', a.topSpenders);
  check('decline rate = declined / all attempts', Math.abs(a.totals.declineRate - Math.round(1000 * dbDeclined / (dbDeclined + a.totals.approvedCount)) / 10) < 0.05, a.totals);
  r = await call(mgr.token, 'GET', '/analytics');
  check("a manager sees only their department", r.status === 200 && r.data.byDepartment.length === 1 && r.data.byDepartment[0].departmentId === eng.id, r.data.byDepartment);
  r = await call(mgr.token, 'GET', `/analytics?departmentId=${mkt.id}`);
  check("a manager cannot ask for another department (403)", r.status === 403, r.status);
  r = await call(admin, 'GET', `/analytics?departmentId=${mkt.id}`);
  check('finance can filter one department', r.data.byDepartment.length === 1 && r.data.topSpenders.every((s) => s.name === 'Olga'), r.data.byDepartment);
  r = await call(admin, 'GET', '/analytics?from=2026-12-10&to=2026-12-01');
  check('"from" after "to" is refused (400)', r.status === 400, r.status);
  r = await call(admin, 'GET', '/analytics?from=2024-01-01&to=2026-12-31');
  check('more than 366 days is refused (400)', r.status === 400, r.status);
  r = await call(admin, 'GET', '/analytics?from=2026-13-01');
  check('an impossible date is refused (400)', r.status === 400, r.status);

  // ================= F19 =================
  title('F19 – Accounting export & period close');
  r = await call(mgr.token, 'GET', '/accounting/periods');
  check('managers cannot use accounting (403)', r.status === 403, r.status);
  r = await call(admin, 'GET', '/accounting/periods');
  const months = r.data;
  check('six months are listed, newest first, current month first', months.length === 6 && months[0].current, months.map((m) => m.period));
  const current = months[0].period, last = months[1].period;
  r = await call(admin, 'GET', `/accounting/periods/${current}`);
  check('the current month cannot be closed', r.data.canClose === false && r.data.issues.blocking.some((b) => /not ended/.test(b)), r.data.issues);
  check('the journal balances (debits = credits)', r.data.summary.balanced && r.data.summary.debits === r.data.summary.credits, r.data.summary);
  check('deposit, 2 allocations and the card charges are journal entries', r.data.summary.entries === 3 + r.data.summary.cardCharges && r.data.summary.cardSpend === dbTotal, r.data.summary);

  // A charge whose receipt needs review, then move ALL of this company's money movements into last month.
  const gh = await pay(std, 'GitHub', 'SAAS', 2000);
  const rec = await call(emp.token, 'POST', '/receipts', { transactionId: gh.data.transactionId, fileName: 'github-2450.png', mimeType: 'image/png', dataBase64: fixture('github-2450.png') });
  check('a receipt with the wrong amount waits for review (F14/F15)', rec.data.status === 'NEEDS_REVIEW', rec.data.status);
  const shift = `(SELECT MAX(created_at) FROM card_transactions WHERE tenant_id = $1) - ((date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka') - interval '2 days') AT TIME ZONE 'Asia/Dhaka')`;
  await db.query(`UPDATE ledger_entries SET created_at = created_at - (${shift}) WHERE tenant_id = $1`, [tenantId]);
  await db.query(`UPDATE card_transactions SET created_at = created_at - (${shift}) WHERE tenant_id = $1`, [tenantId]);

  r = await call(admin, 'GET', `/accounting/periods/${last}`);
  const pv = r.data;
  check('last month now holds the activity', pv.summary.cardCharges > 0 && pv.summary.deposits === 300000 && pv.summary.allocations === 200000, pv.summary);
  check('the receipt in review blocks closing', pv.canClose === false && pv.issues.blocking.some((b) => /waiting for a manager/.test(b)), pv.issues);
  check('missing receipts and open alerts are warnings', pv.issues.warnings.some((w) => /no receipt/.test(w)) && pv.issues.warnings.some((w) => /alert/.test(w)), pv.issues.warnings);
  r = await call(admin, 'POST', `/accounting/periods/${last}/close`, { acknowledgeWarnings: true });
  check('closing with a blocking issue is refused (400)', r.status === 400, r.status);
  r = await call(mgr.token, 'POST', `/receipts/${rec.data.id}/approve`, { note: 'An extra seat this month' });
  check('the manager approves the receipt', r.data.status === 'APPROVED', r.data.status);
  r = await call(admin, 'POST', `/accounting/periods/${last}/close`, {});
  check('closing without confirming the warnings is refused (400)', r.status === 400 && JSON.stringify(r.data.message).includes('Confirm the warnings'), r.data.message);
  r = await call(emp.token, 'POST', `/accounting/periods/${last}/close`, { acknowledgeWarnings: true });
  check('an employee cannot close a month (403)', r.status === 403, r.status);
  r = await call(fin.token, 'POST', `/accounting/periods/${last}/close`, { acknowledgeWarnings: true, note: 'Month-end' });
  check('finance closes the month (with warnings confirmed)', r.status === 200 && r.data.status === 'CLOSED' && /^[0-9a-f]{64}$/.test(r.data.checksum), r.data);
  const checksum = r.data.checksum;
  r = await call(admin, 'POST', `/accounting/periods/${last}/close`, { acknowledgeWarnings: true });
  check('closing twice is refused (409)', r.status === 409, r.status);
  const missingTx = (await db.query(
    `SELECT t.id FROM card_transactions t WHERE t.tenant_id = $1 AND t.status = 'APPROVED' AND t.amount >= 1000 AND t.holder_id = $2
       AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.transaction_id = t.id) LIMIT 1`, [tenantId, emp.id])).rows[0].id;
  r = await call(emp.token, 'POST', '/receipts', { transactionId: missingTx, fileName: 'aws-5000.png', mimeType: 'image/png', dataBase64: fixture('aws-5000.png') });
  check('a receipt for a charge in the closed month is refused (409)', r.status === 409 && /closed in accounting/.test(JSON.stringify(r.data.message)), r.data.message);
  r = await call(mgr.token, 'POST', `/receipts/${rec.data.id}/reject`, { note: 'changed my mind' });
  check('…and so is rejecting one (409)', r.status === 409, r.status);
  r = await call(admin, 'GET', `/accounting/periods/${last}/verify`);
  check('the checksum still matches', r.data.match === true && r.data.stored === checksum, r.data);
  const csv = r.data.csv.trim().split('\n');
  check('CSV header is right', csv[0] === 'entry_no,date,account,debit,credit,kind,department,card,holder,merchant,category,original_amount,original_currency,receipt,reference', csv[0]);
  const rows = csv.slice(1).map((l) => l.split(','));
  const sumCol = (i) => Math.round(rows.reduce((s, x) => s + (Number(x[i]) || 0), 0) * 100) / 100;
  check('CSV debits = CSV credits', sumCol(3) === sumCol(4) && sumCol(3) > 0, { d: sumCol(3), c: sumCol(4) });
  check('card charges are booked as expenses by category', csv.some((l) => l.includes('Expense: Electronics')) && csv.some((l) => l.includes('Expense: Software / SaaS')));
  check("a charge's receipt status is in the CSV", csv.some((l) => l.includes('GitHub') && l.includes('APPROVED')));
  r = await call(admin, 'GET', `/accounting/export?from=${last}-01&to=${last}-28`);
  check('any date range can be exported as CSV', r.status === 200 && r.type.startsWith('text/csv') && r.data.startsWith('entry_no,'), { s: r.status, t: r.type });
  r = await call(admin, 'GET', '/accounting/periods/2026-13');
  check('a malformed month is refused (400)', r.status === 400, r.status);
  r = await call(fin.token, 'POST', `/accounting/periods/${last}/reopen`, { reason: 'Auditor asked for a correction' });
  check('only the Finance Admin can re-open (403)', r.status === 403, r.status);
  r = await call(admin, 'POST', `/accounting/periods/${last}/reopen`, { reason: 'x' });
  check('re-opening needs a reason (400)', r.status === 400, r.status);
  r = await call(admin, 'POST', `/accounting/periods/${last}/reopen`, { reason: 'Auditor asked for a correction' });
  check('the Finance Admin re-opens the month', r.status === 200 && r.data.status === 'REOPENED', r.data);
  r = await call(emp.token, 'POST', '/receipts', { transactionId: missingTx, fileName: 'aws-5000.png', mimeType: 'image/png', dataBase64: fixture('aws-5000.png') });
  check('after re-opening, receipts can be uploaded again', r.status === 201, r.data.message ?? r.status);
  const listed = (await call(admin, 'GET', '/accounting/periods')).data.find((m) => m.period === last);
  check('the list shows who re-opened it and why', listed.status === 'REOPENED' && listed.reopenReason === 'Auditor asked for a correction', listed);

  // ================= F20 =================
  title('F20 – Tamper-evident audit trail');
  r = await call(mgr.token, 'GET', '/audit');
  check('managers cannot open the audit trail (403)', r.status === 403, r.status);
  r = await call(fin.token, 'GET', '/audit/verify');
  check('the chain of this company is intact', r.data.intact === true && r.data.entries > 20 && r.data.problemCount === 0, r.data);
  const entries = r.data.entries;
  r = await call(admin, 'GET', '/audit?action=PERIOD');
  check('filter by action finds the close and the re-open', r.data.items.some((e) => e.action === 'PERIOD_CLOSED') && r.data.items.some((e) => e.action === 'PERIOD_REOPENED'), r.data.items.map((e) => e.action));
  r = await call(admin, 'GET', '/audit?pageSize=10&page=2');
  check('paging works (newest first)', r.data.items.length === 10 && r.data.page === 2 && Number(r.data.items[0].seq) > Number(r.data.items[9].seq), r.data.items.map((e) => e.seq));
  check('every entry carries the previous hash and its own hash', r.data.items.every((e) => /^[0-9a-f]{64}$/.test(e.hash) && /^[0-9a-f]{64}$/.test(e.prevHash)));
  r = await call(fin.token, 'POST', '/audit/checkpoints', { note: 'x' });
  check('only the Finance Admin saves checkpoints (403)', r.status === 403, r.status);
  r = await call(admin, 'POST', '/audit/checkpoints', { note: 'Before the auditors arrive' });
  check('the Finance Admin saves a checkpoint', r.status === 201 && /^[0-9a-f]{64}$/.test(r.data.hash), r.data);

  let blocked = false;
  try { await db.query(`UPDATE audit_logs SET action = 'NOTHING' WHERE tenant_id = $1`, [tenantId]); } catch (e) { blocked = /append-only/.test(e.message); }
  check('the database refuses UPDATE on the audit log', blocked);
  blocked = false;
  try { await db.query(`DELETE FROM audit_logs WHERE tenant_id = $1`, [tenantId]); } catch (e) { blocked = /append-only/.test(e.message); }
  check('…and DELETE', blocked);

  // Someone with full database rights switches the trigger off and edits one entry.
  const target = (await db.query(`SELECT seq::text AS seq, details FROM audit_logs WHERE tenant_id = $1 AND action = 'CHARGE_APPROVED' ORDER BY seq LIMIT 1`, [tenantId])).rows[0];
  const sudo = async (sql, params) => { await db.query('BEGIN'); await db.query('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_change'); await db.query(sql, params); await db.query('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_no_change'); await db.query('COMMIT'); };
  await sudo(`UPDATE audit_logs SET details = jsonb_set(details, '{amount}', '1') WHERE seq = $1`, [target.seq]);
  r = await call(admin, 'GET', '/audit/verify');
  check('an edited entry is found: HASH_MISMATCH at that entry', r.data.intact === false && r.data.problems.length === 1 && r.data.problems[0].seq === target.seq && r.data.problems[0].problem === 'HASH_MISMATCH', r.data.problems);
  const acme = await login('admin@acme.test', 'Password@123').catch(() => null);
  if (acme) {
    const other = await call(acme, 'GET', '/audit/verify');
    check("another company's chain is not affected", other.data.intact === true, other.data.problems);
  }
  await sudo(`UPDATE audit_logs SET details = $2::jsonb WHERE seq = $1`, [target.seq, JSON.stringify(target.details)]);
  r = await call(admin, 'GET', '/audit/verify');
  check('putting the original back makes it intact again', r.data.intact === true, r.data.problems);

  // Deleting an entry from the middle breaks the link of the entry after it.
  const mid = (await db.query(`SELECT * FROM audit_logs WHERE tenant_id = $1 ORDER BY seq OFFSET 5 LIMIT 1`, [tenantId])).rows[0];
  const next = (await db.query(`SELECT seq::text AS seq FROM audit_logs WHERE tenant_id = $1 AND seq > $2 ORDER BY seq LIMIT 1`, [tenantId, mid.seq])).rows[0];
  await sudo(`DELETE FROM audit_logs WHERE seq = $1`, [mid.seq]);
  r = await call(admin, 'GET', '/audit/verify');
  check('a deleted entry is found: BROKEN_LINK at the next entry', r.data.intact === false && r.data.problems.some((p) => p.seq === next.seq && p.problem === 'BROKEN_LINK') && r.data.entries === entries, r.data); // +1 checkpoint entry, −1 deleted
  await db.query(`INSERT INTO audit_logs (seq, tenant_id, actor_id, action, entity_type, entity_id, details, prev_hash, hash, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [mid.seq, mid.tenant_id, mid.actor_id, mid.action, mid.entity_type, mid.entity_id, JSON.stringify(mid.details), mid.prev_hash, mid.hash, mid.created_at]);
  r = await call(admin, 'GET', '/audit/verify');
  check('restoring it makes the chain intact again', r.data.intact === true && r.data.checkpoints.every((c) => c.ok), r.data);

  // Re-writing the whole chain from one entry on (with correct new hashes) is caught by the checkpoint.
  const cp = r.data.checkpoints[0];
  const saved = (await db.query(`SELECT seq::text AS seq, hash FROM audit_logs WHERE seq = $1`, [cp.seq])).rows[0];
  await sudo(`UPDATE audit_logs SET hash = repeat('a', 64) WHERE seq = $1`, [cp.seq]);
  r = await call(admin, 'GET', '/audit/verify');
  check('a changed head hash no longer matches the checkpoint', r.data.intact === false && r.data.checkpoints.some((c) => c.seq === cp.seq && !c.ok), r.data.checkpoints);
  await sudo(`UPDATE audit_logs SET hash = $2 WHERE seq = $1`, [saved.seq, saved.hash]);
  r = await call(admin, 'GET', '/audit/verify');
  check('…and intact again once restored', r.data.intact === true, r.data.problems);
  r = await call(admin, 'GET', '/audit/export?action=PERIOD');
  check('the audit trail exports as CSV', r.status === 200 && r.type.startsWith('text/csv') && r.data.split('\n')[0] === 'seq,created_at,actor,action,entity_type,entity_id,details,prev_hash,hash' && r.data.includes('PERIOD_CLOSED'), r.data.slice?.(0, 120));

  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log('\nFailed:'); failures.forEach((f) => console.log('  - ' + f)); process.exit(1); }
}

main().catch(async (e) => { console.error(e); await db.end().catch(() => {}); process.exit(1); });
