// Acceptance tests for F1–F8 (Sprint 2), updated for the final F1–F20 build.
// Run with the API running:  node acceptance/acceptance-f1-f8.mjs  (or node acceptance/run-all.mjs)
// Three expectations changed because later features extend F8 (see the comments marked 'Sprint 3/4').
// Creates two fresh companies each run (names get a random suffix), so it can be run many times.
const API = process.env.API ?? 'http://localhost:3000/api';
const sfx = Math.random().toString(36).slice(2, 7);
let passed = 0, failed = 0;

async function call(method, path, token, body) {
  const res = await fetch(API + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
function check(name, cond, extra) {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); }
}
const section = (t) => console.log(`\n${t}`);

// ---------- F1 ----------
section('F1 Company Onboarding & Tenant Isolation');
const regA = await call('POST', '/companies/register', null, { companyName: `Acme ${sfx}`, adminName: 'Ayesha Admin', adminEmail: `admin.${sfx}@acme.test`, adminPassword: 'Password123' });
check('register company A creates tenant + admin + token', regA.status === 201 && regA.data.accessToken && regA.data.user.role === 'FINANCE_ADMIN', regA.data);
const A = regA.data.accessToken;
const dupName = await call('POST', '/companies/register', null, { companyName: `Acme ${sfx}`, adminName: 'Xavier', adminEmail: `other.${sfx}@acme.test`, adminPassword: 'Password123' });
check('duplicate company name rejected (409)', dupName.status === 409, dupName);
const dupEmail = await call('POST', '/companies/register', null, { companyName: `Other ${sfx}`, adminName: 'Xavier', adminEmail: `admin.${sfx}@acme.test`, adminPassword: 'Password123' });
check('duplicate admin email rejected (409)', dupEmail.status === 409, dupEmail);
const wallets0 = await call('GET', '/wallets', A);
check('treasury wallet created with balance 0', wallets0.data.length === 1 && wallets0.data[0].type === 'TREASURY' && wallets0.data[0].balance === 0, wallets0.data);
const regB = await call('POST', '/companies/register', null, { companyName: `Beta ${sfx}`, adminName: 'Bob', adminEmail: `bob.${sfx}@beta.test`, adminPassword: 'Password123' });
const B = regB.data.accessToken;
const badReg = await call('POST', '/companies/register', null, { companyName: 'X', adminName: 'Y', adminEmail: 'not-an-email', adminPassword: '123' });
check('invalid registration rejected with validation messages (400)', badReg.status === 400, badReg.data);

// ---------- F2 ----------
section('F2 Department Management');
const eng = await call('POST', '/departments', A, { name: 'Engineering', code: 'eng' });
const mkt = await call('POST', '/departments', A, { name: 'Marketing', code: 'MKT' });
check('create departments', eng.status === 201 && mkt.status === 201 && eng.data.code === 'ENG', eng.data);
const dupCode = await call('POST', '/departments', A, { name: 'Eng 2', code: 'ENG' });
check('duplicate department code rejected (409)', dupCode.status === 409, dupCode.data);
const depts = await call('GET', '/departments', A);
check('department list shows wallet balance 0 and counts', depts.data.length === 2 && depts.data.every((d) => d.walletBalance === 0 && d.memberCount === 0), depts.data);

// ---------- F3 ----------
section('F3 Employee & Role Management');
const finMgr = await call('POST', '/users', A, { name: 'Farhan Finance', email: `fin.${sfx}@acme.test`, role: 'FINANCE_MANAGER' });
check('admin creates finance manager, gets one-time temp password', finMgr.status === 201 && finMgr.data.tempPassword?.length === 10, finMgr.data);
const mgrEng = await call('POST', '/users', A, { name: 'Mina Manager', email: `mina.${sfx}@acme.test`, role: 'DEPARTMENT_MANAGER' });
const staffAsMgr = await call('POST', '/users', A, { name: 'Sami Staff', email: `sami.${sfx}@acme.test`, role: 'EMPLOYEE', departmentId: eng.data.id });
const badAssign = await call('POST', `/departments/${eng.data.id}/manager`, A, { managerId: staffAsMgr.data.user.id });
check('assigning an EMPLOYEE as manager rejected (400)', badAssign.status === 400, badAssign.data);
const goodAssign = await call('POST', `/departments/${eng.data.id}/manager`, A, { managerId: mgrEng.data.user.id });
check('assign department manager', goodAssign.status === 201 && goodAssign.data.managerId === mgrEng.data.user.id, goodAssign.data);

