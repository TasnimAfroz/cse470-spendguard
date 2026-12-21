import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { moneyTransformer } from '../common/money';

/** MODEL – one row per registered company (F1). Every other table points back here through tenant_id. */
@Entity('tenants')
export class Tenant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  name: string;

  @Column({ length: 3, default: 'BDT' })
  baseCurrency: string;

  /** IANA timezone used for card time-window rules and daily/monthly limits. */
  @Column({ default: 'Asia/Dhaka' })
  timezone: string;

  /** F12: a limit-increase request above this amount also needs a finance approval after the manager's. */
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 50000, transformer: moneyTransformer })
  limitEscalationThreshold: number;

  /** F14: approved charges of at least this amount need a receipt. */
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 1000, transformer: moneyTransformer })
  receiptRequiredAbove: number;

  /** F14: days the card holder has to upload the receipt before their cards are blocked. */
  @Column({ type: 'int', default: 7 })
  receiptDeadlineDays: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
