import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

export class AuditQueryDto {
  @IsOptional() @IsString() @MaxLength(60)
  action?: string;

  @IsOptional() @IsString() @MaxLength(60)
  entityType?: string;

  @IsOptional() @IsUUID()
  actorId?: string;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(10) @Max(200)
  pageSize?: number;
}

export class CheckpointDto {
  @IsOptional() @IsString() @MaxLength(200)
  note?: string;
}
