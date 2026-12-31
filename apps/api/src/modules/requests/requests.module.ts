import { Module } from '@nestjs/common';
import { RequestsService } from './requests.service';
import { RequestsController } from './requests.controller';
import { CustomersModule } from '../customers/customers.module';

@Module({
  providers: [RequestsService],
  controllers: [RequestsController],
  imports: [CustomersModule],
})
export class RequestsModule {}
