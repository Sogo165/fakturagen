import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));

function booleanEnv(name: string, defaultValue: boolean) {
  const value = process.env[name];
  if (value === undefined) return defaultValue;
  return value === 'true' || value === '1';
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '0.0.0.0',
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://fakturagen:fakturagen@localhost:5432/fakturagen',
  databaseSsl: booleanEnv('DATABASE_SSL', false),
  webRoot: path.resolve(process.env.WEB_ROOT ?? path.join(projectRoot, 'dist')),
  trustProxy: booleanEnv('TRUST_PROXY', false),
  cookieSecure: process.env.COOKIE_SECURE === undefined ? null : booleanEnv('COOKIE_SECURE', false),
  sessionDays: Number(process.env.SESSION_DAYS ?? 30),
  aiBaseUrl: process.env.AI_BASE_URL?.replace(/\/$/, '') ?? '',
  aiApiKey: process.env.AI_API_KEY ?? '',
  aiModel: process.env.AI_MODEL ?? '',
  aiTimeoutMs: Number(process.env.AI_TIMEOUT_MS ?? 90000),
};
