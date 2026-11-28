import Fastify from 'fastify';
import { WONDER_COLORS } from '@wonder/config';

const fastify = Fastify({
  logger: true,
});

fastify.get('/health', async () => {
  return {
    status: 'ok',
    brand: 'WONDER API',
    pillars: ['Voice', 'Visual', 'Create'],
    timestamp: new Date().toISOString(),
  };
});

const start = async () => {
  try {
    const port = Number(process.env.PORT) || 4000;
    await fastify.listen({ port, host: '0.0.0.0' });
    console.log(`✨ WONDER API Server running on http://localhost:${port}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();

