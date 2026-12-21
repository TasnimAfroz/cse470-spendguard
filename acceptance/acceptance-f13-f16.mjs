/**
 * Acceptance tests for F13–F16, plus a regression pass over F1–F12 (F17–F20 are in acceptance-f17-f20.mjs).
 *
 *   1. Start the API:   cd backend && npm run start:dev
 *   2. Run:             node acceptance/acceptance-f13-f16.mjs
 *
 * The script registers its OWN new company each run, so it does not depend on the seed and can be run
 * any number of times. It talks to the API like the React app does. A few checks need time to pass
 * (an overdue receipt, an unused subscription): for those it moves a date back directly in the
 * database, using the settings in backend/.env.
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
  title('Setup (F1–F6)');
  const reg = await call(null, 'POST', '/companies/register', { companyName: `Acceptance Co ${run}`, adminName: 'Ada Admin', adminEmail: `admin.${run}@acc.test`, adminPassword: PW });
  check('company registered', reg.status === 201, reg.data);
  const admin = reg.data.accessToken;
  const dept = async (name, code) => (await call(admin, 'POST', '/departments', { name, code })).data;
  const eng = await dept('Engineering', `E${run.slice(-4)}`.toUpperCase());
  const mkt = await dept('Marketing', `M${run.slice(-4)}`.toUpperCase());
  const person = async (name, role, departmentId) => {
    const email = `${name.toLowerCase()}.${run}@acc.test`;
    const r = await call(admin, 'POST', '/users', { name, email, role, departmentId });
    return { id: r.data.user.id, email, password: r.data.tempPassword, token: await login(email, r.data.tempPassword) };
  };
  const fin = await person('Fiona', 'FINANCE_MANAGER');
  const mgr = await person('Manu', 'DEPARTMENT_MANAGER');
  await call(admin, 'POST', `/departments/${eng.id}/manager`, { managerId: mgr.id });
  mgr.token = await login(mgr.email, mgr.password); // log in again so the token carries the department
  check('setup users can log in', Boolean(fin.token && mgr.token));
  const emp = await person('Emil', 'EMPLOYEE', eng.id);
  const other = await person('Olga', 'EMPLOYEE', mkt.id);
  await call(admin, 'POST', '/wallets/treasury/deposit', { amount: 500000, reference: `ACC-${run}` });
  await call(admin, 'POST', '/wallets/allocate', { departmentId: eng.id, amount: 200000 });
  await call(admin, 'POST', '/wallets/allocate', { departmentId: mkt.id, amount: 50000 });
  const issue = async (body) => { const r = await call(admin, 'POST', '/cards', body); check(`card "${body.nickname}" issued`, r.status === 201, r.data); return r.data; };
  const std = await issue({ type: 'STANDARD', holderId: emp.id, nickname: 'Dev tools', rules: { perTransactionLimit: 10000, dailyLimit: 50000, monthlyLimit: 100000, allowedCategories: ['SAAS', 'CLOUD'] } });
  const mktCard = await issue({ type: 'STANDARD', holderId: other.id, nickname: 'Ads', rules: { perTransactionLimit: 10000 } });
  const figma = await issue({ type: 'SUBSCRIPTION', holderId: emp.id, nickname: 'Figma sub', amount: 1500, merchantName: 'Figma' });
  const slack = await issue({ type: 'SUBSCRIPTION', holderId: emp.id, nickname: 'Slack sub', amount: 2400, merchantName: 'Slack' });
  const zoom = await issue({ type: 'SUBSCRIPTION', holderId: emp.id, nickname: 'Zoom sub', amount: 1800, merchantName: 'Zoom' });

  // F17 freezes a card after 5 declines within 10 minutes. These tests fire many declines on purpose,
  // so between sections they move a card's earlier declines 15 minutes back (as if time had passed).
  const coolDown = (card) => db.query(`UPDATE card_transactions SET created_at = created_at - interval '15 minutes' WHERE card_id = $1 AND status = 'DECLINED'`, [card.card.id]);

  const pay = (card, merchantName, merchantCategory, amount, extra = {}) => call(admin, 'POST', '/simulator/charge', {
    cardNumber: card.secrets.pan, expiryMonth: card.secrets.expiryMonth, expiryYear: card.secrets.expiryYear, cvv: card.secrets.cvv,
    merchantName, merchantCategory, amount, ...extra,
  });

  // ================= F8 chain =================
  title('F8 – chain now has 14 checks in the right order');
  const first = await pay(std, 'AWS', 'CLOUD', 5000);
  check('normal charge approved', first.data.status === 'APPROVED', first.data);
  check('chainLength is 14', first.data.chainLength === 14, first.data.chainLength);
  check('all 14 checks ran on an approval', first.data.checkTrace.length === 14, first.data.checkTrace.map((c) => c.check));
  const names = first.data.checkTrace.map((c) => c.check);
  const order = ['Card exists', 'Expiry date and CVV match', 'Card is active', 'Currency conversion', 'Emergency override code', 'Receipts up to date',
    'Allowed day and time', 'Merchant category allowed', 'Merchant allowed', 'Subscription price unchanged', 'Per-transaction limit',
    'Daily, monthly and lifetime limits', 'Department budget for the period', 'Department wallet balance'];
  check('check order matches the design', JSON.stringify(names) === JSON.stringify(order), names);
  check('no override used on a normal charge', first.data.overrideUsed === false && first.data.overriddenChecks.length === 0);

  // ================= F13 =================
  title('F13 – Emergency admin override');
  const ovBody = { cardId: std.card.id, reason: 'Laptop died before the client demo', maxAmount: 30000, merchantName: 'Star Tech', validForHours: 2 };
  let r = await call(fin.token, 'POST', '/overrides', { ...ovBody, confirmPassword: PW });
  check('Finance Manager cannot create an override (403)', r.status === 403, r.status);
  r = await call(emp.token, 'POST', '/overrides', { ...ovBody, confirmPassword: PW });
  check('Employee cannot create an override (403)', r.status === 403, r.status);
  r = await call(admin, 'POST', '/overrides', { ...ovBody, confirmPassword: 'wrong-password' });
  check('wrong password confirmation is refused (401)', r.status === 401, r.status);
  r = await call(admin, 'POST', '/overrides', { ...ovBody, reason: 'short', confirmPassword: PW });
  check('a reason under 10 characters is refused (400)', r.status === 400, r.status);
  r = await call(admin, 'POST', '/overrides', { ...ovBody, validForHours: 48, confirmPassword: PW });
  check('validity over 24 hours is refused (400)', r.status === 400, r.status);
  r = await call(admin, 'POST', '/overrides', { ...ovBody, confirmPassword: PW });
  check('Finance Admin creates an override (201)', r.status === 201, r.data);
  const code = r.data.code;
  const ovId = r.data.override?.id;
  check('a 6-digit code is returned once', /^\d{6}$/.test(code ?? ''), code);
  r = await call(admin, 'POST', '/overrides', { ...ovBody, confirmPassword: PW });
  check('a second active override for the same card is refused (409)', r.status === 409, r.status);
  const stored = (await db.query('SELECT code_hash FROM emergency_overrides WHERE id = $1', [ovId])).rows[0];
  check('only a hash of the code is stored', stored && stored.code_hash !== code && stored.code_hash.startsWith('$2'), stored);
  r = await call(admin, 'GET', '/overrides');
  check('list never returns the code or its hash', r.status === 200 && !JSON.stringify(r.data).includes(code) && !JSON.stringify(r.data).includes('codeHash'));

  r = await pay(std, 'Star Tech', 'ELECTRONICS', 25000);
  check('without the code: declined by the category rule', r.data.declineCode === 'CATEGORY_NOT_ALLOWED', r.data.declineCode);
  const wrong = code === '000000' ? '111111' : '000000';
  r = await pay(std, 'Star Tech', 'ELECTRONICS', 25000, { overrideCode: wrong });
  check('wrong code → OVERRIDE_CODE_INVALID', r.data.declineCode === 'OVERRIDE_CODE_INVALID', r.data);
  r = await call(admin, 'GET', '/overrides');
  check('the wrong attempt is counted', r.data.find((o) => o.id === ovId)?.failedAttempts === 1, r.data.find((o) => o.id === ovId));
  r = await pay(std, 'Daraz', 'ELECTRONICS', 25000, { overrideCode: code });
  check('code at another merchant → OVERRIDE_CODE_INVALID', r.data.declineCode === 'OVERRIDE_CODE_INVALID' && /only for Star Tech/.test(r.data.message), r.data.message);
  r = await pay(std, 'Star Tech', 'ELECTRONICS', 35000, { overrideCode: code });
  check('amount above the override maximum → OVERRIDE_CODE_INVALID', r.data.declineCode === 'OVERRIDE_CODE_INVALID', r.data.message);
  await coolDown(std);
  r = await call(admin, 'POST', '/simulator/charge', { cardNumber: std.secrets.pan, expiryMonth: std.secrets.expiryMonth, expiryYear: std.secrets.expiryYear, cvv: std.secrets.cvv === '999' ? '998' : '999', merchantName: 'Star Tech', merchantCategory: 'ELECTRONICS', amount: 25000, overrideCode: code });
  check('the override never skips the CVV check', r.data.declineCode === 'INVALID_CARD_DETAILS', r.data.declineCode);
  const walletBefore = (await call(admin, 'GET', '/wallets')).data.find((w) => w.departmentId === eng.id).balance;
  r = await pay(std, 'Star Tech', 'ELECTRONICS', 25000, { overrideCode: code });
  check('with the right code: APPROVED', r.data.status === 'APPROVED', r.data);
  check('overridden checks are listed', ['Merchant category allowed', 'Per-transaction limit'].every((n) => r.data.overriddenChecks.includes(n)), r.data.overriddenChecks);
  check('overridden checks are marked in the trace', r.data.checkTrace.filter((c) => c.overridden).length === r.data.overriddenChecks.length && r.data.overriddenChecks.length > 0);
  check('overrideUsed is true', r.data.overrideUsed === true);
  const overrideTxId = r.data.transactionId;
  const walletAfter = (await call(admin, 'GET', '/wallets')).data.find((w) => w.departmentId === eng.id).balance;
  check('the money still left the department wallet', Math.abs(walletBefore - walletAfter - 25000) < 0.01, { walletBefore, walletAfter });
  r = await pay(std, 'Star Tech', 'ELECTRONICS', 1000, { overrideCode: code });
  check('the code works only once', r.data.declineCode === 'OVERRIDE_CODE_INVALID', r.data);
  r = await call(admin, 'GET', '/overrides');
  const used = r.data.find((o) => o.id === ovId);
  check('override is USED and points to the charge', used?.status === 'USED' && used.usedTransactionId === overrideTxId, used);
  r = await call(admin, 'GET', `/transactions/${overrideTxId}`);
  check('F9 detail shows the override', r.data.override?.id === ovId, r.data.override);

  // wallet balance is never overridable
  r = await call(admin, 'POST', '/overrides', { cardId: mktCard.card.id, reason: 'Big emergency ad buy for launch day', maxAmount: 60000, validForHours: 1, confirmPassword: PW });
  const mktCode = r.data.code; const mktOv = r.data.override.id;
  r = await pay(mktCard, 'Meta Ads', 'ADVERTISING', 55000, { overrideCode: mktCode });
  check('the override never skips the wallet balance', r.data.declineCode === 'INSUFFICIENT_DEPARTMENT_FUNDS', r.data.declineCode);
  check('a declined charge does not use up the code', (await call(admin, 'GET', '/overrides')).data.find((o) => o.id === mktOv)?.status === 'ACTIVE');
  // frozen card
  await call(admin, 'POST', `/cards/${mktCard.card.id}/freeze`, { reason: 'test' });
  r = await pay(mktCard, 'Meta Ads', 'ADVERTISING', 100, { overrideCode: mktCode });
  check('the override never unfreezes a card', r.data.declineCode === 'CARD_NOT_ACTIVE', r.data.declineCode);
  await call(admin, 'POST', `/cards/${mktCard.card.id}/unfreeze`, { reason: 'test' });
  // scope
  r = await call(other.token, 'GET', '/overrides');
  check('an employee sees only overrides on their own cards', r.status === 200 && r.data.length === 1 && r.data[0].id === mktOv, r.data.map?.((o) => o.cardNickname));
  r = await call(fin.token, 'POST', `/overrides/${mktOv}/revoke`, {});
  check('Finance Manager cannot revoke (403)', r.status === 403, r.status);
  r = await call(admin, 'POST', `/overrides/${mktOv}/revoke`, { note: 'Bought through the agency instead' });
  check('Finance Admin revokes (200)', r.status === 200 && r.data.status === 'REVOKED', r.data);
  r = await pay(mktCard, 'Meta Ads', 'ADVERTISING', 100, { overrideCode: mktCode });
  check('a revoked code no longer works', r.data.declineCode === 'OVERRIDE_CODE_INVALID', r.data.declineCode);
  r = await call(admin, 'POST', `/overrides/${mktOv}/revoke`, {});
  check('revoking twice is refused (400)', r.status === 400, r.status);
  // five wrong codes lock it (on a separate card, so earlier declines do not count)
  const lockCard = (await call(admin, 'POST', '/cards', { type: 'STANDARD', holderId: other.id, nickname: 'Lockout test', rules: {} })).data;
  r = await call(admin, 'POST', '/overrides', { cardId: lockCard.card.id, reason: 'Second emergency, testing lockout', maxAmount: 1000, validForHours: 1, confirmPassword: PW });
  const lockOv = r.data.override.id; const lockCode = r.data.code;
  const bad = lockCode === '123456' ? '654321' : '123456';
  for (let i = 0; i < 5; i++) r = await pay(lockCard, 'Meta Ads', 'ADVERTISING', 100, { overrideCode: bad });
  check('the 5th wrong code says the override is revoked', /revoked/.test(r.data.message), r.data.message);
  check('after 5 wrong codes the override is REVOKED', (await call(admin, 'GET', '/overrides')).data.find((o) => o.id === lockOv)?.status === 'REVOKED');
  check('F17 also froze the card after 5 declines in 10 minutes', (await call(admin, 'GET', `/cards/${lockCard.card.id}`)).data.status === 'FROZEN');
  await call(admin, 'POST', `/cards/${lockCard.card.id}/unfreeze`, { reason: 'test' });
  await coolDown(lockCard);
  r = await pay(lockCard, 'Meta Ads', 'ADVERTISING', 100, { overrideCode: lockCode });
  check('even the right code fails after the lockout', r.data.declineCode === 'OVERRIDE_CODE_INVALID', r.data.declineCode);
  // expiry
  r = await call(admin, 'POST', '/overrides', { cardId: mktCard.card.id, reason: 'Testing the expiry of a code', maxAmount: 1000, validForHours: 1, confirmPassword: PW });
  await db.query(`UPDATE emergency_overrides SET expires_at = now() - interval '1 minute' WHERE id = $1`, [r.data.override.id]);
  const expCode = r.data.code;
  r = await pay(mktCard, 'Meta Ads', 'ADVERTISING', 100, { overrideCode: expCode });
  check('an expired code is declined', r.data.declineCode === 'OVERRIDE_CODE_INVALID' && /expired/.test(r.data.message), r.data.message);
  const audit = (await db.query(`SELECT action FROM audit_logs WHERE tenant_id = (SELECT tenant_id FROM users WHERE id = $1) AND action LIKE 'OVERRIDE_%'`, [emp.id])).rows.map((x) => x.action);
  check('creations and revocations are in the audit log', audit.filter((a) => a === 'OVERRIDE_CREATED').length === 4 && audit.includes('OVERRIDE_REVOKED'), audit);

  // ================= F14 =================
  title('F14 – Receipt submission & compliance');
  await coolDown(std); await coolDown(mktCard);
  r = await call(fin.token, 'PATCH', '/companies/me', { receiptRequiredAbove: 1000 });
  check('only the Finance Admin changes receipt settings (403)', r.status === 403, r.status);
  r = await call(admin, 'PATCH', '/companies/me', { receiptRequiredAbove: 1000, receiptDeadlineDays: 7 });
  check('Finance Admin sets threshold 1,000 and 7 days', r.status === 200 && r.data.receiptRequiredAbove === 1000 && r.data.receiptDeadlineDays === 7, r.data);
  r = await call(admin, 'PATCH', '/companies/me', { receiptDeadlineDays: 0 });
  check('a deadline of 0 days is refused (400)', r.status === 400, r.status);
  await pay(std, 'GitHub', 'SAAS', 2000);
  await pay(std, 'Notion', 'SAAS', 3000);
  await pay(std, 'Linear', 'SAAS', 500); // below the threshold
  r = await call(emp.token, 'GET', '/receipts');
  const mine = r.data.rows;
  const row = (m) => mine.find((x) => x.merchantName === m);
  check('the holder sees charges that need a receipt', ['AWS', 'GitHub', 'Notion', 'Star Tech'].every((m) => row(m)), mine.map((x) => x.merchantName));
  check('a charge below the threshold needs no receipt', !row('Linear'));
  check('state is MISSING and upload is allowed', row('AWS')?.state === 'MISSING' && row('AWS')?.actions.upload === true, row('AWS'));
  check('due date = charge + 7 days', Math.abs(new Date(row('AWS').dueAt) - new Date(row('AWS').chargedAt) - 7 * 86400000) < 1000);
  r = await call(other.token, 'GET', '/receipts');
  check("another department's employee does not see these charges", !r.data.rows.some((x) => x.holderId === emp.id));
  r = await call(mgr.token, 'GET', '/receipts');
  check('the department manager sees them', r.status === 200, r.status);

  const up = (token, transactionId, file, mimeType = 'image/png') => call(token, 'POST', '/receipts', { transactionId, fileName: file, mimeType, dataBase64: fixture(file) });
  r = await up(emp.token, row('AWS').transactionId, 'fake.png');
  check('a file that is not really a PNG is refused (400)', r.status === 400, msg(r));
  r = await call(emp.token, 'POST', '/receipts', { transactionId: row('AWS').transactionId, fileName: 'x.gif', mimeType: 'image/gif', dataBase64: fixture('aws-5000.png') });
  check('a GIF is refused (400)', r.status === 400, msg(r));
  r = await up(other.token, row('AWS').transactionId, 'aws-5000.png');
  check("someone else cannot upload for the holder's charge (404)", r.status === 404, r.status);
  r = await up(emp.token, row('Linear') ? row('Linear').transactionId : (await db.query(`SELECT id FROM card_transactions WHERE merchant_name='Linear' AND holder_id=$1`, [emp.id])).rows[0].id, 'aws-5000.png');
  check('a charge below the threshold refuses a receipt (400)', r.status === 400, msg(r));

  // ================= F15 =================
  title('F15 – OCR receipt matching');
  r = await up(emp.token, row('AWS').transactionId, 'aws-5000.png');
  check('matching receipt uploads (201)', r.status === 201, msg(r));
  const awsReceipt = r.data;
  check('OCR read the total 5,000.00', awsReceipt.ocrAmount === 5000, awsReceipt.ocrAmount);
  check('amount 50 + merchant 30 → AUTO_MATCHED', awsReceipt.status === 'AUTO_MATCHED' && awsReceipt.matchScore >= 80, { s: awsReceipt.status, score: awsReceipt.matchScore });
  check('score breakdown is returned', awsReceipt.scoreBreakdown?.amount.score === 50 && awsReceipt.scoreBreakdown?.merchant.score === 30, awsReceipt.scoreBreakdown);
  check('OCR text is stored', /Amazon Web Services/i.test(awsReceipt.ocrText), awsReceipt.ocrText);
  r = await up(emp.token, row('AWS').transactionId, 'aws-5000.png');
  check('a second receipt for the same charge is refused (409)', r.status === 409, r.status);
  r = await up(emp.token, row('Notion').transactionId, 'aws-5000.png');
  check('the same image for another charge is refused (409)', r.status === 409 && /already the receipt/.test(msg(r)), msg(r));
  r = await up(emp.token, row('GitHub').transactionId, 'github-2450.png');
  check('wrong amount (2,450 vs 2,000) → NEEDS_REVIEW', r.data.status === 'NEEDS_REVIEW' && r.data.scoreBreakdown.amount.score === 0, { s: r.data.status, b: r.data.scoreBreakdown?.amount });
  const ghReceipt = r.data;
  await call(admin, 'PUT', '/fx-rates/USD', { rateToBase: 120, markupPercent: 2 });
  r = await pay(std, 'GitHub', 'SAAS', 20, { currency: 'USD' });
  check('USD charge approved (F10)', r.data.status === 'APPROVED', r.data);
  r = await up(emp.token, r.data.transactionId, 'github-usd-20.png');
  check('a USD receipt matches the original USD amount → AUTO_MATCHED', r.data.status === 'AUTO_MATCHED', { s: r.data.status, b: r.data.scoreBreakdown?.amount });

  title('F14 – review by a person');
  r = await call(emp.token, 'POST', `/receipts/${ghReceipt.id}/approve`, {});
  check('the holder cannot approve their own receipt (403)', r.status === 403, r.status);
  r = await call(other.token, 'GET', `/receipts/${ghReceipt.id}`);
  check('another employee cannot open the receipt (404)', r.status === 404, r.status);
  r = await call(other.token, 'GET', `/receipts/${ghReceipt.id}/file`);
  check('another employee cannot download the image (404)', r.status === 404, r.status);
  r = await call(mgr.token, 'GET', `/receipts/${ghReceipt.id}/file`);
  check('the manager downloads the image (image/png)', r.status === 200 && r.type.startsWith('image/png') && r.data.length > 1000, { s: r.status, t: r.type });
  r = await call(mgr.token, 'GET', `/receipts/${ghReceipt.id}`);
  check('the manager may approve or reject', r.data.actions?.approve === true && r.data.actions?.reject === true, r.data.actions);
  r = await call(mgr.token, 'POST', `/receipts/${ghReceipt.id}/reject`, {});
  check('rejecting needs a reason (400)', r.status === 400, r.status);
  r = await call(mgr.token, 'POST', `/receipts/${ghReceipt.id}/approve`, { note: 'Includes a seat added mid-month' });
  check('the manager approves → APPROVED', r.status === 200 && r.data.status === 'APPROVED', r.data.status);
  r = await call(mgr.token, 'POST', `/receipts/${ghReceipt.id}/approve`, {});
  check('approving twice is refused (400)', r.status === 400, r.status);
  r = await call(mgr.token, 'POST', `/receipts/${awsReceipt.id}/reject`, { note: 'Spot check: wrong account on the invoice' });
  check('an auto-matched receipt can be rejected in a spot check', r.data.status === 'REJECTED', r.data.status);
  r = await call(emp.token, 'GET', '/receipts');
  check('after rejection the charge needs a new upload', r.data.rows.find((x) => x.transactionId === awsReceipt.transactionId)?.state === 'REJECTED');

  title('F14 – overdue receipts block spending');
  const notionTx = row('Notion').transactionId;
  await db.query(`UPDATE card_transactions SET created_at = now() - interval '10 days' WHERE id = $1`, [notionTx]);
  r = await call(emp.token, 'GET', '/receipts?state=OVERDUE');
  check('the old charge is OVERDUE', r.data.rows.length === 1 && r.data.rows[0].transactionId === notionTx, r.data.rows.map((x) => x.merchantName));
  r = await pay(std, 'AWS', 'CLOUD', 100);
  check('the holder is declined with RECEIPTS_OVERDUE', r.data.declineCode === 'RECEIPTS_OVERDUE' && /Notion/.test(r.data.message), r.data);
  r = await pay(figma, 'Figma', 'SAAS', 1500);
  check('every card of the holder is blocked (subscription too)', r.data.declineCode === 'RECEIPTS_OVERDUE', r.data.declineCode);
  r = await pay(mktCard, 'Meta Ads', 'ADVERTISING', 100);
  check('other people are not affected', r.data.status === 'APPROVED', r.data.declineCode);
  r = await call(mgr.token, 'GET', '/receipts/compliance');
  const comp = r.data.find((c) => c.holderId === emp.id);
  check('compliance shows 1 overdue for the holder', comp?.overdue === 1, comp);
  r = await call(other.token, 'GET', '/receipts/compliance');
  check('an employee sees only their own compliance line', r.data.every((c) => c.holderId === other.id), r.data);
  r = await up(emp.token, notionTx, 'notion-3000-a.png');
  check('uploading the overdue receipt is accepted', r.data.status === 'AUTO_MATCHED', r.data.status);
  r = await pay(std, 'AWS', 'CLOUD', 100);
  check('…and the card works again immediately', r.data.status === 'APPROVED', r.data.declineCode);
  r = await call(admin, 'GET', `/transactions/${notionTx}`);
  check('F9 detail shows the receipt', r.data.receipt?.status === 'AUTO_MATCHED', r.data.receipt);

  // ================= F16 =================
  title('F16 – Subscription drift detection');
  r = await pay(figma, 'Figma', 'SAAS', 1500);
  check('agreed price → APPROVED', r.data.status === 'APPROVED' && r.data.priceDrift === null, r.data);
  check('trace says the price matches', /Matches the agreed price/.test(r.data.checkTrace.find((c) => c.check === 'Subscription price unchanged')?.detail));
  r = await pay(figma, 'Figma', 'SAAS', 1800);
  check('higher price → SUBSCRIPTION_PRICE_CHANGED', r.data.declineCode === 'SUBSCRIPTION_PRICE_CHANGED' && /\+20\.0%/.test(r.data.message), r.data.message);
  r = await pay(figma, 'Figma', 'SAAS', 1800);
  let ev = (await call(mgr.token, 'GET', '/subscriptions/drift')).data;
  const inc = ev.filter((e) => e.cardId === figma.card.id);
  check('repeated attempts update ONE open event', inc.length === 1 && inc[0].attempts === 2 && inc[0].kind === 'PRICE_INCREASE', inc);
  r = await pay(slack, 'Slack', 'SAAS', 2000);
  check('lower price → APPROVED but flagged', r.data.status === 'APPROVED' && r.data.priceDrift?.kind === 'PRICE_DECREASE', r.data);
  ev = (await call(mgr.token, 'GET', '/subscriptions/drift')).data;
  const dec = ev.find((e) => e.cardId === slack.card.id);
  check('a PRICE_DECREASE event is open', dec?.kind === 'PRICE_DECREASE' && dec.status === 'OPEN', dec);
  await db.query(`UPDATE virtual_cards SET created_at = now() - interval '60 days' WHERE id = $1`, [zoom.card.id]);
  r = await call(mgr.token, 'GET', '/subscriptions');
  const sub = (id) => r.data.find((s) => s.cardId === id);
  check('overview flags the price change', sub(figma.card.id)?.flags.includes('PRICE_CHANGED'), sub(figma.card.id));
  check('overview flags a subscription unused for 60 days', sub(zoom.card.id)?.flags.includes('UNUSED') && sub(zoom.card.id).idleDays >= 59, sub(zoom.card.id));
  check('overview shows agreed price and spending', sub(figma.card.id)?.agreedPrice === 1500 && sub(figma.card.id).spent === 1500, sub(figma.card.id));
  r = await call(other.token, 'GET', '/subscriptions');
  check("an employee does not see other people's subscriptions", r.data.length === 0, r.data.length);
  r = await call(emp.token, 'POST', `/subscriptions/drift/${inc[0].id}/accept`, {});
  check('the holder cannot accept a price for their own card (403)', r.status === 403, r.status);
  r = await call(mgr.token, 'POST', `/subscriptions/drift/${inc[0].id}/accept`, { note: 'Figma raised prices' });
  check('the manager accepts the new price', r.status === 200 && r.data.status === 'ACCEPTED', r.data);
  const card = (await call(admin, 'GET', `/cards/${figma.card.id}`)).data;
  check('card limits moved to the new price', card.rules.perTransactionLimit === 1800 && card.rules.monthlyLimit === 1800, card.rules);
  const hist = (await call(admin, 'GET', `/cards/${figma.card.id}/rule-history`)).data;
  check('the change is in the card rule history (F6)', hist.some((h) => h.newRules.perTransactionLimit === 1800), hist.length);
  r = await call(mgr.token, 'POST', `/subscriptions/drift/${inc[0].id}/dismiss`, {});
  check('a decided event cannot be decided again (400)', r.status === 400, r.status);
  r = await pay(figma, 'Figma', 'SAAS', 1800);
  check('after accepting, 1,800 passes the price check', r.data.checkTrace.find((c) => c.check === 'Subscription price unchanged')?.passed === true, r.data.checkTrace.map((c) => [c.check, c.passed]));
  r = await call(mgr.token, 'POST', `/subscriptions/drift/${dec.id}/dismiss`, { note: 'Discount month' });
  check('the manager dismisses the decrease', r.data.status === 'DISMISSED', r.data);
  r = await call(admin, 'POST', '/overrides', { cardId: slack.card.id, reason: 'Slack upgrade needed for the incident room', maxAmount: 5000, validForHours: 1, confirmPassword: PW });
  r = await pay(slack, 'Slack', 'SAAS', 3000, { overrideCode: r.data.code });
  check('F13 can let a price increase through, and F16 still records it', r.data.status === 'APPROVED' && r.data.overriddenChecks.includes('Subscription price unchanged') && r.data.priceDrift?.kind === 'PRICE_INCREASE', r.data);

  // ================= regression F1–F12 =================
  title('Regression – F1 to F12 still work');
  await coolDown(std); await coolDown(mktCard);
  const acme = await login('admin@acme.test', 'Password@123').catch(() => null);
  if (acme) {
    r = await call(acme, 'GET', '/cards');
    check('F1 tenant isolation: the seeded company cannot see our cards', r.status === 200 && !r.data.some((c) => c.id === std.card.id));
    r = await call(acme, 'GET', '/overrides');
    check('F1 tenant isolation: …nor our overrides', !r.data.some((o) => o.cardId === std.card.id));
    r = await call(acme, 'GET', `/receipts/${awsReceipt.id}`);
    check('F1 tenant isolation: …nor our receipts (404)', r.status === 404, r.status);
  } else console.log('  (seeded company not found; run npm run seed to include the isolation checks)');
  r = await call(admin, 'POST', '/departments', { name: 'Engineering', code: eng.code });
  check('F2 duplicate department code refused', r.status === 409 || r.status === 400, r.status);
  r = await call(emp.token, 'POST', '/users', { name: 'x', email: `x.${run}@acc.test`, role: 'EMPLOYEE' });
  check('F3 employee cannot add people (403)', r.status === 403, r.status);
  r = await call(admin, 'POST', '/wallets/allocate', { departmentId: mkt.id, amount: 10_000_000 });
  check('F4 over-allocation refused', r.status === 400 || r.status === 409, r.status);
  r = await call(admin, 'POST', '/cards', { type: 'STANDARD', holderId: emp.id, nickname: 'bad', rules: { dailyLimit: 9000, monthlyLimit: 1000 } });
  check('F6 daily > monthly refused (400)', r.status === 400, r.status);
  r = await pay(std, 'AWS', 'CLOUD', 15000);
  check('F8 per-transaction limit still declines', r.data.declineCode === 'EXCEEDS_TRANSACTION_LIMIT', r.data.declineCode);
  r = await call(emp.token, 'GET', '/transactions?status=DECLINED&declineCode=RECEIPTS_OVERDUE');
  check('F9 search by the new decline code', r.status === 200 && r.data.items.length >= 1 && r.data.items.every((t) => t.declineCode === 'RECEIPTS_OVERDUE'), r.data);
  r = await pay(std, 'GitHub', 'SAAS', 5, { currency: 'JPY' });
  check('F10 unknown currency declined', r.data.declineCode === 'FX_RATE_UNAVAILABLE', r.data.declineCode);
  await call(admin, 'PUT', `/budgets/${mkt.id}`, { periodType: 'MONTHLY', capAmount: 1000, rolloverMode: 'RESET' });
  r = await pay(mktCard, 'Meta Ads', 'ADVERTISING', 1500);
  check('F11 department budget declines', r.data.declineCode === 'EXCEEDS_DEPARTMENT_BUDGET', r.data.declineCode);
  r = await call(emp.token, 'POST', '/limit-requests', { cardId: std.card.id, limitType: 'DAILY', requestedLimit: 60000, justification: 'Quarterly renewals this week', endsAt: new Date(Date.now() + 3 * 86400000).toISOString() });
  check('F12 employee asks for a higher limit', r.status === 201 && r.data.status === 'PENDING_MANAGER', r.data);
  const lr = r.data.id;
  r = await call(mgr.token, 'POST', `/limit-requests/${lr}/approve`, {});
  check('F12 manager approves; above 50,000 it escalates to finance', r.status === 200 && r.data.status === 'PENDING_FINANCE', r.data.status);
  r = await call(fin.token, 'POST', `/limit-requests/${lr}/approve`, {});
  check('F12 finance approves → APPROVED', r.status === 200 && r.data.status === 'APPROVED', r.data.status);

  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log('\nFailed:'); failures.forEach((f) => console.log('  - ' + f)); process.exit(1); }
}

main().catch(async (e) => { console.error(e); await db.end().catch(() => {}); process.exit(1); });
