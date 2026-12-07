import { Injectable } from '@nestjs/common';
import { OutboxStatus, Prisma } from '@prisma/client';

export type OutboxEventType =
  | 'USER_REGISTERED'
  | 'TRANSFER_POSTED'
  | 'TRANSACTION_REVERSED';

export interface EmitOutboxEventInput {
  aggregateType: string;
  aggregateId: string;
  eventType: OutboxEventType;
  payload: Prisma.InputJsonValue;
}

@Injectable()
export class OutboxService {
  async emit(tx: Prisma.TransactionClient, input: EmitOutboxEventInput): Promise<void> {
    await tx.outboxEvent.create({
      data: {
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        eventType: input.eventType,
        payload: input.payload,
        status: OutboxStatus.PENDING,
      },
    });
  }
}
