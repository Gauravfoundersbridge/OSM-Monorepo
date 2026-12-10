import { Module } from '@nestjs/common';
import { RtoController } from './rto.controller';

@Module({ controllers: [RtoController] })
export class RtoModule {}
