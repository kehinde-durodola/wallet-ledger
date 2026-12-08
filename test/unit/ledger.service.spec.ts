import {
  EntryDirection,
  LedgerAccountType,
  NormalBalance,
  Prisma,
  TransactionType,
} from '@prisma/client';
import {
  InsufficientFundsException,
  LedgerInvariantException,
} from '../../src/common/exceptions/domain.exceptions';
import { LedgerService } from '../../src/core/ledger/ledger.service';
import { LockedLedgerAccount } from '../../src/core/ledger/ledger.types';

describe('LedgerService (Unit)', () => {
  let service: LedgerService;

  beforeEach(() => {
    service = new LedgerService();
  });

  const makeMockTx = () => {
    const entries: Array<Record<string, unknown>> = [];
    const updates: Array<Record<string, unknown>> = [];

    const tx = {
      transaction: {
        create: jest.fn(async ({ data }) => ({
          id: 'tx-1',
          ...data,
        })),
      },
      ledgerEntry: {
        create: jest.fn(async ({ data }) => {
          const created = { id: `entry-${entries.length + 1}`, ...data };
          entries.push(created);
          return created;
        }),
      },
      ledgerAccount: {
        update: jest.fn(async ({ where, data }) => {
          updates.push({ where, data });
          return { id: where.id, ...data };
        }),
      },
    } as unknown as Prisma.TransactionClient;

    return { tx, entries, updates };
  };

  it('rejects transactions with fewer than 2 legs', async () => {
    const { tx } = makeMockTx();
    await expect(
      service.postTransaction({
        tx,
        reference: 'TXN-TEST-1',
        type: TransactionType.INTERNAL_TRANSFER,
        amount: 1000n,
        legs: [
          {
            ledgerAccountId: 'acc-1',
            direction: EntryDirection.DEBIT,
            amount: 1000n,
          },
        ],
      }),
    ).rejects.toThrow(LedgerInvariantException);
  });

  it('rejects non-positive leg amounts', async () => {
    const { tx } = makeMockTx();
    await expect(
      service.postTransaction({
        tx,
        reference: 'TXN-TEST-2',
        type: TransactionType.INTERNAL_TRANSFER,
        amount: 1000n,
        legs: [
          { ledgerAccountId: 'acc-1', direction: EntryDirection.DEBIT, amount: 0n },
          { ledgerAccountId: 'acc-2', direction: EntryDirection.CREDIT, amount: 0n },
        ],
      }),
    ).rejects.toThrow(LedgerInvariantException);
  });

  it('rejects unbalanced debits and credits', async () => {
    const { tx } = makeMockTx();
    await expect(
      service.postTransaction({
        tx,
        reference: 'TXN-TEST-3',
        type: TransactionType.INTERNAL_TRANSFER,
        amount: 1000n,
        legs: [
          { ledgerAccountId: 'acc-1', direction: EntryDirection.DEBIT, amount: 1000n },
          { ledgerAccountId: 'acc-2', direction: EntryDirection.CREDIT, amount: 900n },
        ],
      }),
    ).rejects.toThrow(LedgerInvariantException);
  });

  it('blocks LIABILITY wallet overdraft unless explicitly allowed', async () => {
    const { tx } = makeMockTx();
    const lockedAccounts = new Map<string, LockedLedgerAccount>([
      [
        'acc-sender',
        {
          id: 'acc-sender',
          code: null,
          name: 'Sender',
          accountType: LedgerAccountType.LIABILITY,
          normalBalance: NormalBalance.CREDIT,
          currency: 'NGN',
          balance: 500n,
        },
      ],
      [
        'acc-recipient',
        {
          id: 'acc-recipient',
          code: null,
          name: 'Recipient',
          accountType: LedgerAccountType.LIABILITY,
          normalBalance: NormalBalance.CREDIT,
          currency: 'NGN',
          balance: 0n,
        },
      ],
    ]);

    await expect(
      service.postTransaction({
        tx,
        reference: 'TXN-TEST-4',
        type: TransactionType.INTERNAL_TRANSFER,
        amount: 1000n,
        lockedAccounts,
        legs: [
          { ledgerAccountId: 'acc-sender', direction: EntryDirection.DEBIT, amount: 1000n },
          { ledgerAccountId: 'acc-recipient', direction: EntryDirection.CREDIT, amount: 1000n },
        ],
      }),
    ).rejects.toThrow(InsufficientFundsException);
  });

  it('allows LIABILITY overdraft when account is in allowOverdraftAccountIds', async () => {
    const { tx, entries } = makeMockTx();
    const lockedAccounts = new Map<string, LockedLedgerAccount>([
      [
        'acc-recipient',
        {
          id: 'acc-recipient',
          code: null,
          name: 'Recipient',
          accountType: LedgerAccountType.LIABILITY,
          normalBalance: NormalBalance.CREDIT,
          currency: 'NGN',
          balance: 0n,
        },
      ],
      [
        'acc-sender',
        {
          id: 'acc-sender',
          code: null,
          name: 'Sender',
          accountType: LedgerAccountType.LIABILITY,
          normalBalance: NormalBalance.CREDIT,
          currency: 'NGN',
          balance: 0n,
        },
      ],
    ]);

    const result = await service.postTransaction({
      tx,
      reference: 'TXN-TEST-5',
      type: TransactionType.REVERSAL,
      amount: 1000n,
      lockedAccounts,
      allowOverdraftAccountIds: ['acc-recipient'],
      legs: [
        { ledgerAccountId: 'acc-recipient', direction: EntryDirection.DEBIT, amount: 1000n },
        { ledgerAccountId: 'acc-sender', direction: EntryDirection.CREDIT, amount: 1000n },
      ],
    });

    expect(result.updatedAccounts.get('acc-recipient')?.balance).toBe(-1000n);
    expect(result.updatedAccounts.get('acc-sender')?.balance).toBe(1000n);
    expect(entries[0].balanceBefore).toBe(0n);
    expect(entries[0].balanceAfter).toBe(-1000n);
  });

  it('computes DEBIT-normal and CREDIT-normal balances accurately for 3-leg transfers', async () => {
    const { tx, entries } = makeMockTx();
    const lockedAccounts = new Map<string, LockedLedgerAccount>([
      [
        'acc-sender',
        {
          id: 'acc-sender',
          code: null,
          name: 'Sender',
          accountType: LedgerAccountType.LIABILITY,
          normalBalance: NormalBalance.CREDIT,
          currency: 'NGN',
          balance: 100_000n,
        },
      ],
      [
        'acc-recipient',
        {
          id: 'acc-recipient',
          code: null,
          name: 'Recipient',
          accountType: LedgerAccountType.LIABILITY,
          normalBalance: NormalBalance.CREDIT,
          currency: 'NGN',
          balance: 20_000n,
        },
      ],
      [
        'acc-fee',
        {
          id: 'acc-fee',
          code: 'SYS_TRANSFER_FEE_REVENUE',
          name: 'Fee Revenue',
          accountType: LedgerAccountType.REVENUE,
          normalBalance: NormalBalance.CREDIT,
          currency: 'NGN',
          balance: 5_000n,
        },
      ],
    ]);

    const result = await service.postTransaction({
      tx,
      reference: 'TXN-TEST-6',
      type: TransactionType.INTERNAL_TRANSFER,
      amount: 40_000n,
      fee: 1_000n,
      lockedAccounts,
      legs: [
        { ledgerAccountId: 'acc-sender', direction: EntryDirection.DEBIT, amount: 41_000n },
        { ledgerAccountId: 'acc-recipient', direction: EntryDirection.CREDIT, amount: 40_000n },
        { ledgerAccountId: 'acc-fee', direction: EntryDirection.CREDIT, amount: 1_000n },
      ],
    });

    expect(result.updatedAccounts.get('acc-sender')?.balance).toBe(59_000n);
    expect(result.updatedAccounts.get('acc-recipient')?.balance).toBe(60_000n);
    expect(result.updatedAccounts.get('acc-fee')?.balance).toBe(6_000n);
    expect(entries).toHaveLength(3);
  });
});
