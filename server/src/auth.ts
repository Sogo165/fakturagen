import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  countUsers,
  createSession,
  createUser,
  deleteSession,
  deleteUserSessions,
  findSession,
  findUserByEmail,
  findUserById,
  updateUserPassword,
} from './db.js';
import { hashPassword, verifyPassword } from './password.js';
import { env } from './env.js';

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10).max(200),
});

const LEGACY_COOKIE_NAME = 'fg_session';
const SECURE_COOKIE_NAME = '__Host-fg_session';

export interface AuthUser {
  id: string;
  email: string;
}

function sessionHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function usesSecureCookie(request: FastifyRequest) {
  return env.cookieSecure ?? request.protocol === 'https';
}

function cookieName(request: FastifyRequest) {
  return usesSecureCookie(request) ? SECURE_COOKIE_NAME : LEGACY_COOKIE_NAME;
}

function sessionCookie(request: FastifyRequest, maxAgeSeconds: number) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: usesSecureCookie(request),
    maxAge: maxAgeSeconds,
  };
}

export async function establishSession(user: AuthUser, request: FastifyRequest, reply: FastifyReply) {
  const token = randomBytes(32).toString('base64url');
  const maxAgeSeconds = Math.max(1, env.sessionDays) * 24 * 60 * 60;
  const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000);
  await createSession(sessionHash(token), user.id, expiresAt);
  reply.setCookie(cookieName(request), token, sessionCookie(request, maxAgeSeconds));
}

export async function getAuthUser(request: FastifyRequest): Promise<AuthUser | null> {
  const token = request.cookies[cookieName(request)];
  if (!token) return null;
  return findSession(sessionHash(token));
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<AuthUser | null> {
  const user = await getAuthUser(request);
  if (!user) {
    reply.code(401).send({ error: 'unauthorized' });
    return null;
  }
  return user;
}

export async function authRoutes(app: import('fastify').FastifyInstance) {
  app.get('/api/health', async (_request, reply) => {
    try {
      const initialized = await countUsers() > 0;
      return { app: 'fakturagen', version: 1, initialized };
    } catch {
      return reply.code(503).send({ app: 'fakturagen', version: 1, initialized: false, error: 'database-unavailable' });
    }
  });

  app.post('/api/auth/setup', {
    config: { rateLimit: { max: 8, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const parsed = credentialsSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-credentials' });
    const passwordHash = await hashPassword(parsed.data.password);
    const user = await createUser(parsed.data.email, passwordHash);
    if (!user) return reply.code(409).send({ error: 'already-initialized' });
    await establishSession(user, request, reply);
    return { user: { id: user.id, email: user.email } };
  });

  app.post('/api/auth/login', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const parsed = credentialsSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-credentials' });
    const user = await findUserByEmail(parsed.data.email);
    const valid = user ? await verifyPassword(parsed.data.password, user.password_hash) : false;
    if (!user || !valid) return reply.code(401).send({ error: 'invalid-credentials' });
    await establishSession(user, request, reply);
    return { user: { id: user.id, email: user.email } };
  });

  app.post('/api/auth/password', {
    config: { rateLimit: { max: 5, timeWindow: '5 minutes' } },
  }, async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const parsed = z.object({
      currentPassword: z.string().min(1).max(200),
      newPassword: z.string().min(10).max(200),
    }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-password' });
    if (parsed.data.currentPassword === parsed.data.newPassword) {
      return reply.code(400).send({ error: 'same-password' });
    }
    const row = await findUserById(user.id);
    if (!row || !(await verifyPassword(parsed.data.currentPassword, row.password_hash))) {
      return reply.code(401).send({ error: 'invalid-password' });
    }
    await updateUserPassword(user.id, await hashPassword(parsed.data.newPassword));
    const token = request.cookies[cookieName(request)];
    await deleteUserSessions(user.id, token ? sessionHash(token) : undefined);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies[cookieName(request)];
    if (token) await deleteSession(sessionHash(token));
    reply.clearCookie(cookieName(request), { path: '/' });
    reply.clearCookie(LEGACY_COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    return { user };
  });
}
