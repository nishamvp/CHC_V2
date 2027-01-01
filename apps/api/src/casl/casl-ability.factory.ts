import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  AbilityBuilder,
  createMongoAbility,
  MongoAbility,
  subject,
} from '@casl/ability';
import { PrismaService } from '../database/prisma.service';
export type AppAbility = MongoAbility<[Actions, Subjects]>;

type Actions =
  | 'manage'
  | 'create'
  | 'read'
  | 'update'
  | 'delete'
  | 'reopen'
  | 'assign'
  | 'view'
  | 'reply'
  | 'review'
  | 'close';

type Subjects =
  | 'Department'
  | 'DepartmentMembership'
  | 'Role'
  | 'User'
  | 'Customer'
  | 'Request'
  | 'all';

// "department.membership" -> "DepartmentMembership", "special_request" -> "SpecialRequest"
const toSubject = (parts: string[]) =>
  parts
    .flatMap((part) => part.split('_'))
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('') as Subjects;

// Which field ties each kind of record to a department
const departmentCondition = (subject: Subjects, departmentId: string) => {
  switch (subject) {
    case 'Department':
      return { id: departmentId };
    case 'Request':
    case 'DepartmentMembership':
      return { departmentId };
    default:
      return null; // User, Role and the rest: a department-scoped role grants nothing here
  }
};

@Injectable()
export class CaslAbilityFactory {
  constructor(private prisma: PrismaService) {}

  async createForUser(userId: string): Promise<AppAbility> {
    const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);

    const userRoles = await this.prisma.userRole.findMany({
      where: { userId },
      include: {
        role: {
          include: { rolePermissions: { include: { permission: true } } },
        },
      },
    });

    for (const ur of userRoles) {
      for (const rp of ur.role.rolePermissions) {
        const parts = rp.permission.code.split('.');
        if (parts.length < 2) continue; // ignore malformed codes

        const action = parts.pop() as Actions; // last piece = action
        const subjectName = toSubject(parts); // everything before it = subject

        if (ur.scope === 'GLOBAL') {
          can(action, subjectName);
        } else if (ur.scope === 'DEPARTMENT' && ur.departmentId) {
          const condition = departmentCondition(subjectName, ur.departmentId);
          if (condition) can(action, subjectName, condition as any);
        }
      }
    }

    return build();
  }
  async can(
    userId: string,
    actions: Actions | Actions[],
    type: Subjects,
    record: object,
  ) {
    const ability = await this.createForUser(userId);
    const target = subject(type, { ...record }) as any;
    return (Array.isArray(actions) ? actions : [actions]).some((a) =>
      ability.can(a, target),
    );
  }

  async assertCan(
    userId: string,
    action: Actions,
    type: Subjects,
    record: object,
  ) {
    if (!(await this.can(userId, action, type, record))) {
      throw new ForbiddenException(
        'You do not have permission for this record',
      );
    }
  }

  // Which departments can this person use a permission in? (all = whole organization)
  async getScope(userId: string, code: string) {
    const rows = await this.prisma.userRole.findMany({
      where: {
        userId,
        role: { rolePermissions: { some: { permission: { code } } } },
      },
      select: { scope: true, departmentId: true },
    });
    if (rows.some((r) => r.scope === 'GLOBAL'))
      return { all: true, departmentIds: [] as string[] };
    return {
      all: false,
      departmentIds: rows
        .map((r) => r.departmentId)
        .filter((d): d is string => !!d),
    };
  }
}
