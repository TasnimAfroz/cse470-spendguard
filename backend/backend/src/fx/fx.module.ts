import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FxController } from './fx.controller';
import { FxRate } from './fx-rate.entity';
import { FxService } from './fx.service';

/** F10 – Multi-Currency Conversion. FxService is exported so the authorization engine can convert charges. */
@Module({
  imports: [TypeOrmModule.forFeature([FxRate])],
  controllers: [FxController],
  providers: [FxService],
  exports: [FxService],
})
export class FxModule {}
