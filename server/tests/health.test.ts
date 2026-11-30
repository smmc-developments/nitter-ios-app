import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createHealthHandler } from '../src/health.js';

test('health checks observe current refresh progress, not just a ready browser', async () => {
  const fetcher = { isReady: true };
  const scheduler = { status: { running: true, stalled: false, lastProgressAt: '2026-11-30T18:17:00.000Z' } };
  const app = express();
  app.get('/health', createHealthHandler(fetcher, scheduler));
  const server = app.listen(0);
  try {
    const address = server.address();
    assert(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/health`;
    const healthy = await fetch(url);
    assert.equal(healthy.status, 200);
    assert.deepEqual(await healthy.json(), { ok: true, refresh: scheduler.status });

    scheduler.status = { ...scheduler.status, stalled: true };
    const stalled = await fetch(url);
    assert.equal(stalled.status, 503);
    assert.deepEqual(await stalled.json(), { ok: false, refresh: scheduler.status });

    scheduler.status = { ...scheduler.status, running: false, stalled: false };
    fetcher.isReady = false;
    const browserDown = await fetch(url);
    assert.equal(browserDown.status, 503);
    assert.equal((await browserDown.json()).ok, false);
  } finally {
    server.close();
  }
});
