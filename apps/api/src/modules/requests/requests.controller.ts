import {
  Body,
  Controller,
  Param,
  Post,
  Req,
  UseGuards,
  Get,
  Query,
} from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import {
  createRequestSchema,
  transitionSchema,
  assignStaffSchema,
  listRequestsQuerySchema,
  createRequestWithCustomerSchema,
} from '@repo/shared';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PoliciesGuard } from '../../casl/policies.guard';
import { CheckPolicies } from '../../casl/check-policies.decorator';
import { RequestsService } from './requests.service';
import { ApiBearerAuth } from '@nestjs/swagger';

class CreateRequestDto extends createZodDto(createRequestSchema) {}
class TransitionDto extends createZodDto(transitionSchema) {}
class AssignStaffDto extends createZodDto(assignStaffSchema) {}
class ListRequestsQueryDto extends createZodDto(listRequestsQuerySchema) {}
class CreateWithCustomerDto extends createZodDto(
  createRequestWithCustomerSchema,
) {}
@ApiBearerAuth()
@Controller('requests')
export class RequestsController {
  constructor(private readonly requestsService: RequestsService) {}

  @UseGuards(JwtAuthGuard, PoliciesGuard)
  @CheckPolicies((ability) => ability.can('create', 'Request'))
  @Post()
  create(@Body() body: CreateRequestDto, @Req() req) {
    return this.requestsService.create(
      req.user.organizationId,
      req.user.userId,
      body,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/transition')
  async transition(
    @Param('id') id: string,
    @Body() body: TransitionDto,
    @Req() req,
  ) {
    return this.requestsService.transition(
      req.user.organizationId,
      id,
      req.user.userId,
      body.toStatus,
      body.note,
    );
  }
  @UseGuards(JwtAuthGuard, PoliciesGuard)
  @CheckPolicies((ability) => ability.can('assign', 'Request'))
  @Post(':id/assign')
  assignStaff(
    @Param('id') id: string,
    @Body() body: AssignStaffDto,
    @Req() req,
  ) {
    return this.requestsService.assignStaff(
      req.user.organizationId,
      id,
      body.staffId,
      req.user.userId,
    );
  }
  @UseGuards(JwtAuthGuard, PoliciesGuard)
  @CheckPolicies((ability) => ability.can('assign', 'Request'))
  @Post(':id/reassign')
  reassignStaff(
    @Param('id') id: string,
    @Body() body: AssignStaffDto,
    @Req() req,
  ) {
    return this.requestsService.reassignStaff(
      req.user.organizationId,
      id,
      body.staffId,
      req.user.userId,
    );
  }
  @UseGuards(JwtAuthGuard, PoliciesGuard)
  @CheckPolicies((ability) => ability.can('view', 'Request'))
  @Get()
  list(@Query() query: ListRequestsQueryDto, @Req() req) {
    return this.requestsService.list(
      req.user.organizationId,
      req.user.userId,
      query,
    );
  }

  @UseGuards(JwtAuthGuard, PoliciesGuard)
  @CheckPolicies((ability) => ability.can('view', 'Request'))
  @Get(':id')
  getById(@Param('id') id: string, @Req() req) {
    return this.requestsService.getById(
      req.user.organizationId,
      req.user.userId,
      id,
    );
  }

  @UseGuards(JwtAuthGuard, PoliciesGuard)
  @CheckPolicies((ability) => ability.can('create', 'Request'))
  @Post('with-customer')
  createWithCustomer(@Body() body: CreateWithCustomerDto, @Req() req) {
    return this.requestsService.createWithCustomer(
      req.user.organizationId,
      req.user.userId,
      body,
    );
  }
}
