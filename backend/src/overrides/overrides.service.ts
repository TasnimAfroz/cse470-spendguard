import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { VirtualCard } from '../cards/virtual-card.entity';
import { AuthUser } from '../common/auth.decorators';
import { CardStatus, OverrideStatus, Role } from '../common/enums';
import { User } from '../users/user.entity';
import { CreateOverrideDto, OverrideQueryDto } from './overrides.dto';
import { EmergencyOverride } from './emergency-override.entity';

/** After this many wrong codes for one card, the active override is revoked (stops guessing). */
export const MAX_FAILED_CODE_ATTEMPTS = 5;

/** F13 – Emergency Admin Override (business logic). */
@Injectable()
export class OverridesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  // ================= queries =================

  /** Finance: all overrides. Manager: their department. Employee: overrides on their own cards. Codes are never returned. */
  async list(user: AuthUser, q: OverrideQueryDto) {
    await this.expireOld();
    const params: unknown[] = [user.tenantId];
    const where = ['o.tenant_id = $1'];
    if (user.role === Role.EMPLOYEE) { params.push(user.userId); where.push(`c.holder_id = $${params.length}`); }
    else if (user.role === Role.DEPARTMENT_MANAGER) { params.push(user.departmentId); where.push(`o.department_id = $${params.length}`); }
    if (q.status) { params.push(q.status); where.push(`o.status = $${params.length}`); }
    const rows = await this.dataSource.query(
      `SELECT o.id, o.status, o.reason, o.max_amount::float AS "maxAmount", o.merchant_name AS "merchantName",
              o.expires_at AS "expiresAt", o.failed_attempts AS "failedAttempts", o.used_at AS "usedAt",
              o.used_transaction_id AS "usedTransactionId", t.merchant_name AS "usedMerchant", t.amount::float AS "usedAmount",
              o.revoked_at AS "revokedAt", o.revoke_note AS "revokeNote", rv.name AS "revokedBy",
              o.created_at AS "createdAt", cu.name AS "createdBy",
              o.card_id AS "cardId", c.nickname AS "cardNickname", c.last4 AS "cardLast4", h.name AS "holderName", d.name AS "departmentName"
         FROM emergency_overrides o
         JOIN virtual_cards c ON c.id = o.card_id
         JOIN users h ON h.id = c.holder_id
         JOIN departments d ON d.id = o.department_id
         JOIN users cu ON cu.id = o.created_by_id
         LEFT JOIN users rv ON rv.id = o.revoked_by_id
         LEFT JOIN card_transactions t ON t.id = o.used_transaction_id
        WHERE ${where.join(' AND ')}
        ORDER BY (o.status = 'ACTIVE') DESC, o.created_at DESC
        LIMIT 200`,
      params,
    );
    const canRevoke = user.role === Role.FINANCE_ADMIN;
    return rows.map((r: { status: OverrideStatus }) => ({ ...r, canRevoke: canRevoke && r.status === OverrideStatus.ACTIVE }));
  }

  // ================= commands =================

  /** Creates the override and returns the plain code ONCE. Only the Finance Admin, after re-entering their password. */
  async create(user: AuthUser, dto: CreateOverrideDto) {
    if (user.role !== Role.FINANCE_ADMIN) throw new ForbiddenException('Only the Finance Admin can create an emergency override');
    const me = await this.dataSource.getRepository(User).createQueryBuilder('u').addSelect('u.passwordHash').where('u.id = :id', { id: user.userId }).getOne();
    if (!me || !(await bcrypt.compare(dto.confirmPassword, me.passwordHash))) {
      throw new UnauthorizedException('Password confirmation failed. The override was not created.');
    }

    return this.dataSource.transaction(async (m) => {
      const card = await m.findOne(VirtualCard, { where: { id: dto.cardId, tenantId: user.tenantId }, lock: { mode: 'pessimistic_write' } });
      if (!card) throw new NotFoundException('Card not found');
      if (card.status !== CardStatus.ACTIVE) throw new BadRequestException(`The card is ${card.status}. An override never unfreezes or revives a card.`);
      if (card.holderId === user.userId) throw new ForbiddenException('You cannot create an override for your own card');

      await this.expireOld(m);
      const active = await m.findOne(EmergencyOverride, { where: { cardId: card.id, status: OverrideStatus.ACTIVE } });
      if (active) throw new ConflictException('This card already has an active override. Revoke it first.');

      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const o = await m.save(m.create(EmergencyOverride, {
        tenantId: user.tenantId, cardId: card.id, departmentId: card.departmentId, createdById: user.userId,
        reason: dto.reason.trim(), maxAmount: dto.maxAmount, merchantName: dto.merchantName?.trim() || null,
        codeHash: await bcrypt.hash(code, 10),
        expiresAt: new Date(Date.now() + dto.validForHours * 3_600_000),
        status: OverrideStatus.ACTIVE,
      }));
      await this.audit.log({
        tenantId: user.tenantId, actorId: user.userId, action: 'OVERRIDE_CREATED', entityType: 'EmergencyOverride', entityId: o.id,
        details: { card: card.last4, maxAmount: dto.maxAmount, merchant: o.merchantName, validForHours: dto.validForHours, reason: o.reason },
      }, m);
      return {
        override: { id: o.id, cardId: card.id, cardNickname: card.nickname, cardLast4: card.last4, maxAmount: o.maxAmount, merchantName: o.merchantName, expiresAt: o.expiresAt, status: o.status },
        code,
      };
    });
  }

  async revoke(user: AuthUser, id: string, note?: string) {
    if (user.role !== Role.FINANCE_ADMIN) throw new ForbiddenException('Only the Finance Admin can revoke an override');
    return this.dataSource.transaction(async (m) => {
      const o = await m.findOne(EmergencyOverride, { where: { id, tenantId: user.tenantId }, lock: { mode: 'pessimistic_write' } });
      if (!o) throw new NotFoundException('Override not found');
      if (o.status === OverrideStatus.ACTIVE && o.expiresAt.getTime() < Date.now()) o.status = OverrideStatus.EXPIRED;
      if (o.status !== OverrideStatus.ACTIVE) throw new BadRequestException(`The override is already ${o.status.toLowerCase()}`);
      o.status = OverrideStatus.REVOKED;
      o.revokedById = user.userId;
      o.revokedAt = new Date();
      o.revokeNote = note?.trim() || null;
      await m.save(o);
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'OVERRIDE_REVOKED', entityType: 'EmergencyOverride', entityId: o.id, details: { note: o.revokeNote } }, m);
      return { id: o.id, status: o.status };
    });
  }

  // ================= used by the authorization chain (F8) =================

  /**
   * Checks an override code typed at checkout, inside the charge's transaction.
   * Returns the override when it may be used for this amount and merchant, otherwise the reason it may not.
   */
  async checkCode(m: EntityManager, cardId: string, code: string, amount: number, merchantName: string):
    Promise<{ ok: true; override: EmergencyOverride; createdByName: string } | { ok: false; reason: string }> {
    const o = await m.createQueryBuilder(EmergencyOverride, 'o').addSelect('o.codeHash')
      .where('o.cardId = :cardId AND o.status = :s', { cardId, s: OverrideStatus.ACTIVE })
      .setLock('pessimistic_write').getOne();
    if (!o) return { ok: false, reason: 'This card has no active emergency override' };
    if (o.expiresAt.getTime() < Date.now()) {
      await m.update(EmergencyOverride, { id: o.id }, { status: OverrideStatus.EXPIRED });
      return { ok: false, reason: 'The emergency override has expired' };
    }
    if (!(await bcrypt.compare(code, o.codeHash))) {
      const failedAttempts = o.failedAttempts + 1;
      const locked = failedAttempts >= MAX_FAILED_CODE_ATTEMPTS;
      await m.update(EmergencyOverride, { id: o.id }, locked
        ? { failedAttempts, status: OverrideStatus.REVOKED, revokedAt: new Date(), revokeNote: `Locked after ${failedAttempts} wrong codes` }
        : { failedAttempts });
      return { ok: false, reason: locked ? `Wrong override code. ${failedAttempts} wrong codes: the override is now revoked` : `Wrong override code (${MAX_FAILED_CODE_ATTEMPTS - failedAttempts} tries left)` };
    }
    if (amount > o.maxAmount) {
      return { ok: false, reason: `${amount.toFixed(2)} is above the override's maximum of ${o.maxAmount.toFixed(2)}` };
    }
    if (o.merchantName && o.merchantName.toLowerCase() !== merchantName.trim().toLowerCase()) {
      return { ok: false, reason: `The override is only for ${o.merchantName}` };
    }
    const creator = await m.findOneBy(User, { id: o.createdById });
    return { ok: true, override: o, createdByName: creator?.name ?? 'admin' };
  }

  /** Called after an APPROVED charge that used the code: the code can never be used again. */
  async markUsed(m: EntityManager, overrideId: string, transactionId: string) {
    await m.update(EmergencyOverride, { id: overrideId }, { status: OverrideStatus.USED, usedAt: new Date(), usedTransactionId: transactionId });
  }

  /** ACTIVE overrides past their expiry are marked EXPIRED (done lazily, whenever overrides are read). */
  private async expireOld(m: EntityManager = this.dataSource.manager) {
    await m.createQueryBuilder().update(EmergencyOverride).set({ status: OverrideStatus.EXPIRED })
      .where('status = :s AND expires_at < now()', { s: OverrideStatus.ACTIVE }).execute();
  }

}
