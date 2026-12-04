import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { SchedulerTasks } from './scheduler.tasks';
@Module({
  imports: [BullModule.registerQueue({ name: 'notifications' })],
  providers: [SchedulerTasks],
})
export class SchedulerModule {}
