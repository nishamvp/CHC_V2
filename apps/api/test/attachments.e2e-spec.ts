import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_PER_REQUEST } from '@repo/shared';
import { PrismaService } from '../src/database/prisma.service';
import { createApp } from './helpers/app';
import {
  createTenant,
  createScopedUser,
  cleanupTenants,
  tokenFor,
} from './helpers/tenants';

const SLUGS = ['att-org', 'att-other'];
const GOOD = { filename: 'report.pdf', mime: 'application/pdf', size: 1024 };

describe('Attachments: request upload (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  let adminId: string;
  let customerId: string;
  let transportId: string;
  let waterId: string;
  let creatorId: string;
  let staffId: string;
  let reqA: string;
  let reqB: string;
  let reqCreator: string;
  let seq = 0;
  const tokens: Record<string, string> = {};

  const upload = (who: string, requestId: string, body: object) =>
    request(app.getHttpServer())
      .post(`/requests/${requestId}/attachments`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

  const rowCount = (requestId: string) =>
    prisma.attachment.count({ where: { requestId } });

  const makeRequest = async (departmentId: string, createdById: string) =>
    (
      await prisma.request.create({
        data: {
          organizationId: orgId,
          requestNo: `TEST-ATT-${++seq}`,
          customerId,
          departmentId,
          typeOfRequest: 'Test',
          notes: 'attachment test',
          channel: 'CALL',
          status: 'NEW',
          createdById,
        },
      })
    ).id;

  const seedRows = (
    requestId: string,
    count: number,
    status: 'PENDING' | 'CONFIRMED',
    createdAt?: Date,
  ) =>
    prisma.attachment.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        organizationId: orgId,
        requestId,
        uploadedById: adminId,
        storageKey: `org/${orgId}/requests/${requestId}/seed-${requestId}-${i}`,
        filename: 'seed.pdf',
        mime: 'application/pdf',
        size: 10,
        status,
        ...(createdAt ? { createdAt } : {}),
      })),
    });

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    const t = await createTenant(prisma, 'att-org');
    orgId = t.org.id;
    adminId = t.user.id;
    await createTenant(prisma, 'att-other');

    transportId = (
      await prisma.department.create({
        data: { organizationId: orgId, name: 'Transport' },
      })
    ).id;
    waterId = (
      await prisma.department.create({
        data: { organizationId: orgId, name: 'Water' },
      })
    ).id;
    customerId = (
      await prisma.customer.create({
        data: {
          organizationId: orgId,
          phone: '+971500000019',
          name: 'Attachment Customer',
          createdVia: 'CALL',
        },
      })
    ).id;

    creatorId = (
      await createScopedUser(prisma, orgId, 'att-creator', transportId, [
        'request.view',
      ])
    ).id;
    await createScopedUser(prisma, orgId, 'att-viewer', transportId, [
      'request.view',
    ]);
    staffId = (
      await createScopedUser(
        prisma,
        orgId,
        'att-staff',
        transportId,
        ['request.view', 'request.reply'],
        true,
      )
    ).id;
    await createScopedUser(
      prisma,
      orgId,
      'att-water',
      waterId,
      ['request.view', 'request.reply'],
      true,
    );

    reqA = await makeRequest(transportId, adminId);
    reqB = await makeRequest(transportId, adminId);
    reqCreator = await makeRequest(transportId, creatorId);

    tokens.admin = await tokenFor(app, 'att-org', 'admin');
    tokens.otherAdmin = await tokenFor(app, 'att-other', 'admin');
    for (const who of ['att-creator', 'att-viewer', 'att-staff', 'att-water']) {
      tokens[who] = await tokenFor(app, 'att-org', who);
    }
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('admin gets a presigned upload and a PENDING row with a server-built key', async () => {
    const res = await upload('admin', reqA, GOOD).expect(201);
    expect(res.body.upload.url).toContain('fake-storage');
    expect(res.body.upload.headers['Content-Type']).toBe('application/pdf');

    const row = await prisma.attachment.findUniqueOrThrow({
      where: { id: res.body.attachmentId },
    });
    expect(row.status).toBe('PENDING');
    expect(row.organizationId).toBe(orgId);
    expect(row.uploadedById).toBe(adminId);
    expect(row.filename).toBe('report.pdf');
    expect(row.size).toBe(1024);
    expect(row.storageKey).toMatch(
      new RegExp(`^org/${orgId}/requests/${reqA}/[0-9a-f-]{36}$`),
    );

    const second = await upload('admin', reqA, GOOD).expect(201);
    const row2 = await prisma.attachment.findUniqueOrThrow({
      where: { id: second.body.attachmentId },
    });
    expect(row2.storageKey).not.toBe(row.storageKey);
  });

  it('the creator can attach to their own request with view only', async () => {
    await upload('att-creator', reqCreator, GOOD).expect(201);
  });

  it('department staff with reply can attach', async () => {
    await upload('att-staff', reqA, GOOD).expect(201);
  });

  it('a viewer who is not the creator and cannot reply gets 403, nothing saved', async () => {
    const reqV = await makeRequest(transportId, adminId);
    await upload('att-viewer', reqV, GOOD).expect(403);
    expect(await rowCount(reqV)).toBe(0);
  });

  it("another department's staff get 403, nothing saved", async () => {
    const reqW = await makeRequest(transportId, adminId);
    await upload('att-water', reqW, GOOD).expect(403);
    expect(await rowCount(reqW)).toBe(0);
  });

  it("another organization's admin gets 404, nothing saved", async () => {
    const reqO = await makeRequest(transportId, adminId);
    await upload('otherAdmin', reqO, GOOD).expect(404);
    expect(await rowCount(reqO)).toBe(0);
  });

  it('a malformed request id is a 400', async () => {
    await upload('admin', 'not-a-uuid', GOOD).expect(400);
  });

  it.each([
    [
      'svg is never allowed',
      { ...GOOD, filename: 'a.svg', mime: 'image/svg+xml' },
    ],
    ['extension does not match the type', { ...GOOD, filename: 'a.exe' }],
    ['an object-prototype name as the type', { ...GOOD, mime: 'constructor' }],
    ['zero bytes', { ...GOOD, size: 0 }],
    ['over the size limit', { ...GOOD, size: ATTACHMENT_MAX_BYTES + 1 }],
    ['missing filename', { mime: GOOD.mime, size: GOOD.size }],
  ])('rejects: %s', async (_label, body) => {
    const reqX = await makeRequest(transportId, adminId);
    await upload('admin', reqX, body).expect(400);
    expect(await rowCount(reqX)).toBe(0);
  });

  it('a comment from another request is a 404', async () => {
    const comment = await prisma.comment.create({
      data: {
        organizationId: orgId,
        requestId: reqB,
        authorId: adminId,
        body: 'on request B',
      },
    });
    await upload('admin', reqA, { ...GOOD, commentId: comment.id }).expect(404);
  });

  it("someone else's comment is a 404, your own is accepted", async () => {
    const adminComment = await prisma.comment.create({
      data: {
        organizationId: orgId,
        requestId: reqA,
        authorId: adminId,
        body: 'admin note',
      },
    });
    await upload('att-staff', reqA, {
      ...GOOD,
      commentId: adminComment.id,
    }).expect(404);

    const staffComment = await prisma.comment.create({
      data: {
        organizationId: orgId,
        requestId: reqA,
        authorId: staffId,
        body: 'staff note',
      },
    });
    const res = await upload('att-staff', reqA, {
      ...GOOD,
      commentId: staffComment.id,
    }).expect(201);
    const row = await prisma.attachment.findUniqueOrThrow({
      where: { id: res.body.attachmentId },
    });
    expect(row.commentId).toBe(staffComment.id);
  });

  it('stops at the per-request file limit', async () => {
    const reqCap = await makeRequest(transportId, adminId);
    await seedRows(reqCap, ATTACHMENT_MAX_PER_REQUEST, 'CONFIRMED');
    await upload('admin', reqCap, GOOD).expect(400);
    expect(await rowCount(reqCap)).toBe(ATTACHMENT_MAX_PER_REQUEST);
  });

  it('abandoned PENDING rows older than an hour do not count', async () => {
    const reqStale = await makeRequest(transportId, adminId);
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await seedRows(
      reqStale,
      ATTACHMENT_MAX_PER_REQUEST,
      'PENDING',
      twoHoursAgo,
    );
    await upload('admin', reqStale, GOOD).expect(201);
  });
});
