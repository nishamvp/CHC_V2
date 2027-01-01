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

const SLUGS = ['cwc-org', 'cwc-other'];

describe('Create request with new customer (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  let otherOrgId: string;
  let transportId: string;
  let waterId: string;
  let foreignDeptId: string;
  const tokens: Record<string, string> = {};

  const body = (phone: string, departmentId: string) => ({
    customer: { phone, name: 'New Customer', createdVia: 'CALL' },
    request: {
      departmentId,
      typeOfRequest: 'Test',
      notes: 'with customer',
      channel: 'CALL',
    },
  });

  const post = (who: string, payload: object) =>
    request(app.getHttpServer())
      .post('/requests/with-customer')
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(payload);

  const customerCount = () =>
    prisma.customer.count({ where: { organizationId: orgId } });
  const requestCount = () =>
    prisma.request.count({ where: { organizationId: orgId } });

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanupTenants(prisma, SLUGS);

    orgId = (await createTenant(prisma, 'cwc-org')).org.id;
    otherOrgId = (await createTenant(prisma, 'cwc-other')).org.id;

    const dept = (organizationId: string, name: string) =>
      prisma.department.create({ data: { organizationId, name } });
    transportId = (await dept(orgId, 'Transport')).id;
    waterId = (await dept(orgId, 'Water')).id;
    foreignDeptId = (await dept(otherOrgId, 'Foreign')).id;

    await createScopedUser(prisma, orgId, 'creator', transportId, [
      'request.create',
    ]);
    tokens.admin = await tokenFor(app, 'cwc-org');
    tokens.creator = await tokenFor(app, 'cwc-org', 'creator');
  });

  afterAll(async () => {
    await cleanupTenants(prisma, SLUGS);
    await app.close();
  });

  it('creates the customer and request together', async () => {
    const res = await post('creator', body('+971501110001', transportId));
    expect(res.status).toBe(201);
    expect(res.body.request.customerId).toBe(res.body.customer.id);
    expect(res.body.request.status).toBe('NEW');
    const events = await prisma.requestEvent.count({
      where: { requestId: res.body.request.id },
    });
    expect(events).toBe(1);
  });

  it('gives 409 for a duplicate phone and creates no request', async () => {
    await post('admin', body('+971501110002', transportId)).expect(201);
    const before = await requestCount();
    // same number in local format
    await post('admin', body('0501110002', transportId)).expect(409);
    expect(await requestCount()).toBe(before);
  });

  it('saves no customer when the department belongs to another org', async () => {
    const before = await customerCount();
    await post('admin', body('+971501110003', foreignDeptId)).expect(404);
    expect(await customerCount()).toBe(before);
  });

  it('blocks a Transport creator from creating a Water request', async () => {
    const before = await customerCount();
    await post('creator', body('+971501110004', waterId)).expect(403);
    expect(await customerCount()).toBe(before);
  });

  it('ignores protected fields sent in the body', async () => {
    const payload = body('+971501110005', transportId);
    const res = await post('admin', {
      customer: { ...payload.customer, organizationId: otherOrgId },
      request: {
        ...payload.request,
        organizationId: otherOrgId,
        status: 'COMPLETED',
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.customer.organizationId).toBe(orgId);
    expect(res.body.request.organizationId).toBe(orgId);
    expect(res.body.request.status).toBe('NEW');
  });
  it('protects the customer endpoints', async () => {
    const get = (who: string, url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${tokens[who]}`);

    await get('creator', '/customers').expect(403);
    await get('creator', '/customers/search?phone=0501110001').expect(403);
    await request(app.getHttpServer())
      .post('/customers')
      .set('Authorization', `Bearer ${tokens.creator}`)
      .send({ phone: '+971501110009', name: 'X', createdVia: 'CALL' })
      .expect(403);
    await get('admin', '/customers').expect(200);
  });
});
