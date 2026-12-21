import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { CardTransaction } from '../authorization/card-transaction.entity';
import { VirtualCard } from '../cards/virtual-card.entity';
import { AlertOutcome, AlertSeverity, AlertStatus, AnomalyRuleCode } from '../common/enums';
import { Tenant } from '../tenants/tenant.entity';

/**
 * MODEL – an alert raised by the anomaly detector (F17) after a charge attempt.
 * Repeated hits of the same rule on the same card within the rule's window update ONE open alert
 * (occurrences + latest transaction) instead of flooding the list.
 */
@Entity('anomaly_alerts')
@Index(['tenantId', 'status'])
export class AnomalyAlert {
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

  @Column('uuid')
  holderId: string;

  /** The latest charge attempt that triggered (or re-triggered) the alert. */
  @Column('uuid')
  transactionId: string;

  @ManyToOne(() => CardTransaction, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'transaction_id' })
  transaction?: CardTransaction;

  @Column({ type: 'enum', enum: AnomalyRuleCode })
  rule: AnomalyRuleCode;

  @Column({ type: 'enum', enum: AlertSeverity })
  severity: AlertSeverity;

  @Column({ length: 400 })
  message: string;

  @Column({ type: 'int', default: 1 })
  occurrences: number;

  /** True when the detector froze the card by itself (5 declines in 10 minutes). */
  @Column({ default: false })
  autoFrozeCard: boolean;

  @Column({ type: 'enum', enum: AlertStatus, default: AlertStatus.OPEN })
  status: AlertStatus;

  @Column({ type: 'enum', enum: AlertOutcome, nullable: true })
  outcome: AlertOutcome | null;

  @Column({ type: 'uuid', nullable: true })
  handledById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  acknowledgedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  note: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastSeenAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
