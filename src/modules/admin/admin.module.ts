import { Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { StringValue } from 'ms';
import { appConfig } from '../../config/app.config';
import { LedgerModule } from '../../core/ledger/ledger.module';
import { OutboxModule } from '../../core/outbox/outbox.module';
import { AdminAuthController } from './admin-auth.controller';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminAuthGuard } from './guards/admin-auth.guard';

@Module({
  imports: [
    LedgerModule,
    OutboxModule,
    JwtModule.registerAsync({
      inject: [appConfig.KEY],
      useFactory: (config: ConfigType<typeof appConfig>) => ({
        secret: config.jwt.adminSecret,
        signOptions: { expiresIn: config.jwt.adminExpiresIn as StringValue },
      }),
    }),
  ],
  controllers: [AdminAuthController, AdminController],
  providers: [AdminService, AdminAuthGuard],
})
export class AdminModule {}
