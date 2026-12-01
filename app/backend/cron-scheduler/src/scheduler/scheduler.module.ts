import { Module } from '@nestjs/common';
import { SchedulerTasks } from './scheduler.tasks';
@Module({ providers: [SchedulerTasks] })
export class SchedulerModule {}
