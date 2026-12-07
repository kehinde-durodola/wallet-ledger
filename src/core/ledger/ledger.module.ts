import { Module } from '@nestjs/common';
import { LedgerReconciliationService } from './ledger-reconciliation.service';
import { LedgerService } from './ledger.service';

@Module({
  providers: [LedgerService, LedgerReconciliationService],
  exports: [LedgerService, LedgerReconciliationService],
})
export class LedgerModule {}
