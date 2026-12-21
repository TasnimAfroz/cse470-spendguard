import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { DriftDecisionDto, DriftQueryDto } from './subscriptions.dto';
import { SubscriptionsService } from './subscriptions.service';

/**
 * CONTROLLER – /api/subscriptions (F16).
 * Lists subscription cards and detected price changes in the caller's scope;
 * the department manager or finance accepts or dismisses a price change.
 */
@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly service: SubscriptionsService) {}

  @Get()
  overview(@CurrentUser() user: AuthUser) {
    return this.service.overview(user);
  }

  @Get('drift')
  events(@CurrentUser() user: AuthUser, @Query() q: DriftQueryDto) {
    return this.service.events(user, q.status);
  }

  @Post('drift/:id/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DriftDecisionDto) {
    return this.service.accept(user, id, dto.note);
  }

  @Post('drift/:id/dismiss')
  @HttpCode(200)
  dismiss(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DriftDecisionDto) {
    return this.service.dismiss(user, id, dto.note);
  }
}
