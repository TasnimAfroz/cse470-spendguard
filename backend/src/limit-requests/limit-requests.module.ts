import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LimitRequestsController } from './limit-requests.controller';
import { LimitRequest } from './limit-request.entity';
import { LimitRequestsService } from './limit-requests.service';

/** F12 – Limit Increase Request Workflow (State pattern). */
@Module({
  imports: [TypeOrmModule.forFeature([LimitRequest])],
  controllers: [LimitRequestsController],
  providers: [LimitRequestsService],
})
export class LimitRequestsModule {}
