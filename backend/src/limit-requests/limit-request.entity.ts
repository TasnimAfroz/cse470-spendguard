import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { VirtualCard } from '../cards/virtual-card.entity';
import { LimitRequestStatus, LimitType } from '../common/enums';
import { moneyTransformer } from '../common/money';
import { Tenant } from '../tenants/tenant.entity';
import { User } from '../users/user.entity';

/**
 * MODEL – a request to raise one limit of a card for a limited time (F12).
 * Moves through the states PENDING_MANAGER → (PENDING_FINANCE) → APPROVED → REVERTED,
 * or ends early as REJECTED / CANCELLED. Allowed moves are decided by the State pattern classes.
 */
@Entity('limit_requests')
@Index(['tenantId', 'status'])
export class LimitRequest {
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

  /** Copied from the card so managers can filter by department without a join. */
  @Column('uuid')
  departmentId: string;

  @Column('uuid')
  requesterId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'requester_id' })
  requester?: User;

  @Column({ type: 'enum', enum: LimitType })
  limitType: LimitType;

  /** The card's limit when the request was made – restored when the increase ends. */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  originalLimit: number;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  requestedLimit: number;

  @Column({ length: 500 })
  justification: string;

  /** The higher limit is removed automatically after this moment. */
  @Column({ type: 'timestamptz' })
  endsAt: Date;

  @Column({ type: 'enum', enum: LimitRequestStatus, default: LimitRequestStatus.PENDING_MANAGER })
  status: LimitRequestStatus;

  /** True when the requested limit was above the company threshold, so finance had to approve too. */
  @Column({ default: false })
  escalated: boolean;

  @Column({ type: 'uuid', nullable: true })
  managerDecisionById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  managerDecisionAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  financeDecisionById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  financeDecisionAt: Date | null;

  /** Reason given when rejecting, or note when approving / ending early. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  decisionNote: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  appliedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revertedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
