import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { TransactionQueryDto } from './transactions.dto';
import { TransactionsService } from './transactions.service';

/** CONTROLLER – /api/transactions (F9). Open to every logged-in user; the service limits what each role sees. */
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly service: TransactionsService) {}

  @Get()
  search(@CurrentUser() user: AuthUser, @Query() q: TransactionQueryDto) {
    return this.service.search(user, q);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(user, id);
  }
}
