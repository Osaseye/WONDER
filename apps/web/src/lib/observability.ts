import * as Sentry from '@sentry/react';

const SENTRY_DSN = (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim() || '';

let initialized = false;

export function initFrontendObservability(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (SENTRY_DSN) {
    Sentry.init({
      dsn: SENTRY_DSN,
      environment: import.meta.env.MODE,
      integrations: [
        Sentry.browserTracingIntegration(),
        Sentry.replayIntegration({
          maskAllText: false,
          blockAllMedia: false,
        }),
      ],
      tracesSampleRate: 0.2,
      replaysSessionSampleRate: 0.05,
      replaysOnErrorSampleRate: 1.0,
    });
  }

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

export function reportClientError(
  context: string,
  err: unknown,
  extra: Record<string, unknown> = {}
): void {
  const message = err instanceof Error ? err.message : String(err);
  console.error('[WONDER_CLIENT_ERROR]', { context, message, extra });

  if (SENTRY_DSN) {
    if (err instanceof Error) {
      Sentry.captureException(err, { tags: { context }, extra });
    } else {
      Sentry.captureMessage(message, { level: 'error', tags: { context }, extra });
    }
  }
}
