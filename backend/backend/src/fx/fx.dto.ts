import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsNumber, IsOptional, IsPositive, Matches, Max, Min } from 'class-validator';

/** Create or replace the rate of one currency (finance only). */
export class SetFxRateDto {
  /** BDT per 1 unit of the foreign currency. */
  @IsNumber({ maxDecimalPlaces: 6 })
  @IsPositive()
  @Max(1_000_000)
  rateToBase: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(20)
  markupPercent?: number;

  /** When the rate was published. Defaults to now. Cannot be in the future. */
  @IsOptional()
  @IsDateString()
  asOf?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(24 * 30)
  validForHours?: number;
}

export class QuoteQueryDto {
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter code' })
  currency: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;
}
