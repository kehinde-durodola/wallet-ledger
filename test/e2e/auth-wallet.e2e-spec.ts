import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { PrismaService } from '../../src/core/prisma/prisma.service';
import { createE2eApp, resetDatabase } from './test-helpers';

describe('Auth, Users & Wallets (E2E)', () => {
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

  it('registers a user, grants ₦1,000 signup bonus, and verifies wallet & statement', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: '  Ada@Example.com ',
        password: 'Password123!',
        firstName: 'Ada',
        lastName: 'Lovelace',
      })
      .expect(201);

    expect(res.body.accessToken).toBeDefined();
    expect(res.body.user.email).toBe('ada@example.com');
    expect(res.body.wallet.balance).toBe(100_000);
    expect(res.body.wallet.tier).toBe('TIER_1');
    expect(res.body.wallet.accountNumber).toMatch(/^30\d{8}$/);

    const token = res.body.accessToken as string;

    const walletRes = await request(app.getHttpServer())
      .get('/wallets/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(walletRes.body.balance).toBe(100_000);
    expect(walletRes.body.limits.remainingDailyLimit).toBe(2_000_000);

    const lookupRes = await request(app.getHttpServer())
      .get(`/wallets/lookup?accountNumber=${res.body.wallet.accountNumber}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(lookupRes.body).toEqual({
      accountNumber: res.body.wallet.accountNumber,
      accountName: 'Ada Lovelace',
    });

    const historyRes = await request(app.getHttpServer())
      .get('/wallets/me/transactions?page=1&limit=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(historyRes.body.items).toHaveLength(1);
    const entry = historyRes.body.items[0];
    expect(entry.type).toBe('SIGNUP_BONUS');
    expect(entry.direction).toBe('CREDIT');
    expect(entry.impactAmount).toBe(100_000);
    expect(entry.balanceBefore).toBe(0);
    expect(entry.balanceAfter).toBe(100_000);

    const receiptRes = await request(app.getHttpServer())
      .get(`/wallets/me/transactions/${entry.reference}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(receiptRes.body.reference).toBe(entry.reference);
  });

  it('rejects duplicate email registration and mass-assignment fields', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'ada@example.com',
        password: 'Password123!',
        firstName: 'Ada',
        lastName: 'Lovelace',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'ADA@example.com',
        password: 'Password123!',
        firstName: 'Ada',
        lastName: 'Lovelace',
      })
      .expect(409);

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'hacker@example.com',
        password: 'Password123!',
        firstName: 'Hack',
        lastName: 'Er',
        tier: 'TIER_3',
      })
      .expect(400);
  });

  it('skips signup bonus when global promo budget is exhausted', async () => {
    await prisma.ledgerAccount.update({
      where: { code: 'SYS_SIGNUP_BONUS_EXPENSE' },
      data: { balance: 10_000_000n },
    });

    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'lateuser@example.com',
        password: 'Password123!',
        firstName: 'Late',
        lastName: 'User',
      })
      .expect(201);

    expect(res.body.wallet.balance).toBe(0);
  });

  it('revokes old JWT immediately when password is changed', async () => {
    const reg = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'security@example.com',
        password: 'Password123!',
        firstName: 'Sec',
        lastName: 'User',
      })
      .expect(201);

    const oldToken = reg.body.accessToken as string;

    await request(app.getHttpServer())
      .patch('/users/me/password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({
        currentPassword: 'Password123!',
        newPassword: 'Password123!',
      })
      .expect(400);

    await request(app.getHttpServer())
      .patch('/users/me/password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({
        currentPassword: 'Password123!',
        newPassword: 'NewPassword456!',
      })
      .expect(200);

    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${oldToken}`)
      .expect(401);

    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({
        email: 'security@example.com',
        password: 'NewPassword456!',
      })
      .expect(200);

    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
      .expect(200);
  });
});
