import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { VirtualCard } from '../cards/virtual-card.entity';
import { OverrideStatus } from '../common/enums';
import { moneyTransformer } from '../common/money';
import { Tenant } from '../tenants/tenant.entity';
import { User } from '../users/user.entity';

/**
 * MODEL – an emergency admin override (F13).
 * The Finance Admin creates a one-time 6-digit code for ONE card. A charge with that code may pass the
 * company's policy rules (limits, day/time, category, merchant, budget, receipts) but never the safety rules
 * (card number, CVV, card status, wallet balance). Only the code's hash is stored, like a password.
 */
@Entity('emergency_overrides')
@Index(['tenantId', 'status'])
export class EmergencyOverride {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  tenantId: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Tenant;

  @Index()
  @Column('uuid')
  cardId: string;

  @ManyToOne(() => VirtualCard, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'card_id' })
  card?: VirtualCard;

  /** Copied from the card so managers can see overrides of their department. */
  @Column('uuid')
  departmentId: string;

  @Column('uuid')
  createdById: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'created_by_id' })
  createdBy?: User;

  /** Why the rules are being bypassed – required, kept for the audit. */
  @Column({ length: 300 })
  reason: string;

  /** The override covers one charge of at most this amount (base currency). */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  maxAmount: number;

  /** Optional: the code works only at this merchant (case-insensitive). */
  @Column({ type: 'varchar', length: 80, nullable: true })
  merchantName: string | null;

  /** bcrypt hash of the 6-digit code. The plain code is shown once, when the override is created. */
  @Column({ select: false })
  codeHash: string;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'enum', enum: OverrideStatus, default: OverrideStatus.ACTIVE })
  status: OverrideStatus;

  /** Wrong codes typed for this card while the override was active. 5 wrong codes revoke it. */
  @Column({ type: 'int', default: 0 })
  failedAttempts: number;

  @Column({ type: 'uuid', nullable: true })
  usedTransactionId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  revokedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  revokeNote: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
