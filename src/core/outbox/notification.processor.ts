import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { OutboxStatus } from '@prisma/client';
import { Job } from 'bullmq';
import { formatNaira } from '../../common/utils/money.util';
import { PrismaService } from '../prisma/prisma.service';
import { NOTIFICATIONS_QUEUE } from './outbox.poller';

interface NotificationJobData {
  outboxEventId: string;
  eventType: string;
  payload: Record<string, unknown>;
}

const MAX_OUTBOX_ATTEMPTS = 5;

@Processor(NOTIFICATIONS_QUEUE)
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job<NotificationJobData>): Promise<void> {
    const { outboxEventId, eventType, payload } = job.data;

    try {
      this.dispatchSimulatedNotification(eventType, payload);

      await this.prisma.outboxEvent.update({
        where: { id: outboxEventId },
        data: {
          status: OutboxStatus.PROCESSED,
          processedAt: new Date(),
          nextRetryAt: null,
          lastError: null,
        },
      });
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const existing = await this.prisma.outboxEvent.findUnique({
        where: { id: outboxEventId },
        select: { attempts: true },
      });

      const nextAttempts = (existing?.attempts ?? 0) + 1;
      const exhausted = nextAttempts >= MAX_OUTBOX_ATTEMPTS;

      await this.prisma.outboxEvent.update({
        where: { id: outboxEventId },
        data: {
          attempts: nextAttempts,
          lastError: errorMessage,
          status: exhausted ? OutboxStatus.FAILED : OutboxStatus.PENDING,
          nextRetryAt: exhausted ? null : new Date(Date.now() + nextAttempts * 30_000),
        },
      });

      this.logger.warn(
        `Outbox event ${outboxEventId} (${eventType}) failed attempt ${nextAttempts}: ${errorMessage}`,
      );
    }
  }

  private dispatchSimulatedNotification(
    eventType: string,
    payload: Record<string, unknown>,
  ): void {
    if (eventType === 'USER_REGISTERED') {
      const bonus = BigInt(Number(payload.bonusAmountKobo ?? 0));
      this.logger.log(
        `Welcome ${String(payload.firstName)} (${String(payload.email)})! Wallet ${String(payload.accountNumber)} created with ${formatNaira(bonus)} bonus.`,
      );
      return;
    }

    if (eventType === 'TRANSFER_POSTED') {
      const amount = BigInt(Number(payload.amountKobo ?? 0));
      const fee = BigInt(Number(payload.feeKobo ?? 0));
      this.logger.log(
        `Transfer ${String(payload.reference)}: ${String(payload.senderName)} sent ${formatNaira(amount)} (fee ${formatNaira(fee)}) to ${String(payload.recipientName)}.`,
      );
      return;
    }

    if (eventType === 'TRANSACTION_REVERSED') {
      const amount = BigInt(Number(payload.amountKobo ?? 0));
      this.logger.log(
        `Reversal ${String(payload.reversalReference)}: Original ${String(payload.originalReference)} reversed (${formatNaira(amount)}).`,
      );
      return;
    }

    this.logger.log(`Processed outbox event ${eventType}`);
  }
}
