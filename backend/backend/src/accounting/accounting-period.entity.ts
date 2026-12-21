import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { PeriodStatus } from '../common/enums';
import { Tenant } from '../tenants/tenant.entity';

/**
 * MODEL – one closed (or re-opened) accounting month (F19).
 * A month without a row is OPEN. Closing stores a snapshot of the totals and the SHA-256 checksum
 * of the exported journal, so a later export can prove the month's figures did not change.
 */
@Entity('accounting_periods')
@Index(['tenantId', 'period'], { unique: true })
export class AccountingPeriod {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  tenantId: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Tenant;

  /** Calendar month in the company timezone, written YYYY-MM. */
  @Column({ length: 7 })
  period: string;

  @Column({ type: 'enum', enum: PeriodStatus })
  status: PeriodStatus;

  @Column('uuid')
  closedById: string;

  @Column({ type: 'timestamptz' })
  closedAt: Date;

  /** Totals at closing time (see AccountingService.summarise). */
  @Column({ type: 'jsonb' })
  snapshot: Record<string, unknown>;

  @Column('int')
  entryCount: number;

  /** SHA-256 of the journal CSV at closing time. */
  @Column({ length: 64 })
  checksum: string;

  /** Warnings the closer accepted (missing receipts, open alerts…). */
  @Column({ type: 'jsonb', default: [] })
  acknowledgedWarnings: string[];

  @Column({ type: 'varchar', length: 300, nullable: true })
  note: string | null;

  @Column({ type: 'uuid', nullable: true })
  reopenedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reopenedAt: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  reopenReason: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
