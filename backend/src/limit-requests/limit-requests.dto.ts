import { IsDateString, IsEnum, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Length, Max } from 'class-validator';
import { LimitRequestStatus, LimitType } from '../common/enums';

export class CreateLimitRequestDto {
  @IsUUID()
  cardId: string;

  @IsEnum(LimitType)
  limitType: LimitType;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(100_000_000)
  requestedLimit: number;

  @IsString()
  @Length(10, 500, { message: 'Please explain the need in at least 10 characters' })
  justification: string;

  /** When the temporary increase ends (max 90 days ahead). */
  @IsDateString()
  endsAt: string;
}

export class DecisionDto {
  @IsOptional()
  @IsString()
  @Length(0, 300)
  note?: string;
}

export class RejectDto {
  @IsString()
  @Length(3, 300, { message: 'A reason of at least 3 characters is required to reject' })
  note: string;
}

export class LimitRequestQueryDto {
  @IsOptional()
  @IsEnum(LimitRequestStatus)
  status?: LimitRequestStatus;

  @IsOptional()
  @IsUUID()
  cardId?: string;
}
