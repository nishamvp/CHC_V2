import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CaslModule } from './casl/casl.module';
import { PrismaModule } from './database/prisma.module';
import { MailModule } from './modules/mail/mail.module';
import { EmailDispatcher } from './modules/notifications/email-dispatcher.service';
import { EmailProcessor } from './modules/notifications/email.processor';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OutboxProcessor } from './modules/notifications/outbox.processor';
import { OutboxRelayService } from './modules/notifications/outbox-relay.service';
import { RealtimePublisher } from './modules/realtime/realtime.publisher';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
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
    BullModule.registerQueue({ name: 'email' }),
    PrismaModule,
    CaslModule,
    NotificationsModule,
    MailModule,
  ],
  providers: [
    OutboxRelayService,
    OutboxProcessor,
    EmailDispatcher,
    EmailProcessor,
    RealtimePublisher,
  ],
})
export class WorkerModule {}
