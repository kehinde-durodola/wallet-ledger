import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserAuthGuard } from '../auth/guards/user-auth.guard';
import { LookupWalletDto } from './dto/lookup-wallet.dto';
import { TransactionHistoryQueryDto } from './dto/transaction-history-query.dto';
import { WalletsService } from './wallets.service';

@ApiTags('Wallets')
@ApiBearerAuth('user-jwt')
@UseGuards(UserAuthGuard)
@Controller('wallets')
export class WalletsController {
  constructor(private readonly walletsService: WalletsService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get authenticated wallet balance, tier, and daily limits' })
  getMyWallet(@CurrentUser() user: AuthenticatedUser) {
    return this.walletsService.getMyWallet(user.id);
  }

  @Get('lookup')
  @ApiOperation({ summary: 'Beneficiary name enquiry by 10-digit account number' })
  lookup(@Query() query: LookupWalletDto) {
    return this.walletsService.lookupByAccountNumber(query.accountNumber);
  }

  @Get('me/transactions')
  @ApiOperation({ summary: 'Get paginated wallet statement history' })
  getHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TransactionHistoryQueryDto,
  ) {
    return this.walletsService.getTransactionHistory(user.id, query);
  }

  @Get('me/transactions/:reference')
  @ApiOperation({ summary: 'Get single transaction receipt by reference' })
  getReceipt(@CurrentUser() user: AuthenticatedUser, @Param('reference') reference: string) {
    return this.walletsService.getTransactionReceipt(user.id, reference);
  }
}