const loginMgr = await call('POST', '/auth/login', null, { email: `mina.${sfx}@acme.test`, password: mgrEng.data.tempPassword });
check('manager logs in with temp password', loginMgr.status === 200, loginMgr.data);
const M = loginMgr.data.accessToken;
const mgrMakesFin = await call('POST', '/users', M, { name: 'Bad', email: `bad.${sfx}@acme.test`, role: 'FINANCE_MANAGER' });
check('department manager cannot create a FINANCE_MANAGER (403)', mgrMakesFin.status === 403, mgrMakesFin.data);
const mgrOtherDept = await call('POST', '/users', M, { name: 'Bad', email: `bad2.${sfx}@acme.test`, role: 'EMPLOYEE', departmentId: mkt.data.id });
check('department manager cannot add employees to another department (403)', mgrOtherDept.status === 403, mgrOtherDept.data);
const emp = await call('POST', '/users', M, { name: 'Rafi Developer', email: `rafi.${sfx}@acme.test`, role: 'EMPLOYEE', departmentId: eng.data.id });
check('department manager adds an employee to own department', emp.status === 201, emp.data);
const loginEmp = await call('POST', '/auth/login', null, { email: `rafi.${sfx}@acme.test`, password: emp.data.tempPassword });
const E = loginEmp.data.accessToken;
const empList = await call('GET', '/users', E);
check('employee cannot open the employee directory (403)', empList.status === 403, empList.data);
const mgrList = await call('GET', '/users', M);
check('manager sees only own department', mgrList.status === 200 && mgrList.data.every((u) => u.departmentId === eng.data.id), mgrList.data);
const selfDeact = await call('POST', `/users/${regA.data.user.id}/deactivate`, A);
check('admin cannot deactivate themself (400)', selfDeact.status === 400, selfDeact.data);
const pw = await call('POST', '/users/me/password', E, { currentPassword: emp.data.tempPassword, newPassword: 'NewPassword1' });
check('employee changes temporary password', pw.status === 201, pw.data);

// ---------- F4 ----------
section('F4 Treasury & Department Wallet Allocation');
const dep = await call('POST', '/wallets/treasury/deposit', A, { amount: 50000, reference: 'BANK-001' });
check('deposit 50,000 into treasury', dep.status === 201 && dep.data.balance === 50000, dep.data);
const over = await call('POST', '/wallets/allocate', A, { departmentId: eng.data.id, amount: 60000 });
check('allocating 60,000 when treasury has 50,000 rejected (400)', over.status === 400, over.data);
const alloc = await call('POST', '/wallets/allocate', A, { departmentId: eng.data.id, amount: 20000, note: 'Q4 tools budget' });
check('allocate 20,000 to Engineering: treasury 30,000, dept 20,000', alloc.data.treasury?.balance === 30000 && alloc.data.departmentWallet?.balance === 20000, alloc.data);
const ledger = await call('GET', `/wallets/${alloc.data.departmentWallet.id}/ledger`, A);
check('department ledger shows the CREDIT entry with balanceAfter', ledger.data.entries[0].direction === 'CREDIT' && ledger.data.entries[0].balanceAfter === 20000, ledger.data);
const mgrDeposit = await call('POST', '/wallets/treasury/deposit', M, { amount: 1, reference: 'X' });
check('department manager cannot deposit (403)', mgrDeposit.status === 403, mgrDeposit.data);
const reclaim = await call('POST', '/wallets/reclaim', A, { departmentId: eng.data.id, amount: 5000 });
check('reclaim 5,000 back to treasury', reclaim.data.treasury?.balance === 35000 && reclaim.data.departmentWallet?.balance === 15000, reclaim.data);
const negative = await call('POST', '/wallets/allocate', A, { departmentId: eng.data.id, amount: -5 });
check('negative amount rejected (400)', negative.status === 400, negative.data);

