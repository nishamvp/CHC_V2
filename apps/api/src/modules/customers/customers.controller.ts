import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { createCustomerSchema } from '@repo/shared';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CustomersService } from './customers.service';
import { ApiBearerAuth } from '@nestjs/swagger';
import { PoliciesGuard } from 'src/casl/policies.guard';
import { CheckPolicies } from 'src/casl/check-policies.decorator';

class CreateCustomerDto extends createZodDto(createCustomerSchema) {}
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PoliciesGuard)
@Controller('customers')
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @CheckPolicies((ability) => ability.can('create', 'Customer'))
  @Post()
  create(@Body() body: CreateCustomerDto, @Req() req) {
    return this.customersService.create(req.user.organizationId, body);
  }

  @CheckPolicies((ability) => ability.can('view', 'Customer'))
  @Get('search')
  searchByPhone(@Query('phone') phone: string, @Req() req) {
    return this.customersService.findByPhone(req.user.organizationId, phone);
  }

  @CheckPolicies((ability) => ability.can('view', 'Customer'))
  @Get()
  findAll(@Req() req) {
    return this.customersService.findAllForOrg(req.user.organizationId);
  }
}
