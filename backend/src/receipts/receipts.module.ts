import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccountingModule } from '../accounting/accounting.module';
import { OcrService } from './ocr/ocr.service';
import { Receipt } from './receipt.entity';
import { ReceiptsController } from './receipts.controller';
import { ReceiptsService } from './receipts.service';

/** F14 – Receipt Submission & Compliance, with F15 – OCR Receipt Matching (ocr/). */
@Module({
  imports: [TypeOrmModule.forFeature([Receipt]), AccountingModule],
  controllers: [ReceiptsController],
  providers: [ReceiptsService, OcrService],
  exports: [ReceiptsService],
})
export class ReceiptsModule {}
