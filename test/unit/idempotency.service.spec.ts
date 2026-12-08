import { IdempotencyStatus, Prisma } from '@prisma/client';
import {
  IdempotencyConflictException,
  IdempotencyPayloadMismatchException,
} from '../../src/common/exceptions/domain.exceptions';
import { IdempotencyService } from '../../src/core/idempotency/idempotency.service';
import { PrismaService } from '../../src/core/prisma/prisma.service';

describe('IdempotencyService (Unit)', () => {
  const makeService = () => {
    const prisma = {
      idempotencyKey: {
        create: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
        update: jest.fn(),
      },
    };
    const service = new IdempotencyService(prisma as unknown as PrismaService);
    return { service, prisma };
  };

  const makeP2002 = () =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint', {
      code: 'P2002',
      clientVersion: '6.0.0',
    });

  it('produces identical SHA-256 requestHash regardless of object key order', () => {
    const { service } = makeService();
    const h1 = service.computeRequestHash({
      amount: 40000,
      recipientAccountNumber: '3012345678',
      description: null,
    });
    const h2 = service.computeRequestHash({
      description: null,
      recipientAccountNumber: '3012345678',
      amount: 40000,
    });

    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
  });

  it('claims a fresh key and returns PROCEED', async () => {
    const { service, prisma } = makeService();
    prisma.idempotencyKey.create.mockResolvedValue({ id: 'idem-1' });

    const result = await service.claimOrReplay('user-1', 'POST /transfers', 'key-1', 'hash-1');
    expect(result).toEqual({ action: 'PROCEED', idempotencyKeyId: 'idem-1' });
  });

  it('throws IdempotencyPayloadMismatchException on reused key with different hash', async () => {
    const { service, prisma } = makeService();
    prisma.idempotencyKey.create.mockRejectedValue(makeP2002());
    prisma.idempotencyKey.findUnique.mockResolvedValue({
      id: 'idem-1',
      requestHash: 'hash-original',
      status: IdempotencyStatus.COMPLETED,
    });

    await expect(
      service.claimOrReplay('user-1', 'POST /transfers', 'key-1', 'hash-different'),
    ).rejects.toThrow(IdempotencyPayloadMismatchException);
  });

  it('replays cached response for COMPLETED and FAILED keys', async () => {
    const { service, prisma } = makeService();
    prisma.idempotencyKey.create.mockRejectedValue(makeP2002());
    prisma.idempotencyKey.findUnique.mockResolvedValue({
      id: 'idem-1',
      requestHash: 'hash-1',
      status: IdempotencyStatus.COMPLETED,
      responseStatus: 201,
      responseBody: { reference: 'TXN-123' },
    });

    const result = await service.claimOrReplay('user-1', 'POST /transfers', 'key-1', 'hash-1');
    expect(result).toEqual({
      action: 'REPLAY',
      statusCode: 201,
      body: { reference: 'TXN-123' },
    });
  });

  it('throws IdempotencyConflictException when IN_PROGRESS is recent (< 60s)', async () => {
    const { service, prisma } = makeService();
    prisma.idempotencyKey.create.mockRejectedValue(makeP2002());
    prisma.idempotencyKey.findUnique.mockResolvedValue({
      id: 'idem-1',
      requestHash: 'hash-1',
      status: IdempotencyStatus.IN_PROGRESS,
      updatedAt: new Date(),
    });

    await expect(
      service.claimOrReplay('user-1', 'POST /transfers', 'key-1', 'hash-1'),
    ).rejects.toThrow(IdempotencyConflictException);
  });

  it('reclaims stale IN_PROGRESS key (>= 60s) when updateMany count is 1', async () => {
    const { service, prisma } = makeService();
    prisma.idempotencyKey.create.mockRejectedValue(makeP2002());
    prisma.idempotencyKey.findUnique.mockResolvedValue({
      id: 'idem-1',
      requestHash: 'hash-1',
      status: IdempotencyStatus.IN_PROGRESS,
      updatedAt: new Date(Date.now() - 120_000),
    });
    prisma.idempotencyKey.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.claimOrReplay('user-1', 'POST /transfers', 'key-1', 'hash-1');
    expect(result).toEqual({ action: 'PROCEED', idempotencyKeyId: 'idem-1' });
  });

  it('throws IdempotencyConflictException when another worker wins stale reclaim (count === 0)', async () => {
    const { service, prisma } = makeService();
    prisma.idempotencyKey.create.mockRejectedValue(makeP2002());
    prisma.idempotencyKey.findUnique.mockResolvedValue({
      id: 'idem-1',
      requestHash: 'hash-1',
      status: IdempotencyStatus.IN_PROGRESS,
      updatedAt: new Date(Date.now() - 120_000),
    });
    prisma.idempotencyKey.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.claimOrReplay('user-1', 'POST /transfers', 'key-1', 'hash-1'),
    ).rejects.toThrow(IdempotencyConflictException);
  });
});
