import { IsEnum, IsNumber, IsPositive, Max } from 'class-validator';
import { BudgetPeriodType, RolloverMode } from '../common/enums';

/** Create or change a department's budget (finance only). */
export class SetBudgetDto {
  @IsEnum(BudgetPeriodType)
  periodType: BudgetPeriodType;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(1_000_000_000)
  capAmount: number;

  @IsEnum(RolloverMode)
  rolloverMode: RolloverMode;
}
