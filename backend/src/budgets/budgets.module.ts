import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BudgetPeriod, DepartmentBudget } from './budget.entities';
import { BudgetsController } from './budgets.controller';
import { BudgetsService } from './budgets.service';

/** F11 – Department Budget Periods & Rollover. BudgetsService is exported for the authorization engine. */
@Module({
  imports: [TypeOrmModule.forFeature([DepartmentBudget, BudgetPeriod])],
  controllers: [BudgetsController],
  providers: [BudgetsService],
  exports: [BudgetsService],
})
export class BudgetsModule {}
