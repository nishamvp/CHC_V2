import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/database/prisma.service';
import { StorageProvider } from '../src/modules/storage/storage.provider';
import { createApp } from './helpers/app';
import { FakeStorageProvider } from './helpers/fake-storage';
import {
  createTenant,
  createScopedUser,
  cleanupTenants,
  tokenFor,
} from './helpers/tenants';

const SLUGS = ['atc-org', 'atc-other'];
const PDF = Buffer.from('%PDF-1.7 hello world');
const GOOD = { filename: 'a.pdf', mime: 'application/pdf', size: PDF.length };

describe('Attachments: confirm (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: FakeStorageProvider;
  let orgId: string;
  let requestId: string;
  const tokens: Record<string, string> = {};

  const asUser = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  // Ask for an upload, then optionally pretend the browser sent a file
  const startUpload = async (who: string, body = GOOD) => {
    const res = await request(app.getHttpServer())
      .post(`/requests/${requestId}/attachments`)
      .set(asUser(who))
      .send(body)
      .expect(201);
    const row = await prisma.attachment.findUniqueOrThrow({
      where: { id: res.body.attachmentId },
    });
    return row;
  };

  const confirm = (who: string, id: string) =>
    request(app.getHttpServer())
      .post(`/attachments/${id}/confirm`)
      .set(asUser(who));

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    storage = app.get(StorageProvider) as FakeStorageProvider;
    await cleanupTenants(prisma, SLUGS);

    const t = await createTenant(prisma, 'atc-org');
    orgId = t.org.id;
    await createTenant(prisma, 'atc-other');

    const dept = await prisma.department.create({
      data: { organizationId: orgId, name: 'Transport' },
    });
    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        phone: '+971500000029',
        name: 'Confirm Customer',
        createdVia: 'CALL',
      },
    });
    requestId = (
      await prisma.request.create({
        data: {
          organizationId: orgId,
          requestNo: 'TEST-ATC-1',
          customerId: customer.id,
          departmentId: dept.id,
          typeOfRequest: 'Test',
          notes: 'confirm test',
          channel: 'CALL',
          status: 'NEW',
          createdById: t.user.id,
        },
      })
    ).id;
    await createScopedUser(
      prisma,
      orgId,
      'atc-staff',
      dept.id,
      ['request.view', 'request.reply'],
      true,
    );

    tokens.admin = await tokenFor(app, 'atc-org', 'admin');
    tokens.staff = await tokenFor(app, 'atc-org', 'atc-staff');
    tokens.otherAdmin = await tokenFor(app, 'atc-other', 'admin');
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('confirms a matching upload, and confirming twice is harmless', async () => {
    const row = await startUpload('admin');
    storage.put(row.storageKey, PDF.length, 'application/pdf', PDF);

    const first = await confirm('admin', row.id).expect(200);
    expect(first.body.status).toBe('CONFIRMED');
    expect(first.body.confirmedAt).toBeTruthy();

    const again = await confirm('admin', row.id).expect(200);
    expect(again.body.status).toBe('CONFIRMED');
    expect(storage.objects.has(row.storageKey)).toBe(true);
  });

  it('fails with 400 and keeps the row when nothing was uploaded yet', async () => {
    const row = await startUpload('admin');
    await confirm('admin', row.id).expect(400);
    const after = await prisma.attachment.findUnique({ where: { id: row.id } });
    expect(after?.status).toBe('PENDING');
  });

  it('a size mismatch is rejected and the object and row are removed', async () => {
    const row = await startUpload('admin');
    storage.put(row.storageKey, PDF.length + 50, 'application/pdf', PDF);
    await confirm('admin', row.id).expect(400);
    expect(
      await prisma.attachment.findUnique({ where: { id: row.id } }),
    ).toBeNull();
    expect(storage.objects.has(row.storageKey)).toBe(false);
  });

  it('a content type mismatch is rejected and removed', async () => {
    const row = await startUpload('admin');
    storage.put(row.storageKey, PDF.length, 'text/html', PDF);
    await confirm('admin', row.id).expect(400);
    expect(
      await prisma.attachment.findUnique({ where: { id: row.id } }),
    ).toBeNull();
    expect(storage.objects.has(row.storageKey)).toBe(false);
  });

  it('a disguised file (wrong first bytes) is rejected and removed', async () => {
    const row = await startUpload('admin');
    const fake = Buffer.from('MZ\x90\x00 pretend this is a pdf');
    storage.put(row.storageKey, PDF.length, 'application/pdf', fake);
    await confirm('admin', row.id).expect(400);
    expect(
      await prisma.attachment.findUnique({ where: { id: row.id } }),
    ).toBeNull();
    expect(storage.objects.has(row.storageKey)).toBe(false);
  });

  it('only the uploader can confirm; others get 404', async () => {
    const row = await startUpload('admin');
    storage.put(row.storageKey, PDF.length, 'application/pdf', PDF);
    await confirm('staff', row.id).expect(404);
    await confirm('otherAdmin', row.id).expect(404);
    const after = await prisma.attachment.findUnique({ where: { id: row.id } });
    expect(after?.status).toBe('PENDING');
  });

  it('an old PENDING upload is expired, with the row and object removed', async () => {
    const row = await startUpload('admin');
    storage.put(row.storageKey, PDF.length, 'application/pdf', PDF);
    await prisma.attachment.update({
      where: { id: row.id },
      data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    });
    await confirm('admin', row.id).expect(400);
    expect(
      await prisma.attachment.findUnique({ where: { id: row.id } }),
    ).toBeNull();
    expect(storage.objects.has(row.storageKey)).toBe(false);
  });

  it('a malformed id is a 400', async () => {
    await confirm('admin', 'not-a-uuid').expect(400);
  });
});
