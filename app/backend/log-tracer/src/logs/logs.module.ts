import { Module } from '@nestjs/common';
import { LogsController } from './logs.controller';
import { ClientsModule } from '../clients/clients.module';
@Module({ imports: [ClientsModule], controllers: [LogsController] })
export class ServiceModule {}
