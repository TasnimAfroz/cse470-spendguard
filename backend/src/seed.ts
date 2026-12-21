/**
 * Demo data for the presentation (F1–F20):  npm run seed
 * Uses the real services (same business rules as the API), not raw SQL inserts.
 * Writes all logins and card numbers/CVVs to seed-output.txt (git-ignored).
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import * as bcrypt from 'bcryptjs';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { AuthorizationService } from './authorization/authorization.service';
import { BudgetsService } from './budgets/budgets.service';
import { CardsService } from './cards/cards.service';
import { AuthUser } from './common/auth.decorators';
import { BudgetPeriodType, CardType, LimitType, MerchantCategory, Role, RolloverMode } from './common/enums';
import { DepartmentsService } from './departments/departments.service';
import { FxService } from './fx/fx.service';
import { LimitRequestsService } from './limit-requests/limit-requests.service';
import { OverridesService } from './overrides/overrides.service';
import { ReceiptsService } from './receipts/receipts.service';
import { AuditTrailService } from './audit/audit-trail.service';
import { TenantsService } from './tenants/tenants.service';
import { User } from './users/user.entity';
import { UsersService } from './users/users.service';
import { WalletsService } from './wallets/wallets.service';

const COMPANY = 'Acme Tech Ltd';
const PASSWORD = 'Password@123';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const ds = app.get(DataSource);
  const [exists] = await ds.query('SELECT 1 FROM tenants WHERE name = $1', [COMPANY]);
  if (exists) {
    console.log(`"${COMPANY}" already exists. To start fresh run:  npm run db:reset  then  npm run seed`);
    await app.close();
    return;
  }

  const tenants = app.get(TenantsService);
  const departments = app.get(DepartmentsService);
  const users = app.get(UsersService);
  const wallets = app.get(WalletsService);
  const cards = app.get(CardsService);
  const authz = app.get(AuthorizationService);
  const fx = app.get(FxService);
  const budgets = app.get(BudgetsService);
  const limitRequests = app.get(LimitRequestsService);
  const overrides = app.get(OverridesService);
  const receipts = app.get(ReceiptsService);

  // F1 – company + admin + treasury
  const reg = await tenants.register({ companyName: COMPANY, adminName: 'Ayesha Rahman', adminEmail: 'admin@acme.test', adminPassword: PASSWORD, baseCurrency: 'BDT', timezone: 'Asia/Dhaka' });
  const admin: AuthUser = { userId: reg.user.id, tenantId: reg.company.id, role: Role.FINANCE_ADMIN, departmentId: null, name: reg.user.name };

  // F2 – departments
  const eng = await departments.create(admin, { name: 'Engineering', code: 'ENG' });
  const mkt = await departments.create(admin, { name: 'Marketing', code: 'MKT' });
  const ops = await departments.create(admin, { name: 'Operations', code: 'OPS' });

  // F3 – people (password set to a known value for the demo)
  const mk = async (name: string, email: string, role: Role, departmentId?: string) => {
    const r = await users.create(admin, { name, email, role, departmentId });
    await ds.getRepository(User).update(r.user.id, { passwordHash: await bcrypt.hash(PASSWORD, 10), mustChangePassword: false });
    return r.user;
  };
  const finance = await mk('Farhan Ahmed', 'finance@acme.test', Role.FINANCE_MANAGER);
  const engMgr = await mk('Nusrat Jahan', 'eng.manager@acme.test', Role.DEPARTMENT_MANAGER);
  const mktMgr = await mk('Tanvir Hossain', 'mkt.manager@acme.test', Role.DEPARTMENT_MANAGER);
  await departments.assignManager(admin, eng.id, engMgr.id);
  await departments.assignManager(admin, mkt.id, mktMgr.id);
  const dev = await mk('Rafi Islam', 'dev@acme.test', Role.EMPLOYEE, eng.id);
  const designer = await mk('Sadia Karim', 'designer@acme.test', Role.EMPLOYEE, eng.id);
  const marketer = await mk('Imran Chowdhury', 'marketer@acme.test', Role.EMPLOYEE, mkt.id);
  const opsEmp = await mk('Lamia Sultana', 'ops@acme.test', Role.EMPLOYEE, ops.id);

  // F4 – money
  await wallets.deposit(admin, { amount: 500000, reference: 'BRAC-BANK-TT-2026-11' });
  await wallets.allocate(admin, { departmentId: eng.id, amount: 150000, note: 'November engineering budget' });
  await wallets.allocate(admin, { departmentId: mkt.id, amount: 100000, note: 'November campaign budget' });
  await wallets.allocate(admin, { departmentId: ops.id, amount: 50000, note: 'November operations budget' });

  // F5 + F6 – cards
  const c1 = await cards.issue(admin, {
    type: CardType.STANDARD, holderId: dev.id, nickname: 'Cloud & dev tools',
    rules: { perTransactionLimit: 20000, dailyLimit: 30000, monthlyLimit: 60000, allowedCategories: [MerchantCategory.SAAS, MerchantCategory.CLOUD] },
  });
  const c2 = await cards.issue(admin, { type: CardType.SUBSCRIPTION, holderId: designer.id, nickname: 'Figma subscription', amount: 1500, merchantName: 'Figma' });
  const c3 = await cards.issue(admin, {
    type: CardType.STANDARD, holderId: marketer.id, nickname: 'Social ads',
    rules: { perTransactionLimit: 10000, monthlyLimit: 30000, allowedCategories: [MerchantCategory.ADVERTISING], allowedMerchants: ['Meta Ads', 'Google Ads'], allowedDays: [1, 2, 3, 4, 5, 7], allowedHours: { start: 9, end: 20 } },
  });
  const c4 = await cards.issue(admin, { type: CardType.SINGLE_USE, holderId: dev.id, nickname: 'Conference hotel', amount: 12000 });

  // F8 – a few transactions so the screens are not empty
  const charge = (s: { pan: string; cvv: string; expiryMonth: number; expiryYear: number }, merchantName: string, merchantCategory: MerchantCategory, amount: number, simulatedAt?: string, currency?: string) =>
    authz.charge(admin, { cardNumber: s.pan, cvv: s.cvv, expiryMonth: s.expiryMonth, expiryYear: s.expiryYear, merchantName, merchantCategory, amount, simulatedAt, currency });
  await charge(c1.secrets, 'AWS', MerchantCategory.CLOUD, 12500);
  await charge(c1.secrets, 'GitHub', MerchantCategory.SAAS, 2100);
  await charge(c1.secrets, 'Daraz', MerchantCategory.ELECTRONICS, 45000); // declined: category
  await charge(c2.secrets, 'Figma', MerchantCategory.SAAS, 1500);
  await charge(c2.secrets, 'Figma', MerchantCategory.SAAS, 3000); // declined: price hike (F16 opens a price-change event)
  await charge(c3.secrets, 'Meta Ads', MerchantCategory.ADVERTISING, 8000, '2026-11-17T05:00:00Z');
  await charge(c3.secrets, 'Meta Ads', MerchantCategory.ADVERTISING, 4000, '2026-11-14T18:30:00Z'); // declined: Saturday night
  // F19: everything up to here is moved into LAST month at the end of the seed, so there is a finished month to close.
  const [{ cutoff }] = await ds.query('SELECT clock_timestamp() AS cutoff');

  // ---------- Sprint 3 ----------
  // F10 – exchange rates (GBP is deliberately stale to show the decline)
  await fx.set(admin, 'USD', { rateToBase: 122, markupPercent: 2.5 });
  await fx.set(admin, 'EUR', { rateToBase: 132.5, markupPercent: 2.5 });
  await fx.set(admin, 'GBP', { rateToBase: 154, markupPercent: 2.5, asOf: new Date(Date.now() - 3 * 86_400_000).toISOString(), validForHours: 24 });
  await charge(c1.secrets, 'GitHub', MerchantCategory.SAAS, 21, undefined, 'USD'); // USD 21 → BDT 2,626.05
  await charge(c1.secrets, 'Notion', MerchantCategory.SAAS, 10, undefined, 'GBP'); // declined: stale rate

  // F11 – department budgets
  await budgets.set(admin, mkt.id, { periodType: BudgetPeriodType.MONTHLY, capAmount: 40000, rolloverMode: RolloverMode.CARRY_OVER });
  await budgets.set(admin, eng.id, { periodType: BudgetPeriodType.QUARTERLY, capAmount: 120000, rolloverMode: RolloverMode.RESET });

  // F12 – limit increase requests in different states
  const asUser = (u: { id: string; name: string }, role: Role, departmentId: string | null): AuthUser => ({ userId: u.id, tenantId: admin.tenantId, role, departmentId, name: u.name });
  const devUser = asUser(dev, Role.EMPLOYEE, eng.id);
  const marketerUser = asUser(marketer, Role.EMPLOYEE, mkt.id);
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  await limitRequests.create(devUser, { cardId: c1.card.id, limitType: LimitType.DAILY, requestedLimit: 40000, justification: 'AWS reserved-instance renewal is due this week', endsAt: inDays(7) }); // waits for the ENG manager
  await limitRequests.create(marketerUser, { cardId: c3.card.id, limitType: LimitType.MONTHLY, requestedLimit: 80000, justification: 'Eid campaign: extra Meta and Google ads for two weeks', endsAt: inDays(14) }); // above 50,000 → escalates after the MKT manager

  // ---------- Sprint 3: F13–F16 ----------
  const designerUser = asUser(designer, Role.EMPLOYEE, eng.id);
  const opsUser = asUser(opsEmp, Role.EMPLOYEE, ops.id);

  // F16 – two more subscriptions: Slack charges less than agreed (flagged), Zoom has not been used for 60 days
  const c5 = await cards.issue(admin, { type: CardType.SUBSCRIPTION, holderId: opsEmp.id, nickname: 'Slack workspace', amount: 2400, merchantName: 'Slack' });
  await charge(c5.secrets, 'Slack', MerchantCategory.SAAS, 1950); // approved below the agreed price → PRICE_DECREASE event
  const c6 = await cards.issue(admin, { type: CardType.SUBSCRIPTION, holderId: designer.id, nickname: 'Zoom Pro', amount: 1800, merchantName: 'Zoom' });
  // Demo only: pretend the Zoom card was issued 60 days ago, so F16 flags it as unused.
  await ds.query(`UPDATE virtual_cards SET created_at = now() - interval '60 days' WHERE id = $1`, [c6.card.id]);

  // F14 + F15 – receipts, read by real OCR
  const asset = (f: string) => readFileSync(join(__dirname, '..', 'seed-assets', 'receipts', f)).toString('base64');
  const txOf = async (cardId: string, merchant: string, amount: number): Promise<string> =>
    (await ds.query(`SELECT id FROM card_transactions WHERE card_id = $1 AND merchant_name = $2 AND amount = $3 AND status = 'APPROVED' ORDER BY created_at LIMIT 1`, [cardId, merchant, amount]))[0].id;
  const txOfAny = async (cardId: string, merchant: string, amount: number): Promise<string> =>
    (await ds.query(`SELECT id FROM card_transactions WHERE card_id = $1 AND merchant_name = $2 AND amount = $3 ORDER BY created_at LIMIT 1`, [cardId, merchant, amount]))[0].id;
  const upload = async (u: AuthUser, txId: string, file: string) =>
    receipts.upload(u, { transactionId: txId, fileName: file, mimeType: 'image/png', dataBase64: asset(file) });
  await upload(devUser, await txOf(c1.card.id, 'AWS', 12500), 'aws-invoice.png'); // score 80+ → AUTO_MATCHED
  await upload(designerUser, await txOf(c2.card.id, 'Figma', 1500), 'figma-invoice.png'); // AUTO_MATCHED
  await upload(devUser, await txOf(c1.card.id, 'GitHub', 2100), 'github-invoice-wrong-amount.png'); // shows 2,500 → NEEDS_REVIEW
  // Demo only: the Meta Ads charge happened 10 days ago and has no receipt → OVERDUE, Imran's card is blocked (F14).
  await ds.query(`UPDATE card_transactions SET created_at = now() - interval '10 days' WHERE id = $1`, [await txOf(c3.card.id, 'Meta Ads', 8000)]);
  void opsUser;

  // F13 – an override that was already used: Google Ads on a Saturday night, despite Imran's overdue receipt
  const usedOverride = await overrides.create(admin, { cardId: c3.card.id, reason: 'Eid campaign launch cannot wait until Monday', maxAmount: 6000, merchantName: 'Google Ads', validForHours: 4, confirmPassword: PASSWORD });
  await authz.charge(admin, { cardNumber: c3.secrets.pan, cvv: c3.secrets.cvv, expiryMonth: c3.secrets.expiryMonth, expiryYear: c3.secrets.expiryYear, merchantName: 'Google Ads', merchantCategory: MerchantCategory.ADVERTISING, amount: 5000, simulatedAt: '2026-11-14T16:00:00Z', overrideCode: usedOverride.code });
  // F13 – an active override for the live demo (valid 24 hours from seeding)
  // ---------- Sprint 4: F17–F20 ----------
  // F17 – someone guesses the CVV of the Slack card 5 times: an alert, and the card is frozen automatically
  const wrongCvv = c5.secrets.cvv === '000' ? '111' : '000';
  for (let i = 0; i < 5; i++) await charge({ ...c5.secrets, cvv: wrongCvv }, 'Slack', MerchantCategory.SAAS, 2400);
  // F17 – a hotel paid at 02:30 at night (company time): a low-severity alert
  await charge(c4.secrets, 'Pan Pacific Sonargaon', MerchantCategory.TRAVEL, 11000, '2026-12-14T20:30:00Z');

  // F19 – move the first part of the demo (deposit, allocations, first charges) into last month
  const [{ shiftMs }] = await ds.query(
    `SELECT (EXTRACT(EPOCH FROM ($1::timestamptz - (((date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka') - interval '6 days') + interval '10 hours') AT TIME ZONE 'Asia/Dhaka'))) * 1000)::bigint AS "shiftMs"`,
    [cutoff],
  );
  const metaTx = await txOfAny(c3.card.id, 'Meta Ads', 8000);
  await ds.query(`UPDATE ledger_entries SET created_at = created_at - ($2 || ' milliseconds')::interval WHERE tenant_id = $1 AND created_at <= $3 AND transaction_id IS DISTINCT FROM $4`, [admin.tenantId, shiftMs, cutoff, metaTx]);
  await ds.query(`UPDATE card_transactions SET created_at = created_at - ($2 || ' milliseconds')::interval WHERE tenant_id = $1 AND created_at <= $3 AND id <> $4`, [admin.tenantId, shiftMs, cutoff, metaTx]);
  await ds.query(`UPDATE ledger_entries SET created_at = (SELECT created_at FROM card_transactions WHERE id = $1) WHERE transaction_id = $1`, [metaTx]);
  await ds.query(`UPDATE virtual_cards SET created_at = created_at - ($2 || ' milliseconds')::interval WHERE id = ANY($1)`, [[c1.card.id, c2.card.id, c3.card.id, c4.card.id], shiftMs]);

  const liveOverride = await overrides.create(admin, { cardId: c1.card.id, reason: 'Replacement laptop for the on-call engineer after a hardware failure', maxAmount: 50000, merchantName: 'Star Tech', validForHours: 24, confirmPassword: PASSWORD });

  // F20 – pin the head of the audit chain once the demo data exists
  await app.get(AuditTrailService).checkpoint(admin, 'After loading the demo data');

  const fmtCard = (label: string, holder: string, s: { pan: string; cvv: string; expiryMonth: number; expiryYear: number }) =>
    `${label.padEnd(22)} ${holder.padEnd(20)} ${s.pan}  ${String(s.expiryMonth).padStart(2, '0')}/${s.expiryYear}  CVV ${s.cvv}`;
  const out = [
    `Demo company: ${COMPANY}   (all passwords: ${PASSWORD})`,
    '',
    'LOGINS',
    '  admin@acme.test        Finance Admin',
    '  finance@acme.test      Finance Manager',
    '  eng.manager@acme.test  Department Manager – Engineering',
    '  mkt.manager@acme.test  Department Manager – Marketing',
    '  dev@acme.test          Employee – Engineering',
    '  designer@acme.test     Employee – Engineering',
    '  marketer@acme.test     Employee – Marketing',
    '  ops@acme.test          Employee – Operations',
    '',
    'SPRINT 3 DEMO DATA',
    '  F10  USD and EUR rates are fresh; GBP is stale (charges in GBP are declined)',
    '  F11  Marketing: monthly budget 40,000 (carry over) · Engineering: quarterly 120,000 (reset)',
    '  F12  Rafi asks for a daily limit of 40,000 (eng.manager decides)',
    '       Imran asks for a monthly limit of 80,000 (mkt.manager, then finance: above 50,000)',
    '',
    'F13–F16 DEMO DATA',
    `  F13  Active override on Rafi's "Cloud & dev tools" card: code ${liveOverride.code}`,
    '       (Star Tech, Electronics, up to 50,000; valid 24 hours from seeding)',
    '       One used override: Imran, Google Ads 5,000 on a Saturday night',
    '  F14  Imran (marketer@acme.test) has an OVERDUE receipt (Meta Ads 8,000), so his card is declined until he uploads it',
    '  F15  AWS and Figma receipts auto-matched; the GitHub receipt shows 2,500 instead of 2,100 → eng.manager reviews it',
    '       Sample images to upload live: backend/seed-assets/demo-uploads/',
    '  F16  Figma tried 3,000 (agreed 1,500): price change waiting for eng.manager',
    '       Slack charged 1,950 (agreed 2,400): flagged · Zoom Pro: unused for 60 days',
    '',
    'F17–F20 DEMO DATA',
    '  F17  Slack card: 5 wrong CVVs → HIGH alert, card frozen automatically · hotel paid at 02:30 → LOW alert',
    '       Live: pay Star Tech 45,000 with the override code → "unusual amount" HIGH alert',
    '  F18  Analytics: "This month" and "Last month" both have data',
    '  F19  Last month has the deposit, allocations and first charges. It cannot be closed until eng.manager',
    '       reviews the GitHub receipt (F14); then finance closes it and downloads the journal CSV',
    '  F20  Audit trail: "Verify chain" → intact. Run  npm run audit:tamper  and verify again; npm run audit:untamper to undo',
    '',
    'CARDS (CVV is shown only here and at issuance)',
    '  ' + fmtCard('Cloud & dev tools', 'Rafi Islam', c1.secrets),
    '  ' + fmtCard('Figma subscription', 'Sadia Karim', c2.secrets),
    '  ' + fmtCard('Social ads', 'Imran Chowdhury', c3.secrets),
    '  ' + fmtCard('Conference hotel', 'Rafi Islam', c4.secrets),
    '  ' + fmtCard('Slack workspace', 'Lamia Sultana', c5.secrets),
    '  ' + fmtCard('Zoom Pro', 'Sadia Karim', c6.secrets),
  ].join('\n');
  writeFileSync('seed-output.txt', out + '\n');
  console.log(out + '\n\nSaved to backend/seed-output.txt');
  void finance;
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
