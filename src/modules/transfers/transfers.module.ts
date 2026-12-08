import { Module } from '@nestjs/common';
import { IdempotencyModule } from '../../core/idempotency/idempotency.module';
import { LedgerModule } from '../../core/ledger/ledger.module';
import { OutboxModule } from '../../core/outbox/outbox.module';
import { AuthModule } from '../auth/auth.module';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';

@Module({
  imports: [AuthModule, LedgerModule, IdempotencyModule, OutboxModule],
  controllers: [TransfersController],
  providers: [TransfersService],
})
export class TransfersModule {}
