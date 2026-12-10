import { Module } from '@nestjs/common';
import { BullModule, getQueueToken } from '@nestjs/bull';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Queue } from 'bull';
import { OUTBOX_DISPATCH_ENABLED, OUTBOX_QUEUE_MAP, OutboxDispatcher } from './outbox-dispatcher';
import { OutboxEvent } from './outbox-event.entity';
import { OUTBOX_QUEUES } from './outbox-routing';
import { ProcessedEvent } from './processed-event.entity';

const queueNames = Object.values(OUTBOX_QUEUES);

/** Publishes `outbox_events` rows to the subscriber queues (Build Spec 1 §12). */
@Module({
  imports: [
    TypeOrmModule.forFeature([OutboxEvent, ProcessedEvent]),
    BullModule.registerQueue(...queueNames.map((name) => ({ name }))),
  ],
  providers: [
    {
      provide: OUTBOX_QUEUE_MAP,
      inject: queueNames.map((name) => getQueueToken(name)),
      useFactory: (...queues: Queue[]): Record<string, Queue> =>
        Object.fromEntries(queueNames.map((name, i) => [name, queues[i]])),
    },
    {
      // Unit and e2e tests must not poll a real database.
      provide: OUTBOX_DISPATCH_ENABLED,
      inject: [ConfigService],
      useFactory: (config: ConfigService): boolean => config.get<string>('NODE_ENV') !== 'test',
    },
    OutboxDispatcher,
  ],
  exports: [OutboxDispatcher],
})
export class OutboxModule {}
