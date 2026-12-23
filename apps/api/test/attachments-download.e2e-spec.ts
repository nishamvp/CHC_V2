import { randomUUID } from 'node:crypto';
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

const SLUGS = ['atd-org', 'atd-other'];

describe('Attachments: list and download (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  let adminId: string;
  let requestId: string;
  let requestFileId: string;
  let publicFileId: string;
  let internalFileId: string;
  let pendingFileId: string;
  const tokens: Record<string, string> = {};

  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const download = (who: string, id: string) =>
    request(app.getHttpServer())
      .get(`/attachments/${id}/download`)
      .set(as(who));
  const list = (who: string) =>
    request(app.getHttpServer())
      .get(`/requests/${requestId}/attachments`)
      .set(as(who));

  const seed = (
    filename: string,
    opts: { commentId?: string; status?: 'PENDING' | 'CONFIRMED' } = {},
  ) =>
    prisma.attachment
      .create({
        data: {
          organizationId: orgId,
          requestId,
          commentId: opts.commentId ?? null,
          uploadedById: adminId,
          storageKey: `org/${orgId}/requests/${requestId}/${randomUUID()}`,
          filename,
          mime: 'application/pdf',
          size: 10,
          status: opts.status ?? 'CONFIRMED',
          confirmedAt: new Date(),
        },
      })
      .then((a) => a.id);

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    const t = await createTenant(prisma, 'atd-org');
    orgId = t.org.id;
    adminId = t.user.id;
    await createTenant(prisma, 'atd-other');

    const transport = await prisma.department.create({
      data: { organizationId: orgId, name: 'Transport' },
    });
    const water = await prisma.department.create({
      data: { organizationId: orgId, name: 'Water' },
    });
    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        phone: '+971500000039',
        name: 'Download Customer',
        createdVia: 'CALL',
      },
    });
    requestId = (
      await prisma.request.create({
        data: {
          organizationId: orgId,
          requestNo: 'TEST-ATD-1',
          customerId: customer.id,
          departmentId: transport.id,
          typeOfRequest: 'Test',
          notes: 'download test',
          channel: 'CALL',
          status: 'NEW',
          createdById: adminId,
        },
      })
    ).id;

    await createScopedUser(prisma, orgId, 'atd-viewer', transport.id, [
      'request.view',
    ]);
    await createScopedUser(
      prisma,
      orgId,
      'atd-staff',
      transport.id,
      ['request.view', 'request.reply'],
      true,
    );
    await createScopedUser(
      prisma,
      orgId,
      'atd-water',
      water.id,
      ['request.view', 'request.reply'],
      true,
    );

    const publicComment = await prisma.comment.create({
      data: {
        organizationId: orgId,
        requestId,
        authorId: adminId,
        body: 'public',
        visibility: 'ALL',
      },
    });
    const internalComment = await prisma.comment.create({
      data: {
        organizationId: orgId,
        requestId,
        authorId: adminId,
        body: 'internal',
        visibility: 'DEPT_ONLY',
      },
    });
    requestFileId = await seed('request-level.pdf');
    publicFileId = await seed('public-note.pdf', {
      commentId: publicComment.id,
    });
    internalFileId = await seed('internal-note.pdf', {
      commentId: internalComment.id,
    });
    pendingFileId = await seed('pending.pdf', { status: 'PENDING' });

    tokens.admin = await tokenFor(app, 'atd-org', 'admin');
    tokens.otherAdmin = await tokenFor(app, 'atd-other', 'admin');
    for (const who of ['atd-viewer', 'atd-staff', 'atd-water']) {
      tokens[who] = await tokenFor(app, 'atd-org', who);
    }
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('staff can download a request file, and the response hides the storage key', async () => {
    const res = await download('atd-staff', requestFileId).expect(200);
    expect(res.body.url).toContain('fake-storage/download/');
    expect(res.body.filename).toBe('request-level.pdf');
    expect(res.body.storageKey).toBeUndefined();
  });

  it('a viewer can download request-level and public-note files', async () => {
    await download('atd-viewer', requestFileId).expect(200);
    await download('atd-viewer', publicFileId).expect(200);
  });

  it('a file on an internal note is 404 for a viewer, 200 for staff and admin', async () => {
    await download('atd-viewer', internalFileId).expect(404);
    await download('atd-staff', internalFileId).expect(200);
    await download('admin', internalFileId).expect(200);
  });

  it('the list shows a viewer only public files, and staff everything confirmed', async () => {
    const viewer = await list('atd-viewer').expect(200);
    expect(viewer.body.map((a: any) => a.id).sort()).toEqual(
      [requestFileId, publicFileId].sort(),
    );

    const staff = await list('atd-staff').expect(200);
    expect(staff.body.map((a: any) => a.id).sort()).toEqual(
      [requestFileId, publicFileId, internalFileId].sort(),
    );
    expect(staff.body.some((a: any) => a.id === pendingFileId)).toBe(false);
    expect(staff.body.every((a: any) => a.storageKey === undefined)).toBe(true);
  });

  it("another department's staff get 403 on both list and download", async () => {
    await list('atd-water').expect(403);
    await download('atd-water', requestFileId).expect(403);
  });

  it('another organization gets 404 on both list and download', async () => {
    await list('otherAdmin').expect(404);
    await download('otherAdmin', requestFileId).expect(404);
  });

  it('a file that is still PENDING cannot be downloaded', async () => {
    await download('admin', pendingFileId).expect(404);
  });

  it('a malformed id is a 400', async () => {
    await download('admin', 'not-a-uuid').expect(400);
  });
});
