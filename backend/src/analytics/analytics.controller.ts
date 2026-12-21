import { Controller, Get, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../common/auth.decorators';
import { Role } from '../common/enums';
import { AnalyticsQueryDto } from './analytics.dto';
import { AnalyticsService } from './analytics.service';

/** CONTROLLER – /api/analytics (F18). Read only; managers see their own department. */
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly service: AnalyticsService) {}

  @Get()
  @Roles(Role.FINANCE_ADMIN, Role.FINANCE_MANAGER, Role.DEPARTMENT_MANAGER)
  dashboard(@CurrentUser() user: AuthUser, @Query() q: AnalyticsQueryDto) {
    return this.service.dashboard(user, q);
  }
}
