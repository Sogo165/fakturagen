import pg from 'pg';
import { env } from './env.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: env.databaseUrl,
  ssl: env.databaseSsl ? { rejectUnauthorized: false } : undefined,
  max: 10,
});

const INITIAL_WORKSPACE = {
  invoices: [],
  clients: [],
  settings: {},
  tombstones: { invoices: {}, clients: {} },
};

const migrations = [
  {
    version: 2,
    sql: `
      CREATE TABLE IF NOT EXISTS documents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        filename text NOT NULL,
        mime_type text NOT NULL,
        size_bytes integer NOT NULL,
        sha256 text NOT NULL,
        file_data bytea NOT NULL,
        status text NOT NULL DEFAULT 'processing',
        document_type text,
        extracted jsonb,
        raw_text text,
        error_message text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (user_id, sha256)
      );
      CREATE INDEX IF NOT EXISTS documents_user_created_idx ON documents(user_id, created_at DESC);
    `,
  },
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email text NOT NULL UNIQUE,
        password_hash text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash text PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS workspaces (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        data jsonb NOT NULL,
        revision bigint NOT NULL DEFAULT 1,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
];

export async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version integer PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [migration.version]);
      if (applied.rowCount === 0) {
        await client.query(migration.sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [migration.version]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  await pool.query(
    `UPDATE documents
        SET status = 'needs_review',
            error_message = 'Zpracování bylo přerušeno restartem serveru. Zkuste dokument rozpoznat znovu.',
            updated_at = now()
      WHERE status = 'processing'`,
  );
}

export async function countUsers() {
  const result = await pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
  return Number(result.rows[0]?.count ?? 0);
}

export async function createUser(email: string, passwordHash: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE users IN EXCLUSIVE MODE');
    const existing = await client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
    if (Number(existing.rows[0]?.count ?? 0) > 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const userResult = await client.query<{ id: string; email: string }>(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
      [email, passwordHash],
    );
    const user = userResult.rows[0];
    if (!user) throw new Error('User insert failed');
    await client.query(
      'INSERT INTO workspaces (user_id, data) VALUES ($1, $2::jsonb)',
      [user.id, JSON.stringify(INITIAL_WORKSPACE)],
    );
    await client.query('COMMIT');
    return user;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function findUserByEmail(email: string) {
  const result = await pool.query<{ id: string; email: string; password_hash: string }>(
    'SELECT id, email, password_hash FROM users WHERE email = $1',
    [email],
  );
  return result.rows[0] ?? null;
}

export async function findUserById(id: string) {
  const result = await pool.query<{ id: string; email: string; password_hash: string }>(
    'SELECT id, email, password_hash FROM users WHERE id = $1',
    [id],
  );
  return result.rows[0] ?? null;
}

export async function updateUserPassword(userId: string, passwordHash: string) {
  await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
}

export async function deleteUserSessions(userId: string, keepTokenHash?: string) {
  if (keepTokenHash) {
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, keepTokenHash]);
  } else {
    await pool.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  }
}

export async function createSession(tokenHash: string, userId: string, expiresAt: Date) {
  await pool.query(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [tokenHash, userId, expiresAt],
  );
}

export async function findSession(tokenHash: string) {
  const result = await pool.query<{ id: string; email: string }>(
    `SELECT u.id, u.email
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash],
  );
  return result.rows[0] ?? null;
}

export async function deleteSession(tokenHash: string) {
  await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
}

export async function getWorkspace(userId: string) {
  let result = await pool.query<{ data: unknown; revision: string; updated_at: Date }>(
    'SELECT data, revision::text AS revision, updated_at FROM workspaces WHERE user_id = $1',
    [userId],
  );
  if (!result.rows[0]) {
    await pool.query(
      'INSERT INTO workspaces (user_id, data) VALUES ($1, $2::jsonb) ON CONFLICT DO NOTHING',
      [userId, JSON.stringify(INITIAL_WORKSPACE)],
    );
    result = await pool.query<{ data: unknown; revision: string; updated_at: Date }>(
      'SELECT data, revision::text AS revision, updated_at FROM workspaces WHERE user_id = $1',
      [userId],
    );
  }
  const row = result.rows[0];
  if (!row) throw new Error('Workspace not found');
  return {
    data: row.data,
    revision: Number(row.revision),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function updateWorkspace(userId: string, data: unknown, baseRevision: number) {
  const result = await pool.query<{ data: unknown; revision: string; updated_at: Date }>(
    `UPDATE workspaces
        SET data = $3::jsonb, revision = revision + 1, updated_at = now()
      WHERE user_id = $1 AND revision = $2
      RETURNING data, revision::text AS revision, updated_at`,
    [userId, baseRevision, JSON.stringify(data)],
  );
  if (!result.rows[0]) {
    const current = await getWorkspace(userId);
    return { ok: false as const, current };
  }
  const row = result.rows[0];
  return {
    ok: true as const,
    workspace: {
      data: row.data,
      revision: Number(row.revision),
      updatedAt: row.updated_at.toISOString(),
    },
  };
}
