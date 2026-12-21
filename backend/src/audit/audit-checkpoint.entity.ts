import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Tenant } from '../tenants/tenant.entity';

/**
 * MODEL – a saved "head" of the audit chain (F20): the newest entry's number and hash at one moment.
 * Verification checks that every checkpoint still matches. Writing the hash down outside the system too
 * (for example in an email to the auditor) means even someone who rewrites the whole chain is caught.
 */
@Entity('audit_checkpoints')
@Index(['tenantId', 'createdAt'])
export class AuditCheckpoint {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  tenantId: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenant_id' })
  tenant?: Tenant;

  @Column('bigint')
  seq: string;

  @Column({ length: 64 })
  hash: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  note: string | null;

  @Column('uuid')
  createdById: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
