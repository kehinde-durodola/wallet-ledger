import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigType } from '@nestjs/config';
import { appConfig } from './config/app.config';
import { validateEnv } from './config/env.validation';
import { IdempotencyModule } from './core/idempotency/idempotency.module';
import { LedgerModule } from './core/ledger/ledger.module';
import { OutboxModule } from './core/outbox/outbox.module';
import { PrismaModule } from './core/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { AdminModule } from './modules/admin/admin.module';
import { TransfersModule } from './modules/transfers/transfers.module';
import { UsersModule } from './modules/users/users.module';
import { WalletsModule } from './modules/wallets/wallets.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
      validate: validateEnv,
    }),
    BullModule.forRootAsync({
      inject: [appConfig.KEY],
      useFactory: (config: ConfigType<typeof appConfig>) => ({
        connection: {
          host: config.redis.host,
          port: config.redis.port,
        },
      }),
    }),
    PrismaModule,
    LedgerModule,
    IdempotencyModule,
    OutboxModule,
    AuthModule,
    UsersModule,
    WalletsModule,
    TransfersModule,
    AdminModule,
  ],
})
export class AppModule {}
