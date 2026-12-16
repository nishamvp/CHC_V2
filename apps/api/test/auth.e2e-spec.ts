import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../src/database/prisma.service';
import { createApp } from './helpers/app';

const SLUGS = ['test-org-a', 'test-org-b'];
const TRIES = 10; // set this to at least your MAX_FAILED_ATTEMPTS value

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const login = (
    orgSlug: string | undefined,
    username: string,
    password: string,
  ) =>
    request(app.getHttpServer())
      .post('/auth/login')
      .send({ orgSlug, username, password });

  async function cleanup() {
    await prisma.refreshToken.deleteMany({
      where: { user: { organization: { slug: { in: SLUGS } } } },
    });
    await prisma.user.deleteMany({
      where: { organization: { slug: { in: SLUGS } } },
    });
    await prisma.organization.deleteMany({ where: { slug: { in: SLUGS } } });
  }

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    await cleanup();

    // two orgs, each with a user called "admin" and a different password
    for (const [slug, pw] of [
      ['test-org-a', 'PasswordA-123'],
      ['test-org-b', 'PasswordB-123'],
    ]) {
      const org = await prisma.organization.create({
        data: { slug, name: slug },
      });
      await prisma.user.create({
        data: {
          organizationId: org.id,
          username: 'admin',
          email: `admin@${slug}.test`,
          passwordHash: await bcrypt.hash(pw, 4),
        },
      });
    }
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('logs in with the right org, username and password', async () => {
    const res = await login('test-org-a', 'admin', 'PasswordA-123');
    expect([200, 201]).toContain(res.status);
  });

  it('keeps same-named users in different orgs separate', async () => {
    const ok = await login('test-org-b', 'admin', 'PasswordB-123');
    expect([200, 201]).toContain(ok.status);
    const crossed = await login('test-org-a', 'admin', 'PasswordB-123');
    expect(crossed.status).toBe(401);
  });

  it('gives 401 for an unknown org', async () => {
    const res = await login('no-such-org', 'admin', 'PasswordA-123');
    expect(res.status).toBe(401);
  });

  it('gives 401 for a wrong password', async () => {
    const res = await login('test-org-a', 'admin', 'wrong-password');
    expect(res.status).toBe(401);
  });

  it('gives 400 when orgSlug is missing', async () => {
    const res = await login(undefined, 'admin', 'PasswordA-123');
    expect(res.status).toBe(400);
  });

  it('locks the account after repeated failures', async () => {
    for (let i = 0; i < TRIES; i++) {
      const r = await login('test-org-b', 'admin', 'WrongPassword-123');
      expect(r.status).toBe(401); // proves the attempts really reached the login code
    }

    const res = await login('test-org-b', 'admin', 'PasswordB-123');
    expect(res.status).toBe(401); // right password, but locked
  });
});
