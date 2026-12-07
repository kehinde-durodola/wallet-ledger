import { Injectable } from '@nestjs/common';
import { EntryDirection, NormalBalance } from '@prisma/client';
import { koboToNumber } from '../../common/utils/money.util';
import { PrismaService } from '../prisma/prisma.service';

export interface AccountBalanceMismatch {
  ledgerAccountId: string;
  code: string | null;
  name: string;
  storedBalance: number;
  computedBalance: number;
  chainBroken: boolean;
}

export interface LedgerIntegrityReport {
  healthy: boolean;
  totalDebits: number;
  totalCredits: number;
  globalDifference: number;
  accountsChecked: number;
  mismatches: AccountBalanceMismatch[];
  checkedAt: string;
}

@Injectable()
export class LedgerReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  async checkIntegrity(): Promise<LedgerIntegrityReport> {
    const accounts = await this.prisma.ledgerAccount.findMany({
      orderBy: { createdAt: 'asc' },
    });

    const entries = await this.prisma.ledgerEntry.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    let totalDebits = 0n;
    let totalCredits = 0n;

    const entriesByAccount = new Map<string, typeof entries>();
    for (const entry of entries) {
      if (entry.direction === EntryDirection.DEBIT) {
        totalDebits += entry.amount;
      } else {
        totalCredits += entry.amount;
      }

      const list = entriesByAccount.get(entry.ledgerAccountId) ?? [];
      list.push(entry);
      entriesByAccount.set(entry.ledgerAccountId, list);
    }

    const mismatches: AccountBalanceMismatch[] = [];

    for (const account of accounts) {
      const accountEntries = entriesByAccount.get(account.id) ?? [];
      let computedBalance = 0n;
      let expectedPreviousBalance = 0n;
      let chainBroken = false;

      for (const entry of accountEntries) {
        if (entry.balanceBefore !== expectedPreviousBalance) {
          chainBroken = true;
        }

        const isIncrease =
          (account.normalBalance === NormalBalance.DEBIT &&
            entry.direction === EntryDirection.DEBIT) ||
          (account.normalBalance === NormalBalance.CREDIT &&
            entry.direction === EntryDirection.CREDIT);

        computedBalance = isIncrease
          ? computedBalance + entry.amount
          : computedBalance - entry.amount;

        if (entry.balanceAfter !== computedBalance) {
          chainBroken = true;
        }

        expectedPreviousBalance = entry.balanceAfter;
      }

      if (account.balance !== computedBalance || chainBroken) {
        mismatches.push({
          ledgerAccountId: account.id,
          code: account.code,
          name: account.name,
          storedBalance: koboToNumber(account.balance),
          computedBalance: koboToNumber(computedBalance),
          chainBroken,
        });
      }
    }

    const globalDifference = totalDebits - totalCredits;

    return {
      healthy: globalDifference === 0n && mismatches.length === 0,
      totalDebits: koboToNumber(totalDebits),
      totalCredits: koboToNumber(totalCredits),
      globalDifference: koboToNumber(globalDifference),
      accountsChecked: accounts.length,
      mismatches,
      checkedAt: new Date().toISOString(),
    };
  }
}
