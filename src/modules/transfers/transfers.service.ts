import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import {
  EntryDirection,
  Prisma,
  TransactionStatus,
  TransactionType,
  WalletStatus,
} from '@prisma/client';
import {
  DailyLimitExceededException,
  DomainException,
  InsufficientFundsException,
  ResourceNotFoundException,
  SelfTransferException,
  TierMaxBalanceExceededException,
  WalletRestrictedException,
} from '../../common/exceptions/domain.exceptions';
import { formatNaira, koboToNumber } from '../../common/utils/money.util';
import { generateTransactionReference } from '../../common/utils/reference.util';
import { appConfig } from '../../config/app.config';
import { WALLET_TIER_LIMITS } from '../../config/wallet-tiers.config';
import { IdempotencyService } from '../../core/idempotency/idempotency.service';
import { LedgerService } from '../../core/ledger/ledger.service';
import { LedgerLegInput } from '../../core/ledger/ledger.types';
import { OutboxService } from '../../core/outbox/outbox.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CreateTransferDto } from './dto/create-transfer.dto';

export interface TransferExecutionResult {
  statusCode: number;
  body: unknown;
}

const WAT_OFFSET_MS = 3_600_000;

@Injectable()
export class TransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
    private readonly idempotencyService: IdempotencyService,
    private readonly outboxService: OutboxService,
    @Inject(appConfig.KEY) private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async executeTransfer(
    userId: string,
    idempotencyKey: string,
    dto: CreateTransferDto,
  ): Promise<TransferExecutionResult> {
    const normalizedDescription = dto.description?.trim() || null;
    const requestHash = this.idempotencyService.computeRequestHash({
      recipientAccountNumber: dto.recipientAccountNumber,
      amount: dto.amount,
      description: normalizedDescription,
    });

    const claim = await this.idempotencyService.claimOrReplay(
      userId,
      'POST /transfers',
      idempotencyKey,
      requestHash,
    );

    if (claim.action === 'REPLAY') {
      return {
        statusCode: claim.statusCode,
        body: claim.body,
      };
    }

    const amountKobo = BigInt(dto.amount);
    const feeKobo = this.config.policies.transferFeeKobo;

    try {
      const receipt = await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw(Prisma.sql`SET LOCAL lock_timeout = '5000ms'`);

          const [senderWallet, recipientWallet] = await Promise.all([
            tx.wallet.findUnique({
              where: { userId },
              include: {
                user: { select: { firstName: true, lastName: true, isActive: true } },
              },
            }),
            tx.wallet.findUnique({
              where: { accountNumber: dto.recipientAccountNumber },
              include: {
                user: { select: { firstName: true, lastName: true, isActive: true } },
              },
            }),
          ]);

          if (!senderWallet) {
            throw new ResourceNotFoundException('Sender wallet not found');
          }
          if (!recipientWallet) {
            throw new ResourceNotFoundException('Recipient wallet not found');
          }
          if (senderWallet.id === recipientWallet.id) {
            throw new SelfTransferException();
          }

          const accountIdsToLock = [
            senderWallet.ledgerAccountId,
            recipientWallet.ledgerAccountId,
          ];

          let feeRevenueAccountId: string | null = null;
          if (feeKobo > 0n) {
            const feeAccount = await this.ledgerService.getSystemAccount(
              tx,
              'SYS_TRANSFER_FEE_REVENUE',
            );
            feeRevenueAccountId = feeAccount.id;
            accountIdsToLock.push(feeAccount.id);
          }

          const lockedAccounts = await this.ledgerService.lockAccounts(tx, accountIdsToLock);
          const senderAccount = lockedAccounts.get(senderWallet.ledgerAccountId)!;
          const recipientAccount = lockedAccounts.get(recipientWallet.ledgerAccountId)!;

          if (senderWallet.status !== WalletStatus.ACTIVE) {
            throw new WalletRestrictedException(
              `Sender wallet is ${senderWallet.status} and cannot initiate transfers`,
            );
          }

          if (recipientWallet.status === WalletStatus.SUSPENDED || !recipientWallet.user.isActive) {
            throw new WalletRestrictedException(
              'Recipient wallet is suspended and cannot receive funds',
            );
          }

          const totalDebitKobo = amountKobo + feeKobo;
          if (senderAccount.balance < totalDebitKobo) {
            throw new InsufficientFundsException(
              `Insufficient balance: available ${formatNaira(senderAccount.balance)}, required ${formatNaira(totalDebitKobo)}`,
            );
          }

          const senderTierLimit = WALLET_TIER_LIMITS[senderWallet.tier];
          const startOfWatDay = this.getStartOfWatDay();
          const dailyAggregate = await tx.transaction.aggregate({
            where: {
              initiatedByUserId: userId,
              type: TransactionType.INTERNAL_TRANSFER,
              status: TransactionStatus.POSTED,
              postedAt: { gte: startOfWatDay },
            },
            _sum: { amount: true },
          });

          const dailySpentKobo = dailyAggregate._sum.amount ?? 0n;
          if (dailySpentKobo + amountKobo > senderTierLimit.dailyTransferLimitKobo) {
            throw new DailyLimitExceededException(
              `Daily transfer limit of ${formatNaira(senderTierLimit.dailyTransferLimitKobo)} exceeded for ${senderWallet.tier}`,
            );
          }

          const recipientTierLimit = WALLET_TIER_LIMITS[recipientWallet.tier];
          if (recipientAccount.balance + amountKobo > recipientTierLimit.maxBalanceKobo) {
            throw new TierMaxBalanceExceededException(
              `Recipient wallet cannot exceed ${recipientWallet.tier} max balance of ${formatNaira(recipientTierLimit.maxBalanceKobo)}`,
            );
          }

          const senderName = `${senderWallet.user.firstName} ${senderWallet.user.lastName}`;
          const recipientName = `${recipientWallet.user.firstName} ${recipientWallet.user.lastName}`;
          const reference = generateTransactionReference();

          const legs: LedgerLegInput[] = [
            {
              ledgerAccountId: senderWallet.ledgerAccountId,
              direction: EntryDirection.DEBIT,
              amount: totalDebitKobo,
            },
            {
              ledgerAccountId: recipientWallet.ledgerAccountId,
              direction: EntryDirection.CREDIT,
              amount: amountKobo,
            },
          ];

          if (feeKobo > 0n && feeRevenueAccountId) {
            legs.push({
              ledgerAccountId: feeRevenueAccountId,
              direction: EntryDirection.CREDIT,
              amount: feeKobo,
            });
          }

          const posted = await this.ledgerService.postTransaction({
            tx,
            reference,
            type: TransactionType.INTERNAL_TRANSFER,
            amount: amountKobo,
            fee: feeKobo,
            description: normalizedDescription ?? `Transfer to ${recipientName}`,
            initiatedByUserId: userId,
            idempotencyKeyId: claim.idempotencyKeyId,
            metadata: {
              senderAccountNumber: senderWallet.accountNumber,
              senderName,
              recipientAccountNumber: recipientWallet.accountNumber,
              recipientName,
            },
            lockedAccounts,
            legs,
          });

          await this.outboxService.emit(tx, {
            aggregateType: 'TRANSACTION',
            aggregateId: posted.transaction.id,
            eventType: 'TRANSFER_POSTED',
            payload: {
              transactionId: posted.transaction.id,
              reference: posted.transaction.reference,
              amountKobo: koboToNumber(amountKobo),
              feeKobo: koboToNumber(feeKobo),
              senderName,
              senderAccountNumber: senderWallet.accountNumber,
              recipientName,
              recipientAccountNumber: recipientWallet.accountNumber,
            },
          });

          const senderUpdated = posted.updatedAccounts.get(senderWallet.ledgerAccountId)!;
          const responsePayload = {
            transactionId: posted.transaction.id,
            reference: posted.transaction.reference,
            type: posted.transaction.type,
            status: posted.transaction.status,
            amount: koboToNumber(amountKobo),
            fee: koboToNumber(feeKobo),
            totalDebited: koboToNumber(totalDebitKobo),
            currency: posted.transaction.currency,
            balanceAfter: koboToNumber(senderUpdated.balance),
            recipient: {
              accountNumber: recipientWallet.accountNumber,
              accountName: recipientName,
            },
            description: posted.transaction.description,
            postedAt: posted.transaction.postedAt?.toISOString() ?? null,
          };

          await this.idempotencyService.markCompleted(
            tx,
            claim.idempotencyKeyId,
            HttpStatus.CREATED,
            responsePayload,
          );

          return responsePayload;
        },
        { timeout: 10_000 },
      );

      return {
        statusCode: HttpStatus.CREATED,
        body: receipt,
      };
    } catch (error: unknown) {
      if (error instanceof DomainException) {
        await this.idempotencyService.markFailed(claim.idempotencyKeyId, error.httpStatus, {
          statusCode: error.httpStatus,
          errorCode: error.errorCode,
          message: error.message,
        });
      }
      throw error;
    }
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
