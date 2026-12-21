import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AuditLog } from './audit-log.entity';

export interface AuditEntry {
  tenantId: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
}

export const GENESIS = '0'.repeat(64);

/**
 * F20: JSON with object keys sorted at every level. PostgreSQL's jsonb does not keep key order,
 * so the hash must be computed from a form that is the same before saving and after reading back.
 */
export function canonicalJson(value: unknown): string {
  const plain = value === undefined ? null : JSON.parse(JSON.stringify(value)); // drops undefined, turns dates into strings
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]));
    return v;
  };
  return JSON.stringify(sort(plain ?? {}));
}

/** F20: the hash of one audit entry. Every field that matters, plus the previous entry's hash (the chain link). */
export function auditHash(e: { prevHash: string; tenantId: string; actorId: string | null; action: string; entityType: string; entityId: string | null; details: unknown; createdAt: Date }) {
  return createHash('sha256')
    .update([e.prevHash, e.tenantId, e.actorId ?? '', e.action, e.entityType, e.entityId ?? '', canonicalJson(e.details), e.createdAt.toISOString()].join('|'))
    .digest('hex');
}

@Injectable()
export class AuditService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Appends a hash-chained audit entry. Pass the EntityManager of the surrounding
   * transaction so the audit row is saved (or rolled back) together with the business change.
   */
  async log(entry: AuditEntry, manager?: EntityManager): Promise<void> {
    if (!manager) {
      return this.dataSource.transaction((m) => this.log(entry, m));
    }
    // Serialise writers of the same tenant so the chain never forks.
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [entry.tenantId]);
    const last = await manager.findOne(AuditLog, {
      where: { tenantId: entry.tenantId },
      order: { seq: 'DESC' },
    });
    const prevHash = last?.hash ?? GENESIS;
    const createdAt = new Date();
    const details = entry.details ?? {};
    const hash = auditHash({ prevHash, tenantId: entry.tenantId, actorId: entry.actorId, action: entry.action, entityType: entry.entityType, entityId: entry.entityId ?? null, details, createdAt });

    await manager.insert(AuditLog, {
      tenantId: entry.tenantId,
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      details: details as any,
      prevHash,
      hash,
      createdAt,
    });
  }
}
