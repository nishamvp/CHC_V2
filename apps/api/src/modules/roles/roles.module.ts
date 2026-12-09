import { Module } from '@nestjs/common';
import { RolesService } from './roles.service';
import { RolesController } from './roles.controller';
import { UserRolesController } from './user-roles.controller';

@Module({
  providers: [RolesService],
  controllers: [RolesController, UserRolesController],
})
export class RolesModule {}
