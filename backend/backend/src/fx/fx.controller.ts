import { Body, Controller, Delete, Get, Param, Put, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../common/auth.decorators';
import { Role } from '../common/enums';
import { QuoteQueryDto, SetFxRateDto } from './fx.dto';
import { FxService } from './fx.service';

const FINANCE = [Role.FINANCE_ADMIN, Role.FINANCE_MANAGER];

/** CONTROLLER – /api/fx-rates (F10). Reading is open to every logged-in user; changing is finance only. */
@Controller('fx-rates')
export class FxController {
  constructor(private readonly service: FxService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.list(user);
  }

  @Get('quote')
  quote(@CurrentUser() user: AuthUser, @Query() q: QuoteQueryDto) {
    return this.service.quote(user, q.currency, q.amount);
  }

  @Roles(...FINANCE)
  @Put(':currency')
  set(@CurrentUser() user: AuthUser, @Param('currency') currency: string, @Body() dto: SetFxRateDto) {
    return this.service.set(user, currency, dto);
  }

  @Roles(...FINANCE)
  @Delete(':currency')
  remove(@CurrentUser() user: AuthUser, @Param('currency') currency: string) {
    return this.service.remove(user, currency);
  }
}
