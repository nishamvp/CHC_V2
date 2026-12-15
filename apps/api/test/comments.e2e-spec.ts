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

const SLUGS = ['cm-org'];
const OK = [200, 201];

describe('Comment visibility (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let requestId: string;
  const tokens: Record<string, string> = {};

  const post = (who: string, body: object) =>
    request(app.getHttpServer())
      .post('/comments')
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

  const list = (who: string) =>
    request(app.getHttpServer())
      .get(`/comments/by-request/${requestId}`)
      .set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    const t = await createTenant(prisma, 'cm-org');
    const transport = await prisma.department.create({
      data: { organizationId: t.org.id, name: 'Transport' },
    });
    const water = await prisma.department.create({
      data: { organizationId: t.org.id, name: 'Water' },
    });
    const customer = await prisma.customer.create({
      data: {
        organizationId: t.org.id,
        phone: '+971500000007',
        name: 'Comment Customer',
        createdVia: 'CALL',
      },
    });
    const req = await prisma.request.create({
      data: {
        organizationId: t.org.id,
        requestNo: 'TEST-CM-1',
        customerId: customer.id,
        departmentId: transport.id,
        typeOfRequest: 'Test',
        notes: 'comment test',
        channel: 'CALL',
        createdById: t.user.id,
      },
    });
    requestId = req.id;

    await createScopedUser(prisma, t.org.id, 'cviewer', transport.id, [
      'request.view',
    ]);
    await createScopedUser(
      prisma,
      t.org.id,
      'cstaff',
      transport.id,
      ['request.view', 'request.reply'],
      true,
    );
    await createScopedUser(
      prisma,
      t.org.id,
      'wstaff',
      water.id,
      ['request.view', 'request.reply'],
      true,
    );

    for (const who of ['cviewer', 'cstaff', 'wstaff']) {
      tokens[who] = await tokenFor(app, 'cm-org', who);
    }
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('department staff can write an internal note', async () => {
    const res = await post('cstaff', {
      requestId,
      body: 'INTERNAL-NOTE',
      visibility: 'DEPT_ONLY',
    });
    expect(OK).toContain(res.status);
  });

  it('a viewer cannot write an internal note, and nothing is saved', async () => {
    const res = await post('cviewer', {
      requestId,
      body: 'SNEAKY-NOTE',
      visibility: 'DEPT_ONLY',
    });
    expect(res.status).toBe(403);
    const saved = await prisma.comment.count({
      where: { requestId, body: 'SNEAKY-NOTE' },
    });
    expect(saved).toBe(0);
  });

  it('a viewer can write a normal comment', async () => {
    const res = await post('cviewer', {
      requestId,
      body: 'PUBLIC-NOTE',
      visibility: 'ALL',
    });
    expect(OK).toContain(res.status);
  });

  it('a viewer sees public comments only; department staff see both', async () => {
    const viewer = await list('cviewer');
    expect(viewer.status).toBe(200);
    const viewerBodies = rowsOf(viewer.body).map((c) => c.body);
    expect(viewerBodies).toContain('PUBLIC-NOTE');
    expect(viewerBodies).not.toContain('INTERNAL-NOTE');

    const staff = await list('cstaff');
    const staffBodies = rowsOf(staff.body).map((c) => c.body);
    expect(staffBodies).toContain('PUBLIC-NOTE');
    expect(staffBodies).toContain('INTERNAL-NOTE');
  });

  it("another department's staff can neither read nor write comments here", async () => {
    const read = await list('wstaff');
    expect([403, 404]).toContain(read.status);
    const write = await post('wstaff', {
      requestId,
      body: 'WATER-NOTE',
      visibility: 'ALL',
    });
    expect([403, 404]).toContain(write.status);
    const saved = await prisma.comment.count({
      where: { requestId, body: 'WATER-NOTE' },
    });
    expect(saved).toBe(0);
  });
});
