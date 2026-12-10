import { Module } from '@nestjs/common';
import { ServiceabilityController } from './serviceability.controller';

@Module({ controllers: [ServiceabilityController] })
export class ServiceabilityModule {}
