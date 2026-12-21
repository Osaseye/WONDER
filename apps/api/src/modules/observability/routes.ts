import type { FastifyPluginAsync } from 'fastify';

const ALLOWED_SENTRY_HOST = 'o4512570732969984.ingest.de.sentry.io';
const ALLOWED_SENTRY_PROJECT_ID = '4512570763247696';
const SENTRY_ENVELOPE_URL = `https://${ALLOWED_SENTRY_HOST}/api/${ALLOWED_SENTRY_PROJECT_ID}/envelope/`;

export const observabilityRoutes: FastifyPluginAsync = async (app) => {
  for (const contentType of [
    'text/plain',
    'application/x-sentry-envelope',
    'application/octet-stream',
  ]) {
    app.addContentTypeParser(
      contentType,
      { parseAs: 'string', bodyLimit: 1024 * 1024 },
      (_req, body, done) => {
        done(null, typeof body === 'string' ? body : String(body ?? ''));
      }
    );
  }

  app.post('/sentry-tunnel', async (request, reply) => {
    const rawBody = typeof request.body === 'string' ? request.body : '';
    if (!rawBody.trim()) {
      return reply.status(400).send({ error: 'Empty Sentry envelope' });
    }

    const headerLine = rawBody.split('\n')[0];
    let parsedHeader: { dsn?: unknown };
    try {
      parsedHeader = JSON.parse(headerLine) as { dsn?: unknown };
    } catch {
      return reply.status(400).send({ error: 'Invalid Sentry envelope header' });
    }

    if (typeof parsedHeader.dsn !== 'string' || !parsedHeader.dsn) {
      return reply.status(400).send({ error: 'Missing DSN in Sentry envelope header' });
    }

    let dsnUrl: URL;
    try {
      dsnUrl = new URL(parsedHeader.dsn);
    } catch {
      return reply.status(400).send({ error: 'Invalid DSN URL' });
    }

    const projectId = dsnUrl.pathname.replace(/^\//, '').split('/')[0];
    if (dsnUrl.hostname !== ALLOWED_SENTRY_HOST || projectId !== ALLOWED_SENTRY_PROJECT_ID) {
      return reply.status(403).send({ error: 'Forbidden Sentry target' });
    }

    const upstream = await fetch(SENTRY_ENVELOPE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
      },
      body: rawBody,
    });

    return reply.status(upstream.status).send({ ok: upstream.ok });
  });
};