// Concurrency: 10 parallel allocations of 5,000 from a 35,000 treasury -> exactly 7 succeed
const par = await Promise.all(Array.from({ length: 10 }, () => call('POST', '/wallets/allocate', A, { departmentId: mkt.data.id, amount: 5000 })));
const ok = par.filter((r) => r.status === 201).length;
const wAfter = await call('GET', '/wallets', A);
const tr = wAfter.data.find((w) => w.type === 'TREASURY');
check(`10 concurrent allocations of 5,000 from 35,000: exactly 7 succeed, treasury ends at 0 (got ${ok}, ${tr.balance})`, ok === 7 && tr.balance === 0);
await call('POST', '/wallets/reclaim', A, { departmentId: mkt.data.id, amount: 35000 });

// ---------- F5 ----------
section('F5 Virtual Card Issuance (Factory)');
const luhn = (pan) => { let s = 0; for (let i = 0; i < pan.length; i++) { let d = +pan[pan.length - 1 - i]; if (i % 2) { d *= 2; if (d > 9) d -= 9; } s += d; } return s % 10 === 0; };
const std = await call('POST', '/cards', M, { type: 'STANDARD', holderId: emp.data.user.id, nickname: 'Dev tools', rules: { perTransactionLimit: 1000, dailyLimit: 2500, monthlyLimit: 5000, allowedCategories: ['SAAS', 'CLOUD'] } });
check('manager issues STANDARD card; returns PAN + CVV once', std.status === 201 && std.data.secrets.pan.length === 16 && std.data.secrets.cvv.length === 3, std.data);
check('card number passes Luhn check', luhn(std.data.secrets.pan));
check('list/get never expose the PAN or CVV hash', !('pan' in std.data.card) && !('cvvHash' in std.data.card));
const subNoMerchant = await call('POST', '/cards', A, { type: 'SUBSCRIPTION', holderId: emp.data.user.id, nickname: 'Figma', amount: 1500 });
check('SUBSCRIPTION card without merchant rejected (400)', subNoMerchant.status === 400, subNoMerchant.data);
const sub = await call('POST', '/cards', A, { type: 'SUBSCRIPTION', holderId: emp.data.user.id, nickname: 'Figma', amount: 1500, merchantName: 'Figma' });
check('SUBSCRIPTION card locked to merchant with monthly limit', sub.status === 201 && sub.data.card.rules.allowedMerchants[0] === 'Figma' && sub.data.card.rules.monthlyLimit === 1500, sub.data);
const single = await call('POST', '/cards', A, { type: 'SINGLE_USE', holderId: emp.data.user.id, nickname: 'Hotel booking', amount: 3000 });
check('SINGLE_USE card gets lifetime = per-transaction = 3,000', single.status === 201 && single.data.card.rules.lifetimeLimit === 3000, single.data);
const finEmp = await call('POST', '/users', A, { name: 'Mark Eter', email: `mark.${sfx}@acme.test`, role: 'EMPLOYEE', departmentId: mkt.data.id });
const crossDept = await call('POST', '/cards', M, { type: 'STANDARD', holderId: finEmp.data.user.id, nickname: 'Ads card' });
check('Engineering manager cannot issue a card to a Marketing employee (403)', crossDept.status === 403, crossDept.data);
const empIssue = await call('POST', '/cards', E, { type: 'STANDARD', holderId: emp.data.user.id, nickname: 'My card' });
check('employee cannot issue cards (403)', empIssue.status === 403, empIssue.data);
const otherTenant = await call('GET', `/cards/${std.data.card.id}`, B);
check('Company B gets 404 for Company A card (tenant isolation)', otherTenant.status === 404, otherTenant.data);
const empCards = await call('GET', '/cards', E);
check('employee sees own 3 cards', empCards.data.length === 3, empCards.data);

