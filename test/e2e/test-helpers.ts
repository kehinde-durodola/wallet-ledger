import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { PrismaService } from '../../src/core/prisma/prisma.service';

export async function createE2eApp(): Promise<{
  app: INestApplication;
  prisma: PrismaService;
}> {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new DomainExceptionFilter());
  await app.init();

  const prisma = app.get(PrismaService);
  return { app, prisma };
}

export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      admin_audit_logs,
      outbox_events,
      ledger_entries,
      external_fundings,
      transactions,
      idempotency_keys,
      wallets,
      users
    RESTART IDENTITY CASCADE;
  `);

  await prisma.ledgerAccount.deleteMany({
    where: { code: null },
  });

  await prisma.ledgerAccount.updateMany({
    where: { code: { not: null } },
    data: { balance: 0n },
  });
}
