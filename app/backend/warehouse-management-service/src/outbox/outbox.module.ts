import { BullModule } from '@nestjs/bull';
import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OutboxEvent } from './entities/outbox-event.entity';
import { OutboxRelayService, WMS_EVENTS_QUEUE } from './outbox-relay.service';
import { OutboxService } from './outbox.service';

const wmsEventsQueue = BullModule.registerQueue({ name: WMS_EVENTS_QUEUE });

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([OutboxEvent]), wmsEventsQueue],
  providers: [OutboxService, OutboxRelayService],
  // The queue is exported so other modules (system status) can read job counts.
  exports: [OutboxService, OutboxRelayService, wmsEventsQueue],
})
export class OutboxModule {}
