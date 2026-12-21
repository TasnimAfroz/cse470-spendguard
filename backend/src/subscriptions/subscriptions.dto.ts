import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { DriftStatus } from '../common/enums';

export class DriftQueryDto {
  @IsOptional()
  @IsIn(Object.values(DriftStatus))
  status?: DriftStatus;
}

export class DriftDecisionDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}
