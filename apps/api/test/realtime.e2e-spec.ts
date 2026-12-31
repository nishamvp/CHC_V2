import { INestApplication } from '@nestjs/common';
import { AddressInfo } from 'net';
import { io, Socket } from 'socket.io-client';
import { PrismaService } from '../src/database/prisma.service';
import { RealtimePublisher } from '../src/modules/realtime/realtime.publisher';
import { RedisIoAdapter } from '../src/modules/realtime/redis-io.adapter';
import {
  createTenant,
  createScopedUser,
  cleanupTenants,
  tokenFor,
} from './helpers/tenants';
import { createApp } from './helpers/app';

const SLUGS = ['rt-org', 'rt-org-b'];
const ORIGIN = 'http://localhost:3000';
const idOf = (t: string): string =>
  JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).sub;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Realtime (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let publisher: RealtimePublisher;
  let url: string;
  const tokens: Record<string, string> = {};
  const sockets: Socket[] = [];

  const connect = (token?: string, origin = ORIGIN) =>
    new Promise<Socket>((resolve, reject) => {
      const socket = io(url, {
        transports: ['websocket'],
        reconnection: false,
        auth: { token },
        extraHeaders: { Origin: origin },
      });
      sockets.push(socket);
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });

  beforeAll(async () => {
    app = await createApp((a) => a.useWebSocketAdapter(new RedisIoAdapter(a)));
    if (!process.env.DATABASE_URL?.includes('chc_v2_test')) {
      throw new Error('Refusing to run outside the test database');
    }
    process.env.WEB_ORIGIN = ORIGIN;
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

    prisma = app.get(PrismaService);
    publisher = new RealtimePublisher();
    await cleanupTenants(prisma, SLUGS);
    const a = await createTenant(prisma, 'rt-org');
    await createTenant(prisma, 'rt-org-b');
    const { id: departmentId } = await prisma.department.create({
      data: { organizationId: a.org.id, name: 'Transport' },
    });
    for (const name of ['rtalice', 'rtbob']) {
      await createScopedUser(prisma, a.org.id, name, departmentId, [
        'request.view',
      ]);
      tokens[name] = await tokenFor(app, 'rt-org', name);
    }
    tokens.other = await tokenFor(app, 'rt-org-b');
  });

  afterEach(() => sockets.splice(0).forEach((s) => s.close()));

  afterAll(async () => {
    await publisher?.onModuleDestroy();
    if (prisma) await cleanupTenants(prisma, SLUGS);
    await app?.close();
  });

  it('rejects a missing or invalid token', async () => {
    await expect(connect()).rejects.toThrow('Unauthorized');
    await expect(connect('not-a-token')).rejects.toThrow('Unauthorized');
  });

  it('refuses an untrusted origin', async () => {
    await expect(
      connect(tokens.rtalice, 'http://evil.example'),
    ).rejects.toThrow();
  });

  it('delivers only to the addressed user', async () => {
    const got: Record<string, unknown[]> = {};
    for (const who of ['rtalice', 'rtbob', 'other']) {
      got[who] = [];
      (await connect(tokens[who])).on('notification', (n) => got[who].push(n));
    }
    publisher.publish(idOf(tokens.rtalice), { id: 'n1' });
    await wait(500);

    expect(got.rtalice).toEqual([{ id: 'n1' }]);
    expect(got.rtbob).toEqual([]);
    expect(got.other).toEqual([]);
  });

  it('rejects a deactivated user', async () => {
    await prisma.user.update({
      where: { id: idOf(tokens.rtbob) },
      data: { isActive: false },
    });
    await expect(connect(tokens.rtbob)).rejects.toThrow('Unauthorized');
  });
});
