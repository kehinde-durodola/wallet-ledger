import { Body, Controller, Post, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { IdempotencyKey } from '../../common/decorators/idempotency-key.decorator';
import { UserAuthGuard } from '../auth/guards/user-auth.guard';
import { CreateTransferDto } from './dto/create-transfer.dto';
import { TransfersService } from './transfers.service';

@ApiTags('Transfers')
@ApiBearerAuth('user-jwt')
@UseGuards(UserAuthGuard)
@Controller('transfers')
export class TransfersController {
  constructor(private readonly transfersService: TransfersService) {}

  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique key per transfer attempt to prevent duplicate debits on retries',
  })
  @ApiOperation({ summary: 'Execute internal P2P transfer with double-entry ledger & idempotency' })
  async createTransfer(
    @CurrentUser() user: AuthenticatedUser,
    @IdempotencyKey() idempotencyKey: string,
    @Body() dto: CreateTransferDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.transfersService.executeTransfer(user.id, idempotencyKey, dto);
    response.status(result.statusCode);
    return result.body;
  }
}
