import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { NotificationProcessor } from './notification.processor';
import { NOTIFICATIONS_QUEUE, OutboxPoller } from './outbox.poller';
import { OutboxService } from './outbox.service';

@Module({
  imports: [
    BullModule.registerQueue({
      name: NOTIFICATIONS_QUEUE,
    }),
  ],
  providers: [OutboxService, OutboxPoller, NotificationProcessor],
  exports: [OutboxService],
})
export class OutboxModule {}
