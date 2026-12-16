import { Module } from '@nestjs/common';
import { InventorySyncController } from './inventory-sync.controller';

@Module({ controllers: [InventorySyncController] })
export class InventorySyncModule {}
