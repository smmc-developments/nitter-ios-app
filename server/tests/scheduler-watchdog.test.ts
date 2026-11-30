import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Fetcher, FetchedPage } from '../src/fetcher.js';
import type { ImageCache } from '../src/image-cache.js';

// Configure isolation before importing anything that captures DATA_DIR.
const dataDir = mkdtempSync(join(tmpdir(), 'nitter-scheduler-watchdog-'));
process.env.DATA_DIR = dataDir;
const database = await import('../src/db.js');
assert.equal(database.default.name, join(dataDir, 'nitter.db'));
const { Scheduler } = await import('../src/scheduler.js');
const flush = () => new Promise(resolve => setImmediate(resolve));
const emptyPage = { html: '<div class="timeline"></div>', baseUrl: 'https://instance.example' };

test.beforeEach(() => { database.default.exec('DELETE FROM accounts'); });
test.after(() => {
  database.default.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function setup(fetchPage: (path: string) => Promise<FetchedPage>) {
  const recoveries: Error[] = [];
  const fetcher = { fetchPage } as unknown as Fetcher;
  const cache = { prefetch: () => {} } as unknown as ImageCache;
  const scheduler = new Scheduler(fetcher, cache, 15, {
    stallTimeoutMs: 30_000,
    onStall: error => { recoveries.push(error); },
  });
  // This suite tests progress deadlines, not request-start spacing.
  (scheduler as unknown as { waitForStartSlot(): Promise<void> }).waitForStartSlot = async () => {};
  return { scheduler, recoveries };
}

test('a stuck cycle triggers recovery once, reports unhealthy, and fences late results', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  for (const username of ['alice', 'bob', 'queued']) database.addAccount(username);
  const pending: Array<(result: FetchedPage) => void> = [];
  const { scheduler, recoveries } = setup(() => new Promise(resolve => { pending.push(resolve); }));
  const run = scheduler.run(true);
  const rejected = assert.rejects(run, /Refresh stalled/);
  await flush();
  assert.equal(pending.length, 2);
  assert.equal(scheduler.isRunning, true);
  assert.equal(scheduler.isHealthy, true);
  t.mock.timers.tick(30_000);
  await rejected;
  assert.equal(scheduler.isRunning, false);
  assert.equal(scheduler.isHealthy, false);
  assert.equal(scheduler.status.stalled, true);
  assert.equal(recoveries.length, 1);
  await assert.rejects(scheduler.run(true), /service restart required/);
  for (const resolve of pending) resolve({
    ...emptyPage,
    html: `<div class="timeline"><div class="timeline-item" data-username="alice">
      <a class="tweet-link" href="/alice/status/123"></a><div class="tweet-body">
      <div class="tweet-content">Late tweet must not be written</div></div></div></div>`,
  });
  await flush();
  assert.equal(database.getFeed(10).length, 0);
  assert.ok(database.listAccounts().every(account => account.last_fetched_at === null && account.fetch_error === null));
  assert.equal(pending.length, 2, 'Queued accounts must not start after the stall');
  t.mock.timers.tick(60_000);
  assert.equal(recoveries.length, 1);
});

test('request progress refreshes the watchdog even when the total cycle exceeds its timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  for (const username of ['alice', 'bob', 'carol']) database.addAccount(username);
  const pending: Array<(result: FetchedPage) => void> = [];
  const { scheduler, recoveries } = setup(() => new Promise(resolve => { pending.push(resolve); }));
  const run = scheduler.run(true);
  await flush();
  t.mock.timers.tick(20_000);
  pending[0](emptyPage);
  await flush();
  assert.equal(pending.length, 3);
  t.mock.timers.tick(20_000);
  assert.equal(recoveries.length, 0);
  pending[1](emptyPage);
  pending[2](emptyPage);
  await run;
  assert.equal(scheduler.isHealthy, true);
  assert.ok(database.listAccounts().every(account => account.last_fetched_at !== null));
  t.mock.timers.tick(60 * 60_000);
  assert.equal(recoveries.length, 0, 'An idle, completed cycle must not trigger recovery');
});

test('a parent-context stall preserves already-ingested tweets without accepting late enrichment', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  database.addAccount('alice');
  let finishParent!: (value: FetchedPage) => void;
  let calls = 0;
  const { scheduler } = setup(async () => {
    if (++calls > 1) return new Promise(resolve => { finishParent = resolve; });
    return { ...emptyPage, html: `<div class="timeline"><div class="timeline-item" data-username="alice">
      <a class="tweet-link" href="/alice/status/123"></a><div class="tweet-body">
      <div class="tweet-header"><a class="username">@alice</a></div>
      <div class="replying-to"><a>@bob</a></div><div class="tweet-content">Saved reply</div>
      </div></div></div>` };
  });
  const rejected = assert.rejects(scheduler.run(true), /Refresh stalled/);
  await flush();
  assert.equal(calls, 2);
  assert.equal(database.getFeed(10)[0]?.text_content, 'Saved reply');
  t.mock.timers.tick(30_000);
  await rejected;
  finishParent(emptyPage);
  await flush();
  assert.equal(database.getFeed(10)[0]?.text_content, 'Saved reply');
  assert.equal(database.default.prepare('SELECT parent_state FROM tweets WHERE id = ?').get('123')?.parent_state, null);
});

test('shutdown cancels waiting workers without triggering stall recovery or writing late data', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  database.addAccount('alice');
  let finish!: (value: FetchedPage) => void;
  const { scheduler, recoveries } = setup(() => new Promise(resolve => { finish = resolve; }));
  const rejected = assert.rejects(scheduler.run(true), /Scheduler stopped/);
  await flush();
  scheduler.stop();
  await rejected;
  finish(emptyPage);
  await flush();
  t.mock.timers.tick(60_000);
  assert.equal(recoveries.length, 0);
  assert.equal(scheduler.isRunning, false);
  assert.equal(scheduler.isHealthy, true);
  assert.equal(database.getAccount('alice')?.last_fetched_at, null);
});

test('empty cycles do not leave a watchdog armed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { scheduler, recoveries } = setup(async () => emptyPage);
  await scheduler.run();
  t.mock.timers.tick(60_000);
  assert.equal(scheduler.isHealthy, true);
  assert.equal(recoveries.length, 0);
});

test('a watchdog can cancel a worker stuck before its upstream request even starts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  database.addAccount('alice');
  let requests = 0;
  const { scheduler, recoveries } = setup(async () => { requests++; return emptyPage; });
  (scheduler as unknown as { waitForStartSlot(): Promise<void> }).waitForStartSlot = () => new Promise(() => {});
  const rejected = assert.rejects(scheduler.run(true), /Refresh stalled/);
  await flush();
  t.mock.timers.tick(30_000);
  await rejected;
  assert.equal(requests, 0);
  assert.equal(recoveries.length, 1);
  assert.equal(scheduler.isHealthy, false);
});
