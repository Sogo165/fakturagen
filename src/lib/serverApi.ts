import type { AppData } from '../types';

export interface ServerHealth {
  available: true;
  initialized: boolean;
  error?: string;
}

export interface ServerUser {
  id: string;
  email: string;
}

export interface ServerWorkspace {
  data: AppData;
  revision: number;
  updatedAt: string;
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export class WorkspaceConflictError extends Error {
  workspace: ServerWorkspace;

  constructor(workspace: ServerWorkspace) {
    super('conflict');
    this.name = 'WorkspaceConflictError';
    this.workspace = workspace;
  }
}

async function readJson(response: Response) {
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) return null;
  return response.json() as Promise<Record<string, unknown>>;
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const payload = await readJson(response);
  if (!response.ok) {
    throw new ApiError(response.status, typeof payload?.error === 'string' ? payload.error : 'request-failed');
  }
  return payload as T;
}

export async function detectServer(): Promise<ServerHealth | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch('/api/health', {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const payload = await readJson(response);
    if (payload?.app !== 'fakturagen') return null;
    return {
      available: true,
      initialized: Boolean(payload.initialized),
      error: typeof payload.error === 'string' ? payload.error : undefined,
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function getCurrentUser(): Promise<ServerUser | null> {
  try {
    const result = await apiRequest<{ user: ServerUser }>('/api/auth/me');
    return result.user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function login(email: string, password: string) {
  return apiRequest<{ user: ServerUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export async function setupAccount(email: string, password: string) {
  return apiRequest<{ user: ServerUser }>('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export async function logout() {
  await apiRequest<{ ok: true }>('/api/auth/logout', { method: 'POST' });
}

export async function changePassword(currentPassword: string, newPassword: string) {
  await apiRequest<{ ok: true }>('/api/auth/password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function getWorkspace() {
  return apiRequest<ServerWorkspace>('/api/workspace');
}

export async function putWorkspace(data: AppData, baseRevision: number) {
  try {
    return await apiRequest<ServerWorkspace>('/api/workspace', {
      method: 'PUT',
      body: JSON.stringify({ data, baseRevision }),
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      const response = await fetch('/api/workspace', {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      const payload = await readJson(response);
      if (payload && typeof payload === 'object' && 'revision' in payload) {
        throw new WorkspaceConflictError(payload as unknown as ServerWorkspace);
      }
    }
    throw error;
  }
}
