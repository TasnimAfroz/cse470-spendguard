import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { CreateLimitRequestDto, DecisionDto, LimitRequestQueryDto, RejectDto } from './limit-requests.dto';
import { LimitRequestsService } from './limit-requests.service';

/**
 * CONTROLLER – /api/limit-requests (F12).
 * Every logged-in user may use these routes; who may approve, reject, cancel or end
 * is decided per request by the service (department, step and the four-eyes rule).
 */
@Controller('limit-requests')
export class LimitRequestsController {
  constructor(private readonly service: LimitRequestsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: LimitRequestQueryDto) {
    return this.service.list(user, q);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateLimitRequestDto) {
    return this.service.create(user, dto);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto) {
    return this.service.approve(user, id, dto.note);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectDto) {
    return this.service.reject(user, id, dto.note);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.cancel(user, id);
  }

  @Post(':id/end')
  @HttpCode(200)
  end(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto) {
    return this.service.endEarly(user, id, dto.note);
  }
}
