import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { DependencyController } from './dependency.controller';
import { ClientsModule } from '../clients/clients.module';
@Module({ imports: [NotificationsModule, ClientsModule], controllers: [DependencyController] })
export class ServiceModule {}
