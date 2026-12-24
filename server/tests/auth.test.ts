import bcrypt from 'bcryptjs';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { User, type UserDocument } from '../src/models/User.js';

describe('TaxLens Phase 1 Private Authentication', () => {
  const TEST_EMAIL = 'ca.article@taxlens.in';
  const TEST_PASSWORD = 'StrongTestPassword!2026';

  let app: ReturnType<typeof createApp>;
  let store: Map<string, UserDocument>;

  async function seedInMemoryUser(status: 'active' | 'disabled' = 'active'): Promise<UserDocument> {
    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
    const doc = new User({
      email: `  ${TEST_EMAIL.toUpperCase()} `,
      passwordHash,
      status,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Stub Mongoose save() so tests run deterministically without a live MongoDB server
    doc.save = vi.fn(async () => {
      doc.updatedAt = new Date();
      store.set(doc.id, doc);
      return doc;
    }) as unknown as UserDocument['save'];

    store.set(doc.id, doc);
    return doc;
  }

  beforeAll(() => {
    process.env.PORT = '4000';
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = 'mongodb://localhost:27017/taxlens-test';
    process.env.JWT_SECRET = 'test-secret-key-at-least-32-characters-long!!';
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.CLIENT_ORIGIN = 'http://localhost:5173';
    process.env.COOKIE_SECURE = 'false';
    process.env.COOKIE_SAME_SITE = 'lax';
    resetEnvCache();
    app = createApp();
  });

  beforeEach(() => {
    store = new Map<string, UserDocument>();

    vi.spyOn(User, 'findOne').mockImplementation(((query: { email?: string }) => {
      const targetEmail = query?.email?.toLowerCase().trim();
      const matched =
        Array.from(store.values()).find((u) => u.email === targetEmail) ?? null;

      return {
        select: vi.fn(async () => matched),
      } as unknown as ReturnType<typeof User.findOne>;
    }) as typeof User.findOne);

    vi.spyOn(User, 'findById').mockImplementation((async (id: string) => {
      return store.get(String(id)) ?? null;
    }) as unknown as typeof User.findById);
  });

  it('enforces User schema invariants (no passwordHash leak, no tenant fields)', () => {
    const schemaPaths = Object.keys(User.schema.paths);
    expect(schemaPaths).not.toContain('tenantId');
    expect(schemaPaths).not.toContain('organizationId');
    expect(User.schema.path('passwordHash').options.select).toBe(false);

    const doc = new User({
      email: '  UpperCase@Example.COM ',
      passwordHash: '$2a$12$examplehash',
      status: 'active',
    });
    expect(doc.email).toBe('uppercase@example.com');
    const json = doc.toJSON() as Record<string, unknown>;
    expect(json.passwordHash).toBeUndefined();
    expect(json.email).toBe('uppercase@example.com');
  });

  it('returns 401 for unauthenticated GET /api/auth/me', async () => {
    const res = await request(app).get('/api/auth/me');

    expect(res.status).toBe(401);
    expect(res.body.error?.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 for invalid credentials on POST /api/auth/login', async () => {
    await seedInMemoryUser('active');

    const wrongPassRes = await request(app)
      .post('/api/auth/login')
      .send({ email: TEST_EMAIL, password: 'WrongPassword123' });

    expect(wrongPassRes.status).toBe(401);
    expect(wrongPassRes.body.error?.code).toBe('INVALID_CREDENTIALS');
    expect(wrongPassRes.headers['set-cookie']).toBeUndefined();

    const unknownUserRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@taxlens.in', password: TEST_PASSWORD });

    expect(unknownUserRes.status).toBe(401);
    expect(unknownUserRes.body.error?.code).toBe('INVALID_CREDENTIALS');
  });

  it('sets an httpOnly cookie on valid login, omits passwordHash, and updates lastLoginAt', async () => {
    const user = await seedInMemoryUser('active');
    expect(user.lastLoginAt).toBeNull();

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.user).toBeDefined();
    expect(res.body.user.email).toBe(TEST_EMAIL);
    expect(res.body.user.status).toBe('active');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.lastLoginAt).toBeTruthy();
    expect(user.lastLoginAt).toBeInstanceOf(Date);

    const setCookieHeader = res.headers['set-cookie'];
    expect(Array.isArray(setCookieHeader)).toBe(true);
    const cookieString = setCookieHeader?.[0] ?? '';
    expect(cookieString).toContain('taxlens_session=');
    expect(cookieString).toContain('HttpOnly');
    expect(cookieString).toContain('SameSite=Lax');
  });

  it('succeeds on GET /api/auth/me with cookie and invalidates session after POST /api/auth/logout', async () => {
    await seedInMemoryUser('active');
    const agent = request.agent(app);

    const loginRes = await agent
      .post('/api/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(loginRes.status).toBe(200);

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe(TEST_EMAIL);
    expect(meRes.body.user.passwordHash).toBeUndefined();

    const logoutRes = await agent.post('/api/auth/logout');
    expect(logoutRes.status).toBe(200);
    const clearedCookie = logoutRes.headers['set-cookie']?.[0] ?? '';
    expect(clearedCookie).toContain('taxlens_session=;');

    const meAfterLogout = await agent.get('/api/auth/me');
    expect(meAfterLogout.status).toBe(401);
  });

  it('rejects disabled user accounts on login and revokes existing sessions via requireAuth', async () => {
    const user = await seedInMemoryUser('disabled');

    const disabledLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PASSWORD });

    expect(disabledLogin.status).toBe(403);
    expect(disabledLogin.body.error?.code).toBe('ACCOUNT_DISABLED');
    expect(disabledLogin.headers['set-cookie']).toBeUndefined();

    // Activate, log in, then disable mid-session and confirm requireAuth rejects with 401
    user.status = 'active';
    const agent = request.agent(app);
    const loginRes = await agent
      .post('/api/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(loginRes.status).toBe(200);

    user.status = 'disabled';
    const meWhenDisabled = await agent.get('/api/auth/me');
    expect(meWhenDisabled.status).toBe(401);
    expect(meWhenDisabled.body.error?.code).toBe('UNAUTHORIZED');
  });

  it('does not expose public registration or signup endpoints', async () => {
    const registerRes = await request(app)
      .post('/api/auth/register')
      .send({ email: 'attacker@example.com', password: 'Password123!' });
    expect(registerRes.status).toBe(404);

    const signupRes = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'attacker@example.com', password: 'Password123!' });
    expect(signupRes.status).toBe(404);
  });

  it('protects all non-public /api/* routes behind requireAuth', async () => {
    const res = await request(app).get('/api/research/sessions');
    expect(res.status).toBe(401);
    expect(res.body.error?.code).toBe('UNAUTHORIZED');
  });
});
