import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { PrismaService } from '../../src/core/prisma/prisma.service';
import { createE2eApp, resetDatabase } from './test-helpers';

describe('Admin Controls, Reversals & Ledger Integrity (E2E)', () => {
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

  const loginAdmin = async () => {
    const res = await request(app.getHttpServer())
      .post('/admin/auth/login')
      .send({
        email: process.env.SEED_ADMIN_EMAIL ?? 'admin@walletledger.local',
        password: process.env.SEED_ADMIN_PASSWORD ?? 'AdminPassword123!',
      })
      .expect(200);
    return res.body.accessToken as string;
  };

  const registerUser = async (email: string, firstName: string) => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email,
        password: 'Password123!',
        firstName,
        lastName: 'Tester',
      })
      .expect(201);
    return {
      token: res.body.accessToken as string,
      userId: res.body.user.id as string,
      walletId: res.body.wallet.id as string,
      accountNumber: res.body.wallet.accountNumber as string,
    };
  };

  it('isolates customer JWT from admin routes and enforces PND/tier controls', async () => {
    const adminToken = await loginAdmin();
    const ada = await registerUser('ada.admin@example.com', 'Ada');
    const bob = await registerUser('bob.admin@example.com', 'Bob');

    await request(app.getHttpServer())
      .get('/admin/users')
      .set('Authorization', `Bearer ${ada.token}`)
      .expect(401);

    await request(app.getHttpServer())
      .patch(`/admin/wallets/${ada.walletId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PND', reason: 'Hold for review' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${ada.token}`)
      .set('Idempotency-Key', 'pnd-send-1')
      .send({ recipientAccountNumber: bob.accountNumber, amount: 10_000 })
      .expect(422);

    await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${bob.token}`)
      .set('Idempotency-Key', 'pnd-receive-1')
      .send({ recipientAccountNumber: ada.accountNumber, amount: 10_000 })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/admin/wallets/${ada.walletId}/tier`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tier: 'TIER_2', reason: 'Upgrade tier' })
      .expect(200);

    const adaWallet = await request(app.getHttpServer())
      .get('/wallets/me')
      .set('Authorization', `Bearer ${ada.token}`)
      .expect(200);

    expect(adaWallet.body.tier).toBe('TIER_2');
    expect(adaWallet.body.limits.dailyTransferLimit).toBe(20_000_000);
  });

  it('enforces force=false rejection and force=true overdraft + auto-recovery on reversal', async () => {
    const adminToken = await loginAdmin();
    const ada = await registerUser('ada.rev@example.com', 'Ada');
    const bob = await registerUser('bob.rev@example.com', 'Bob');
    const charlie = await registerUser('charlie.rev@example.com', 'Charlie');

    const txRes = await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${ada.token}`)
      .set('Idempotency-Key', 'rev-orig-1')
      .send({ recipientAccountNumber: bob.accountNumber, amount: 80_000 })
      .expect(201);

    const txId = txRes.body.transactionId as string;

    await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${bob.token}`)
      .set('Idempotency-Key', 'rev-spend-1')
      .send({ recipientAccountNumber: charlie.accountNumber, amount: 150_000 })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/admin/transactions/${txId}/reverse`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Try safe reversal', force: false })
      .expect(409);

    const forceRes = await request(app.getHttpServer())
      .post(`/admin/transactions/${txId}/reverse`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Fraud recovery', force: true })
      .expect(201);

    expect(forceRes.body.forced).toBe(true);
    expect(forceRes.body.recipientBalanceAfter).toBe(-51_000);

    await request(app.getHttpServer())
      .post(`/admin/transactions/${txId}/reverse`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Double reverse attempt', force: true })
      .expect(409);

    await request(app.getHttpServer())
      .post('/transfers')
      .set('Authorization', `Bearer ${charlie.token}`)
      .set('Idempotency-Key', 'recover-1')
      .send({ recipientAccountNumber: bob.accountNumber, amount: 100_000 })
      .expect(201);

    const bobWallet = await request(app.getHttpServer())
      .get('/wallets/me')
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(200);

    expect(bobWallet.body.balance).toBe(49_000);

    const integrityRes = await request(app.getHttpServer())
      .get('/admin/ledger/integrity-check')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(integrityRes.body.healthy).toBe(true);
    expect(integrityRes.body.globalDifference).toBe(0);
    expect(integrityRes.body.mismatches).toEqual([]);

    const auditRes = await request(app.getHttpServer())
      .get('/admin/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(auditRes.body.items.length).toBeGreaterThanOrEqual(1);
    expect(auditRes.body.items[0].action).toBe('REVERSE_TRANSACTION');
  });
});
