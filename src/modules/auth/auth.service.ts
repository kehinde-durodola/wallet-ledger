import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  EntryDirection,
  LedgerAccountType,
  NormalBalance,
  Prisma,
  TransactionType,
  WalletStatus,
  WalletTier,
} from '@prisma/client';
import {
  DuplicateResourceException,
  InvalidCredentialsException,
} from '../../common/exceptions/domain.exceptions';
import { koboToNumber } from '../../common/utils/money.util';
import { comparePassword, hashPassword } from '../../common/utils/password.util';
import {
  generateAccountNumber,
  generateTransactionReference,
} from '../../common/utils/reference.util';
import { appConfig } from '../../config/app.config';
import { LedgerService } from '../../core/ledger/ledger.service';
import { OutboxService } from '../../core/outbox/outbox.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO6v7bV4M3J4wJ3K7wN5Y7H8L0F2X9Z2e';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly ledgerService: LedgerService,
    private readonly outboxService: OutboxService,
    @Inject(appConfig.KEY) private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const firstName = dto.firstName.trim();
    const lastName = dto.lastName.trim();
    const passwordHash = await hashPassword(dto.password);

    const result = await this.prisma.$transaction(async (tx) => {
      let user;
      try {
        user = await tx.user.create({
          data: {
            email,
            passwordHash,
            firstName,
            lastName,
          },
        });
      } catch (error: unknown) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new DuplicateResourceException('An account with this email already exists');
        }
        throw error;
      }

      const userLedgerAccount = await tx.ledgerAccount.create({
        data: {
          name: `Wallet - ${firstName} ${lastName}`,
          accountType: LedgerAccountType.LIABILITY,
          normalBalance: NormalBalance.CREDIT,
          currency: 'NGN',
          balance: 0n,
        },
      });

      const wallet = await this.createWalletWithUniqueAccountNumber(
        tx,
        user.id,
        userLedgerAccount.id,
      );

      let bonusGrantedKobo = 0n;
      const bonusAmountKobo = this.config.policies.signupBonusKobo;

      if (bonusAmountKobo > 0n) {
        const promoExpenseAccount = await this.ledgerService.getSystemAccount(
          tx,
          'SYS_SIGNUP_BONUS_EXPENSE',
        );

        const lockedAccounts = await this.ledgerService.lockAccounts(tx, [
          userLedgerAccount.id,
          promoExpenseAccount.id,
        ]);

        const lockedPromo = lockedAccounts.get(promoExpenseAccount.id)!;
        if (lockedPromo.balance + bonusAmountKobo <= this.config.policies.maxSignupBonusBudgetKobo) {
          await this.ledgerService.postTransaction({
            tx,
            reference: generateTransactionReference(),
            type: TransactionType.SIGNUP_BONUS,
            amount: bonusAmountKobo,
            fee: 0n,
            description: 'Welcome signup bonus',
            initiatedByUserId: null,
            metadata: { source: 'SIGNUP_BONUS' },
            lockedAccounts,
            legs: [
              {
                ledgerAccountId: promoExpenseAccount.id,
                direction: EntryDirection.DEBIT,
                amount: bonusAmountKobo,
              },
              {
                ledgerAccountId: userLedgerAccount.id,
                direction: EntryDirection.CREDIT,
                amount: bonusAmountKobo,
              },
            ],
          });
          bonusGrantedKobo = bonusAmountKobo;
        }
      }

      await this.outboxService.emit(tx, {
        aggregateType: 'USER',
        aggregateId: user.id,
        eventType: 'USER_REGISTERED',
        payload: {
          userId: user.id,
          email: user.email,
          firstName: user.firstName,
          accountNumber: wallet.accountNumber,
          bonusAmountKobo: koboToNumber(bonusGrantedKobo),
        },
      });

      return { user, wallet, balanceKobo: bonusGrantedKobo };
    });

    const accessToken = await this.signUserToken(
      result.user.id,
      result.user.email,
      result.user.tokenVersion,
    );

    return {
      accessToken,
      user: {
        id: result.user.id,
        email: result.user.email,
        firstName: result.user.firstName,
        lastName: result.user.lastName,
      },
      wallet: {
        id: result.wallet.id,
        accountNumber: result.wallet.accountNumber,
        status: result.wallet.status,
        tier: result.wallet.tier,
        currency: 'NGN',
        balance: koboToNumber(result.balanceKobo),
      },
    };
  }

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      await comparePassword(dto.password, DUMMY_BCRYPT_HASH);
      throw new InvalidCredentialsException();
    }

    const passwordMatches = await comparePassword(dto.password, user.passwordHash);
    if (!passwordMatches || !user.isActive) {
      throw new InvalidCredentialsException();
    }

    const accessToken = await this.signUserToken(user.id, user.email, user.tokenVersion);

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
      },
    };
  }

  private async signUserToken(
    userId: string,
    email: string,
    tokenVersion: number,
  ): Promise<string> {
    return this.jwtService.signAsync({
      sub: userId,
      email,
      type: 'USER',
      tokenVersion,
    });
  }

  private async createWalletWithUniqueAccountNumber(
    tx: Prisma.TransactionClient,
    userId: string,
    ledgerAccountId: string,
  ) {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return await tx.wallet.create({
          data: {
            userId,
            ledgerAccountId,
            accountNumber: generateAccountNumber(),
            status: WalletStatus.ACTIVE,
            tier: WalletTier.TIER_1,
          },
        });
      } catch (error: unknown) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          continue;
        }
        throw error;
      }
    }
    throw new DuplicateResourceException('Failed to allocate unique wallet account number');
  }
}
