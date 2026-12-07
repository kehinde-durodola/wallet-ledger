import { LedgerAccountType, NormalBalance, PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/common/utils/password.util';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const adminEmail = (process.env.SEED_ADMIN_EMAIL ?? 'admin@walletledger.local').trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'AdminPassword123!';
  const adminName = process.env.SEED_ADMIN_NAME ?? 'Platform Administrator';

  const passwordHash = await hashPassword(adminPassword);

  await prisma.admin.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      email: adminEmail,
      passwordHash,
      fullName: adminName,
      isActive: true,
    },
  });

  const systemAccounts: Array<{
    code: string;
    name: string;
    accountType: LedgerAccountType;
    normalBalance: NormalBalance;
  }> = [
    {
      code: 'SYS_SIGNUP_BONUS_EXPENSE',
      name: 'Signup Bonus Expense',
      accountType: LedgerAccountType.EXPENSE,
      normalBalance: NormalBalance.DEBIT,
    },
    {
      code: 'SYS_TRANSFER_FEE_REVENUE',
      name: 'Transfer Fee Revenue',
      accountType: LedgerAccountType.REVENUE,
      normalBalance: NormalBalance.CREDIT,
    },
    {
      code: 'SYS_PAYSTACK_CLEARING',
      name: 'Paystack Clearing Asset',
      accountType: LedgerAccountType.ASSET,
      normalBalance: NormalBalance.DEBIT,
    },
  ];

  for (const account of systemAccounts) {
    await prisma.ledgerAccount.upsert({
      where: { code: account.code },
      update: {},
      create: {
        code: account.code,
        name: account.name,
        accountType: account.accountType,
        normalBalance: account.normalBalance,
        currency: 'NGN',
        balance: 0n,
      },
    });
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
