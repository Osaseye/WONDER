import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';

// Ensure auth middleware enforces Bearer tokens even when local Supabase env is unset.
process.env.NODE_ENV = 'test';

const { buildApp } = await import('../../app.js');

describe('WONDER API contract checks', () => {
  let app: FastifyInstance;

  before(async () => {
    app = await buildApp();
    await app.ready();
  });

  after(async () => {
    await app.close();
  });

  it('GET /health returns 200 with status ok', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health',
    });

    assert.equal(res.statusCode, 200);
    const body = res.json() as { status?: string; brand?: string };
    assert.equal(body.status, 'ok');
  });

  it('POST /api/v1/billing/topup without auth returns 401', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/billing/topup',
      payload: { packId: 'pack-starter' },
    });

    assert.equal(res.statusCode, 401);
  });

  it('POST /api/v1/projects/auto-captions without auth returns 401', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/projects/auto-captions',
      payload: { audioR2Key: 'users/00000000-0000-0000-0000-000000000001/voice/sample.wav' },
    });

    assert.equal(res.statusCode, 401);
  });

  it('POST /api/v1/billing/paystack/webhook fails closed when secret is missing or signature is invalid', async () => {
    const previousSecret = process.env.PAYSTACK_SECRET_KEY;

    try {
      delete process.env.PAYSTACK_SECRET_KEY;
      const missingSecretRes = await app.inject({
        method: 'POST',
        url: '/api/v1/billing/paystack/webhook',
        payload: { event: 'charge.success', data: { reference: 'ref_test_missing' } },
      });
      assert.equal(missingSecretRes.statusCode, 503);

      process.env.PAYSTACK_SECRET_KEY = 'sk_test_contract_verification_secret';
      const invalidSigRes = await app.inject({
        method: 'POST',
        url: '/api/v1/billing/paystack/webhook',
        headers: {
          'x-paystack-signature': 'invalid-hmac-signature',
        },
        payload: { event: 'charge.success', data: { reference: 'ref_test_invalid' } },
      });
      assert.equal(invalidSigRes.statusCode, 401);
    } finally {
      if (previousSecret === undefined) {
        delete process.env.PAYSTACK_SECRET_KEY;
      } else {
        process.env.PAYSTACK_SECRET_KEY = previousSecret;
      }
    }
  });
});
