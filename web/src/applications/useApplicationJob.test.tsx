import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockFetch } from '../test/fetchMock';
import type { ApplicationJobState } from '../types';
import { jobError, useApplicationJob } from './useApplicationJob';

const job = (over: Partial<ApplicationJobState>): ApplicationJobState => ({
  state: 'running', kind: 'create', vacancyId: 'v1', applicationId: null, error: null, startedAt: '2026-11-30T10:00:00.000Z', finishedAt: null, byBatch: false, ...over,
});

describe('useApplicationJob (0.16.0)', () => {
  it('a job the batch runs does not count as busy for the person (their action goes first)', async () => {
    const f = mockFetch({ 'GET /api/applications/job': () => ({ body: job({ byBatch: true }) }) });
    const { result } = renderHook(() => useApplicationJob({ pollMs: 10 }));
    await waitFor(() => expect(f).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.state?.state === 'running').toBe(false);
  });
  it("the batch's failed job shows no error to the person", async () => {
    mockFetch({ 'GET /api/applications/job': () => ({ body: job({ byBatch: true, state: 'failed', error: { code: 'LLM_LIMIT', detailsForLog: '' } }) }) });
    const { result } = renderHook(() => useApplicationJob({ pollMs: 10_000 }));
    await waitFor(() => expect(result.current.state).not.toBeNull());
    expect(jobError(result.current.state)).toBeNull();
  });
  it('a job the person started is shown as running', async () => {
    mockFetch({ 'GET /api/applications/job': () => ({ body: job({}) }) });
    const { result } = renderHook(() => useApplicationJob({ pollMs: 10_000 }));
    await waitFor(() => expect(result.current.state?.state).toBe('running'));
  });
});
