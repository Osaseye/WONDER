const SENTRY_DSN = (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim() || '';

function parseSentryDsn(dsn: string): { storeUrl: string; authHeader: string } | null {
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const projectId = url.pathname.replace(/^\/+/, '');
    if (!publicKey || !projectId) return null;
    return {
      storeUrl: `${url.protocol}//${url.host}/api/${projectId}/store/`,
      authHeader: `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=wonder-web/1.0`,
    };
  } catch {
    return null;
  }
}

const parsedSentry = SENTRY_DSN ? parseSentryDsn(SENTRY_DSN) : null;

export function reportClientError(
  context: string,
  err: unknown,
  extra: Record<string, unknown> = {}
): void {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack : undefined;

  console.error('[WONDER_CLIENT_ERROR]', { context, message, extra });

  if (parsedSentry) {
    void fetch(parsedSentry.storeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': parsedSentry.authHeader,
      },
      body: JSON.stringify({
        level: 'error',
        platform: 'javascript',
        logger: context,
        message,
        extra: {
          ...extra,
          stack,
          url: typeof window !== 'undefined' ? window.location.href : '',
        },
        environment: import.meta.env.MODE,
      }),
    }).catch(() => {});
  }
}

let initialized = false;

export function initFrontendObservability(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('error', (event) => {
    reportClientError('window.error', event.error ?? event.message, {
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    reportClientError('window.unhandledrejection', event.reason);
  });
}
