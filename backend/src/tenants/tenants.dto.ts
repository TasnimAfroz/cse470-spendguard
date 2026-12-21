import { IsEmail, IsIn, IsInt, IsNumber, Min, IsOptional, IsPositive, IsString, Length, Max, MinLength, Validate, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';

@ValidatorConstraint({ name: 'timezone' })
class IsTimezone implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (typeof value !== 'string') return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }
  defaultMessage() {
    return 'timezone must be a valid IANA timezone such as Asia/Dhaka';
  }
}

export class RegisterCompanyDto {
  @IsString()
  @Length(2, 100)
  companyName: string;

  @IsOptional()
  @IsIn(['BDT', 'USD', 'EUR', 'GBP'])
  baseCurrency?: string;

  @IsOptional()
  @Validate(IsTimezone)
  timezone?: string;

  @IsString()
  @Length(2, 100)
  adminName: string;

  @IsEmail()
  adminEmail: string;

  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters' })
  adminPassword: string;
}

export class UpdateCompanyDto {
  @IsOptional()
  @IsString()
  @Length(2, 100)
  name?: string;

  @IsOptional()
  @Validate(IsTimezone)
  timezone?: string;

  /** F12: limit-increase requests above this amount need finance approval too. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(100_000_000)
  limitEscalationThreshold?: number;

  /** F14: charges of at least this amount need a receipt. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  receiptRequiredAbove?: number;

  /** F14: days allowed to upload a receipt. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  receiptDeadlineDays?: number;
}
