import { BadRequestException, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  AuditAction,
  AuditTargetType,
  EntryDirection,
  Prisma,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';
import {
  InvalidCredentialsException,
  ResourceNotFoundException,
  ReversalNotAllowedException,
} from '../../common/exceptions/domain.exceptions';
import { formatNaira, koboToNumber } from '../../common/utils/money.util';
import { comparePassword } from '../../common/utils/password.util';
import { generateTransactionReference } from '../../common/utils/reference.util';
import { LedgerReconciliationService } from '../../core/ledger/ledger-reconciliation.service';
import { LedgerService } from '../../core/ledger/ledger.service';
import { LedgerLegInput } from '../../core/ledger/ledger.types';
import { OutboxService } from '../../core/outbox/outbox.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AdminLoginDto } from './dto/admin-login.dto';
import {
  AdminAuditLogsQueryDto,
  AdminTransactionsQueryDto,
  AdminUsersQueryDto,
} from './dto/admin-query.dto';
import { ReverseTransactionDto } from './dto/reverse-transaction.dto';
import { UpdateUserStatusDto, UpdateWalletStatusDto } from './dto/update-status.dto';
import { UpdateWalletTierDto } from './dto/update-tier.dto';

const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO6v7bV4M3J4wJ3K7wN5Y7H8L0F2X9Z2e';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly ledgerService: LedgerService,
    private readonly reconciliationService: LedgerReconciliationService,
    private readonly outboxService: OutboxService,
  ) {}

  async login(dto: AdminLoginDto) {
    const email = dto.email.trim().toLowerCase();
    const admin = await this.prisma.admin.findUnique({
      where: { email },
    });

    if (!admin) {
      await comparePassword(dto.password, DUMMY_BCRYPT_HASH);
      throw new InvalidCredentialsException();
    }

    const passwordMatches = await comparePassword(dto.password, admin.passwordHash);
    if (!passwordMatches || !admin.isActive) {
      throw new InvalidCredentialsException();
    }

    const accessToken = await this.jwtService.signAsync({
      sub: admin.id,
      email: admin.email,
      type: 'ADMIN',
    });

    return {
      accessToken,
      admin: {
        id: admin.id,
        email: admin.email,
        fullName: admin.fullName,
      },
    };
  }

  async listUsers(query: AdminUsersQueryDto) {
    const search = query.search?.trim();
    const where: Prisma.UserWhereInput = search
      ? {
          OR: [
            { email: { contains: search, mode: 'insensitive' } },
            { firstName: { contains: search, mode: 'insensitive' } },
            { lastName: { contains: search, mode: 'insensitive' } },
            { wallet: { accountNumber: { contains: search } } },
          ],
        }
      : {};

    const skip = (query.page - 1) * query.limit;
    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          isActive: true,
          createdAt: true,
          wallet: {
            select: {
              id: true,
              accountNumber: true,
              status: true,
              tier: true,
              ledgerAccount: {
                select: {
                  balance: true,
                  currency: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: users.map((u) => ({
        id: u.id,
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        isActive: u.isActive,
        createdAt: u.createdAt,
        wallet: u.wallet
          ? {
              id: u.wallet.id,
              accountNumber: u.wallet.accountNumber,
              status: u.wallet.status,
              tier: u.wallet.tier,
              currency: u.wallet.ledgerAccount.currency,
              balance: koboToNumber(u.wallet.ledgerAccount.balance),
            }
          : null,
      })),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async updateUserStatus(adminId: string, userId: string, dto: UpdateUserStatusDto) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) {
        throw new ResourceNotFoundException('User not found');
      }

      if (user.isActive === dto.isActive) {
        throw new BadRequestException(
          `User is already ${dto.isActive ? 'active' : 'inactive'}`,
        );
      }

      const updated = await tx.user.update({
        where: { id: userId },
        data: { isActive: dto.isActive },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          isActive: true,
        },
      });

      await tx.adminAuditLog.create({
        data: {
          adminId,
          action: AuditAction.UPDATE_USER_STATUS,
          targetType: AuditTargetType.USER,
          targetId: userId,
          reason: dto.reason.trim(),
          metadata: {
            previousIsActive: user.isActive,
            newIsActive: dto.isActive,
          },
        },
      });

      return updated;
    });
  }

  async updateWalletStatus(adminId: string, walletId: string, dto: UpdateWalletStatusDto) {
    return this.prisma.$transaction(async (tx) => {
      const wallet = await tx.wallet.findUnique({ where: { id: walletId } });
      if (!wallet) {
        throw new ResourceNotFoundException('Wallet not found');
      }

      if (wallet.status === dto.status) {
        throw new BadRequestException(`Wallet is already ${dto.status}`);
      }

      const updated = await tx.wallet.update({
        where: { id: walletId },
        data: { status: dto.status },
      });

      await tx.adminAuditLog.create({
        data: {
          adminId,
          action: AuditAction.UPDATE_WALLET_STATUS,
          targetType: AuditTargetType.WALLET,
          targetId: walletId,
          reason: dto.reason.trim(),
          metadata: {
            previousStatus: wallet.status,
            newStatus: dto.status,
          },
        },
      });

      return updated;
    });
  }

  async updateWalletTier(adminId: string, walletId: string, dto: UpdateWalletTierDto) {
    return this.prisma.$transaction(async (tx) => {
      const wallet = await tx.wallet.findUnique({ where: { id: walletId } });
      if (!wallet) {
        throw new ResourceNotFoundException('Wallet not found');
      }

      if (wallet.tier === dto.tier) {
        throw new BadRequestException(`Wallet is already on ${dto.tier}`);
      }

      const updated = await tx.wallet.update({
        where: { id: walletId },
        data: { tier: dto.tier },
      });

      await tx.adminAuditLog.create({
        data: {
          adminId,
          action: AuditAction.CHANGE_WALLET_TIER,
          targetType: AuditTargetType.WALLET,
          targetId: walletId,
          reason: dto.reason.trim(),
          metadata: {
            previousTier: wallet.tier,
            newTier: dto.tier,
          },
        },
      });

      return updated;
    });
  }

  async listLedgerAccounts(scope?: string) {
    const where: Prisma.LedgerAccountWhereInput =
      scope === 'SYSTEM'
        ? { code: { not: null } }
        : scope === 'USER'
          ? { code: null }
          : {};

    const accounts = await this.prisma.ledgerAccount.findMany({
      where,
      orderBy: [{ code: 'asc' }, { createdAt: 'asc' }],
    });

    return accounts.map((acc) => ({
      id: acc.id,
      code: acc.code,
      name: acc.name,
      accountType: acc.accountType,
      normalBalance: acc.normalBalance,
      currency: acc.currency,
      balance: koboToNumber(acc.balance),
      updatedAt: acc.updatedAt,
    }));
  }

  async checkLedgerIntegrity() {
    return this.reconciliationService.checkIntegrity();
  }

  async listTransactions(query: AdminTransactionsQueryDto) {
    const where: Prisma.TransactionWhereInput = {};
    if (query.type) {
      where.type = query.type;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.reference) {
      where.reference = { contains: query.reference.trim(), mode: 'insensitive' };
    }

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.prisma.transaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.transaction.count({ where }),
    ]);

    return {
      items: items.map((tx) => ({
        id: tx.id,
        reference: tx.reference,
        type: tx.type,
        status: tx.status,
        amount: koboToNumber(tx.amount),
        fee: koboToNumber(tx.fee),
        currency: tx.currency,
        description: tx.description,
        initiatedByUserId: tx.initiatedByUserId,
        parentTransactionId: tx.parentTransactionId,
        metadata: tx.metadata,
        postedAt: tx.postedAt,
        createdAt: tx.createdAt,
      })),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async getTransactionDetail(transactionId: string) {
    const tx = await this.prisma.transaction.findUnique({
      where: { id: transactionId },
      include: {
        ledgerEntries: {
          include: {
            ledgerAccount: {
              select: { id: true, code: true, name: true, accountType: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!tx) {
      throw new ResourceNotFoundException('Transaction not found');
    }

    return {
      id: tx.id,
      reference: tx.reference,
      type: tx.type,
      status: tx.status,
      amount: koboToNumber(tx.amount),
      fee: koboToNumber(tx.fee),
      currency: tx.currency,
      description: tx.description,
      initiatedByUserId: tx.initiatedByUserId,
      parentTransactionId: tx.parentTransactionId,
      metadata: tx.metadata,
      postedAt: tx.postedAt,
      createdAt: tx.createdAt,
      entries: tx.ledgerEntries.map((entry) => ({
        id: entry.id,
        direction: entry.direction,
        amount: koboToNumber(entry.amount),
        balanceBefore: koboToNumber(entry.balanceBefore),
        balanceAfter: koboToNumber(entry.balanceAfter),
        ledgerAccount: entry.ledgerAccount,
        createdAt: entry.createdAt,
      })),
    };
  }

  async reverseTransaction(
    adminId: string,
    transactionId: string,
    dto: ReverseTransactionDto,
  ) {
    const force = Boolean(dto.force);
    const reason = dto.reason.trim();

    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw(Prisma.sql`SET LOCAL lock_timeout = '5000ms'`);

        const lockedRows = await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT id FROM transactions WHERE id = ${transactionId}::uuid FOR UPDATE`,
        );
        if (lockedRows.length === 0) {
          throw new ResourceNotFoundException('Transaction not found');
        }

        const original = await tx.transaction.findUnique({
          where: { id: transactionId },
          include: {
            ledgerEntries: {
              include: { ledgerAccount: true },
            },
          },
        });

        if (!original) {
          throw new ResourceNotFoundException('Transaction not found');
        }

        if (original.type !== TransactionType.INTERNAL_TRANSFER) {
          throw new ReversalNotAllowedException(
            `Only INTERNAL_TRANSFER transactions can be reversed (found ${original.type})`,
          );
        }

        if (original.status !== TransactionStatus.POSTED) {
          throw new ReversalNotAllowedException(
            `Transaction cannot be reversed because its status is ${original.status}`,
          );
        }

        const recipientCreditEntry = original.ledgerEntries.find(
          (e) => e.direction === EntryDirection.CREDIT && e.ledgerAccount.code === null,
        );
        if (!recipientCreditEntry) {
          throw new ReversalNotAllowedException('Unable to locate recipient ledger entry');
        }

        const accountIds = original.ledgerEntries.map((e) => e.ledgerAccountId);
        const lockedAccounts = await this.ledgerService.lockAccounts(tx, accountIds);
        const recipientAccount = lockedAccounts.get(recipientCreditEntry.ledgerAccountId)!;

        if (!force && recipientAccount.balance < original.amount) {
          throw new ReversalNotAllowedException(
            `Recipient has insufficient balance (${formatNaira(recipientAccount.balance)}) for reversal of ${formatNaira(original.amount)}; pass force: true to allow overdraft recovery`,
          );
        }

        const recipientBalanceBefore = recipientAccount.balance;

        await tx.transaction.update({
          where: { id: original.id },
          data: { status: TransactionStatus.REVERSED },
        });

        const reversedLegs: LedgerLegInput[] = original.ledgerEntries.map((entry) => ({
          ledgerAccountId: entry.ledgerAccountId,
          direction:
            entry.direction === EntryDirection.DEBIT
              ? EntryDirection.CREDIT
              : EntryDirection.DEBIT,
          amount: entry.amount,
        }));

        const reversalReference = generateTransactionReference();
        const postedReversal = await this.ledgerService.postTransaction({
          tx,
          reference: reversalReference,
          type: TransactionType.REVERSAL,
          amount: original.amount,
          fee: original.fee,
          description: `Reversal of ${original.reference}: ${reason}`,
          parentTransactionId: original.id,
          metadata: {
            originalReference: original.reference,
            reason,
            forced: force,
          },
          lockedAccounts,
          allowOverdraftAccountIds: force ? [recipientAccount.id] : [],
          legs: reversedLegs,
        });

        const recipientAfter = postedReversal.updatedAccounts.get(recipientAccount.id)!;

        await tx.adminAuditLog.create({
          data: {
            adminId,
            action: AuditAction.REVERSE_TRANSACTION,
            targetType: AuditTargetType.TRANSACTION,
            targetId: original.id,
            reason,
            metadata: {
              reversalTransactionId: postedReversal.transaction.id,
              reversalReference,
              originalReference: original.reference,
              force,
              recipientBalanceBefore: koboToNumber(recipientBalanceBefore),
              recipientBalanceAfter: koboToNumber(recipientAfter.balance),
            },
          },
        });

        await this.outboxService.emit(tx, {
          aggregateType: 'TRANSACTION',
          aggregateId: postedReversal.transaction.id,
          eventType: 'TRANSACTION_REVERSED',
          payload: {
            reversalTransactionId: postedReversal.transaction.id,
            reversalReference,
            originalTransactionId: original.id,
            originalReference: original.reference,
            amountKobo: koboToNumber(original.amount),
            forced: force,
          },
        });

        return {
          reversalTransactionId: postedReversal.transaction.id,
          reversalReference,
          originalTransactionId: original.id,
          originalReference: original.reference,
          amount: koboToNumber(original.amount),
          feeRefunded: koboToNumber(original.fee),
          forced: force,
          recipientBalanceAfter: koboToNumber(recipientAfter.balance),
          postedAt: postedReversal.transaction.postedAt,
        };
      },
      { timeout: 10_000 },
    );
  }

  async listAuditLogs(query: AdminAuditLogsQueryDto) {
    const where: Prisma.AdminAuditLogWhereInput = {};
    if (query.action) {
      where.action = query.action;
    }
    if (query.targetType) {
      where.targetType = query.targetType;
    }
    if (query.targetId) {
      where.targetId = query.targetId;
    }
    if (query.adminId) {
      where.adminId = query.adminId;
    }

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.prisma.adminAuditLog.findMany({
        where,
        include: {
          admin: {
            select: { id: true, email: true, fullName: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.adminAuditLog.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }
}
