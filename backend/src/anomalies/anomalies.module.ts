import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CardsModule } from '../cards/cards.module';
import { AnomaliesController } from './anomalies.controller';
import { AnomaliesService } from './anomalies.service';
import { AnomalyAlert } from './anomaly-alert.entity';

/** F17 – Anomaly Detection & Alerts (Strategy pattern rules in rules/). */
@Module({
  imports: [TypeOrmModule.forFeature([AnomalyAlert]), CardsModule],
  controllers: [AnomaliesController],
  providers: [AnomaliesService],
  exports: [AnomaliesService],
})
export class AnomaliesModule {}
