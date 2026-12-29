import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './database/prisma.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { DepartmentsModule } from './modules/departments/departments.module';
import { CaslModule } from './casl/casl.module';
import { CustomersModule } from './modules/customers/customers.module';
import { RequestsModule } from './modules/requests/requests.module';
import { CommentsModule } from './modules/comments/comments.module';
import { UsersModule } from './modules/users/users.module';
import { RolesModule } from './modules/roles/roles.module';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { ScheduleModule } from '@nestjs/schedule';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { NotificationsApiModule } from './modules/notifications/notifications-api.module';
import { RealtimeModule } from './modules/realtime/realtime.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    PrismaModule,
    AuthModule,
    HealthModule,
    DepartmentsModule,
    CaslModule,
    CustomersModule,
    RequestsModule,
    CommentsModule,
    UsersModule,
    RolesModule,
    AttachmentsModule,
    NotificationsModule,
    NotificationsApiModule,
    RealtimeModule,
    ScheduleModule.forRoot(),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
