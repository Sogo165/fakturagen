import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { env } from './env.js';
import { migrate, pool } from './db.js';
import { authRoutes } from './auth.js';
import { workspaceRoutes } from './workspace.js';
import { documentRoutes } from './documents.js';

const app = Fastify({
  logger: { level: env.nodeEnv === 'production' ? 'info' : 'debug' },
  trustProxy: env.trustProxy,
  bodyLimit: 5 * 1024 * 1024,
});

await app.register(cookie);
await app.register(rateLimit, { global: false });
await app.register(multipart, { limits: { files: 1, fileSize: 10 * 1024 * 1024 } });

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

app.addHook('onRequest', async (request, reply) => {
  if (!UNSAFE_METHODS.has(request.method)) return;
  const origin = request.headers.origin;
  if (!origin) return;
  const rawHost = request.headers['x-forwarded-host'] ?? request.headers.host ?? '';
  const host = (Array.isArray(rawHost) ? rawHost[0] ?? '' : rawHost).split(',')[0]?.trim();
  if (!host || origin.toLowerCase() !== `${request.protocol}://${host}`.toLowerCase()) {
    return reply.code(403).send({ error: 'invalid-origin' });
  }
});

app.addHook('onRequest', async (request, reply) => {
  if (request.method !== 'GET') return;
  const path = request.url.split('?')[0] ?? '';
  if (path !== '/' && path !== '/index.html') return;
  if (request.cookies.fg_cache_v5) return;
  reply.header('Clear-Site-Data', '"cache"');
  reply.setCookie('fg_cache_v5', '1', {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure ?? request.protocol === 'https',
    maxAge: 315360000,
  });
});

app.addHook('onSend', async (request, reply, payload) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'DENY');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  reply.header(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https://ares.gov.cz; worker-src 'self' blob:; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  );
  if (request.protocol === 'https') reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  return payload;
});

await authRoutes(app);
await workspaceRoutes(app);
await documentRoutes(app);

if (!existsSync(env.webRoot)) {
  app.log.warn(`Web root does not exist: ${env.webRoot}`);
} else {
  await app.register(fastifyStatic, {
    root: env.webRoot,
    setHeaders(response, filePath) {
      if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
        response.header('Cache-Control', 'no-cache');
      } else {
        response.header('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  });
}

app.setNotFoundHandler((request, reply) => {
  const path = request.url.split('?')[0] ?? '';
  if (path.startsWith('/api/') || path === '/api') {
    return reply.code(404).send({ error: 'not-found' });
  }
  if (path === '/legacy-reset' || path === '/legacy-reset.html' || path === '/legacy-reset.js') {
    return reply.code(404).send({ error: 'not-found' });
  }
  return reply.sendFile('index.html');
});

await migrate();

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

try {
  await app.listen({ port: env.port, host: env.host });
} catch (error) {
  app.log.error(error);
  await pool.end();
  process.exit(1);
}
