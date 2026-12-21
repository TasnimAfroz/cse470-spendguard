import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccountingPeriod } from './accounting-period.entity';
import { AccountingController } from './accounting.controller';
import { AccountingService } from './accounting.service';

/** F19 – Accounting Export & Period Close. */
@Module({
  imports: [TypeOrmModule.forFeature([AccountingPeriod])],
  controllers: [AccountingController],
  providers: [AccountingService],
  exports: [AccountingService],
})
export class AccountingModule {}
