import { Injectable } from '@nestjs/common';
import { EntryDirection, Prisma, TransactionStatus, TransactionType, WalletStatus } from '@prisma/client';
import { ResourceNotFoundException } from '../../common/exceptions/domain.exceptions';
import { koboToNumber } from '../../common/utils/money.util';
import { WALLET_TIER_LIMITS } from '../../config/wallet-tiers.config';
import { PrismaService } from '../../core/prisma/prisma.service';
import { TransactionHistoryQueryDto } from './dto/transaction-history-query.dto';

const WAT_OFFSET_MS = 3_600_000;

@Injectable()
export class WalletsService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyWallet(userId: string) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      include: { ledgerAccount: true },
    });

    if (!wallet) {
      throw new ResourceNotFoundException('Wallet not found');
    }

    const tierLimits = WALLET_TIER_LIMITS[wallet.tier];
    const startOfWatDay = this.getStartOfWatDay();

    const dailyAggregate = await this.prisma.transaction.aggregate({
      where: {
        initiatedByUserId: userId,
        type: TransactionType.INTERNAL_TRANSFER,
        status: TransactionStatus.POSTED,
        postedAt: { gte: startOfWatDay },
      },
      _sum: { amount: true },
    });

    const dailySpentKobo = dailyAggregate._sum.amount ?? 0n;
    const rawRemaining = tierLimits.dailyTransferLimitKobo - dailySpentKobo;
    const remainingDailyLimitKobo = rawRemaining < 0n ? 0n : rawRemaining;

    return {
      id: wallet.id,
      accountNumber: wallet.accountNumber,
      status: wallet.status,
      tier: wallet.tier,
      currency: wallet.ledgerAccount.currency,
      balance: koboToNumber(wallet.ledgerAccount.balance),
      limits: {
        maxBalance: koboToNumber(tierLimits.maxBalanceKobo),
        dailyTransferLimit: koboToNumber(tierLimits.dailyTransferLimitKobo),
        dailySpent: koboToNumber(dailySpentKobo),
        remainingDailyLimit: koboToNumber(remainingDailyLimitKobo),
      },
      createdAt: wallet.createdAt,
    };
  }

  async lookupByAccountNumber(accountNumber: string) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { accountNumber },
      include: {
        user: {
          select: {
            firstName: true,
            lastName: true,
            isActive: true,
          },
        },
      },
    });

    if (!wallet || wallet.status === WalletStatus.SUSPENDED || !wallet.user.isActive) {
      throw new ResourceNotFoundException('Recipient wallet not found');
    }

    return {
      accountNumber: wallet.accountNumber,
      accountName: `${wallet.user.firstName} ${wallet.user.lastName}`,
    };
  }

  async getTransactionHistory(userId: string, query: TransactionHistoryQueryDto) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: { ledgerAccountId: true },
    });

    if (!wallet) {
      throw new ResourceNotFoundException('Wallet not found');
    }

    const where: Prisma.LedgerEntryWhereInput = {
      ledgerAccountId: wallet.ledgerAccountId,
    };

    if (query.direction) {
      where.direction = query.direction;
    }

    if (query.type) {
      where.transaction = { type: query.type };
    }

    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    const skip = (query.page - 1) * query.limit;

    const [entries, total] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where,
        include: { transaction: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.ledgerEntry.count({ where }),
    ]);

    return {
      items: entries.map((entry) => this.formatStatementEntry(entry)),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async getTransactionReceipt(userId: string, reference: string) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: { ledgerAccountId: true },
    });

    if (!wallet) {
      throw new ResourceNotFoundException('Wallet not found');
    }

    const entry = await this.prisma.ledgerEntry.findFirst({
      where: {
        ledgerAccountId: wallet.ledgerAccountId,
        transaction: { reference },
      },
      include: { transaction: true },
    });

    if (!entry) {
      throw new ResourceNotFoundException('Transaction receipt not found');
    }

    return this.formatStatementEntry(entry);
  }

  private formatStatementEntry(
    entry: Prisma.LedgerEntryGetPayload<{ include: { transaction: true } }>,
  ) {
    const tx = entry.transaction;
    const feeShown =
      entry.direction === EntryDirection.DEBIT && tx.type === TransactionType.INTERNAL_TRANSFER
        ? koboToNumber(tx.fee)
        : 0;

    return {
      entryId: entry.id,
      transactionId: tx.id,
      reference: tx.reference,
      type: tx.type,
      status: tx.status,
      direction: entry.direction,
      impactAmount: koboToNumber(entry.amount),
      principalAmount: koboToNumber(tx.amount),
      fee: feeShown,
      currency: tx.currency,
      balanceBefore: koboToNumber(entry.balanceBefore),
      balanceAfter: koboToNumber(entry.balanceAfter),
      description: tx.description,
      parentTransactionId: tx.parentTransactionId,
      metadata: tx.metadata,
      postedAt: tx.postedAt,
      createdAt: entry.createdAt,
    };
  }

  private getStartOfWatDay(): Date {
    const watNow = new Date(Date.now() + WAT_OFFSET_MS);
    const utcMidnightShifted = Date.UTC(
      watNow.getUTCFullYear(),
      watNow.getUTCMonth(),
      watNow.getUTCDate(),
    );
    return new Date(utcMidnightShifted - WAT_OFFSET_MS);
  }
}
