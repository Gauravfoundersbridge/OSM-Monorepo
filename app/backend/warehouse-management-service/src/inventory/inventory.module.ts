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
import { AdjustmentsService } from './operations/adjustments.service';
import { BatchControlService } from './operations/batch-control.service';
import { HoldsService } from './operations/holds.service';
import { MovesService } from './operations/moves.service';
import { OperationsController } from './operations/operations.controller';
import { ReplenishmentService } from './operations/replenishment.service';

const OPERATIONS = [
  HoldsService,
  AdjustmentsService,
  MovesService,
  ReplenishmentService,
  BatchControlService,
];

/**
 * P3 — the stock engine: ledger, positions, batches, reservations, invariants.
 * P4 — inventory operations: holds, adjustments, moves, replenishment, batch control.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Batch, Reservation])],
  controllers: [InventoryController, OperationsController],
  providers: [
    LedgerService,
    InventoryQueryService,
    StockCommandsService,
    ReservationsService,
    InvariantsService,
    ...OPERATIONS,
  ],
  exports: [
    LedgerService,
    InventoryQueryService,
    StockCommandsService,
    ReservationsService,
    InvariantsService,
    ...OPERATIONS,
  ],
})
export class InventoryModule {}
