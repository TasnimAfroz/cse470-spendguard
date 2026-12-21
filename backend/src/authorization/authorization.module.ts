import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AnomaliesModule } from '../anomalies/anomalies.module';
import { BudgetsModule } from '../budgets/budgets.module';
import { CardsModule } from '../cards/cards.module';
import { FxModule } from '../fx/fx.module';
import { OverridesModule } from '../overrides/overrides.module';
import { ReceiptsModule } from '../receipts/receipts.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { WalletsModule } from '../wallets/wallets.module';
import { AuthorizationController } from './authorization.controller';
import { AuthorizationService } from './authorization.service';
import { CardTransaction } from './card-transaction.entity';

@Module({
  imports: [TypeOrmModule.forFeature([CardTransaction]), CardsModule, WalletsModule, FxModule, BudgetsModule, OverridesModule, ReceiptsModule, SubscriptionsModule, AnomaliesModule],
  controllers: [AuthorizationController],
  providers: [AuthorizationService],
})
export class AuthorizationModule {}
