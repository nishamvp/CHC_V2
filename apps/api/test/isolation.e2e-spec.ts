import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/database/prisma.service';
import { createApp } from './helpers/app';
import {
  createTenant,
  cleanupTenants,
  tokenFor,
  rowsOf,
} from './helpers/tenants';

const SLUGS = ['iso-org-a', 'iso-org-b'];

describe('Tenant isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokenB: string;
  let a: Awaited<ReturnType<typeof createTenant>>;
  let secretRoleId: string;

  const asB = (method: 'get' | 'patch', url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokenB}`);

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    a = await createTenant(prisma, 'iso-org-a');
    await createTenant(prisma, 'iso-org-b');
    const secret = await prisma.role.create({
      data: {
        organizationId: a.org.id,
        name: 'Secret-A-Role',
        description: 'org A only',
        isSystem: false,
      },
    });
    secretRoleId = secret.id;
    tokenB = await tokenFor(app, 'iso-org-b');
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it("org B's admin can list users, and sees only org B users", async () => {
    const res = await asB('get', '/users');
    expect(res.status).toBe(200);
    const rows = rowsOf(res.body);
    expect(rows.length).toBeGreaterThan(0);
    for (const u of rows) expect(u.email).toBe('admin@iso-org-b.test');
  });

  it("org B does not see org A's roles", async () => {
    const res = await asB('get', '/roles');
    expect(res.status).toBe(200);
    const names = rowsOf(res.body).map((r) => r.name);
    expect(names).toContain('Superadmin');
    expect(names).not.toContain('Secret-A-Role');
  });

  it("org B cannot edit org A's role", async () => {
    const res = await asB('patch', `/roles/${secretRoleId}`).send({
      description: 'hacked',
    });
    expect([403, 404]).toContain(res.status);
    const role = await prisma.role.findUnique({ where: { id: secretRoleId } });
    expect(role?.description).toBe('org A only'); // really unchanged
  });

  it("org B cannot see org A's user roles", async () => {
    const res = await asB('get', `/users/${a.user.id}/roles`);
    if (res.status === 200) expect(rowsOf(res.body)).toHaveLength(0);
    else expect([403, 404]).toContain(res.status);
  });
});
