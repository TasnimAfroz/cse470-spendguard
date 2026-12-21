import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { CardTransaction } from '../authorization/card-transaction.entity';
import { ReceiptStatus } from '../common/enums';
import { moneyTransformer } from '../common/money';
import { Tenant } from '../tenants/tenant.entity';
import { User } from '../users/user.entity';
import type { ScoreBreakdown } from './ocr/receipt-matcher';

/**
 * MODEL – one uploaded receipt image for one approved card charge (F14),
 * with the text read by OCR and the match score (F15).
 * A charge can have several receipts over time (a rejected one is replaced by a new upload),
 * but at most one that is not REJECTED.
 */
@Entity('receipts')
@Index(['tenantId', 'status'])
export class Receipt {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  tenantId: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Tenant;

  @Index()
  @Column('uuid')
  transactionId: string;

  @ManyToOne(() => CardTransaction, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'transaction_id' })
  transaction?: CardTransaction;

  @Column('uuid')
  uploadedById: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'uploaded_by_id' })
  uploadedBy?: User;

  @Column({ length: 120 })
  fileName: string;

  @Column({ length: 40 })
  mimeType: string;

  @Column('int')
  sizeBytes: number;

  /** The image itself. Not loaded unless asked for (select: false). */
  @Column({ type: 'bytea', select: false })
  data: Buffer;

  /** SHA-256 of the file: the same image cannot be used as the receipt of two different charges. */
  @Index()
  @Column({ length: 64 })
  sha256: string;

  @Column({ type: 'enum', enum: ReceiptStatus })
  status: ReceiptStatus;

  // ---------- F15 – OCR result ----------
  @Column({ type: 'text', default: '' })
  ocrText: string;

  /** Tesseract's confidence in its reading (0–100). */
  @Column({ type: 'int', default: 0 })
  ocrConfidence: number;

  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true, transformer: moneyTransformer })
  ocrAmount: number | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  ocrDate: string | null;

  /** 0–100, see receipt-matcher.ts. */
  @Column({ type: 'int', default: 0 })
  matchScore: number;

  @Column({ type: 'jsonb', nullable: true })
  scoreBreakdown: ScoreBreakdown | null;

  // ---------- review by a person ----------
  @Column({ type: 'uuid', nullable: true })
  reviewedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  reviewNote: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
