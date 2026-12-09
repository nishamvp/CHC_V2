import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { createRoleSchema, updateRoleSchema } from '@repo/shared';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PoliciesGuard } from '../../casl/policies.guard';
import { CheckPolicies } from '../../casl/check-policies.decorator';
import { RolesService } from './roles.service';

class CreateRoleDto extends createZodDto(createRoleSchema) {}
class UpdateRoleDto extends createZodDto(updateRoleSchema) {}

@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PoliciesGuard)
@CheckPolicies((ability) => ability.can('manage', 'Role'))
@Controller()
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get('permissions')
  listPermissions() {
    return this.rolesService.listPermissions();
  }

  @Get('roles')
  listRoles(@Req() req) {
    return this.rolesService.listRoles(req.user.organizationId);
  }

  @Post('roles')
  createRole(@Body() body: CreateRoleDto, @Req() req) {
    return this.rolesService.createRole(
      req.user.organizationId,
      req.user.userId,
      body,
    );
  }

  @Patch('roles/:id')
  updateRole(@Param('id') id: string, @Body() body: UpdateRoleDto, @Req() req) {
    return this.rolesService.updateRole(
      req.user.organizationId,
      req.user.userId,
      id,
      body,
    );
  }
}
