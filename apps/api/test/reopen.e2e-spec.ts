import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/database/prisma.service';
import { createApp } from './helpers/app';
import {
  createTenant,
  createScopedUser,
  cleanupTenants,
  tokenFor,
} from './helpers/tenants';

const SLUGS = ['ro-org'];
const OK = [200, 201];

describe('Reopen rule (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  let adminId: string;
  let customerId: string;
  let departmentId: string;
  let seq = 0;
  const tokens: Record<string, string> = {};

  const makeRequest = (status: 'COMPLETED' | 'IN_PROGRESS') =>
    prisma.request.create({
      data: {
        organizationId: orgId,
        requestNo: `TEST-RO-${++seq}`,
        customerId,
        departmentId,
        typeOfRequest: 'Test',
        notes: 'reopen test',
        channel: 'CALL',
        status,
        createdById: adminId,
      },
    });

  const reopen = (who: string, id: string, body: object) =>
    request(app.getHttpServer())
      .post(`/requests/${id}/transition`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send({ toStatus: 'REOPENED', ...body });

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    const t = await createTenant(prisma, 'ro-org');
    orgId = t.org.id;
    adminId = t.user.id;
    const dept = await prisma.department.create({
      data: { organizationId: orgId, name: 'Transport' },
    });
    departmentId = dept.id;
    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        phone: '+971500000005',
        name: 'Reopen Customer',
        createdVia: 'CALL',
      },
    });
    customerId = customer.id;

    await createScopedUser(prisma, orgId, 'reopener', departmentId, [
      'request.view',
      'request.reopen',
    ]);
    await createScopedUser(prisma, orgId, 'noreopen', departmentId, [
      'request.view',
    ]);
    for (const who of ['reopener', 'noreopen']) {
      tokens[who] = await tokenFor(app, 'ro-org', who);
    }
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('without the reopen permission: 403 and the status is unchanged', async () => {
    const r = await makeRequest('COMPLETED');
    const res = await reopen('noreopen', r.id, { note: 'please reopen' });
    expect(res.status).toBe(403);
    const row = await prisma.request.findUnique({ where: { id: r.id } });
    expect(row?.status).toBe('COMPLETED');
  });

  it('with the permission but no reason: 400', async () => {
    const r = await makeRequest('COMPLETED');
    const res = await reopen('reopener', r.id, {});
    expect(res.status).toBe(400);
    const row = await prisma.request.findUnique({ where: { id: r.id } });
    expect(row?.status).toBe('COMPLETED');
  });

  it('with the permission and only spaces as the reason: 400', async () => {
    const r = await makeRequest('COMPLETED');
    const res = await reopen('reopener', r.id, { note: '   ' });
    expect(res.status).toBe(400);
    const row = await prisma.request.findUnique({ where: { id: r.id } });
    expect(row?.status).toBe('COMPLETED');
  });

  it('only a completed request can be reopened', async () => {
    const r = await makeRequest('IN_PROGRESS');
    const res = await reopen('reopener', r.id, { note: 'not completed yet' });
    expect(res.status).toBe(400);
    const row = await prisma.request.findUnique({ where: { id: r.id } });
    expect(row?.status).toBe('IN_PROGRESS');
  });

  it('with the permission and a reason: reopened, and the reason is in the audit trail', async () => {
    const r = await makeRequest('COMPLETED');
    const res = await reopen('reopener', r.id, {
      note: 'Customer says the problem is back',
    });
    expect(OK).toContain(res.status);
    const row = await prisma.request.findUnique({ where: { id: r.id } });
    expect(row?.status).toBe('REOPENED');
    const event = await prisma.requestEvent.findFirst({
      where: { requestId: r.id, toStatus: 'REOPENED' },
    });
    expect(event?.note).toBe('Customer says the problem is back');
  });
});
