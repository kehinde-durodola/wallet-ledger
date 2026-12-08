import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';

export const NOTIFICATIONS_QUEUE = 'notifications';

interface RawOutboxRow {
  id: string;
  event_type: string;
  payload: Prisma.JsonValue;
}

@Injectable()
export class OutboxPoller implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxPoller.name);
  private intervalHandle: NodeJS.Timeout | null = null;
  private isPolling = false;
  private isShuttingDown = false;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(NOTIFICATIONS_QUEUE) private readonly notificationsQueue: Queue,
  ) {}

  onModuleInit(): void {
    this.intervalHandle = setInterval(() => {
      void this.pollBatch();
    }, 3000);
    this.intervalHandle.unref();
  }

  onModuleDestroy(): void {
    this.isShuttingDown = true;
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  async pollBatch(): Promise<void> {
    if (this.isPolling || this.isShuttingDown) {
      return;
    }
    this.isPolling = true;

    try {
      const leasedEvents = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<RawOutboxRow[]>(
          Prisma.sql`
            SELECT id, event_type, payload
            FROM outbox_events
            WHERE status = 'PENDING'
              AND (next_retry_at IS NULL OR next_retry_at <= NOW())
            ORDER BY created_at ASC
            LIMIT 50
            FOR UPDATE SKIP LOCKED
          `,
        );

        if (rows.length === 0) {
          return [];
        }

        const ids = rows.map((row) => row.id);
        await tx.$executeRaw(
          Prisma.sql`
            UPDATE outbox_events
            SET next_retry_at = NOW() + INTERVAL '30 seconds'
            WHERE id = ANY(${ids}::uuid[])
          `,
        );

        return rows;
      });

      for (const event of leasedEvents) {
        await this.notificationsQueue.add(
          event.event_type,
          {
            outboxEventId: event.id,
            eventType: event.event_type,
            payload: event.payload,
          },
          {
            jobId: event.id,
            removeOnComplete: true,
            removeOnFail: 100,
          },
        );
      }
    } catch (error: unknown) {
      if (!this.isShuttingDown) {
        this.logger.error(
          'Outbox polling batch failed',
          error instanceof Error ? error.stack : String(error),
        );
      }
    } finally {
      this.isPolling = false;
    }
  }
}