// ---------- F6 ----------
section('F6 Card Spending Rules');
const badOrder = await call('PATCH', `/cards/${std.data.card.id}/rules`, M, { dailyLimit: 5000, monthlyLimit: 3000 });
check('daily 5,000 > monthly 3,000 rejected (400)', badOrder.status === 400, badOrder.data);
const badHours = await call('PATCH', `/cards/${std.data.card.id}/rules`, M, { allowedHours: { start: 18, end: 9 } });
check('start hour after end hour rejected (400)', badHours.status === 400, badHours.data);
const noDays = await call('PATCH', `/cards/${std.data.card.id}/rules`, M, { allowedDays: [] });
check('no weekday selected rejected (400)', noDays.status === 400, noDays.data);
const subUnlock = await call('PATCH', `/cards/${sub.data.card.id}/rules`, A, { allowedMerchants: [] , perTransactionLimit: 1500, monthlyLimit: 1500 });
check('removing a subscription card merchant lock rejected (400)', subUnlock.status === 400, subUnlock.data);
const empRules = await call('PATCH', `/cards/${std.data.card.id}/rules`, E, { perTransactionLimit: 99999 });
check('employee cannot change rules (403)', empRules.status === 403, empRules.data);
const goodRules = await call('PATCH', `/cards/${std.data.card.id}/rules`, M, { perTransactionLimit: 1000, dailyLimit: 2500, monthlyLimit: 5000, allowedCategories: ['SAAS', 'CLOUD'], allowedDays: [1, 2, 3, 4, 5, 6, 7] });
check('valid rule update saved', goodRules.status === 200, goodRules.data);
const hist = await call('GET', `/cards/${std.data.card.id}/rule-history`, M);
check('rule history has 2 versions with editor name', hist.data.length === 2 && hist.data[0].changedBy === 'Mina Manager', hist.data);

// ---------- F8 ----------
section('F8 Real-Time Authorization Engine');
const s = std.data.secrets;
const base = { cardNumber: s.pan, expiryMonth: s.expiryMonth, expiryYear: s.expiryYear, cvv: s.cvv };
const pay = (extra, card = base, tok = A) => call('POST', '/simulator/charge', tok, { ...card, ...extra });

const ok1 = await pay({ merchantName: 'GitHub', merchantCategory: 'SAAS', amount: 800 });
check('valid SaaS charge of 800 APPROVED; wallet 15,000 -> 14,200', ok1.data.status === 'APPROVED' && ok1.data.walletBalanceAfter === 14200, ok1.data);
// Sprint 3/4: F10, F11, F13, F14 and F16 added five links to the chain (9 -> 14 checks).
check('check trace has 14 passing checks', ok1.data.checkTrace.length === 14 && ok1.data.checkTrace.every((c) => c.passed), ok1.data.checkTrace);
const tooBig = await pay({ merchantName: 'AWS', merchantCategory: 'CLOUD', amount: 2000 });
check('2,000 on a 1,000 per-transaction card DECLINED EXCEEDS_TRANSACTION_LIMIT', tooBig.data.declineCode === 'EXCEEDS_TRANSACTION_LIMIT', tooBig.data);
const travel = await pay({ merchantName: 'Biman Airlines', merchantCategory: 'TRAVEL', amount: 500 });
check('TRAVEL on SaaS/Cloud card DECLINED CATEGORY_NOT_ALLOWED', travel.data.declineCode === 'CATEGORY_NOT_ALLOWED', travel.data);
const badCvv = await pay({ merchantName: 'GitHub', merchantCategory: 'SAAS', amount: 10 }, { ...base, cvv: s.cvv === '000' ? '001' : '000' });
check('wrong CVV DECLINED INVALID_CARD_DETAILS', badCvv.data.declineCode === 'INVALID_CARD_DETAILS', badCvv.data);
const unknown = await pay({ merchantName: 'GitHub', merchantCategory: 'SAAS', amount: 10 }, { ...base, cardNumber: '4532015112830366' });
check('unknown card DECLINED CARD_NOT_FOUND', unknown.data.declineCode === 'CARD_NOT_FOUND', unknown.data);
const crossTenant = await pay({ merchantName: 'GitHub', merchantCategory: 'SAAS', amount: 10 }, base, B);
check('Company B cannot charge Company A card (CARD_NOT_FOUND)', crossTenant.data.declineCode === 'CARD_NOT_FOUND', crossTenant.data);
await pay({ merchantName: 'Vercel', merchantCategory: 'CLOUD', amount: 1000 });
const daily = await pay({ merchantName: 'Vercel', merchantCategory: 'CLOUD', amount: 900 });
check('third charge would pass daily 2,500 -> DECLINED EXCEEDS_DAILY_LIMIT', daily.data.declineCode === 'EXCEEDS_DAILY_LIMIT', daily.data);

