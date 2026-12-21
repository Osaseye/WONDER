import * as Sentry from '@sentry/node';

interface AlertMeta {
  [key: string]: unknown;
}

const ALERT_WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL?.trim() || '';
const SENTRY_DSN = process.env.SENTRY_DSN?.trim() || '';

let sentryInitialized = false;

function scrubMetaValue(value: unknown): unknown {
  if (typeof value === 'string') {
    if (
      value.includes('X-Amz-Signature') ||
      value.includes('Bearer ') ||
      value.includes('sk_live_') ||
      value.includes('sk_test_')
    ) {
      return '[REDACTED]';
    }
    if (value.startsWith('http://') || value.startsWith('https://')) {
      return value.split('?')[0];
    }
    return value.slice(0, 400);
  }
  if (Array.isArray(value)) {
    return value.map(scrubMetaValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/secret|token|pass|auth|cookie|signature|key|signed|url/i.test(k)) {
        out[k] = typeof v === 'string' && v.startsWith('http') ? v.split('?')[0] : '[REDACTED]';
      } else {
        out[k] = scrubMetaValue(v);
      }
    }
    return out;
  }
  return value;
}

export function initApiObservability(): void {
  if (sentryInitialized || !SENTRY_DSN) return;
  sentryInitialized = true;
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: process.env.NODE_ENV ?? 'production',
    tracesSampleRate: 0.2,
    beforeSend(event) {
      if (event.request?.headers) {
        delete event.request.headers.authorization;
        delete event.request.headers.cookie;
        delete event.request.headers['x-webhook-secret'];
        delete event.request.headers['x-paystack-signature'];
      }
      if (event.extra) {
        event.extra = scrubMetaValue(event.extra) as Record<string, unknown>;
      }
      return event;
    },
  });
}

async function postJsonFireAndForget(
  url: string,
  body: unknown,
  headers: Record<string, string> = {}
): Promise<void> {
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Never let telemetry or alerting disrupt request handling
  }
}

export function reportServerError(
  context: string,
  err: unknown,
  meta: AlertMeta = {}
): void {
  initApiObservability();
  const message = err instanceof Error ? err.message : String(err);
  const safeMeta = scrubMetaValue(meta) as AlertMeta;
  const payload = {
    level: 'error',
    service: 'wonder-api',
    context,
    message: scrubMetaValue(message),
    meta: safeMeta,
    timestamp: new Date().toISOString(),
  };

  console.error('[WONDER_OBSERVABILITY]', JSON.stringify(payload));

  if (SENTRY_DSN) {
    if (err instanceof Error) {
      Sentry.captureException(err, { tags: { context }, extra: safeMeta });
    } else {
      Sentry.captureMessage(String(payload.message), {
        level: 'error',
        tags: { context },
        extra: safeMeta,
      });
    }
    void Sentry.flush(1500).catch(() => {});
  }

  if (ALERT_WEBHOOK_URL) {
    void postJsonFireAndForget(ALERT_WEBHOOK_URL, {
      content: `**[WONDER API Error]** \`${context}\` (requestId: ${String(safeMeta.requestId ?? 'n/a')})`,
      ...payload,
    });
  }
}

export function reportGpuAlert(
  event: string,
  meta: AlertMeta = {}
): void {
  initApiObservability();
  const safeMeta = scrubMetaValue(meta) as AlertMeta;
  const payload = {
    level: 'warn',
    service: 'wonder-gpu-alert',
    event,
    meta: safeMeta,
    timestamp: new Date().toISOString(),
  };

  console.warn('[WONDER_GPU_ALERT]', JSON.stringify(payload));

  if (SENTRY_DSN) {
    Sentry.captureMessage(`[GPU Alert] ${event}`, {
      level: 'warning',
      tags: { event, category: 'gpu-alert' },
      extra: safeMeta,
    });
    void Sentry.flush(1500).catch(() => {});
  }

  if (ALERT_WEBHOOK_URL) {
    void postJsonFireAndForget(ALERT_WEBHOOK_URL, {
      content: `**[WONDER GPU Alert]** \`${event}\` — ${JSON.stringify(safeMeta).slice(0, 300)}`,
      ...payload,
    });
  }
}
