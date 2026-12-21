import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { BudgetPeriodType, RolloverMode } from '../common/enums';
import { moneyTransformer } from '../common/money';
import { Department } from '../departments/department.entity';
import { Tenant } from '../tenants/tenant.entity';

/**
 * MODEL – the spending cap of one department for the current period (F11).
 * The wallet (F4) says how much money the department HAS; the budget says how much it may SPEND per period.
 * Both are checked on every card payment.
 */
@Entity('department_budgets')
export class DepartmentBudget {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  tenantId: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Tenant;

  /** One budget per department. */
  @Column('uuid', { unique: true })
  departmentId: string;

  @OneToOne(() => Department, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'department_id' })
  department?: Department;

  @Column({ type: 'enum', enum: BudgetPeriodType })
  periodType: BudgetPeriodType;

  /** Spending allowed in one period, in the base currency. */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  capAmount: number;

  @Column({ type: 'enum', enum: RolloverMode, default: RolloverMode.RESET })
  rolloverMode: RolloverMode;

  /** Unspent amount brought in from the previous period (only with CARRY_OVER). */
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0, transformer: moneyTransformer })
  carriedIn: number;

  /** Start of the current period. The period ends at the next calendar month / quarter boundary (company timezone). */
  @Column({ type: 'timestamptz' })
  periodStart: Date;

  @Column('uuid')
  updatedById: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}

/** MODEL – one closed budget period: what was allowed, what was spent and what moved to the next period (F11). */
@Entity('budget_periods')
@Index(['departmentId', 'periodStart'])
export class BudgetPeriod {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  tenantId: string;

  @Column('uuid')
  departmentId: string;

  @ManyToOne(() => Department, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'department_id' })
  department?: Department;

  @Column({ type: 'enum', enum: BudgetPeriodType })
  periodType: BudgetPeriodType;

  @Column({ type: 'timestamptz' })
  periodStart: Date;

  @Column({ type: 'timestamptz' })
  periodEnd: Date;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  capAmount: number;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  carriedIn: number;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  spent: number;

  /** cap + carriedIn − spent (never below 0). */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  leftover: number;

  /** Part of the leftover moved into the next period (0 with RESET). */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  carriedOut: number;

  @Column({ type: 'enum', enum: RolloverMode })
  rolloverMode: RolloverMode;

  /** AUTO = closed by the calendar; MANUAL = closed early by finance; CHANGED = closed because the period type changed. */
  @Column({ length: 10 })
  closedBy: 'AUTO' | 'MANUAL' | 'CHANGED';

  @CreateDateColumn({ type: 'timestamptz' })
  closedAt: Date;
}