const subS = sub.data.secrets;
const subBase = { cardNumber: subS.pan, expiryMonth: subS.expiryMonth, expiryYear: subS.expiryYear, cvv: subS.cvv };
const wrongVendor = await pay({ merchantName: 'Canva', merchantCategory: 'SAAS', amount: 1500 }, subBase);
check('subscription card at another vendor DECLINED MERCHANT_NOT_ALLOWED', wrongVendor.data.declineCode === 'MERCHANT_NOT_ALLOWED', wrongVendor.data);
const priceHike = await pay({ merchantName: 'figma', merchantCategory: 'SAAS', amount: 3000 }, subBase);
// Sprint 4: the F16 subscription-price check runs before the per-transaction limit, so it now names the real reason.
check('subscription price hike to 3,000 DECLINED SUBSCRIPTION_PRICE_CHANGED (F16)', priceHike.data.declineCode === 'SUBSCRIPTION_PRICE_CHANGED', priceHike.data);
const subOk = await pay({ merchantName: 'FIGMA', merchantCategory: 'SAAS', amount: 1500 }, subBase);
check('subscription charge 1,500 at Figma (case-insensitive) APPROVED', subOk.data.status === 'APPROVED', subOk.data);
const subTwice = await pay({ merchantName: 'Figma', merchantCategory: 'SAAS', amount: 1500 }, subBase);
check('second Figma charge same month DECLINED EXCEEDS_MONTHLY_LIMIT', subTwice.data.declineCode === 'EXCEEDS_MONTHLY_LIMIT', subTwice.data);

// time window: allow Mon-Fri 09-18 then test at a Sunday 03:00 Dhaka time
await call('PATCH', `/cards/${std.data.card.id}/rules`, M, { perTransactionLimit: 1000, dailyLimit: 2500, monthlyLimit: 5000, allowedCategories: ['SAAS', 'CLOUD'], allowedDays: [1, 2, 3, 4, 5], allowedHours: { start: 9, end: 18 } });
const night = await pay({ merchantName: 'GitHub', merchantCategory: 'SAAS', amount: 10, simulatedAt: '2026-11-15T21:00:00Z' });
check('Sunday 03:00 Dhaka DECLINED OUTSIDE_TIME_WINDOW', night.data.declineCode === 'OUTSIDE_TIME_WINDOW', night.data);

// single-use burns
const sgl = single.data.secrets;
const sglBase = { cardNumber: sgl.pan, expiryMonth: sgl.expiryMonth, expiryYear: sgl.expiryYear, cvv: sgl.cvv };
const hotel = await pay({ merchantName: 'Pan Pacific Sonargaon', merchantCategory: 'TRAVEL', amount: 2800 }, sglBase);
check('single-use card charge APPROVED and card BURNED', hotel.data.status === 'APPROVED' && hotel.data.cardStatusAfter === 'BURNED', hotel.data);
const hotel2 = await pay({ merchantName: 'Pan Pacific Sonargaon', merchantCategory: 'TRAVEL', amount: 100 }, sglBase);
check('second use of burned card DECLINED CARD_NOT_ACTIVE', hotel2.data.declineCode === 'CARD_NOT_ACTIVE', hotel2.data);

// insufficient funds + concurrency on the department wallet
const bigCard = await call('POST', '/cards', A, { type: 'STANDARD', holderId: finEmp.data.user.id, nickname: 'Ads', rules: { allowedCategories: ['ADVERTISING'] } });
await call('POST', '/wallets/allocate', A, { departmentId: mkt.data.id, amount: 1000 }).then(() => {});
const bc = bigCard.data.secrets;
const bcBase = { cardNumber: bc.pan, expiryMonth: bc.expiryMonth, expiryYear: bc.expiryYear, cvv: bc.cvv };
const wTreas = (await call('GET', '/wallets', A)).data;
const mktW = wTreas.find((w) => w.departmentId === mkt.data.id);
const noFunds = await pay({ merchantName: 'Meta Ads', merchantCategory: 'ADVERTISING', amount: mktW.balance + 1 }, bcBase);
check('charge above department balance DECLINED INSUFFICIENT_DEPARTMENT_FUNDS', noFunds.data.declineCode === 'INSUFFICIENT_DEPARTMENT_FUNDS', noFunds.data);
const half = mktW.balance * 0.6;
const two = await Promise.all([pay({ merchantName: 'Meta Ads', merchantCategory: 'ADVERTISING', amount: half }, bcBase), pay({ merchantName: 'Google Ads', merchantCategory: 'ADVERTISING', amount: half }, bcBase)]);
check('two simultaneous charges of 60% each: exactly one APPROVED', two.filter((r) => r.data.status === 'APPROVED').length === 1, two.map((r) => r.data.status));

