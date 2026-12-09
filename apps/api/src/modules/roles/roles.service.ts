import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AssignRoleDto, CreateRoleDto, UpdateRoleDto } from '@repo/shared';
import { PrismaService } from '../../database/prisma.service';

const ROLE_SELECT = {
  id: true,
  name: true,
  description: true,
  isSystem: true,
  createdAt: true,
  rolePermissions: { select: { permission: { select: { code: true } } } },
} satisfies Prisma.RoleSelect;

type RoleRow = Prisma.RoleGetPayload<{ select: typeof ROLE_SELECT }>;

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- the "only give what you hold" rule ----

  // Permission codes the caller holds through GLOBAL roles
  private async getGlobalPermissionCodes(userId: string): Promise<Set<string>> {
    const rows = await this.prisma.userRole.findMany({
      where: { userId, scope: 'GLOBAL' },
      select: {
        role: {
          select: {
            rolePermissions: {
              select: { permission: { select: { code: true } } },
            },
          },
        },
      },
    });
    return new Set(
      rows.flatMap((r) =>
        r.role.rolePermissions.map((rp) => rp.permission.code),
      ),
    );
  }

  private async requireRoleManager(callerId: string) {
    const held = await this.getGlobalPermissionCodes(callerId);
    if (!held.has('role.manage')) {
      throw new ForbiddenException(
        'Managing roles needs a global role.manage permission',
      );
    }
    return held;
  }

  private assertCanGrant(held: Set<string>, codes: string[]) {
    const missing = codes.filter((c) => !held.has(c));
    if (missing.length) {
      throw new ForbiddenException(
        `You can only work with permissions you hold. Missing: ${missing.join(', ')}`,
      );
    }
  }

  private async resolvePermissions(codes: string[]) {
    const unique = [...new Set(codes)];
    const permissions = await this.prisma.permission.findMany({
      where: { code: { in: unique } },
      select: { id: true, code: true },
    });
    if (permissions.length !== unique.length) {
      const known = new Set(permissions.map((p) => p.code));
      throw new BadRequestException(
        `Unknown permission: ${unique.filter((c) => !known.has(c)).join(', ')}`,
      );
    }
    return permissions;
  }

  private toRoleView(role: RoleRow) {
    const { rolePermissions, ...rest } = role;
    return {
      ...rest,
      permissionCodes: rolePermissions.map((rp) => rp.permission.code).sort(),
    };
  }

  private rethrowDuplicateName(err: unknown): never {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      throw new ConflictException('A role with this name already exists');
    }
    throw err;
  }

  // ---- permissions and roles ----

  listPermissions() {
    return this.prisma.permission.findMany({
      select: { code: true, description: true },
      orderBy: { code: 'asc' },
    });
  }

  async listRoles(organizationId: string) {
    const roles = await this.prisma.role.findMany({
      where: { organizationId },
      select: ROLE_SELECT,
      orderBy: { name: 'asc' },
    });
    return roles.map((r) => this.toRoleView(r));
  }

  async createRole(
    organizationId: string,
    callerId: string,
    data: CreateRoleDto,
  ) {
    const held = await this.requireRoleManager(callerId);
    const permissions = await this.resolvePermissions(data.permissionCodes);
    this.assertCanGrant(
      held,
      permissions.map((p) => p.code),
    );

    try {
      const role = await this.prisma.role.create({
        data: {
          organizationId,
          name: data.name,
          description: data.description,
          rolePermissions: {
            create: permissions.map((p) => ({ permissionId: p.id })),
          },
        },
        select: ROLE_SELECT,
      });
      return this.toRoleView(role);
    } catch (err) {
      this.rethrowDuplicateName(err);
    }
  }

  async updateRole(
    organizationId: string,
    callerId: string,
    roleId: string,
    data: UpdateRoleDto,
  ) {
    const held = await this.requireRoleManager(callerId);

    const role = await this.prisma.role.findFirst({
      where: { id: roleId, organizationId },
      select: ROLE_SELECT,
    });
    if (!role) throw new NotFoundException('Role not found');
    if (role.isSystem) {
      throw new ForbiddenException(
        'This is a system role and cannot be changed',
      );
    }
    // A less powerful admin must not be able to tamper with a more powerful role
    this.assertCanGrant(
      held,
      role.rolePermissions.map((rp) => rp.permission.code),
    );

    let permissionIds: string[] | undefined;
    if (data.permissionCodes) {
      const permissions = await this.resolvePermissions(data.permissionCodes);
      this.assertCanGrant(
        held,
        permissions.map((p) => p.code),
      );
      permissionIds = permissions.map((p) => p.id);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (permissionIds) {
          await tx.rolePermission.deleteMany({ where: { roleId } });
          await tx.rolePermission.createMany({
            data: permissionIds.map((permissionId) => ({
              roleId,
              permissionId,
            })),
          });
        }
        const updated = await tx.role.update({
          where: { id: roleId },
          data: { name: data.name, description: data.description },
          select: ROLE_SELECT,
        });
        return this.toRoleView(updated);
      });
    } catch (err) {
      this.rethrowDuplicateName(err);
    }
  }

  // ---- assigning roles to users ----

  async listUserRoles(organizationId: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, organizationId },
    });
    if (!user) throw new NotFoundException('User not found');

    return this.prisma.userRole.findMany({
      where: { userId, organizationId },
      select: {
        id: true,
        scope: true,
        departmentId: true,
        createdAt: true,
        role: { select: { id: true, name: true, isSystem: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async assignRole(
    organizationId: string,
    callerId: string,
    userId: string,
    data: AssignRoleDto,
  ) {
    const held = await this.requireRoleManager(callerId);
    if (userId === callerId)
      throw new ForbiddenException('You cannot change your own roles');

    return this.prisma.$transaction(async (tx) => {
      // One change per user at a time (also covers the NULL-department duplicate gap)
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;

      const user = await tx.user.findFirst({
        where: { id: userId, organizationId, isActive: true },
      });
      if (!user) throw new NotFoundException('User not found');

      const role = await tx.role.findFirst({
        where: { id: data.roleId, organizationId },
        select: {
          rolePermissions: {
            select: { permission: { select: { code: true } } },
          },
        },
      });
      if (!role) throw new NotFoundException('Role not found');
      this.assertCanGrant(
        held,
        role.rolePermissions.map((rp) => rp.permission.code),
      );

      if (data.departmentId) {
        const department = await tx.department.findFirst({
          where: { id: data.departmentId, organizationId },
        });
        if (!department) throw new NotFoundException('Department not found');
      }

      const existing = await tx.userRole.findFirst({
        where: {
          userId,
          roleId: data.roleId,
          scope: data.scope,
          departmentId: data.departmentId ?? null,
        },
      });
      if (existing)
        throw new ConflictException(
          'This user already has this role in this scope',
        );

      return tx.userRole.create({
        data: {
          organizationId,
          userId,
          roleId: data.roleId,
          scope: data.scope,
          departmentId: data.departmentId,
        },
        select: {
          id: true,
          scope: true,
          departmentId: true,
          role: { select: { id: true, name: true } },
        },
      });
    });
  }

  async revokeRole(
    organizationId: string,
    callerId: string,
    userId: string,
    userRoleId: string,
  ) {
    const held = await this.requireRoleManager(callerId);
    if (userId === callerId)
      throw new ForbiddenException('You cannot change your own roles');

    await this.prisma.$transaction(async (tx) => {
      const assignment = await tx.userRole.findFirst({
        where: { id: userRoleId, userId, organizationId },
        select: {
          id: true,
          roleId: true,
          role: {
            select: {
              isSystem: true,
              rolePermissions: {
                select: { permission: { select: { code: true } } },
              },
            },
          },
        },
      });
      if (!assignment) throw new NotFoundException('Role assignment not found');
      this.assertCanGrant(
        held,
        assignment.role.rolePermissions.map((rp) => rp.permission.code),
      );

      if (assignment.role.isSystem) {
        // Removals of a system role queue up on its row, so two at once can't both pass the check
        await tx.$queryRaw`SELECT "id" FROM "roles" WHERE "id" = ${assignment.roleId} FOR UPDATE`;
        const remaining = await tx.userRole.count({
          where: {
            roleId: assignment.roleId,
            scope: 'GLOBAL',
            id: { not: assignment.id },
            user: { isActive: true },
          },
        });
        if (remaining === 0) {
          throw new ConflictException(
            'This is the last active holder of a system role and cannot be removed',
          );
        }
      }

      await tx.userRole.delete({ where: { id: assignment.id } });
    });
  }
}
