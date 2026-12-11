import assert from 'node:assert/strict';
import test from 'node:test';
import { Fetcher } from '../src/fetcher.js';
import { NitterInstances } from '../src/instances.js';

const first = 'https://first.example';
const second = 'https://second.example';
const html = '<div class="timeline"><div class="timeline-item"><div class="tweet-body"><div class="tweet-content">Post</div></div></div></div>';
const flush = () => new Promise(resolve => setImmediate(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function page() {
  return {
    route: async () => {},
    goto: async () => ({ status: () => 200 }),
    waitForTimeout: async () => {},
    content: async () => html,
    url: () => first + '/alice',
    close: async () => {},
  };
}

function setup(newPage: () => Promise<ReturnType<typeof page>>, automatic = false) {
  const instances = new NitterInstances({ automatic, baseUrl: first, discover: async () => [first, second] });
  const recoveries: Error[] = [];
  const fetcher = new Fetcher(instances, { onBrowserStall: error => { recoveries.push(error); } });
  let requests = 0;
  const state = fetcher as unknown as {
    ready: boolean;
    context: unknown;
    sessions: Set<string>;
    sessionPromises: Map<string, Promise<void>>;
  };
  state.ready = true;
  state.context = {
    newPage,
    request: { fetch: async () => {
      requests++;
      return { status: () => 200, text: async () => html, dispose: async () => {} };
    } },
  };
  return { fetcher, state, recoveries, requests: () => requests };
}

for (const phase of ['newPage', 'route', 'goto', 'waitForTimeout', 'content', 'close'] as const) {
  test(`a hung browser ${phase} cannot retain a session promise indefinitely`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    const browserPage = page();
    const never = new Promise<never>(() => {});
    let closes = 0;
    browserPage.close = async () => { closes++; if (phase === 'close') await never; };
    if (phase !== 'newPage' && phase !== 'close') browserPage[phase] = (() => never) as never;
    const { fetcher, state, recoveries, requests } = setup(async () => phase === 'newPage' ? never : browserPage);
    const rejected = assert.rejects(fetcher.fetchPage('/alice?__galadriel=secret-proof'), error => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /timed out/);
      assert.ok(!error.message.includes('secret-proof'));
      return true;
    });
    await flush();
    t.mock.timers.tick(phase === 'close' ? 5_000 : 95_000);
    await rejected;
    await flush();
    assert.equal(requests(), 0);
    assert.equal(state.sessions.size, 0);
    assert.equal(state.sessionPromises.size, 0);
    assert.equal(closes, phase === 'newPage' ? 0 : 1);
    const browserStalled = phase === 'newPage' || phase === 'close';
    assert.equal(recoveries.length, browserStalled ? 1 : 0);
    assert.equal(fetcher.isReady, !browserStalled);
  });
}

test('a page created after the session deadline is closed and cannot resume bootstrap', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const late = deferred<ReturnType<typeof page>>();
  const browserPage = page();
  let closed = 0;
  let routed = 0;
  browserPage.close = async () => { closed++; };
  browserPage.route = async () => { routed++; };
  const { fetcher, state } = setup(() => late.promise);
  const rejected = assert.rejects(fetcher.fetchPage('/alice'), /timed out/);
  await flush();
  t.mock.timers.tick(95_000);
  await rejected;
  late.resolve(browserPage);
  await flush();
  assert.equal(closed, 1);
  assert.equal(routed, 0);
  assert.equal(state.sessions.size, 0);
});

test('late page content cannot resurrect an expired session', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const late = deferred<string>();
  const browserPage = page();
  browserPage.content = () => late.promise;
  const { fetcher, state, requests } = setup(async () => browserPage);
  const rejected = assert.rejects(fetcher.fetchPage('/alice'), /timed out/);
  await flush();
  t.mock.timers.tick(95_000);
  await rejected;
  late.resolve(html);
  await flush();
  assert.equal(state.sessions.size, 0);
  assert.equal(requests(), 0);
});

test('a session timeout followed by hung cleanup escalates to browser recovery exactly once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browserPage = page();
  browserPage.content = () => new Promise(() => {});
  browserPage.close = () => new Promise(() => {});
  const { fetcher, recoveries } = setup(async () => browserPage);
  const rejected = assert.rejects(fetcher.fetchPage('/alice'), /timed out/);
  await flush();
  t.mock.timers.tick(95_000);
  await rejected;
  assert.equal(recoveries.length, 0);
  t.mock.timers.tick(5_000);
  await flush();
  assert.equal(recoveries.length, 1);
  assert.equal(fetcher.isReady, false);
  t.mock.timers.tick(200_000);
  assert.equal(recoveries.length, 1);
});

test('concurrent callers share a bounded bootstrap and fail over together after its deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let pages = 0;
  const { fetcher, state, recoveries } = setup(async () => {
    const browserPage = page();
    if (++pages === 1) browserPage.content = () => new Promise(() => {});
    return browserPage;
  }, true);
  const requests = Promise.all([fetcher.fetchPage('/alice'), fetcher.fetchPage('/bob')]);
  await flush();
  assert.equal(pages, 1);
  t.mock.timers.tick(95_000);
  assert.deepEqual((await requests).map(result => result.baseUrl), [second, second]);
  assert.equal(pages, 2);
  assert.equal(state.sessionPromises.size, 0);
  assert.equal(state.sessions.has(first), false);
  assert.equal(recoveries.length, 0, 'A timed-out instance page with working cleanup should fail over without restarting Chrome');
});
