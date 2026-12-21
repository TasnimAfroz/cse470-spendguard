import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { AcknowledgeAlertDto, AlertQueryDto, ResolveAlertDto } from './anomalies.dto';
import { AnomaliesService } from './anomalies.service';

/**
 * CONTROLLER – /api/alerts (F17).
 * Everyone sees the alerts in their scope; the department manager or finance acknowledges and resolves them.
 */
@Controller('alerts')
export class AnomaliesController {
  constructor(private readonly service: AnomaliesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: AlertQueryDto) {
    return this.service.list(user, q);
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthUser) {
    return this.service.summary(user);
  }

  @Post(':id/acknowledge')
  @HttpCode(200)
  acknowledge(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AcknowledgeAlertDto) {
    return this.service.acknowledge(user, id, dto.note);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  resolve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResolveAlertDto) {
    return this.service.resolve(user, id, dto.outcome, dto.note);
  }
}
