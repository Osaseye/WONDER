import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, isSupabaseConfigured } from '../config/env.js';

let adminClient: SupabaseClient | null = null;

/**
 * Service-role Supabase client for server-side database operations.
 * Returns null if SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not yet configured.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }
  if (!adminClient) {
    adminClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return adminClient;
}

/**
 * Verifies a Supabase Bearer JWT and returns the authenticated user.
 */
export async function verifySupabaseToken(token: string) {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}
