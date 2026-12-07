import { Injectable } from '@nestjs/common';
import {
  EntryDirection,
  LedgerAccountType,
  LedgerEntry,
  NormalBalance,
  Prisma,
  TransactionStatus,
} from '@prisma/client';
import {
  InsufficientFundsException,
  LedgerInvariantException,
} from '../../common/exceptions/domain.exceptions';
import { formatNaira } from '../../common/utils/money.util';
import {
  LockedLedgerAccount,
  PostTransactionInput,
  PostTransactionResult,
  SystemAccountCode,
} from './ledger.types';

interface RawLockedLedgerAccountRow {
  id: string;
  code: string | null;
  name: string;
  account_type: LedgerAccountType;
  normal_balance: NormalBalance;
  currency: string;
  balance: bigint;
}

@Injectable()
export class LedgerService {
  async lockAccounts(
    tx: Prisma.TransactionClient,
    accountIds: string[],
  ): Promise<Map<string, LockedLedgerAccount>> {
    const uniqueSortedIds = [...new Set(accountIds)].sort();
    if (uniqueSortedIds.length === 0) {
      return new Map();
    }

    const rows = await tx.$queryRaw<RawLockedLedgerAccountRow[]>(
      Prisma.sql`
        SELECT id, code, name, account_type, normal_balance, currency, balance
        FROM ledger_accounts
        WHERE id = ANY(${uniqueSortedIds}::uuid[])
        ORDER BY id ASC
        FOR UPDATE
      `,
    );

    if (rows.length !== uniqueSortedIds.length) {
      throw new LedgerInvariantException('One or more ledger accounts could not be locked');
    }

    const locked = new Map<string, LockedLedgerAccount>();
    for (const row of rows) {
      locked.set(row.id, {
        id: row.id,
        code: row.code,
        name: row.name,
        accountType: row.account_type,
        normalBalance: row.normal_balance,
        currency: row.currency,
        balance: BigInt(row.balance),
      });
    }

    return locked;
  }

  async getSystemAccount(
    tx: Prisma.TransactionClient,
    code: SystemAccountCode,
  ): Promise<LockedLedgerAccount> {
    const account = await tx.ledgerAccount.findUnique({
      where: { code },
    });

    if (!account) {
      throw new LedgerInvariantException(`System ledger account ${code} is not seeded`);
    }

    return {
      id: account.id,
      code: account.code,
      name: account.name,
      accountType: account.accountType,
      normalBalance: account.normalBalance,
      currency: account.currency,
      balance: account.balance,
    };
  }

  async postTransaction(input: PostTransactionInput): Promise<PostTransactionResult> {
    const { tx, legs } = input;

    if (legs.length < 2) {
      throw new LedgerInvariantException('A double-entry transaction requires at least 2 legs');
    }

    let totalDebits = 0n;
    let totalCredits = 0n;

    for (const leg of legs) {
      if (leg.amount <= 0n) {
        throw new LedgerInvariantException('Ledger entry amount must be strictly positive');
      }
      if (leg.direction === EntryDirection.DEBIT) {
        totalDebits += leg.amount;
      } else {
        totalCredits += leg.amount;
      }
    }

    if (totalDebits !== totalCredits) {
      throw new LedgerInvariantException(
        `Unbalanced transaction: debits (${totalDebits}) !== credits (${totalCredits})`,
      );
    }

    const accountIds = legs.map((leg) => leg.ledgerAccountId);
    const accountsMap = input.lockedAccounts
      ? new Map(input.lockedAccounts)
      : await this.lockAccounts(tx, accountIds);

    for (const accountId of accountIds) {
      if (!accountsMap.has(accountId)) {
        throw new LedgerInvariantException(`Account ${accountId} was not locked before posting`);
      }
    }

    const allowOverdraftSet = new Set(input.allowOverdraftAccountIds ?? []);
    const computedLegs: Array<{
      ledgerAccountId: string;
      direction: EntryDirection;
      amount: bigint;
      balanceBefore: bigint;
      balanceAfter: bigint;
    }> = [];

    for (const leg of legs) {
      const account = accountsMap.get(leg.ledgerAccountId)!;
      const balanceBefore = account.balance;

      const isIncrease =
        (account.normalBalance === NormalBalance.DEBIT && leg.direction === EntryDirection.DEBIT) ||
        (account.normalBalance === NormalBalance.CREDIT && leg.direction === EntryDirection.CREDIT);

      const balanceAfter = isIncrease ? balanceBefore + leg.amount : balanceBefore - leg.amount;

      if (
        account.accountType === LedgerAccountType.LIABILITY &&
        balanceAfter < 0n &&
        !allowOverdraftSet.has(account.id)
      ) {
        throw new InsufficientFundsException(
          `Insufficient balance: available ${formatNaira(balanceBefore)}, required ${formatNaira(leg.amount)}`,
        );
      }

      account.balance = balanceAfter;
      computedLegs.push({
        ledgerAccountId: account.id,
        direction: leg.direction,
        amount: leg.amount,
        balanceBefore,
        balanceAfter,
      });
    }

    const status = input.status ?? TransactionStatus.POSTED;
    const transaction = await tx.transaction.create({
      data: {
        reference: input.reference,
        type: input.type,
        status,
        amount: input.amount,
        fee: input.fee ?? 0n,
        currency: input.currency ?? 'NGN',
        description: input.description ?? null,
        initiatedByUserId: input.initiatedByUserId ?? null,
        parentTransactionId: input.parentTransactionId ?? null,
        idempotencyKeyId: input.idempotencyKeyId ?? null,
        metadata: input.metadata ?? Prisma.JsonNull,
        postedAt: status === TransactionStatus.POSTED ? new Date() : null,
      },
    });

    const createdEntries: LedgerEntry[] = [];
    for (const leg of computedLegs) {
      const entry = await tx.ledgerEntry.create({
        data: {
          transactionId: transaction.id,
          ledgerAccountId: leg.ledgerAccountId,
          direction: leg.direction,
          amount: leg.amount,
          balanceBefore: leg.balanceBefore,
          balanceAfter: leg.balanceAfter,
        },
      });
      createdEntries.push(entry);
    }

    const uniqueAccountIds = [...new Set(accountIds)];
    for (const accountId of uniqueAccountIds) {
      const updated = accountsMap.get(accountId)!;
      await tx.ledgerAccount.update({
        where: { id: accountId },
        data: { balance: updated.balance },
      });
    }

    return {
      transaction,
      entries: createdEntries,
      updatedAccounts: accountsMap,
    };
  }
}
