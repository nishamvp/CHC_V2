import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CaslModule } from './casl/casl.module';
import { PrismaModule } from './database/prisma.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OutboxProcessor } from './modules/notifications/outbox.processor';
import { OutboxRelayService } from './modules/notifications/outbox-relay.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    BullModule.forRootAsync({
      useFactory: () => ({
        connection: {
          host: process.env.REDIS_HOST ?? '127.0.0.1',
          port: Number(process.env.REDIS_PORT ?? 6380),
          password: process.env.REDIS_PASSWORD,
        },
      }),
    }),
    BullModule.registerQueue({ name: 'notifications' }),
    PrismaModule,
    CaslModule,
    NotificationsModule,
  ],
  providers: [OutboxRelayService, OutboxProcessor],
})
export class WorkerModule {}