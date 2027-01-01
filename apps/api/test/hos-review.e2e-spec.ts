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

const SLUGS = ['hr-org'];
const OK = [200, 201];

describe('HoS review flow (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  let adminId: string;
  let customerId: string;
  let transportId: string;
  let staffId: string;
  let seq = 0;
  const tokens: Record<string, string> = {};

  const makeSubmitted = () =>
    prisma.request.create({
      data: {
        organizationId: orgId,
        requestNo: `TEST-HR-${++seq}`,
        customerId,
        departmentId: transportId,
        typeOfRequest: 'Test',
        notes: 'review test',
        channel: 'CALL',
        status: 'PENDING_HOS_REVIEW',
        assignedStaffId: staffId,
        createdById: adminId,
      },
    });

  const move = (who: string, id: string, toStatus: string, note?: string) =>
    request(app.getHttpServer())
      .post(`/requests/${id}/transition`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send({ toStatus, note });

  const statusOf = async (id: string) =>
    (await prisma.request.findUniqueOrThrow({ where: { id } })).status;

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    const t = await createTenant(prisma, 'hr-org');
    orgId = t.org.id;
    adminId = t.user.id;
    const dept = (name: string) =>
      prisma.department.create({ data: { organizationId: orgId, name } });
    transportId = (await dept('Transport')).id;
    const waterId = (await dept('Water')).id;
    customerId = (
      await prisma.customer.create({
        data: {
          organizationId: orgId,
          phone: '+971500000007',
          name: 'Review Customer',
          createdVia: 'CALL',
        },
      })
    ).id;

    await createScopedUser(prisma, orgId, 'head', transportId, [
      'request.review',
    ]);
    await createScopedUser(prisma, orgId, 'waterhead', waterId, [
      'request.review',
    ]);
    staffId = (
      await createScopedUser(
        prisma,
        orgId,
        'staff',
        transportId,
        ['request.reply'],
        true,
      )
    ).id;

    for (const who of ['head', 'waterhead', 'staff']) {
      tokens[who] = await tokenFor(app, 'hr-org', who);
    }
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('a rejection needs a reason', async () => {
    const r = await makeSubmitted();
    expect((await move('head', r.id, 'REJECTED_BY_HOS')).status).toBe(400);
    expect(await statusOf(r.id)).toBe('PENDING_HOS_REVIEW');
  });

  it('rejected work returns to staff, who resubmits for approval', async () => {
    const r = await makeSubmitted();
    const rejected = await move('head', r.id, 'REJECTED_BY_HOS', 'Add a photo');
    expect(OK).toContain(rejected.status);
    expect(await statusOf(r.id)).toBe('IN_PROGRESS');
    const event = await prisma.requestEvent.findFirst({
      where: { requestId: r.id, toStatus: 'REJECTED_BY_HOS' },
    });
    expect(event?.note).toBe('Add a photo');

    expect(OK).toContain(
      (await move('staff', r.id, 'PENDING_HOS_REVIEW')).status,
    );
    expect(OK).toContain((await move('head', r.id, 'REPLIED_TO_CHC')).status);
    expect(await statusOf(r.id)).toBe('REPLIED_TO_CHC');
  });

  it('another department head cannot review it', async () => {
    const r = await makeSubmitted();
    expect((await move('waterhead', r.id, 'REPLIED_TO_CHC')).status).toBe(403);
    expect(await statusOf(r.id)).toBe('PENDING_HOS_REVIEW');
  });
});
