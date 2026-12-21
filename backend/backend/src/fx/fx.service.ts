import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.decorators';
import { DeclineCode } from '../common/enums';
import { isFinance } from '../common/scope';
import { Tenant } from '../tenants/tenant.entity';
import { SetFxRateDto } from './fx.dto';
import { FxRate } from './fx-rate.entity';

/** Result of converting a foreign amount into the company's base currency. */
export type Conversion =
  | { ok: true; baseAmount: number; rate: number; markupPercent: number; effectiveRate: number; asOf: Date }
  | { ok: false; code: DeclineCode; message: string };

const round2 = (n: number) => Math.round(n * 100) / 100;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** F10 – Multi-Currency Conversion (business logic). */
@Injectable()
export class FxService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  /** Every logged-in user may read the rates (the simulator needs them). */
  async list(user: AuthUser) {
    const tenant = await this.dataSource.manager.findOneByOrFail(Tenant, { id: user.tenantId });
    const rates = await this.dataSource.manager.find(FxRate, { where: { tenantId: user.tenantId }, order: { currency: 'ASC' } });
    const now = Date.now();
    return {
      baseCurrency: tenant.baseCurrency,
      rates: rates.map((r) => this.toView(r, now)),
    };
  }

  async set(user: AuthUser, currencyRaw: string, dto: SetFxRateDto) {
    if (!isFinance(user)) throw new ForbiddenException('Only finance can set exchange rates');
    const currency = this.code(currencyRaw);
    return this.dataSource.transaction(async (m) => {
      const tenant = await m.findOneByOrFail(Tenant, { id: user.tenantId });
      if (currency === tenant.baseCurrency) throw new BadRequestException(`${currency} is the company's base currency and needs no rate`);
      const asOf = dto.asOf ? new Date(dto.asOf) : new Date();
      if (asOf.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('The rate date cannot be in the future');

      let rate = await m.findOne(FxRate, { where: { tenantId: user.tenantId, currency }, lock: { mode: 'pessimistic_write' } });
      const before = rate ? { rateToBase: rate.rateToBase, markupPercent: rate.markupPercent, asOf: rate.asOf } : null;
      if (!rate) rate = m.create(FxRate, { tenantId: user.tenantId, currency });
      rate.rateToBase = dto.rateToBase;
      rate.markupPercent = dto.markupPercent ?? rate.markupPercent ?? 0;
      rate.validForHours = dto.validForHours ?? rate.validForHours ?? 24;
      rate.asOf = asOf;
      rate.updatedById = user.userId;
      rate = await m.save(rate);

      await this.audit.log({
        tenantId: user.tenantId, actorId: user.userId, action: 'FX_RATE_SET', entityType: 'FxRate', entityId: rate.id,
        details: { currency, before, after: { rateToBase: rate.rateToBase, markupPercent: rate.markupPercent, asOf: rate.asOf } },
      }, m);
      return this.toView(rate, Date.now());
    });
  }

  async remove(user: AuthUser, currencyRaw: string) {
    if (!isFinance(user)) throw new ForbiddenException('Only finance can remove exchange rates');
    const currency = this.code(currencyRaw);
    return this.dataSource.transaction(async (m) => {
      const rate = await m.findOneBy(FxRate, { tenantId: user.tenantId, currency });
      if (!rate) throw new NotFoundException(`No rate for ${currency}`);
      await m.delete(FxRate, { id: rate.id });
      await this.audit.log({ tenantId: user.tenantId, actorId: user.userId, action: 'FX_RATE_REMOVED', entityType: 'FxRate', entityId: rate.id, details: { currency } }, m);
      return { removed: currency };
    });
  }

  /** Preview of what a foreign amount costs in base currency (used by the rates page calculator). */
  async quote(user: AuthUser, currencyRaw: string, amount: number) {
    const tenant = await this.dataSource.manager.findOneByOrFail(Tenant, { id: user.tenantId });
    const currency = this.code(currencyRaw);
    const c = await this.convert(this.dataSource.manager, user.tenantId, tenant.baseCurrency, currency, amount, new Date());
    if (!c.ok) {
      if (c.code === DeclineCode.FX_RATE_UNAVAILABLE) throw new NotFoundException(c.message);
      return { currency, amount, baseCurrency: tenant.baseCurrency, stale: true, message: c.message };
    }
    return { currency, amount, baseCurrency: tenant.baseCurrency, stale: false, ...c };
  }

  /**
   * The single conversion rule, used by the authorization engine inside its transaction:
   * baseAmount = amount × rate × (1 + markup / 100), rounded to 2 decimals.
   * A missing rate or a rate older than its validity window means the charge is declined.
   */
  async convert(m: EntityManager, tenantId: string, baseCurrency: string, currency: string, amount: number, now: Date): Promise<Conversion> {
    if (currency === baseCurrency) {
      return { ok: true, baseAmount: amount, rate: 1, markupPercent: 0, effectiveRate: 1, asOf: now };
    }
    const r = await m.findOneBy(FxRate, { tenantId, currency });
    if (!r) return { ok: false, code: DeclineCode.FX_RATE_UNAVAILABLE, message: `No exchange rate set for ${currency}` };
    const ageHours = (now.getTime() - r.asOf.getTime()) / 3_600_000;
    if (ageHours > r.validForHours) {
      return { ok: false, code: DeclineCode.FX_RATE_STALE, message: `The ${currency} rate is ${Math.floor(ageHours)} h old (valid for ${r.validForHours} h); refresh it before foreign payments` };
    }
    const effectiveRate = round6(r.rateToBase * (1 + r.markupPercent / 100));
    return { ok: true, baseAmount: round2(amount * effectiveRate), rate: r.rateToBase, markupPercent: r.markupPercent, effectiveRate, asOf: r.asOf };
  }

  private toView(r: FxRate, now: number) {
    const expiresAt = new Date(r.asOf.getTime() + r.validForHours * 3_600_000);
    return {
      id: r.id,
      currency: r.currency,
      rateToBase: r.rateToBase,
      markupPercent: r.markupPercent,
      effectiveRate: round6(r.rateToBase * (1 + r.markupPercent / 100)),
      asOf: r.asOf,
      validForHours: r.validForHours,
      expiresAt,
      stale: expiresAt.getTime() < now,
      updatedAt: r.updatedAt,
    };
  }

  private code(c: string) {
    const code = (c ?? '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) throw new BadRequestException('Currency must be a 3-letter code such as USD');
    return code;
  }
}
