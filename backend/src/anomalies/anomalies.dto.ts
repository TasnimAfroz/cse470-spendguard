import { IsEnum, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { AlertOutcome, AlertSeverity, AlertStatus } from '../common/enums';

export class AlertQueryDto {
  @IsOptional()
  @IsIn(Object.values(AlertStatus))
  status?: AlertStatus;

  @IsOptional()
  @IsIn(Object.values(AlertSeverity))
  severity?: AlertSeverity;
}

export class AcknowledgeAlertDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class ResolveAlertDto {
  @IsEnum(AlertOutcome)
  outcome: AlertOutcome;

  @IsString()
  @Length(3, 300, { message: 'Say in 3–300 characters what you found' })
  note: string;
}
