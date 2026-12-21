import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmergencyOverride } from './emergency-override.entity';
import { OverridesController } from './overrides.controller';
import { OverridesService } from './overrides.service';

/** F13 – Emergency Admin Override. */
@Module({
  imports: [TypeOrmModule.forFeature([EmergencyOverride])],
  controllers: [OverridesController],
  providers: [OverridesService],
  exports: [OverridesService],
})
export class OverridesModule {}
