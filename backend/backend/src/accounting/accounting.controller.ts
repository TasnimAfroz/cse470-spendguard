import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../common/auth.decorators';
import { Role } from '../common/enums';
import { ClosePeriodDto, ExportQueryDto, ReopenPeriodDto } from './accounting.dto';
import { AccountingService } from './accounting.service';

/** CONTROLLER – /api/accounting (F19). Finance only; re-opening a month is Finance Admin only. */
@Controller('accounting')
@Roles(Role.FINANCE_ADMIN, Role.FINANCE_MANAGER)
export class AccountingController {
  constructor(private readonly service: AccountingService) {}

  @Get('periods')
  list(@CurrentUser() user: AuthUser) {
    return this.service.list(user);
  }

  @Get('periods/:period')
  preview(@CurrentUser() user: AuthUser, @Param('period') period: string) {
    return this.service.preview(user, period);
  }

  @Post('periods/:period/close')
  @HttpCode(200)
  close(@CurrentUser() user: AuthUser, @Param('period') period: string, @Body() dto: ClosePeriodDto) {
    return this.service.close(user, period, dto.acknowledgeWarnings, dto.note);
  }

  @Post('periods/:period/reopen')
  @HttpCode(200)
  @Roles(Role.FINANCE_ADMIN)
  reopen(@CurrentUser() user: AuthUser, @Param('period') period: string, @Body() dto: ReopenPeriodDto) {
    return this.service.reopen(user, period, dto.reason);
  }

  /** Checksum check of a closed month (also returns its CSV). */
  @Get('periods/:period/verify')
  verify(@CurrentUser() user: AuthUser, @Param('period') period: string) {
    return this.service.verify(user, period);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@CurrentUser() user: AuthUser, @Query() q: ExportQueryDto) {
    return (await this.service.exportRange(user, q.from, q.to)).csv;
  }
}
