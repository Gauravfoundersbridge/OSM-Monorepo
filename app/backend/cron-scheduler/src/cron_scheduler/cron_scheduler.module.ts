import { Module } from '@nestjs/common';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { DependencyController } from './dependency.controller';
import { ClientsModule } from '../clients/clients.module';
@Module({ imports: [SchedulerModule, ClientsModule], controllers: [DependencyController] })
export class ServiceModule {}
