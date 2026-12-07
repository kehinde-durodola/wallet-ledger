import {
  EntryDirection,
  LedgerAccountType,
  LedgerEntry,
  NormalBalance,
  Prisma,
  Transaction,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';

export type SystemAccountCode =
  | 'SYS_SIGNUP_BONUS_EXPENSE'
  | 'SYS_TRANSFER_FEE_REVENUE'
  | 'SYS_PAYSTACK_CLEARING';

export interface LockedLedgerAccount {
  id: string;
  code: string | null;
  name: string;
  accountType: LedgerAccountType;
  normalBalance: NormalBalance;
  currency: string;
  balance: bigint;
}

export interface LedgerLegInput {
  ledgerAccountId: string;
  direction: EntryDirection;
  amount: bigint;
}

export interface PostTransactionInput {
  tx: Prisma.TransactionClient;
  reference: string;
  type: TransactionType;
  status?: TransactionStatus;
  amount: bigint;
  fee?: bigint;
  currency?: string;
  description?: string | null;
  initiatedByUserId?: string | null;
  parentTransactionId?: string | null;
  idempotencyKeyId?: string | null;
  metadata?: Prisma.InputJsonValue;
  legs: LedgerLegInput[];
  lockedAccounts?: Map<string, LockedLedgerAccount>;
  allowOverdraftAccountIds?: string[];
}

export interface PostTransactionResult {
  transaction: Transaction;
  entries: LedgerEntry[];
  updatedAccounts: Map<string, LockedLedgerAccount>;
}
