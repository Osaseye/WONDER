import * as Sentry from '@sentry/node';

interface AlertMeta {
  [key: string]: unknown;
}

const ALERT_WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL?.trim() || '';
const SENTRY_DSN = process.env.SENTRY_DSN?.trim() || '';

let sentryInitialized = false;

export function initApiObservability(): void {
  if (sentryInitialized || !SENTRY_DSN) return;
  sentryInitialized = true;
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: process.env.NODE_ENV ?? 'production',
    tracesSampleRate: 0.2,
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
  const payload = {
    level: 'error',
    service: 'wonder-api',
    context,
    message,
    meta,
    timestamp: new Date().toISOString(),
  };

  console.error('[WONDER_OBSERVABILITY]', JSON.stringify(payload));

  if (SENTRY_DSN) {
    if (err instanceof Error) {
      Sentry.captureException(err, { tags: { context }, extra: meta });
    } else {
      Sentry.captureMessage(message, { level: 'error', tags: { context }, extra: meta });
    }
    void Sentry.flush(1500).catch(() => {});
  }

  if (ALERT_WEBHOOK_URL) {
    void postJsonFireAndForget(ALERT_WEBHOOK_URL, {
      content: `**[WONDER API Error]** \`${context}\`: ${message}`,
      ...payload,
    });
  }
}

export function reportGpuAlert(
  event: string,
  meta: AlertMeta = {}
): void {
  initApiObservability();
  const payload = {
    level: 'warn',
    service: 'wonder-gpu-alert',
    event,
    meta,
    timestamp: new Date().toISOString(),
  };

  console.warn('[WONDER_GPU_ALERT]', JSON.stringify(payload));

  if (SENTRY_DSN) {
    Sentry.captureMessage(`[GPU Alert] ${event}`, {
      level: 'warning',
      tags: { event, category: 'gpu-alert' },
      extra: meta,
    });
    void Sentry.flush(1500).catch(() => {});
  }

  if (ALERT_WEBHOOK_URL) {
    void postJsonFireAndForget(ALERT_WEBHOOK_URL, {
      content: `**[WONDER GPU Alert]** \`${event}\` — ${JSON.stringify(meta).slice(0, 350)}`,
      ...payload,
    });
  }
}
