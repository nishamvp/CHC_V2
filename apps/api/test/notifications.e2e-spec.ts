import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/database/prisma.service';
import { OutboxRelayService } from '../src/modules/notifications/outbox-relay.service';
import { RecipientsService } from '../src/modules/notifications/recipients.service';
import { createApp } from './helpers/app';
import {
  createTenant,
  createScopedUser,
  cleanupTenants,
  tokenFor,
} from './helpers/tenants';
import { RealtimePublisher } from '../src/modules/realtime/realtime.publisher';

const SLUGS = ['nt-org', 'nt-org-b'];
const OK = [200, 201];

describe('Notification endpoints (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let eventId: string;
  let notificationId: string;
  const tokens: Record<string, string> = {};

  const call = (who: string, method: 'get' | 'post', url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    const a = await createTenant(prisma, 'nt-org');
    await createTenant(prisma, 'nt-org-b');
    const orgId = a.org.id;
    const departmentId = (
      await prisma.department.create({
        data: { organizationId: orgId, name: 'Transport' },
      })
    ).id;
    const make = (name: string) =>
      createScopedUser(prisma, orgId, name, departmentId, ['request.view']);
    const alice = await make('ntalice');
    await make('ntbob');

    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        phone: '+971500000012',
        name: 'Notify Customer',
        createdVia: 'CALL',
      },
    });
    const r = await prisma.request.create({
      data: {
        organizationId: orgId,
        requestNo: 'TEST-NT-1',
        customerId: customer.id,
        departmentId,
        typeOfRequest: 'Test',
        notes: 'notification test',
        channel: 'CALL',
        status: 'NEW',
        createdById: alice.id,
      },
    });
    eventId = (
      await prisma.outboxEvent.create({
        data: {
          organizationId: orgId,
          requestId: r.id,
          actorId: a.user.id,
          type: 'STATUS_CHANGED',
        },
      })
    ).id;

    tokens.alice = await tokenFor(app, 'nt-org', 'ntalice');
    tokens.bob = await tokenFor(app, 'nt-org', 'ntbob');
    tokens.other = await tokenFor(app, 'nt-org-b');
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('delivers a waiting event once, even if the relay runs again', async () => {
    const publisher = { publish: jest.fn() };
    const relay = new OutboxRelayService(
      prisma,
      app.get(RecipientsService),
      publisher as unknown as RealtimePublisher,
    );
    await relay.run();
    await relay.run();

    const rows = await prisma.notification.findMany({ where: { eventId } });
    expect(rows).toHaveLength(1);
    notificationId = rows[0].id;
  });

  it('hides it from other users and other organizations', async () => {
    for (const who of ['bob', 'other']) {
      const list = await call(who, 'get', '/notifications');
      expect(list.body.items).toHaveLength(0);
      const read = await call(
        who,
        'post',
        `/notifications/${notificationId}/read`,
      );
      expect(read.status).toBe(404);
    }
  });

  it('lets the owner list it and mark it read', async () => {
    const list = await call('alice', 'get', '/notifications');
    expect(list.body.items.map((n: { id: string }) => n.id)).toEqual([
      notificationId,
    ]);
    expect(
      (await call('alice', 'get', '/notifications/unread-count')).body,
    ).toEqual({ count: 1 });

    const read = await call(
      'alice',
      'post',
      `/notifications/${notificationId}/read`,
    );
    expect(OK).toContain(read.status);
    expect(
      (await call('alice', 'get', '/notifications/unread-count')).body,
    ).toEqual({ count: 0 });
  });

  it('rejects anonymous calls and bad paging', async () => {
    expect(
      (await request(app.getHttpServer()).get('/notifications')).status,
    ).toBe(401);
    expect((await call('alice', 'get', '/notifications?limit=0')).status).toBe(
      400,
    );
  });
});
