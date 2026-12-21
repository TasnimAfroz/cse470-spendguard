import { IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Length, Max, MaxLength, Min } from 'class-validator';
import { OverrideStatus } from '../common/enums';

export class CreateOverrideDto {
  @IsUUID()
  cardId: string;

  @IsString()
  @Length(10, 300, { message: 'reason must be 10–300 characters' })
  reason: string;

  /** The single charge may be at most this much (base currency). */
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(10_000_000)
  maxAmount: number;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  merchantName?: string;

  /** How long the code stays valid: 1 to 24 hours. */
  @IsInt()
  @Min(1)
  @Max(24)
  validForHours: number;

  /** Step-up confirmation: the admin types their own password again. */
  @IsString()
  @Length(1, 200)
  confirmPassword: string;
}

export class RevokeOverrideDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class OverrideQueryDto {
  @IsOptional()
  @IsIn(Object.values(OverrideStatus))
  status?: OverrideStatus;
}
