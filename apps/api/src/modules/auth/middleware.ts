import type { FastifyReply, FastifyRequest } from 'fastify';
import { env, isSupabaseConfigured } from '../../config/env.js';
import { verifySupabaseToken } from '../../db/supabase.js';

export interface AuthUser {
  id: string;
  email: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const authHeader = request.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!isSupabaseConfigured && env.NODE_ENV === 'development') {
    request.authUser = {
      id: '00000000-0000-0000-0000-000000000001',
      email: 'dev@wonder.ng',
    };
    return;
  }

  if (!token) {
    return reply.status(401).send({ error: 'Missing Bearer authorization token' });
  }

  const user = await verifySupabaseToken(token);
  if (!user || !user.email) {
    return reply.status(401).send({ error: 'Invalid or expired Supabase session token' });
  }

  request.authUser = { id: user.id, email: user.email };
}
