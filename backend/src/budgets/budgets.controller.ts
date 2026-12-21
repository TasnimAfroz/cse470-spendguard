import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../common/auth.decorators';
import { Role } from '../common/enums';
import { SetBudgetDto } from './budgets.dto';
import { BudgetsService } from './budgets.service';

const FINANCE = [Role.FINANCE_ADMIN, Role.FINANCE_MANAGER];
const MANAGERS = [...FINANCE, Role.DEPARTMENT_MANAGER];

/** CONTROLLER – /api/budgets (F11). */
@Controller('budgets')
export class BudgetsController {
  constructor(private readonly service: BudgetsService) {}

  @Roles(...MANAGERS)
  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.list(user);
  }

  @Roles(...MANAGERS)
  @Get(':departmentId/history')
  history(@CurrentUser() user: AuthUser, @Param('departmentId', ParseUUIDPipe) departmentId: string) {
    return this.service.history(user, departmentId);
  }

  @Roles(...FINANCE)
  @Put(':departmentId')
  set(@CurrentUser() user: AuthUser, @Param('departmentId', ParseUUIDPipe) departmentId: string, @Body() dto: SetBudgetDto) {
    return this.service.set(user, departmentId, dto);
  }

  @Roles(...FINANCE)
  @Delete(':departmentId')
  remove(@CurrentUser() user: AuthUser, @Param('departmentId', ParseUUIDPipe) departmentId: string) {
    return this.service.remove(user, departmentId);
  }

  @Roles(...FINANCE)
  @Post(':departmentId/close-period')
  @HttpCode(200)
  closeNow(@CurrentUser() user: AuthUser, @Param('departmentId', ParseUUIDPipe) departmentId: string) {
    return this.service.closeNow(user, departmentId);
  }
}
