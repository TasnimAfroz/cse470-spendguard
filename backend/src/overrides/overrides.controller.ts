import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../common/auth.decorators';
import { Role } from '../common/enums';
import { CreateOverrideDto, OverrideQueryDto, RevokeOverrideDto } from './overrides.dto';
import { OverridesService } from './overrides.service';

/**
 * CONTROLLER – /api/overrides (F13).
 * Anyone logged in can list the overrides in their scope (without codes);
 * only the Finance Admin can create or revoke one.
 */
@Controller('overrides')
export class OverridesController {
  constructor(private readonly service: OverridesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: OverrideQueryDto) {
    return this.service.list(user, q);
  }

  @Post()
  @Roles(Role.FINANCE_ADMIN)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOverrideDto) {
    return this.service.create(user, dto);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @Roles(Role.FINANCE_ADMIN)
  revoke(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RevokeOverrideDto) {
    return this.service.revoke(user, id, dto.note);
  }
}
