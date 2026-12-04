import { Module } from '@nestjs/common';
import { DependencyController } from './reconciliation_service.controller';
import { ClientsModule } from '../clients/clients.module';
@Module({ imports: [ClientsModule], controllers: [DependencyController] })
export class ServiceModule {}
