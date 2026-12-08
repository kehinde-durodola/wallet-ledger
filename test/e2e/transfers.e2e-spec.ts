import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { PrismaService } from '../../src/core/prisma/prisma.service';
import { createE2eApp, resetDatabase } from './test-helpers';

describe('Transfers & Concurrency (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const setup = await createE2eApp();
    app = setup.app;
    prisma = setup.prisma;
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
  });

  afterAll(async () => {
    await app.close();
  });

  const registerUser = async (email: string, firstName: string, lastName: string) => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email,
        password: 'Password123!',
        firstName,
        lastName,
      })
      .expect(201);
    return {
      token: res.body.accessToken as string,
      accountNumber: res.body.wallet.accountNumber as string,
      userId: res.body.user.id as string,
    };
  };

  it('executes P2P transfer with fee, updates balances, and records statements', async () => {
    const ada = await registerUser('ada.tx@example.com', 'Ada', 'Lovelace');
    const bob = await registerUser('bob.tx@example.com', 'Bob', 'Builder');

    const transferRes = await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${ada.token}`)
      .set('Idempotency-Key', 'tx-happy-1')
      .send({
        recipientAccountNumber: bob.accountNumber,
        amount: 40_000,
        description: 'Lunch',
      })
      .expect(201);

    expect(transferRes.body.amount).toBe(40_000);
    expect(transferRes.body.fee).toBe(1_000);
    expect(transferRes.body.totalDebited).toBe(41_000);
    expect(transferRes.body.balanceAfter).toBe(59_000);

    const bobWallet = await request(app.getHttpServer())
      .get('/wallets/me')
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(200);

    expect(bobWallet.body.balance).toBe(140_000);

    const adaHistory = await request(app.getHttpServer())
      .get('/wallets/me/transactions')
      .set('Authorization', `Bearer ${ada.token}`)
      .expect(200);

    expect(adaHistory.body.items[0].direction).toBe('DEBIT');
    expect(adaHistory.body.items[0].impactAmount).toBe(41_000);
    expect(adaHistory.body.items[0].balanceBefore).toBe(100_000);
    expect(adaHistory.body.items[0].balanceAfter).toBe(59_000);
  });

  it('rejects self-transfers and insufficient funds', async () => {
    const ada = await registerUser('ada.err@example.com', 'Ada', 'Lovelace');
    const bob = await registerUser('bob.err@example.com', 'Bob', 'Builder');

    await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${ada.token}`)
      .set('Idempotency-Key', 'self-1')
      .send({
        recipientAccountNumber: ada.accountNumber,
        amount: 10_000,
      })
      .expect(422);

    const lowRes = await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${ada.token}`)
      .set('Idempotency-Key', 'insuff-1')
      .send({
        recipientAccountNumber: bob.accountNumber,
        amount: 100_000,
      })
      .expect(422);

    expect(lowRes.body.errorCode).toBe('INSUFFICIENT_FUNDS');
  });

  it('prevents double-spending under 5 concurrent transfer requests', async () => {
    const ada = await registerUser('ada.race@example.com', 'Ada', 'Race');
    const bob = await registerUser('bob.race@example.com', 'Bob', 'Race');

    const responses = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        request(app.getHttpServer())
          .post('/transfers')
          .set('Authorization', `Bearer ${ada.token}`)
          .set('Idempotency-Key', `race-key-${i}`)
          .send({
            recipientAccountNumber: bob.accountNumber,
            amount: 60_000,
          }),
      ),
    );

    const successes = responses.filter((r) => r.status === 201);
    const failures = responses.filter((r) => r.status === 422);

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(4);

    const adaWallet = await request(app.getHttpServer())
      .get('/wallets/me')
      .set('Authorization', `Bearer ${ada.token}`)
      .expect(200);

    expect(adaWallet.body.balance).toBe(39_000);
  });

  it('handles simultaneous bidirectional A -> B and B -> A transfers without deadlocks', async () => {
    const ada = await registerUser('ada.bidir@example.com', 'Ada', 'Bi');
    const bob = await registerUser('bob.bidir@example.com', 'Bob', 'Bi');

    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/transfers')
        .set('Authorization', `Bearer ${ada.token}`)
        .set('Idempotency-Key', 'bidir-a-b')
        .send({ recipientAccountNumber: bob.accountNumber, amount: 30_000 }),
      request(app.getHttpServer())
        .post('/transfers')
        .set('Authorization', `Bearer ${bob.token}`)
        .set('Idempotency-Key', 'bidir-b-a')
        .send({ recipientAccountNumber: ada.accountNumber, amount: 20_000 }),
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);

    const [adaWallet, bobWallet] = await Promise.all([
      request(app.getHttpServer()).get('/wallets/me').set('Authorization', `Bearer ${ada.token}`),
      request(app.getHttpServer()).get('/wallets/me').set('Authorization', `Bearer ${bob.token}`),
    ]);

    expect(adaWallet.body.balance).toBe(89_000);
    expect(bobWallet.body.balance).toBe(109_000);
  });
});
