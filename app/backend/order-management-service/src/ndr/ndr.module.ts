import { Module } from '@nestjs/common';
import { NdrController } from './ndr.controller';

@Module({ controllers: [NdrController] })
export class NdrModule {}
