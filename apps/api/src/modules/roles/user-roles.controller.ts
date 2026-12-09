import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { assignRoleSchema } from '@repo/shared';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PoliciesGuard } from '../../casl/policies.guard';
import { CheckPolicies } from '../../casl/check-policies.decorator';
import { RolesService } from './roles.service';

class AssignRoleDto extends createZodDto(assignRoleSchema) {}

@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PoliciesGuard)
@CheckPolicies((ability) => ability.can('manage', 'Role'))
@Controller('users/:userId/roles')
export class UserRolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  list(@Param('userId') userId: string, @Req() req) {
    return this.rolesService.listUserRoles(req.user.organizationId, userId);
  }

  @Post()
  assign(
    @Param('userId') userId: string,
    @Body() body: AssignRoleDto,
    @Req() req,
  ) {
    return this.rolesService.assignRole(
      req.user.organizationId,
      req.user.userId,
      userId,
      body,
    );
  }

  @Delete(':userRoleId')
  @HttpCode(204)
  async revoke(
    @Param('userId') userId: string,
    @Param('userRoleId') userRoleId: string,
    @Req() req,
  ) {
    await this.rolesService.revokeRole(
      req.user.organizationId,
      req.user.userId,
      userId,
      userRoleId,
    );
  }
}
