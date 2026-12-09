interface AlertMeta {
  [key: string]: unknown;
}

const ALERT_WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL?.trim() || '';
const SENTRY_DSN = process.env.SENTRY_DSN?.trim() || '';

function parseSentryDsn(dsn: string): { storeUrl: string; authHeader: string } | null {
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const projectId = url.pathname.replace(/^\/+/, '');
    if (!publicKey || !projectId) return null;
    const storeUrl = `${url.protocol}//${url.host}/api/${projectId}/store/`;
    const authHeader = `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=wonder-api/1.0`;
    return { storeUrl, authHeader };
  } catch {
    return null;
  }
}

const parsedSentry = SENTRY_DSN ? parseSentryDsn(SENTRY_DSN) : null;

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
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack : undefined;
  const payload = {
    level: 'error',
    service: 'wonder-api',
    context,
    message,
    meta,
    timestamp: new Date().toISOString(),
  };

  console.error('[WONDER_OBSERVABILITY]', JSON.stringify(payload));

  if (ALERT_WEBHOOK_URL) {
    void postJsonFireAndForget(ALERT_WEBHOOK_URL, {
      content: `**[WONDER API Error]** \`${context}\`: ${message}`,
      ...payload,
    });
  }

  if (parsedSentry) {
    void postJsonFireAndForget(
      parsedSentry.storeUrl,
      {
        level: 'error',
        platform: 'node',
        logger: context,
        message,
        extra: { ...meta, stack },
        environment: process.env.NODE_ENV ?? 'production',
      },
      { 'X-Sentry-Auth': parsedSentry.authHeader }
    );
  }
}

export function reportGpuAlert(
  event: string,
  meta: AlertMeta = {}
): void {
  const payload = {
    level: 'warn',
    service: 'wonder-gpu-alert',
    event,
    meta,
    timestamp: new Date().toISOString(),
  };

  console.warn('[WONDER_GPU_ALERT]', JSON.stringify(payload));

  if (ALERT_WEBHOOK_URL) {
    void postJsonFireAndForget(ALERT_WEBHOOK_URL, {
      content: `**[WONDER GPU Alert]** \`${event}\` — ${JSON.stringify(meta).slice(0, 350)}`,
      ...payload,
    });
  }
}
