import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { requireAuth } from '../auth/middleware.js';
import {
  WONDER_PLANS,
  WONDER_TOKEN_RATES,
  WONDER_TOPUP_PACKS,
} from './pricing.js';

const topupSchema = z.object({
  packId: z.string().optional(),
  planId: z.enum(['starter', 'creator', 'studio']).optional(),
  paymentReference: z.string().optional(),
});

export async function billingRoutes(app: FastifyInstance) {
  // 1. Public single-source-of-truth pricing & token rate table
  app.get('/plans', async () => {
    return {
      currency: 'NGN',
      plans: WONDER_PLANS,
      topUpPacks: WONDER_TOPUP_PACKS,
      tokenRates: WONDER_TOKEN_RATES,
    };
  });

  // 2. Authenticated user's live token balance, tier, and recent ledger transactions
  app.get('/balance', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();

    if (!supabase) {
      return {
        tier: 'starter',
        creditsRemaining: 50,
        transactions: [],
        mode: 'dev-fallback',
      };
    }

    const [profileRes, txRes] = await Promise.all([
      supabase
        .from('profiles')
        .select('tier, credits_remaining')
        .eq('id', user.id)
        .single(),
      supabase
        .from('credit_transactions')
        .select('id, amount, type, reason, job_id, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(25),
    ]);

    if (profileRes.error) {
      return reply.status(404).send({ error: 'Profile not found' });
    }

    return {
      tier: profileRes.data.tier,
      creditsRemaining: profileRes.data.credits_remaining,
      transactions: txRes.data ?? [],
    };
  });

  // 3. Top-up pack or plan upgrade (Paystack-ready checkout confirmation)
  app.post('/topup', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = topupSchema.safeParse(request.body ?? {});
    if (!parsed.success || (!parsed.data.packId && !parsed.data.planId)) {
      return reply.status(400).send({ error: 'Provide either packId or planId' });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();

    let tokensToGrant = 0;
    let grantType: 'topup' | 'subscription_grant' = 'topup';
    let reason = 'Token Top-Up';
    let newTier: string | null = null;

    if (parsed.data.packId) {
      const pack = WONDER_TOPUP_PACKS.find((p) => p.id === parsed.data.packId);
      if (!pack) {
        return reply.status(404).send({ error: `Unknown top-up pack: ${parsed.data.packId}` });
      }
      tokensToGrant = pack.tokens;
      grantType = 'topup';
      reason = `${pack.name} (${pack.priceLabel})`;
    } else if (parsed.data.planId) {
      const plan = WONDER_PLANS.find((p) => p.id === parsed.data.planId);
      if (!plan) {
        return reply.status(404).send({ error: `Unknown plan: ${parsed.data.planId}` });
      }
      tokensToGrant = plan.monthlyTokens;
      grantType = 'subscription_grant';
      reason = `${plan.name} Plan (${plan.priceLabel}/mo)`;
      newTier = plan.id;
    }

    if (!supabase) {
      return {
        credited: true,
        tokensAdded: tokensToGrant,
        newBalance: 50 + tokensToGrant,
        tier: newTier ?? 'starter',
        reason,
        mode: 'dev-fallback',
      };
    }

    const { data, error } = await supabase.rpc('grant_user_tokens', {
      p_user_id: user.id,
      p_amount: tokensToGrant,
      p_type: grantType,
      p_reason: reason,
      p_new_tier: newTier,
    });

    if (error) {
      return reply.status(500).send({ error: 'Failed to grant tokens', details: error.message });
    }

    const row = Array.isArray(data) ? data[0] : data;
    return {
      credited: true,
      tokensAdded: tokensToGrant,
      newBalance: row?.new_balance ?? tokensToGrant,
      tier: newTier,
      reason,
    };
  });

  // 4. Paystack Webhook Scaffold (verifies x-paystack-signature HMAC-SHA512)
  app.post('/paystack/webhook', async (request, reply) => {
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
    const signature = request.headers['x-paystack-signature'];
    const rawBody = JSON.stringify(request.body ?? {});

    if (paystackSecret) {
      const expected = crypto
        .createHmac('sha512', paystackSecret)
        .update(rawBody)
        .digest('hex');
      if (signature !== expected) {
        return reply.status(401).send({ error: 'Invalid Paystack signature' });
      }
    }

    const event = request.body as {
      event?: string;
      data?: {
        metadata?: {
          userId?: string;
          packId?: string;
          planId?: string;
        };
      };
    };

    if (event.event === 'charge.success' && event.data?.metadata?.userId) {
      const { userId, packId, planId } = event.data.metadata;
      const supabase = getSupabaseAdmin();
      if (supabase) {
        const pack = packId ? WONDER_TOPUP_PACKS.find((p) => p.id === packId) : undefined;
        const plan = planId ? WONDER_PLANS.find((p) => p.id === planId) : undefined;
        if (pack) {
          await supabase.rpc('grant_user_tokens', {
            p_user_id: userId,
            p_amount: pack.tokens,
            p_type: 'topup',
            p_reason: `Paystack · ${pack.name} (${pack.priceLabel})`,
            p_new_tier: null,
          });
        } else if (plan) {
          await supabase.rpc('grant_user_tokens', {
            p_user_id: userId,
            p_amount: plan.monthlyTokens,
            p_type: 'subscription_grant',
            p_reason: `Paystack · ${plan.name} Plan (${plan.priceLabel}/mo)`,
            p_new_tier: plan.id,
          });
        }
      }
    }

    return { received: true };
  });
}
