import { BadRequestException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthUser } from '../common/auth.decorators';
import { AuditCheckpoint } from './audit-checkpoint.entity';
import { AuditQueryDto } from './audit-trail.dto';
import { AuditService, auditHash, GENESIS } from './audit.service';

type Problem = 'HASH_MISMATCH' | 'BROKEN_LINK';

/**
 * F20 – Tamper-Evident Audit Trail.
 * Three layers: (1) the database refuses UPDATE/DELETE/TRUNCATE on audit_logs (trigger),
 * (2) every entry's hash covers its content and the previous hash, so a change anywhere breaks the chain,
 * (3) checkpoints pin the head of the chain, so even a fully re-computed chain is caught.
 */
@Injectable()
export class AuditTrailService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuditTrailService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  /** Installs the append-only trigger every time the app starts (safe to repeat). */
  async onApplicationBootstrap() {
    await this.dataSource.query(`
      CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        RAISE EXCEPTION 'audit_logs is append-only (F20): % is not allowed', TG_OP;
      END $fn$;
      DROP TRIGGER IF EXISTS audit_logs_no_change ON audit_logs;
      CREATE TRIGGER audit_logs_no_change BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();
      DROP TRIGGER IF EXISTS audit_logs_no_truncate ON audit_logs;
      CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only();
    `).catch((e) => this.logger.error(`Could not install the append-only trigger: ${e.message}`));
  }

  // ================= viewer =================

  async list(user: AuthUser, q: AuditQueryDto) {
    for (const d of [q.from, q.to]) {
      const t = d ? new Date(`${d}T00:00:00Z`) : null;
      if (t && (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== d)) throw new BadRequestException(`${d} is not a real date`);
    }
    const params: unknown[] = [user.tenantId];
    const where = ['a.tenant_id = $1'];
    const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
    if (q.action) add(`a.action ILIKE ?`, `%${q.action}%`);
    if (q.entityType) add('a.entity_type = ?', q.entityType);
    if (q.actorId) add('a.actor_id = ?', q.actorId);
    if (q.from) add(`(a.created_at AT TIME ZONE tn.timezone)::date >= ?::date`, q.from);
    if (q.to) add(`(a.created_at AT TIME ZONE tn.timezone)::date <= ?::date`, q.to);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 50;
    const from = `FROM audit_logs a JOIN tenants tn ON tn.id = a.tenant_id LEFT JOIN users u ON u.id = a.actor_id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(`SELECT COUNT(*)::int AS total ${from}`, params);
    const items = await this.dataSource.query(
      `SELECT a.seq::text AS seq, a.action, a.entity_type AS "entityType", a.entity_id AS "entityId", a.details,
              a.actor_id AS "actorId", COALESCE(u.name, 'System') AS "actorName", a.prev_hash AS "prevHash", a.hash, a.created_at AS "createdAt"
         ${from} ORDER BY a.seq DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const facets = await this.dataSource.query(
      `SELECT array_agg(DISTINCT action ORDER BY action) AS actions, array_agg(DISTINCT entity_type ORDER BY entity_type) AS "entityTypes"
         FROM audit_logs WHERE tenant_id = $1`,
      [user.tenantId],
    );
    return { items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)), actions: facets[0].actions ?? [], entityTypes: facets[0].entityTypes ?? [] };
  }

  async exportCsv(user: AuthUser, q: AuditQueryDto) {
    const { items: all } = await this.list(user, { ...q, page: 1, pageSize: 1_000_000 }); // export everything that matches
    const cell = (v: unknown) => { const s = typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : JSON.stringify(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['seq', 'created_at', 'actor', 'action', 'entity_type', 'entity_id', 'details', 'prev_hash', 'hash'];
    const lines = (all as Record<string, unknown>[]).reverse().map((r) => [r.seq, r.createdAt, r.actorName, r.action, r.entityType, r.entityId ?? '', r.details, r.prevHash, r.hash].map(cell).join(','));
    return [head.join(','), ...lines].join('\n') + '\n';
  }

  // ================= verification =================

  /** Walks the whole chain of this company from the first entry and recomputes every hash. */
  async verify(user: AuthUser) {
    const started = Date.now();
    const rows: { seq: string; tenantId: string; actorId: string | null; action: string; entityType: string; entityId: string | null; details: unknown; prevHash: string; hash: string; createdAt: Date }[] =
      await this.dataSource.query(
        `SELECT seq::text AS seq, tenant_id AS "tenantId", actor_id AS "actorId", action, entity_type AS "entityType", entity_id AS "entityId",
                details, prev_hash AS "prevHash", hash, created_at AS "createdAt"
           FROM audit_logs a WHERE a.tenant_id = $1 ORDER BY a.seq`,
        [user.tenantId],
      );
    const problems: { seq: string; action: string; createdAt: Date; problem: Problem; explanation: string }[] = [];
    let expectedPrev = GENESIS;
    for (const r of rows) {
      if (r.prevHash !== expectedPrev) {
        problems.push({ seq: r.seq, action: r.action, createdAt: r.createdAt, problem: 'BROKEN_LINK', explanation: 'This entry does not point to the entry before it: an entry was removed, inserted or re-written here' });
      }
      if (auditHash(r) !== r.hash) {
        problems.push({ seq: r.seq, action: r.action, createdAt: r.createdAt, problem: 'HASH_MISMATCH', explanation: 'The content of this entry changed after it was written' });
      }
      expectedPrev = r.hash;
    }
    const checkpoints: { id: string; seq: string; hash: string; note: string | null; createdAt: Date; createdBy: string }[] = await this.dataSource.query(
      `SELECT c.id, c.seq::text AS seq, c.hash, c.note, c.created_at AS "createdAt", u.name AS "createdBy"
         FROM audit_checkpoints c JOIN users u ON u.id = c.created_by_id WHERE c.tenant_id = $1 ORDER BY c.created_at DESC`,
      [user.tenantId],
    );
    const bySeq = new Map(rows.map((r) => [r.seq, r.hash]));
    const checked = checkpoints.map((c) => ({ ...c, ok: bySeq.get(c.seq) === c.hash }));
    const head = rows[rows.length - 1];
    const intact = problems.length === 0 && checked.every((c) => c.ok);
    return {
      intact,
      entries: rows.length,
      head: head ? { seq: head.seq, hash: head.hash, createdAt: head.createdAt } : null,
      problems: problems.slice(0, 20),
      problemCount: problems.length,
      checkpoints: checked,
      checkedAt: new Date(),
      tookMs: Date.now() - started,
    };
  }

  /** Saves the current head of the chain as a checkpoint (Finance Admin). */
  async checkpoint(user: AuthUser, note?: string) {
    const [head] = await this.dataSource.query(
      'SELECT a.seq::text AS seq, a.hash FROM audit_logs a WHERE a.tenant_id = $1 ORDER BY a.seq DESC LIMIT 1', [user.tenantId],
    );
    const cp = await this.dataSource.getRepository(AuditCheckpoint).save({ tenantId: user.tenantId, seq: head.seq, hash: head.hash, note: note?.trim() || null, createdById: user.userId });
    await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'AUDIT_CHECKPOINT_SAVED', entityType: 'AuditCheckpoint', entityId: cp.id, details: { seq: head.seq, hash: head.hash } });
    return { id: cp.id, seq: cp.seq, hash: cp.hash, note: cp.note, createdAt: cp.createdAt };
  }
}
