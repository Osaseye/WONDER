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

const checkoutInitSchema = z.object({
  packId: z.string().optional(),
  planId: z.enum(['starter', 'creator', 'studio']).optional(),
  callbackUrl: z.string().url().optional(),
});

function verifyPaystackSignature(
  secret: string,
  rawBody: Buffer | string,
  signatureHeader: string | string[] | undefined
): boolean {
  if (typeof signatureHeader !== 'string' || !signatureHeader.trim()) {
    return false;
  }
  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader.trim(), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export async function billingRoutes(app: FastifyInstance) {
  // Capture raw request bytes on this plugin scope for Paystack HMAC-SHA512 verification
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (request, body, done) => {
      (request as unknown as { rawBody?: Buffer }).rawBody = Buffer.isBuffer(body)
        ? body
        : Buffer.from(body ?? '');
      try {
        const text = (body as Buffer).toString('utf8').trim();
        done(null, text ? JSON.parse(text) : {});
      } catch (err) {
        done(err as Error, undefined);
      }
    }
  );

  // 1. Public single-source-of-truth pricing & token rate table
  app.get('/plans', async () => {
    const checkoutEnabled = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
    return {
      currency: 'NGN',
      checkoutEnabled,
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
      return reply.status(503).send({
        error: 'Billing database is not configured.',
        code: 'BILLING_UNAVAILABLE',
      });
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
        .limit(50),
    ]);

    if (profileRes.error) {
      return reply.status(404).send({ error: 'Profile not found' });
    }

    return {
      tier: profileRes.data.tier,
      creditsRemaining: profileRes.data.credits_remaining,
      transactions: txRes.data ?? [],
      checkoutEnabled: Boolean(process.env.PAYSTACK_SECRET_KEY?.trim()),
    };
  });

  // 3. Disabled direct unverified top-up endpoint (fail closed; require verified Paystack checkout)
  app.post('/topup', { preHandler: [requireAuth] }, async (_request, reply) => {
    return reply.status(403).send({
      error: 'Direct unverified token grants are disabled. Complete checkout via Paystack.',
      code: 'CHECKOUT_REQUIRED',
    });
  });

  // 4. Initialize a verified Paystack checkout session & record a pending server order
  app.post('/paystack/initialize', { preHandler: [requireAuth] }, async (request, reply) => {
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!paystackSecret) {
      return reply.status(503).send({
        error: 'Paystack checkout is not enabled yet on this server.',
        code: 'CHECKOUT_UNAVAILABLE',
      });
    }

    const parsed = checkoutInitSchema.safeParse(request.body ?? {});
    if (!parsed.success || (!parsed.data.packId && !parsed.data.planId)) {
      return reply.status(400).send({ error: 'Provide either packId or planId' });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return reply.status(503).send({ error: 'Database unavailable for checkout' });
    }

    let amountNgn = 0;
    let tokens = 0;
    let packId: string | null = null;
    let planId: string | null = null;

    if (parsed.data.packId) {
      const pack = WONDER_TOPUP_PACKS.find((p) => p.id === parsed.data.packId);
      if (!pack) {
        return reply.status(404).send({ error: `Unknown top-up pack: ${parsed.data.packId}` });
      }
      amountNgn = pack.priceNgn;
      tokens = pack.tokens;
      packId = pack.id;
    } else if (parsed.data.planId) {
      const plan = WONDER_PLANS.find((p) => p.id === parsed.data.planId);
      if (!plan || plan.priceNgn <= 0) {
        return reply.status(400).send({ error: 'Select a paid plan to check out.' });
      }
      amountNgn = plan.priceNgn;
      tokens = plan.monthlyTokens;
      planId = plan.id;
    }

    const amountKobo = Math.round(amountNgn * 100);
    const reference = `wdr_${crypto.randomBytes(12).toString('hex')}`;

    const { error: orderErr } = await supabase.from('billing_orders').insert({
      user_id: user.id,
      reference,
      pack_id: packId,
      plan_id: planId,
      amount_kobo: amountKobo,
      currency: 'NGN',
      tokens,
      status: 'pending',
    });

    if (orderErr) {
      return reply.status(500).send({ error: 'Unable to create checkout order' });
    }

    const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: user.email,
        amount: amountKobo,
        currency: 'NGN',
        reference,
        ...(parsed.data.callbackUrl ? { callback_url: parsed.data.callbackUrl } : {}),
        metadata: { userId: user.id, packId, planId },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const paystackJson = (await paystackRes.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: { authorization_url?: string; access_code?: string; reference?: string };
    };

    if (!paystackRes.ok || !paystackJson.status || !paystackJson.data?.authorization_url) {
      await supabase
        .from('billing_orders')
        .update({ status: 'failed' })
        .eq('reference', reference);
      return reply.status(502).send({
        error: paystackJson.message || 'Unable to initialize Paystack checkout.',
      });
    }

    return {
      reference,
      authorizationUrl: paystackJson.data.authorization_url,
      accessCode: paystackJson.data.access_code ?? null,
      amountNgn,
      tokens,
    };
  });

  // 5. Server-side Paystack transaction verification & atomic order fulfillment
  app.get('/paystack/verify/:reference', { preHandler: [requireAuth] }, async (request, reply) => {
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!paystackSecret) {
      return reply.status(503).send({ error: 'Paystack verification unavailable' });
    }

    const { reference } = request.params as { reference: string };
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return reply.status(503).send({ error: 'Database unavailable' });
    }

    const { data: order } = await supabase
      .from('billing_orders')
      .select('id, user_id, amount_kobo, currency, status')
      .eq('reference', reference)
      .eq('user_id', user.id)
      .maybeSingle();

    if (!order) {
      return reply.status(404).send({ error: 'Order not found' });
    }

    const verifyRes = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${paystackSecret}` },
        signal: AbortSignal.timeout(15_000),
      }
    );
    const verifyJson = (await verifyRes.json().catch(() => ({}))) as {
      status?: boolean;
      data?: { status?: string; amount?: number; currency?: string; reference?: string };
    };

    if (
      !verifyRes.ok ||
      !verifyJson.status ||
      verifyJson.data?.status !== 'success' ||
      verifyJson.data?.reference !== reference
    ) {
      return reply.status(402).send({
        error: 'Payment has not completed yet.',
        paymentStatus: verifyJson.data?.status ?? 'pending',
      });
    }

    const { data: fulfilled, error: fulfillErr } = await supabase.rpc('fulfill_billing_order', {
      p_reference: reference,
      p_paid_amount_kobo: Number(verifyJson.data.amount ?? 0),
      p_paid_currency: String(verifyJson.data.currency ?? ''),
    });

    if (fulfillErr) {
      return reply.status(500).send({ error: 'Failed to settle verified payment' });
    }

    const row = Array.isArray(fulfilled) ? fulfilled[0] : fulfilled;
    if (!row?.ok) {
      return reply.status(409).send({ error: 'Payment amount or currency mismatch' });
    }

    return {
      credited: true,
      alreadyPaid: Boolean(row.already_paid),
      tokensAdded: Number(row.tokens_added ?? 0),
      newBalance: Number(row.new_balance ?? 0),
      tier: row.new_tier ?? null,
    };
  });

  // 6. Paystack Webhook (fail-closed raw-body HMAC-SHA512 + atomic order fulfillment)
  app.post('/paystack/webhook', async (request, reply) => {
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!paystackSecret) {
      return reply.status(503).send({ error: 'Paystack webhook not configured' });
    }

    const rawBody =
      (request as unknown as { rawBody?: Buffer }).rawBody ??
      Buffer.from(JSON.stringify(request.body ?? {}), 'utf8');
    const signature = request.headers['x-paystack-signature'];

    if (!verifyPaystackSignature(paystackSecret, rawBody, signature)) {
      return reply.status(401).send({ error: 'Invalid Paystack signature' });
    }

    const event = request.body as {
      event?: string;
      data?: {
        reference?: string;
        amount?: number;
        currency?: string;
        status?: string;
      };
    };

    if (event.event === 'charge.success' && event.data?.reference) {
      const supabase = getSupabaseAdmin();
      if (!supabase) {
        return reply.status(503).send({ error: 'Database unavailable' });
      }
      const { error: fulfillErr } = await supabase.rpc('fulfill_billing_order', {
        p_reference: event.data.reference,
        p_paid_amount_kobo: Number(event.data.amount ?? 0),
        p_paid_currency: String(event.data.currency ?? ''),
      });
      if (fulfillErr) {
        return reply.status(500).send({ error: 'Webhook settlement failed; please retry' });
      }
    }

    return { received: true };
  });
}
