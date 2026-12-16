import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/database/prisma.service';
import { createApp } from './helpers/app';
import {
  createTenant,
  createScopedUser,
  cleanupTenants,
  tokenFor,
  rowsOf,
} from './helpers/tenants';

const SLUGS = ['ds-org'];
const OK = [200, 201];

describe('Department scope (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  let adminId: string;
  let customerId: string;
  let transportId: string;
  let waterId: string;
  let staff1Id: string;
  let seq = 0;
  const tokens: Record<string, string> = {};

  const call = (who: string, method: 'get' | 'post', url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`);

  const makeRequest = (
    departmentId: string,
    status: 'NEW' | 'PENDING_ASSIGNMENT' | 'IN_PROGRESS',
    assignedStaffId?: string,
  ) =>
    prisma.request.create({
      data: {
        organizationId: orgId,
        requestNo: `TEST-DS-${++seq}`,
        customerId,
        departmentId,
        typeOfRequest: 'Test',
        notes: 'scope test',
        channel: 'CALL',
        status,
        assignedStaffId,
        createdById: adminId,
      },
    });

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    const t = await createTenant(prisma, 'ds-org');
    orgId = t.org.id;
    adminId = t.user.id;
    const transport = await prisma.department.create({
      data: { organizationId: orgId, name: 'Transport' },
    });
    const water = await prisma.department.create({
      data: { organizationId: orgId, name: 'Water' },
    });
    transportId = transport.id;
    waterId = water.id;
    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        phone: '+971500000009',
        name: 'Scope Customer',
        createdVia: 'CALL',
      },
    });
    customerId = customer.id;

    await createScopedUser(prisma, orgId, 'assigner', transportId, [
      'request.assign',
    ]);
    await createScopedUser(prisma, orgId, 'viewer', transportId, [
      'request.view',
    ]);
    await createScopedUser(prisma, orgId, 'creator', transportId, [
      'request.create',
    ]);
    const s1 = await createScopedUser(
      prisma,
      orgId,
      'staff1',
      transportId,
      ['request.reply'],
      true,
    );
    await createScopedUser(
      prisma,
      orgId,
      'staff2',
      transportId,
      ['request.reply'],
      true,
    );
    staff1Id = s1.id;

    for (const who of ['assigner', 'viewer', 'creator', 'staff1', 'staff2']) {
      tokens[who] = await tokenFor(app, 'ds-org', who);
    }
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('a Transport assigner can assign a Transport request', async () => {
    const r = await makeRequest(transportId, 'PENDING_ASSIGNMENT');
    const res = await call('assigner', 'post', `/requests/${r.id}/assign`).send(
      { staffId: staff1Id },
    );
    expect(OK).toContain(res.status);
    const row = await prisma.request.findUnique({ where: { id: r.id } });
    expect(row?.status).toBe('IN_PROGRESS');
    expect(row?.assignedStaffId).toBe(staff1Id);
  });

  it('a Transport assigner cannot assign a Water request', async () => {
    const r = await makeRequest(waterId, 'PENDING_ASSIGNMENT');
    const res = await call('assigner', 'post', `/requests/${r.id}/assign`).send(
      { staffId: staff1Id },
    );
    expect(res.status).toBe(403);
    const row = await prisma.request.findUnique({ where: { id: r.id } });
    expect(row?.status).toBe('PENDING_ASSIGNMENT');
    expect(row?.assignedStaffId).toBeNull();
  });

  it('a Transport viewer lists only Transport requests and cannot open a Water one', async () => {
    const tr = await makeRequest(transportId, 'NEW');
    const wr = await makeRequest(waterId, 'NEW');
    const list = await call('viewer', 'get', '/requests?limit=50');
    expect(list.status).toBe(200);
    const ids = rowsOf(list.body).map((r) => r.id);
    expect(ids).toContain(tr.id);
    expect(ids).not.toContain(wr.id);
    const one = await call('viewer', 'get', `/requests/${wr.id}`);
    expect(one.status).toBe(404);
  });

  it('five simultaneous identical transitions: exactly one wins', async () => {
    const r = await makeRequest(transportId, 'NEW');
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        call('creator', 'post', `/requests/${r.id}/transition`).send({
          toStatus: 'PENDING_ASSIGNMENT',
        }),
      ),
    );
    const wins = results.filter((x) => OK.includes(x.status));
    const losses = results.filter((x) => !OK.includes(x.status));
    expect(wins).toHaveLength(1);
    for (const l of losses) expect([400, 409]).toContain(l.status);
    const events = await prisma.requestEvent.count({
      where: { requestId: r.id, toStatus: 'PENDING_ASSIGNMENT' },
    });
    expect(events).toBe(1); // one change, one audit entry
  });

  it("staff cannot submit a colleague's work, but the assignee can", async () => {
    const r = await makeRequest(transportId, 'IN_PROGRESS', staff1Id);
    const other = await call(
      'staff2',
      'post',
      `/requests/${r.id}/transition`,
    ).send({
      toStatus: 'PENDING_HOS_REVIEW',
    });
    expect(other.status).toBe(403);
    const mine = await call(
      'staff1',
      'post',
      `/requests/${r.id}/transition`,
    ).send({
      toStatus: 'PENDING_HOS_REVIEW',
    });
    expect(OK).toContain(mine.status);
  });
});
