import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/database/prisma.service';
import { StorageProvider } from '../src/modules/storage/storage.provider';
import { AttachmentCleanupService } from '../src/modules/attachments/attachment-cleanup.service';
import { createApp } from './helpers/app';
import { FakeStorageProvider } from './helpers/fake-storage';
import { createTenant, cleanupTenants } from './helpers/tenants';

const SLUGS = ['atcl-org'];
const HOUR = 60 * 60 * 1000;

describe('Attachments: cleanup (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: FakeStorageProvider;
  let cleanup: AttachmentCleanupService;
  let orgId: string;
  let adminId: string;
  let requestId: string;

  const seed = async (status: 'PENDING' | 'CONFIRMED', ageMs: number) => {
    const storageKey = `org/${orgId}/requests/${requestId}/${randomUUID()}`;
    storage.put(storageKey, 10, 'application/pdf', Buffer.from('%PDF-1.7'));
    const row = await prisma.attachment.create({
      data: {
        organizationId: orgId,
        requestId,
        uploadedById: adminId,
        storageKey,
        filename: 'x.pdf',
        mime: 'application/pdf',
        size: 10,
        status,
        createdAt: new Date(Date.now() - ageMs),
      },
    });
    return { id: row.id, storageKey };
  };

  const exists = async (id: string) =>
    (await prisma.attachment.findUnique({ where: { id } })) !== null;

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    storage = app.get(StorageProvider) as FakeStorageProvider;
    cleanup = app.get(AttachmentCleanupService);
    await cleanupTenants(prisma, SLUGS);

    const t = await createTenant(prisma, 'atcl-org');
    orgId = t.org.id;
    adminId = t.user.id;
    const dept = await prisma.department.create({
      data: { organizationId: orgId, name: 'Transport' },
    });
    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        phone: '+971500000049',
        name: 'Cleanup Customer',
        createdVia: 'CALL',
      },
    });
    requestId = (
      await prisma.request.create({
        data: {
          organizationId: orgId,
          requestNo: 'TEST-ATCL-1',
          customerId: customer.id,
          departmentId: dept.id,
          typeOfRequest: 'Test',
          notes: 'cleanup test',
          channel: 'CALL',
          status: 'NEW',
          createdById: adminId,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('removes only old PENDING uploads, with their objects', async () => {
    const stale = await seed('PENDING', 2 * HOUR);
    const fresh = await seed('PENDING', 5 * 60 * 1000);
    const oldConfirmed = await seed('CONFIRMED', 48 * HOUR);

    const removed = await cleanup.purgeStale({ organizationId: orgId });
    expect(removed).toBe(1);

    expect(await exists(stale.id)).toBe(false);
    expect(storage.objects.has(stale.storageKey)).toBe(false);

    expect(await exists(fresh.id)).toBe(true);
    expect(storage.objects.has(fresh.storageKey)).toBe(true);
    expect(await exists(oldConfirmed.id)).toBe(true);
    expect(storage.objects.has(oldConfirmed.storageKey)).toBe(true);
  });

  it('keeps a row whose object could not be deleted, and retries next run', async () => {
    const good = await seed('PENDING', 3 * HOUR);
    const stuck = await seed('PENDING', 3 * HOUR);
    storage.failDeleteFor.add(stuck.storageKey);

    expect(await cleanup.purgeStale({ organizationId: orgId })).toBe(1);
    expect(await exists(good.id)).toBe(false);
    expect(await exists(stuck.id)).toBe(true);

    storage.failDeleteFor.clear();
    expect(await cleanup.purgeStale({ organizationId: orgId })).toBe(1);
    expect(await exists(stuck.id)).toBe(false);
    expect(storage.objects.has(stuck.storageKey)).toBe(false);
  });

  it('does nothing when there is nothing to clean', async () => {
    expect(await cleanup.purgeStale({ organizationId: orgId })).toBe(0);
  });
});
