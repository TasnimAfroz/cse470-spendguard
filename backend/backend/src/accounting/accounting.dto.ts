import { IsBoolean, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export class ClosePeriodDto {
  /** Must be true when the preview listed warnings (they are stored with the period). */
  @IsOptional()
  @IsBoolean()
  acknowledgeWarnings?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class ReopenPeriodDto {
  @IsString()
  @Length(5, 300, { message: 'Give a reason of 5–300 characters' })
  reason: string;
}

export class ExportQueryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from must be YYYY-MM-DD' })
  from: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to must be YYYY-MM-DD' })
  to: string;
}
