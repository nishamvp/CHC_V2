import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { APP_PERMISSIONS } from '@repo/shared';
import { PrismaService } from '../../src/database/prisma.service';

export const PASSWORD = 'Isolation-123';

// An org with an "admin" user holding a Superadmin role with every permission
export async function createTenant(prisma: PrismaService, slug: string) {
  const org = await prisma.organization.create({ data: { slug, name: slug } });
  const user = await prisma.user.create({
    data: {
      organizationId: org.id,
      username: 'admin',
      email: `admin@${slug}.test`,
      passwordHash: await bcrypt.hash(PASSWORD, 4),
    },
  });
  const role = await prisma.role.create({
    data: {
      organizationId: org.id,
      name: 'Superadmin',
      description: 'test',
      isSystem: true,
    },
  });
  for (const code of Object.values(APP_PERMISSIONS)) {
    const perm = await prisma.permission.upsert({
      where: { code },
      update: {},
      create: { code },
    });
    await prisma.rolePermission.create({
      data: { roleId: role.id, permissionId: perm.id },
    });
  }
  await prisma.userRole.create({
    data: {
      organizationId: org.id,
      userId: user.id,
      roleId: role.id,
      scope: 'GLOBAL',
    },
  });
  return { org, user, role };
}

export async function cleanupTenants(prisma: PrismaService, slugs: string[]) {
  const inOrg = { organization: { slug: { in: slugs } } };
  await prisma.requestEvent.deleteMany({ where: { request: inOrg } });
  await prisma.attachment.deleteMany({ where: inOrg });
  await prisma.comment.deleteMany({ where: inOrg });
  await prisma.request.deleteMany({ where: inOrg });
  await prisma.customer.deleteMany({ where: inOrg });
  await prisma.requestNumberSequence.deleteMany({ where: inOrg });
  await prisma.userRole.deleteMany({ where: inOrg });
  await prisma.rolePermission.deleteMany({ where: { role: inOrg } });
  await prisma.role.deleteMany({ where: inOrg });
  await prisma.departmentMembership.deleteMany({ where: inOrg });
  await prisma.subDepartment.deleteMany({ where: inOrg });
  await prisma.department.deleteMany({ where: inOrg });
  await prisma.refreshToken.deleteMany({ where: { user: inOrg } });
  await prisma.user.deleteMany({ where: inOrg });
  await prisma.organization.deleteMany({ where: { slug: { in: slugs } } });
}

export async function tokenFor(
  app: INestApplication,
  orgSlug: string,
  username = 'admin',
): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ orgSlug, username, password: PASSWORD });
  const token = res.body?.accessToken ?? res.body?.access_token;
  if (!token)
    throw new Error(
      `No access token in login response (${res.status}): ${JSON.stringify(res.body)} ${res.text}`,
    );
  return token;
}

// A user whose role applies to ONE department only
export async function createScopedUser(
  prisma: PrismaService,
  organizationId: string,
  username: string,
  departmentId: string,
  codes: string[],
  member = false,
) {
  const user = await prisma.user.create({
    data: {
      organizationId,
      username,
      email: `${username}@scope.test`,
      passwordHash: await bcrypt.hash(PASSWORD, 4),
    },
  });
  const role = await prisma.role.create({
    data: {
      organizationId,
      name: `${username}-role`,
      description: 'test',
      isSystem: false,
    },
  });
  for (const code of codes) {
    const perm = await prisma.permission.upsert({
      where: { code },
      update: {},
      create: { code },
    });
    await prisma.rolePermission.create({
      data: { roleId: role.id, permissionId: perm.id },
    });
  }
  await prisma.userRole.create({
    data: {
      organizationId,
      userId: user.id,
      roleId: role.id,
      scope: 'DEPARTMENT',
      departmentId,
    },
  });
  if (member) {
    await prisma.departmentMembership.create({
      data: {
        organizationId,
        userId: user.id,
        departmentId,
        position: 'STAFF',
      },
    });
  }
  return user;
}

// list endpoints may return an array or { data: [...] }
export const rowsOf = (body: any): any[] =>
  Array.isArray(body) ? body : (body?.data ?? body?.items ?? []);
