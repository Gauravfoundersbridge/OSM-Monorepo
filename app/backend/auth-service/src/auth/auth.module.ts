import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { ClientsModule } from '../clients/clients.module';
@Module({ imports: [ClientsModule], controllers: [AuthController] })
export class ServiceModule {}
