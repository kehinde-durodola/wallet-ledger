import { Injectable } from '@nestjs/common';
import { IdempotencyStatus, Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import {
  IdempotencyConflictException,
  IdempotencyPayloadMismatchException,
} from '../../common/exceptions/domain.exceptions';
import { PrismaService } from '../prisma/prisma.service';

export type ClaimIdempotencyResult =
  | { action: 'PROCEED'; idempotencyKeyId: string }
  | { action: 'REPLAY'; statusCode: number; body: unknown };

const STALE_IN_PROGRESS_MS = 60_000;
const KEY_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  computeRequestHash(payload: unknown): string {
    const canonical = this.canonicalize(payload);
    return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  }

  async claimOrReplay(
    userId: string,
    requestPath: string,
    key: string,
    requestHash: string,
  ): Promise<ClaimIdempotencyResult> {
    const expiresAt = new Date(Date.now() + KEY_TTL_MS);

    try {
      const created = await this.prisma.idempotencyKey.create({
        data: {
          userId,
          requestPath,
          key,
          requestHash,
          status: IdempotencyStatus.IN_PROGRESS,
          expiresAt,
        },
      });
      return { action: 'PROCEED', idempotencyKeyId: created.id };
    } catch (error: unknown) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
    }

    const existing = await this.prisma.idempotencyKey.findUnique({
      where: {
        userId_requestPath_key: { userId, requestPath, key },
      },
    });

    if (!existing) {
      throw new IdempotencyConflictException();
    }

    if (existing.requestHash !== requestHash) {
      throw new IdempotencyPayloadMismatchException();
    }

    if (
      existing.status === IdempotencyStatus.COMPLETED ||
      existing.status === IdempotencyStatus.FAILED
    ) {
      return {
        action: 'REPLAY',
        statusCode: existing.responseStatus ?? 200,
        body: existing.responseBody,
      };
    }

    const staleCutoff = new Date(Date.now() - STALE_IN_PROGRESS_MS);
    if (existing.updatedAt >= staleCutoff) {
      throw new IdempotencyConflictException();
    }

    const reclaimed = await this.prisma.idempotencyKey.updateMany({
      where: {
        id: existing.id,
        status: IdempotencyStatus.IN_PROGRESS,
        updatedAt: { lt: staleCutoff },
      },
      data: { updatedAt: new Date() },
    });

    if (reclaimed.count !== 1) {
      throw new IdempotencyConflictException();
    }

    return { action: 'PROCEED', idempotencyKeyId: existing.id };
  }

  async markCompleted(
    tx: Prisma.TransactionClient,
    idempotencyKeyId: string,
    statusCode: number,
    body: Prisma.InputJsonValue,
  ): Promise<void> {
    await tx.idempotencyKey.update({
      where: { id: idempotencyKeyId },
      data: {
        status: IdempotencyStatus.COMPLETED,
        responseStatus: statusCode,
        responseBody: body,
      },
    });
  }

  async markFailed(
    idempotencyKeyId: string,
    statusCode: number,
    body: Prisma.InputJsonValue,
  ): Promise<void> {
    await this.prisma.idempotencyKey.update({
      where: { id: idempotencyKeyId },
      data: {
        status: IdempotencyStatus.FAILED,
        responseStatus: statusCode,
        responseBody: body,
      },
    });
  }

  private canonicalize(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.canonicalize(item));
    }
    if (value !== null && typeof value === 'object') {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        sorted[k] = this.canonicalize((value as Record<string, unknown>)[k]);
      }
      return sorted;
    }
    return value;
  }
}
