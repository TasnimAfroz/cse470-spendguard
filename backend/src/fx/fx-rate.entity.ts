import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { Tenant } from '../tenants/tenant.entity';
import { User } from '../users/user.entity';

/**
 * MODEL – one exchange rate per foreign currency per company (F10).
 * "1 unit of `currency` = `rateToBase` units of the company's base currency (BDT)".
 * The company adds `markupPercent` on top (the card provider's FX fee).
 */
@Entity('fx_rates')
@Unique(['tenantId', 'currency'])
export class FxRate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  tenantId: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Tenant;

  /** ISO 4217 code, e.g. USD, EUR. Never the base currency itself. */
  @Column({ length: 3 })
  currency: string;

  /** Exact decimal with 6 places: BDT per 1 unit of `currency`. */
  @Column({ type: 'numeric', precision: 18, scale: 6, transformer: { to: (v?: number) => v, from: (v?: string) => (v == null ? v : Number(v)) } })
  rateToBase: number;

  /** FX fee added on top of the rate, in percent (2.5 = 2.5 %). */
  @Column({ type: 'numeric', precision: 5, scale: 2, default: 0, transformer: { to: (v?: number) => v, from: (v?: string) => (v == null ? v : Number(v)) } })
  markupPercent: number;

  /** When this rate was published (e.g. the bank's rate sheet time). */
  @Column({ type: 'timestamptz' })
  asOf: Date;

  /** A rate older than this is STALE and foreign charges are declined until it is refreshed. */
  @Column('int', { default: 24 })
  validForHours: number;

  @Column('uuid')
  updatedById: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'updated_by_id' })
  updatedBy?: User;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
