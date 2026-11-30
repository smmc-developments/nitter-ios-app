import assert from 'node:assert/strict';
import test from 'node:test';
import { abortable, OperationTimeoutError, withTimeout } from '../src/async-control.js';

test('completed operations clear their deadline and do not get aborted later', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal!: AbortSignal;
  assert.equal(await withTimeout(async current => { signal = current; return 'done'; }, 100, 'Too slow'), 'done');
  t.mock.timers.tick(1_000);
  assert.equal(signal.aborted, false);
});

test('deadlines abort pending work and ignore late resolution or rejection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const rejectLate of [false, true]) {
    let finish!: (value: string) => void;
    let fail!: (error: Error) => void;
    let signal!: AbortSignal;
    const pending = withTimeout(current => {
      signal = current;
      return new Promise<string>((resolve, reject) => { finish = resolve; fail = reject; });
    }, 100, 'Too slow');
    const rejected = assert.rejects(pending, error => error instanceof OperationTimeoutError && error.message === 'Too slow');
    await Promise.resolve();
    t.mock.timers.tick(100);
    await rejected;
    assert.equal(signal.aborted, true);
    if (rejectLate) fail(new Error('Late failure'));
    else finish('Late result');
    await new Promise(resolve => setImmediate(resolve));
  }
});

test('already-aborted work cannot return a value and late rejection is still handled', async () => {
  const controller = new AbortController();
  const reason = new Error('Cancelled');
  controller.abort(reason);
  await assert.rejects(abortable(Promise.resolve('late'), controller.signal), reason);
  await assert.rejects(abortable(Promise.reject(new Error('late')), controller.signal), reason);
});
