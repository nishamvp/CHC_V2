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

const SLUGS = ['req-org-a', 'req-org-b'];

describe('Request isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokenB: string;
  let a: Awaited<ReturnType<typeof createTenant>>;
  let b: Awaited<ReturnType<typeof createTenant>>;
  let reqA: { id: string };
  let reqB: { id: string };
  let customerA: { id: string };
  let deptB: { id: string };

  const asB = (method: 'get' | 'post', url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokenB}`);

  async function seedOrg(t: typeof a, tag: string) {
    const dept = await prisma.department.create({
      data: { organizationId: t.org.id, name: `Dept ${tag}` },
    });
    const customer = await prisma.customer.create({
      data: {
        organizationId: t.org.id,
        phone: tag === 'A' ? '+971500000001' : '+971500000002',
        name: `Customer ${tag}`,
        createdVia: 'CALL',
      },
    });
    const req = await prisma.request.create({
      data: {
        organizationId: t.org.id,
        requestNo: `TEST-ISO-${tag}`,
        customerId: customer.id,
        departmentId: dept.id,
        typeOfRequest: 'Test',
        notes: `Request ${tag}`,
        channel: 'CALL',
        createdById: t.user.id,
      },
    });
    return { dept, customer, req };
  }

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    a = await createTenant(prisma, 'req-org-a');
    b = await createTenant(prisma, 'req-org-b');
    const seedA = await seedOrg(a, 'A');
    const seedB = await seedOrg(b, 'B');
    reqA = seedA.req;
    customerA = seedA.customer;
    reqB = seedB.req;
    deptB = seedB.dept;
    tokenB = await tokenFor(app, 'req-org-b');
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it("org B's list shows only org B's requests", async () => {
    const res = await asB('get', '/requests');
    expect(res.status).toBe(200);
    const ids = rowsOf(res.body).map((r) => r.id);
    expect(ids).toContain(reqB.id);
    expect(ids).not.toContain(reqA.id);
  });

  it("org B cannot read org A's request", async () => {
    const res = await asB('get', `/requests/${reqA.id}`);
    expect(res.status).toBe(404);
  });

  it("org B cannot change the status of org A's request", async () => {
    const res = await asB('post', `/requests/${reqA.id}/transition`).send({
      toStatus: 'PENDING_ASSIGNMENT',
    });
    expect([403, 404]).toContain(res.status);
    const row = await prisma.request.findUnique({ where: { id: reqA.id } });
    expect(row?.status).toBe('NEW'); // really unchanged
  });

  it("org B cannot assign staff on org A's request", async () => {
    const res = await asB('post', `/requests/${reqA.id}/assign`).send({
      staffId: b.user.id,
    });
    expect([403, 404]).toContain(res.status);
    const row = await prisma.request.findUnique({ where: { id: reqA.id } });
    expect(row?.assignedStaffId).toBeNull();
    expect(row?.status).toBe('NEW');
  });

  it("org B cannot create a request for org A's customer", async () => {
    const res = await asB('post', '/requests').send({
      customerId: customerA.id,
      departmentId: deptB.id,
      typeOfRequest: 'Test',
      notes: 'cross-org attempt',
      channel: 'CALL',
    });
    expect(res.status).toBe(404);
    const count = await prisma.request.count({
      where: { customerId: customerA.id, organizationId: b.org.id },
    });
    expect(count).toBe(0);
  });
});
