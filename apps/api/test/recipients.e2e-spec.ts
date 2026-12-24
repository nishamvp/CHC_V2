import { INestApplication } from '@nestjs/common';
import type { OutboxEvent } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { RecipientsService } from '../src/modules/notifications/recipients.service';
import { createApp } from './helpers/app';
import {
  createTenant,
  createScopedUser,
  cleanupTenants,
} from './helpers/tenants';

describe('Notification recipients (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let service: RecipientsService;
  let orgId: string;
  let requestId: string;
  let transportId: string;
  const ids: Record<string, string> = {};

  // resolve() only reads the event, so it doesn't need to be saved
  const event = (extra: Partial<OutboxEvent> = {}) =>
    ({
      organizationId: orgId,
      requestId,
      actorId: 'someone-else',
      assigneeId: ids.staff,
      commentId: null,
      ...extra,
    }) as OutboxEvent;

  const resolve = async (extra: Partial<OutboxEvent> = {}) =>
    (await service.resolve(event(extra))).sort();

  const expected = (...names: string[]) => names.map((n) => ids[n]).sort();

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    service = app.get(RecipientsService);
    await cleanupTenants(prisma, ['rc-org']);

    const t = await createTenant(prisma, 'rc-org');
    orgId = t.org.id;
    const dept = (name: string) =>
      prisma.department.create({ data: { organizationId: orgId, name } });
    transportId = (await dept('Transport')).id;
    const waterId = (await dept('Water')).id;

    const make = async (
      name: string,
      departmentId: string,
      codes: string[],
      position?: 'HOS' | 'STAFF',
    ) => {
      const user = await createScopedUser(
        prisma,
        orgId,
        `rc${name}`,
        departmentId,
        codes,
      );
      if (position) {
        await prisma.departmentMembership.create({
          data: {
            organizationId: orgId,
            userId: user.id,
            departmentId,
            position,
          },
        });
      }
      ids[name] = user.id;
    };

    await make('creator', transportId, ['request.view']);
    await make(
      'staff',
      transportId,
      ['request.view', 'request.reply'],
      'STAFF',
    );
    await make('head', transportId, ['request.view', 'request.review'], 'HOS');
    await make('waterHead', waterId, ['request.view', 'request.review'], 'HOS');
    await make('noView', transportId, ['request.reply'], 'STAFF');

    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        phone: '+971500000011',
        name: 'Recipient Customer',
        createdVia: 'CALL',
      },
    });
    requestId = (
      await prisma.request.create({
        data: {
          organizationId: orgId,
          requestNo: 'TEST-RC-1',
          customerId: customer.id,
          departmentId: transportId,
          typeOfRequest: 'Test',
          notes: 'recipient test',
          channel: 'CALL',
          status: 'IN_PROGRESS',
          assignedStaffId: ids.staff,
          createdById: ids.creator,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTenants(prisma, ['rc-org']);
    await app.close();
  });

  it('notifies creator, assignee and own head, not another head', async () => {
    expect(await resolve()).toEqual(expected('creator', 'staff', 'head'));
  });

  it('never notifies the person who acted', async () => {
    expect(await resolve({ actorId: ids.staff })).toEqual(
      expected('creator', 'head'),
    );
  });

  it('hides DEPT_ONLY comments from users who cannot reply or review', async () => {
    const comment = await prisma.comment.create({
      data: {
        organizationId: orgId,
        requestId,
        authorId: ids.head,
        body: 'internal',
        visibility: 'DEPT_ONLY',
      },
    });
    expect(await resolve({ actorId: ids.head, commentId: comment.id })).toEqual(
      expected('staff'),
    );
  });

  it('skips an assignee without request.view', async () => {
    expect(await resolve({ assigneeId: ids.noView })).toEqual(
      expected('creator', 'head'),
    );
  });

  it('skips inactive users', async () => {
    await prisma.user.update({
      where: { id: ids.staff },
      data: { isActive: false },
    });
    expect(await resolve()).toEqual(expected('creator', 'head'));
  });

  it('returns nobody for another organization', async () => {
    expect(await resolve({ organizationId: 'another-org' })).toEqual([]);
  });
});
