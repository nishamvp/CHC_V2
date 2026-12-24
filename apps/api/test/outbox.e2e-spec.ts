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

const SLUGS = ['ob-org'];
const OK = [200, 201];

describe('Outbox events (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  let adminId: string;
  let customerId: string;
  let departmentId: string;
  let staff1: string;
  let staff2: string;
  let seq = 0;
  const tokens: Record<string, string> = {};

  const post = (who: string, url: string, body: object) =>
    request(app.getHttpServer())
      .post(url)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

  const makeRequest = (
    status: 'NEW' | 'PENDING_ASSIGNMENT' | 'IN_PROGRESS',
    assignedStaffId?: string,
  ) =>
    prisma.request.create({
      data: {
        organizationId: orgId,
        requestNo: `TEST-OB-${++seq}`,
        customerId,
        departmentId,
        typeOfRequest: 'Test',
        notes: 'outbox test',
        channel: 'CALL',
        status,
        assignedStaffId,
        createdById: adminId,
      },
    });

  const eventsFor = (requestId: string) =>
    prisma.outboxEvent.findMany({ where: { requestId } });

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    const t = await createTenant(prisma, 'ob-org');
    orgId = t.org.id;
    adminId = t.user.id;
    departmentId = (
      await prisma.department.create({
        data: { organizationId: orgId, name: 'Transport' },
      })
    ).id;
    customerId = (
      await prisma.customer.create({
        data: {
          organizationId: orgId,
          phone: '+971500000010',
          name: 'Outbox Customer',
          createdVia: 'CALL',
        },
      })
    ).id;

    const make = (name: string, codes: string[], member: boolean) =>
      createScopedUser(prisma, orgId, name, departmentId, codes, member);
    staff1 = (await make('obstaff1', ['request.reply'], true)).id;
    staff2 = (await make('obstaff2', ['request.reply'], true)).id;
    await make('obviewer', ['request.view'], false);

    tokens.admin = await tokenFor(app, 'ob-org');
    tokens.viewer = await tokenFor(app, 'ob-org', 'obviewer');
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('create writes one REQUEST_CREATED event', async () => {
    const res = await post('admin', '/requests', {
      customerId,
      departmentId,
      typeOfRequest: 'Test',
      notes: 'created through the API',
      channel: 'CALL',
    });
    expect(OK).toContain(res.status);
    const events = await eventsFor(res.body.id);
    expect(events.map((e) => e.type)).toEqual(['REQUEST_CREATED']);
    expect(events[0].actorId).toBe(adminId);
  });

  it('assign and reassign each write one REQUEST_ASSIGNED event', async () => {
    const r = await makeRequest('PENDING_ASSIGNMENT');
    const a = await post('admin', `/requests/${r.id}/assign`, {
      staffId: staff1,
    });
    expect(OK).toContain(a.status);
    const b = await post('admin', `/requests/${r.id}/reassign`, {
      staffId: staff2,
    });
    expect(OK).toContain(b.status);
    const events = await eventsFor(r.id);
    expect(events.map((e) => e.type)).toEqual([
      'REQUEST_ASSIGNED',
      'REQUEST_ASSIGNED',
    ]);
    expect(events.map((e) => e.assigneeId).sort()).toEqual(
      [staff1, staff2].sort(),
    );
  });

  it('a comment writes one COMMENT_ADDED event', async () => {
    const r = await makeRequest('IN_PROGRESS', staff1);
    const res = await post('admin', '/comments', {
      requestId: r.id,
      body: 'hello',
    });
    expect(OK).toContain(res.status);
    const events = await eventsFor(r.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'COMMENT_ADDED',
      commentId: res.body.id,
      assigneeId: staff1,
    });
  });

  it('rejected actions write no event', async () => {
    const r = await makeRequest('PENDING_ASSIGNMENT');
    const forbidden = await post('viewer', `/requests/${r.id}/assign`, {
      staffId: staff1,
    });
    expect(forbidden.status).toBe(403);
    const invalid = await post('admin', `/requests/${r.id}/reassign`, {
      staffId: staff1,
    });
    expect(invalid.status).toBe(400);
    expect(await eventsFor(r.id)).toHaveLength(0);
  });

  it('five simultaneous transitions write exactly one event', async () => {
    const r = await makeRequest('NEW');
    await Promise.all(
      Array.from({ length: 5 }, () =>
        post('admin', `/requests/${r.id}/transition`, {
          toStatus: 'PENDING_ASSIGNMENT',
        }),
      ),
    );
    const events = await eventsFor(r.id);
    expect(events.map((e) => e.type)).toEqual(['STATUS_CHANGED']);
  });
});
