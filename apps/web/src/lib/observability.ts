import * as Sentry from '@sentry/react';

const SENTRY_DSN = (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim() || '';
const API_BASE = (
  (import.meta.env.VITE_API_URL as string | undefined) ||
  'https://wonder-api-eight.vercel.app'
).replace(/\/$/, '');

const SENSITIVE_ROUTES = [
  '/signin',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/verify-otp',
  '/settings',
];

function stripQueryParams(url?: string): string | undefined {
  if (!url) return url;
  try {
    const parsed = new URL(url, window.location.origin);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return url.split('?')[0];
  }
}

function scrubValue(value: unknown): unknown {
  if (typeof value === 'string') {
    if (value.includes('X-Amz-Signature') || value.includes('token=') || value.includes('Bearer ')) {
      return '[REDACTED]';
    }
    if (value.startsWith('http://') || value.startsWith('https://')) {
      return value.split('?')[0];
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(scrubValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/pass|secret|token|auth|cookie|signed|downloadurl|uploadurl/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = scrubValue(v);
      }
    }
    return out;
  }
  return value;
}

let initialized = false;

export function initFrontendObservability(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (SENTRY_DSN) {
    const onSensitiveRoute = SENSITIVE_ROUTES.some((prefix) =>
      window.location.pathname.startsWith(prefix)
    );

    Sentry.init({
      dsn: SENTRY_DSN,
      tunnel: `${API_BASE}/api/v1/observability/sentry-tunnel`,
      environment: import.meta.env.MODE,
      integrations: onSensitiveRoute
        ? [Sentry.browserTracingIntegration()]
        : [
            Sentry.browserTracingIntegration(),
            Sentry.replayIntegration({
              maskAllText: true,
              maskAllInputs: true,
              blockAllMedia: true,
            }),
          ],
      tracesSampleRate: 0.2,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: onSensitiveRoute ? 0 : 0.25,
      beforeSend(event) {
        if (event.request?.url) {
          event.request.url = stripQueryParams(event.request.url);
        }
        if (event.request?.headers) {
          delete event.request.headers.Authorization;
          delete event.request.headers.authorization;
          delete event.request.headers.Cookie;
        }
        if (event.extra) {
          event.extra = scrubValue(event.extra) as Record<string, unknown>;
        }
        return event;
      },
    });
  }

  window.addEventListener('error', (event) => {
    reportClientError('window.error', event.error ?? event.message, {
      filename: stripQueryParams(event.filename),
      lineno: event.lineno,
      colno: event.colno,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    reportClientError('window.unhandledrejection', event.reason);
  });
}

export function reportClientError(
  context: string,
  err: unknown,
  extra: Record<string, unknown> = {}
): void {
  const message = err instanceof Error ? err.message : String(err);
  const safeExtra = scrubValue(extra) as Record<string, unknown>;
  console.error('[WONDER_CLIENT_ERROR]', { context, message, extra: safeExtra });

  if (SENTRY_DSN) {
    if (err instanceof Error) {
      Sentry.captureException(err, { tags: { context }, extra: safeExtra });
    } else {
      Sentry.captureMessage(message, { level: 'error', tags: { context }, extra: safeExtra });
    }
  }
}
