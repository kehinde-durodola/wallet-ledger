import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthenticatedAdmin, CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { AdminService } from './admin.service';
import {
  AdminAuditLogsQueryDto,
  AdminTransactionsQueryDto,
  AdminUsersQueryDto,
} from './dto/admin-query.dto';
import { ReverseTransactionDto } from './dto/reverse-transaction.dto';
import { UpdateUserStatusDto, UpdateWalletStatusDto } from './dto/update-status.dto';
import { UpdateWalletTierDto } from './dto/update-tier.dto';
import { AdminAuthGuard } from './guards/admin-auth.guard';

@ApiTags('Admin')
@ApiBearerAuth('admin-jwt')
@UseGuards(AdminAuthGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('users')
  @ApiOperation({ summary: 'List / search customer accounts with wallet summaries' })
  listUsers(@Query() query: AdminUsersQueryDto) {
    return this.adminService.listUsers(query);
  }

  @Patch('users/:id/status')
  @ApiOperation({ summary: 'Activate or deactivate a customer account' })
  updateUserStatus(
    @CurrentAdmin() admin: AuthenticatedAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.adminService.updateUserStatus(admin.id, id, dto);
  }

  @Patch('wallets/:id/status')
  @ApiOperation({ summary: 'Update wallet status (ACTIVE, PND, SUSPENDED)' })
  updateWalletStatus(
    @CurrentAdmin() admin: AuthenticatedAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWalletStatusDto,
  ) {
    return this.adminService.updateWalletStatus(admin.id, id, dto);
  }

  @Patch('wallets/:id/tier')
  @ApiOperation({ summary: 'Switch wallet tier (TIER_1, TIER_2, TIER_3)' })
  updateWalletTier(
    @CurrentAdmin() admin: AuthenticatedAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWalletTierDto,
  ) {
    return this.adminService.updateWalletTier(admin.id, id, dto);
  }

  @Get('ledger/accounts')
  @ApiQuery({ name: 'scope', required: false, enum: ['SYSTEM', 'USER'] })
  @ApiOperation({ summary: 'Inspect Chart of Accounts and system ledger totals' })
  listLedgerAccounts(@Query('scope') scope?: string) {
    return this.adminService.listLedgerAccounts(scope);
  }

  @Get('ledger/integrity-check')
  @ApiOperation({ summary: 'Run global double-entry and balance-chain integrity audit' })
  checkIntegrity() {
    return this.adminService.checkLedgerIntegrity();
  }

  @Get('transactions')
  @ApiOperation({ summary: 'List / filter all platform transactions' })
  listTransactions(@Query() query: AdminTransactionsQueryDto) {
    return this.adminService.listTransactions(query);
  }

  @Get('transactions/:id')
  @ApiOperation({ summary: 'Inspect transaction details and all ledger entry legs' })
  getTransactionDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getTransactionDetail(id);
  }

  @Post('transactions/:id/reverse')
  @ApiOperation({ summary: 'Reverse a POSTED internal transfer (supports optional force overdraft)' })
  reverseTransaction(
    @CurrentAdmin() admin: AuthenticatedAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReverseTransactionDto,
  ) {
    return this.adminService.reverseTransaction(admin.id, id, dto);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Inspect immutable administrative audit logs' })
  listAuditLogs(@Query() query: AdminAuditLogsQueryDto) {
    return this.adminService.listAuditLogs(query);
  }
}
