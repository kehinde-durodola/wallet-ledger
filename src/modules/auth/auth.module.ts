import { Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { StringValue } from 'ms';
import { appConfig } from '../../config/app.config';
import { LedgerModule } from '../../core/ledger/ledger.module';
import { OutboxModule } from '../../core/outbox/outbox.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { UserAuthGuard } from './guards/user-auth.guard';

@Module({
  imports: [
    LedgerModule,
    OutboxModule,
    JwtModule.registerAsync({
      inject: [appConfig.KEY],
      useFactory: (config: ConfigType<typeof appConfig>) => ({
        secret: config.jwt.userSecret,
        signOptions: { expiresIn: config.jwt.userExpiresIn as StringValue },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, UserAuthGuard],
  exports: [UserAuthGuard, JwtModule],
})
export class AuthModule {}
