import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Batch } from './entities/batch.entity';
import { Reservation } from './entities/reservation.entity';
import { InventoryQueryService } from './inventory-query.service';
import { InventoryController } from './inventory.controller';
import { InvariantsService } from './invariants.service';
import { LedgerService } from './ledger/ledger.service';
import { ReservationsService } from './reservations/reservations.service';
import { StockCommandsService } from './stock-commands.service';

/** P3 — the stock engine: ledger, positions, batches, reservations, invariants. */
@Module({
  imports: [TypeOrmModule.forFeature([Batch, Reservation])],
  controllers: [InventoryController],
  providers: [
    LedgerService,
    InventoryQueryService,
    StockCommandsService,
    ReservationsService,
    InvariantsService,
  ],
  exports: [
    LedgerService,
    InventoryQueryService,
    StockCommandsService,
    ReservationsService,
    InvariantsService,
  ],
})
export class InventoryModule {}