// Sprint 4: the five declines above on this card within 10 minutes trigger F17, which freezes it automatically.
const autoFrozen = await call('GET', `/cards/${std.data.card.id}`, M);
check('5 declines in 10 minutes froze the card automatically (F17)', autoFrozen.data.status === 'FROZEN', autoFrozen.data);
const reUnf = await call('POST', `/cards/${std.data.card.id}/unfreeze`, M, {});
check('manager unfreezes the auto-frozen card', reUnf.status === 201 || reUnf.status === 200 ? reUnf.data.status === 'ACTIVE' : false, reUnf.data);

// ---------- F7 ----------
section('F7 Card Lifecycle (State pattern)');
const fr = await call('POST', `/cards/${std.data.card.id}/freeze`, E, { reason: 'Lost laptop' });
check('employee freezes own card', fr.status === 200 && fr.data.status === 'FROZEN', fr.data);
const frozenPay = await pay({ merchantName: 'GitHub', merchantCategory: 'SAAS', amount: 10, simulatedAt: '2026-11-18T06:00:00Z' });
check('charge on frozen card DECLINED CARD_NOT_ACTIVE', frozenPay.data.declineCode === 'CARD_NOT_ACTIVE', frozenPay.data);
const empUnfreeze = await call('POST', `/cards/${std.data.card.id}/unfreeze`, E, {});
check('employee cannot unfreeze own card (403)', empUnfreeze.status === 403, empUnfreeze.data);
const unf = await call('POST', `/cards/${std.data.card.id}/unfreeze`, M, {});
check('manager unfreezes card', unf.status === 200 && unf.data.status === 'ACTIVE', unf.data);
const term0 = await call('POST', `/cards/${std.data.card.id}/terminate`, M, {});
check('terminate without reason rejected (400)', term0.status === 400, term0.data);
const term = await call('POST', `/cards/${std.data.card.id}/terminate`, M, { reason: 'Project ended' });
check('manager terminates card with reason', term.data.status === 'TERMINATED', term.data);
const unTerm = await call('POST', `/cards/${std.data.card.id}/unfreeze`, M, {});
check('unfreezing a TERMINATED card rejected (400)', unTerm.status === 400, unTerm.data);
const sh = await call('GET', `/cards/${std.data.card.id}/status-history`, M);
// History now also holds the F17 auto-freeze and the manager's unfreeze before the employee's own freeze.
check('status history: ACTIVE, FROZEN (F17), ACTIVE, FROZEN, ACTIVE, TERMINATED', sh.data.length === 6 && sh.data.map((h) => h.toStatus).reverse().join(',') === 'ACTIVE,FROZEN,ACTIVE,FROZEN,ACTIVE,TERMINATED', sh.data);

// F3 deactivation freezes cards
section('F3 (continued) deactivation freezes cards');
const deact = await call('POST', `/users/${emp.data.user.id}/deactivate`, M);
check('deactivating employee freezes their live cards', deact.status === 201 && deact.data.frozenCards === 1, deact.data);
const loginDead = await call('POST', '/auth/login', null, { email: `rafi.${sfx}@acme.test`, password: 'NewPassword1' });
check('deactivated user cannot log in (401)', loginDead.status === 401, loginDead.data);
const oldToken = await call('GET', '/cards', E);
check('deactivated user\'s existing token stops working (401)', oldToken.status === 401, oldToken.data);

// F2 archive
section('F2 (continued) archive rules');
const arch = await call('POST', `/departments/${mkt.data.id}/archive`, A);
check('archiving department with money / live cards rejected (400)', arch.status === 400, arch.data);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
