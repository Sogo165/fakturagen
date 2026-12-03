import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { getWorkspace, updateWorkspace } from './db.js';

const updateSchema = z.object({
  data: z.record(z.string(), z.unknown()),
  baseRevision: z.number().int().min(1),
});

export async function workspaceRoutes(app: FastifyInstance) {
  app.get('/api/workspace', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    return getWorkspace(user.id);
  });

  app.put('/api/workspace', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const parsed = updateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-payload' });

    const result = await updateWorkspace(user.id, parsed.data.data, parsed.data.baseRevision);
    if (!result.ok) {
      return reply.code(409).send({ error: 'conflict', workspace: result.current });
    }
    return result.workspace;
  });
}
