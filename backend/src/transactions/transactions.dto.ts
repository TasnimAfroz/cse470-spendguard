import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { DeclineCode, MerchantCategory, TransactionStatus } from '../common/enums';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Filters for the transaction history screen (F9). Every field is optional. */
export class TransactionQueryDto {
  /** First day included (company timezone), YYYY-MM-DD. */
  @IsOptional() @Matches(DAY, { message: 'from must be a date like 2026-12-01' })
  from?: string;

  /** Last day included (company timezone), YYYY-MM-DD. */
  @IsOptional() @Matches(DAY, { message: 'to must be a date like 2026-12-31' })
  to?: string;

  @IsOptional() @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @IsOptional() @IsEnum(DeclineCode)
  declineCode?: DeclineCode;

  @IsOptional() @IsUUID()
  departmentId?: string;

  @IsOptional() @IsUUID()
  cardId?: string;

  @IsOptional() @IsUUID()
  holderId?: string;

  /** Part of the merchant name, case-insensitive. */
  @IsOptional() @IsString() @Length(1, 80)
  merchant?: string;

  @IsOptional() @IsEnum(MerchantCategory)
  category?: MerchantCategory;

  /** Base-currency amount range. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  minAmount?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  maxAmount?: number;

  /** F10: only charges made in this foreign currency. */
  @IsOptional() @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code' })
  currency?: string;

  @IsOptional() @IsIn(['newest', 'oldest', 'amount_desc', 'amount_asc'])
  sort?: 'newest' | 'oldest' | 'amount_desc' | 'amount_asc';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  pageSize?: number;
}
