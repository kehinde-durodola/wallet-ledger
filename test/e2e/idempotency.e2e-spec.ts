import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { PrismaService } from '../../src/core/prisma/prisma.service';
import { createE2eApp, resetDatabase } from './test-helpers';

describe('Idempotency (E2E)', () => {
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

  it('replays completed transfer without double-debiting and rejects payload mismatch', async () => {
    const adaRes = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'ada.idem@example.com',
        password: 'Password123!',
        firstName: 'Ada',
        lastName: 'Idem',
      })
      .expect(201);

    const bobRes = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'bob.idem@example.com',
        password: 'Password123!',
        firstName: 'Bob',
        lastName: 'Idem',
      })
      .expect(201);

    const adaToken = adaRes.body.accessToken as string;
    const bobAccount = bobRes.body.wallet.accountNumber as string;

    const first = await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'idem-replay-1')
      .send({ recipientAccountNumber: bobAccount, amount: 25_000 })
      .expect(201);

    const replay = await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'idem-replay-1')
      .send({ recipientAccountNumber: bobAccount, amount: 25_000 })
      .expect(201);

    expect(replay.body.reference).toBe(first.body.reference);

    const mismatch = await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'idem-replay-1')
      .send({ recipientAccountNumber: bobAccount, amount: 50_000 })
      .expect(422);

    expect(mismatch.body.errorCode).toBe('IDEMPOTENCY_PAYLOAD_MISMATCH');

    const adaWallet = await request(app.getHttpServer())
      .get('/wallets/me')
      .set('Authorization', `Bearer ${adaToken}`)
      .expect(200);

    expect(adaWallet.body.balance).toBe(74_000);
  });

  it('replays failed 422 transfer on retry with identical key', async () => {
    const adaRes = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'ada.fail@example.com',
        password: 'Password123!',
        firstName: 'Ada',
        lastName: 'Fail',
      })
      .expect(201);

    const bobRes = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'bob.fail@example.com',
        password: 'Password123!',
        firstName: 'Bob',
        lastName: 'Fail',
      })
      .expect(201);

    const adaToken = adaRes.body.accessToken as string;
    const bobAccount = bobRes.body.wallet.accountNumber as string;

    const firstFail = await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'idem-fail-1')
      .send({ recipientAccountNumber: bobAccount, amount: 500_000 })
      .expect(422);

    expect(firstFail.body.errorCode).toBe('INSUFFICIENT_FUNDS');

    const retryFail = await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'idem-fail-1')
      .send({ recipientAccountNumber: bobAccount, amount: 500_000 })
      .expect(422);

    expect(retryFail.body.errorCode).toBe('INSUFFICIENT_FUNDS');
  });
});
