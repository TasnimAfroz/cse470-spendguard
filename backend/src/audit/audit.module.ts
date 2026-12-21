import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditCheckpoint } from './audit-checkpoint.entity';
import { AuditLog } from './audit-log.entity';
import { AuditTrailController } from './audit-trail.controller';
import { AuditTrailService } from './audit-trail.service';
import { AuditService } from './audit.service';

/** Hash-chained audit log, written by every feature (AuditService); F20 adds the viewer and verification. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AuditLog, AuditCheckpoint])],
  controllers: [AuditTrailController],
  providers: [AuditService, AuditTrailService],
  exports: [AuditService],
})
export class AuditModule {}
