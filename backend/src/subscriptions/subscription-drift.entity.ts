import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { VirtualCard } from '../cards/virtual-card.entity';
import { DriftKind, DriftStatus } from '../common/enums';
import { moneyTransformer } from '../common/money';
import { Tenant } from '../tenants/tenant.entity';

/**
 * MODEL – a detected change in a subscription's price (F16).
 * Created by the authorization chain when a SUBSCRIPTION card is charged a different amount than its agreed price.
 * Repeated attempts at the same new price update the same OPEN event instead of creating new ones.
 */
@Entity('subscription_drift_events')
@Index(['tenantId', 'status'])
export class SubscriptionDriftEvent {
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

  @Column('uuid')
  departmentId: string;

  /** The latest charge attempt at this price. */
  @Column('uuid')
  transactionId: string;

  @Column({ type: 'enum', enum: DriftKind })
  kind: DriftKind;

  /** The agreed price at the time (the card's per-transaction limit). */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  expectedAmount: number;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  chargedAmount: number;

  /** How many charge attempts at this new price were seen. */
  @Column({ type: 'int', default: 1 })
  attempts: number;

  @Column({ type: 'enum', enum: DriftStatus, default: DriftStatus.OPEN })
  status: DriftStatus;

  @Column({ type: 'uuid', nullable: true })
  resolvedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  note: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastSeenAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
