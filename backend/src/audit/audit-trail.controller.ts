import { Body, Controller, Get, Header, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../common/auth.decorators';
import { Role } from '../common/enums';
import { AuditQueryDto, CheckpointDto } from './audit-trail.dto';
import { AuditTrailService } from './audit-trail.service';

/** CONTROLLER – /api/audit (F20). Finance only; saving a checkpoint is Finance Admin only. */
@Controller('audit')
@Roles(Role.FINANCE_ADMIN, Role.FINANCE_MANAGER)
export class AuditTrailController {
  constructor(private readonly service: AuditTrailService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: AuditQueryDto) {
    return this.service.list(user, q);
  }

  @Get('verify')
  verify(@CurrentUser() user: AuthUser) {
    return this.service.verify(user);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  export(@CurrentUser() user: AuthUser, @Query() q: AuditQueryDto) {
    return this.service.exportCsv(user, q);
  }

  @Post('checkpoints')
  @Roles(Role.FINANCE_ADMIN)
  checkpoint(@CurrentUser() user: AuthUser, @Body() dto: CheckpointDto) {
    return this.service.checkpoint(user, dto.note);
  }
}
