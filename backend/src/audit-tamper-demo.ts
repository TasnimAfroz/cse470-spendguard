/**
 * F20 demo: shows that the audit trail is tamper-EVIDENT.
 *
 *   npm run audit:tamper     acts like a dishonest database admin: changes the amount in one audit entry
 *   npm run audit:untamper   puts the original back
 *
 * Step 1 tries a normal UPDATE: the append-only trigger refuses it.
 * Step 2 switches the trigger off (only the table owner can) and changes the entry anyway.
 * Then "Verify chain" on the Audit trail page (or GET /api/audit/verify) points to the exact entry that was changed.
 */
import 'dotenv/config';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';

const BACKUP = join(__dirname, '..', '.audit-tamper-backup.json');

(async () => {
  const db = new Client({
    host: process.env.DB_HOST ?? 'localhost', port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER ?? 'postgres', password: process.env.DB_PASSWORD ?? 'postgres', database: process.env.DB_NAME ?? 'virtual_card_db',
  });
  await db.connect();
  const undo = process.argv.includes('--undo');
  try {
    if (undo) {
      if (!existsSync(BACKUP)) { console.log('Nothing to undo.'); return; }
      const b = JSON.parse(readFileSync(BACKUP, 'utf8'));
      await db.query('BEGIN');
      await db.query('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_change');
      await db.query('UPDATE audit_logs SET details = $1::jsonb WHERE seq = $2', [JSON.stringify(b.details), b.seq]);
      await db.query('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_no_change');
      await db.query('COMMIT');
      unlinkSync(BACKUP);
      console.log(`Restored audit entry #${b.seq}. "Verify chain" is intact again.`);
      return;
    }
    const [row] = (await db.query(
      `SELECT a.seq::text AS seq, a.details, t.name AS company FROM audit_logs a JOIN tenants t ON t.id = a.tenant_id
        WHERE a.action = 'CHARGE_APPROVED' AND (a.details->>'amount') IS NOT NULL ORDER BY a.seq LIMIT 1`,
    )).rows;
    if (!row) { console.log('No approved charge in the audit log yet. Run npm run seed first.'); return; }

    console.log(`Target: audit entry #${row.seq} of "${row.company}" (CHARGE_APPROVED, amount ${row.details.amount}).\n`);
    console.log('1) A normal UPDATE, as any app user or script would try:');
    try {
      await db.query(`UPDATE audit_logs SET details = jsonb_set(details, '{amount}', '1') WHERE seq = $1`, [row.seq]);
      console.log('   (unexpected) the update went through');
    } catch (e) {
      console.log(`   refused by the database: ${(e as Error).message}\n`);
    }
    console.log('2) A dishonest admin switches the trigger off and changes the amount to 1.00 …');
    writeFileSync(BACKUP, JSON.stringify({ seq: row.seq, details: row.details }));
    await db.query('BEGIN');
    await db.query('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_change');
    await db.query(`UPDATE audit_logs SET details = jsonb_set(details, '{amount}', '1') WHERE seq = $1`, [row.seq]);
    await db.query('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_no_change');
    await db.query('COMMIT');
    console.log('   done; the trigger is back on, so nothing looks unusual.\n');
    console.log(`Now open "Audit trail" and press "Verify chain": entry #${row.seq} is reported as changed.`);
    console.log('Afterwards run  npm run audit:untamper  to put the original back.');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    console.error(e);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
})();
