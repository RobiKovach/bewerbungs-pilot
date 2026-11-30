import type { FastifyInstance } from 'fastify';
import type { BatchView } from '@bp/shared';
import type { Activity } from '../runtime/activity.js';
import { BATCH_LIMIT, type BatchJob } from './job.js';

/** The batch (spec 0.16.0, 7.1–7.4). Every answer is the whole batch view, so the page needs no second request. */
export interface BatchRouteDeps { job: BatchJob; activity: Activity }

const ID = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' };
const startBody = {
  type: 'object', additionalProperties: false, required: ['vacancyIds'],
  properties: { vacancyIds: { type: 'array', minItems: 1, maxItems: BATCH_LIMIT, items: ID } },
};
const itemParams = {
  type: 'object', required: ['vacancyId', 'action'],
  properties: { vacancyId: ID, action: { enum: ['skip', 'retry', 'create-anyway'] } },
};

export async function registerBatchRoutes(app: FastifyInstance, d: BatchRouteDeps): Promise<void> {
  app.get('/api/batch', async (): Promise<BatchView> => d.job.view());

  app.post('/api/batch', { schema: { body: startBody } }, async (req): Promise<BatchView> => {
    d.activity.refuseDuringRestore();
    return d.job.add((req.body as { vacancyIds: string[] }).vacancyIds);
  });

  app.post('/api/batch/stop', async (): Promise<BatchView> => d.job.stop());

  app.post('/api/batch/resume', async (): Promise<BatchView> => {
    d.activity.refuseDuringRestore();
    return d.job.resume();
  });

  app.post('/api/batch/clear', async (): Promise<BatchView> => d.job.clear());

  app.post('/api/batch/items/:vacancyId/:action', { schema: { params: itemParams } }, async (req): Promise<BatchView> => {
    const { vacancyId, action } = req.params as { vacancyId: string; action: 'skip' | 'retry' | 'create-anyway' };
    if (action === 'skip') return d.job.skip(vacancyId);
    d.activity.refuseDuringRestore();
    return action === 'retry' ? d.job.retry(vacancyId) : d.job.createAnyway(vacancyId);
  });
}
