import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inspectNitterPage } from '../src/nitter-page.js';

test('browser challenges with empty titles are recognized from their visible body', () => {
  const state = inspectNitterPage('<html><head><title></title></head><body><h1>Checking your browser</h1><p>Challenge timed out. Please try refreshing.</p></body></html>');
  assert.equal(state.challenge, true);
  assert.equal(state.content, false);
});

test('challenge phrases in actual tweets do not cause false session expiry', () => {
  const state = inspectNitterPage('<div class="timeline"><div class="timeline-item"><div class="tweet-body"><div class="tweet-content">Making sure you know: too many requests; checking your browser</div></div></div></div>');
  assert.equal(state.content, true);
  assert.equal(state.challenge, false);
  assert.equal(state.blocked, false);
});

test('Nitter conversation pages and reordered class attributes are valid content', () => {
  for (const html of ["<div class='extra timeline'><div class='timeline-item'><div class='tweet-body'><div class='tweet-content'>Post</div></div></div></div>", '<section class="conversation"><div class="main-tweet"><div class="tweet-body"><div class="tweet-content">Post</div></div></div></section>']) {
    assert.equal(inspectNitterPage(html).content, true);
  }
});

test('the captured Nitter timeline remains valid with stricter content checks', () => {
  const html = readFileSync(new URL('../../ios/NitterTests/Fixtures/timeline.html', import.meta.url), 'utf8');
  const state = inspectNitterPage(html);
  assert.equal(state.content, true);
  assert.equal(state.challenge, false);
});

test('a bot-check page cannot impersonate a timeline using Nitter wrapper classes', () => {
  const state = inspectNitterPage(`<title>Checking your browser</title>
    <div class="timeline"><div class="timeline-item">
      <a href="/alice/with_replies?__aragorn=secret-proof">To defend Nitter from evil bots, click here to continue.</a>
    </div></div>`);
  assert.equal(state.content, false);
  assert.equal(state.challenge, true);
});

test('empty Nitter-shaped shells are not accepted as feed content', () => {
  for (const html of ['<div class="timeline"></div>', '<div class="timeline-item">Loading</div>', '<div class="profile-card"></div>']) {
    assert.equal(inspectNitterPage(html).content, false);
  }
});

test('genuine empty profiles, empty timelines, and unavailable posts remain valid', () => {
  for (const html of [
    '<div class="profile-card"><a class="profile-card-username">@empty</a></div><div class="timeline"></div>',
    '<div class="timeline"><div class="timeline-none">No items found</div></div>',
    '<div class="timeline-item unavailable"><a class="unavailable-box">This post is unavailable</a></div>',
  ]) assert.equal(inspectNitterPage(html).content, true);
});

test('additional browser-check titles are recognized without Nitter content', () => {
  for (const title of ['Checking you are not a bot', 'Quick check | teapawt']) {
    const state = inspectNitterPage(`<title>${title}</title><p>Please confirm you are not a bot.</p>`);
    assert.equal(state.content, false);
    assert.equal(state.challenge, true);
  }
});

test('explicit Gandalf denials are blocks, not solved or solvable browser challenges', () => {
  const state = inspectNitterPage('<title>Gandalf - You shall not pass!</title><body>You have been blocked by Gandalf.</body>');
  assert.equal(state.blocked, true);
  assert.equal(state.challenge, false);
  assert.equal(state.content, false);
});

test('unknown pages and script text are not accepted as Nitter content or a challenge', () => {
  const state = inspectNitterPage('<title>Unrelated site</title><body><script>const message = "Checking your browser";</script>Unavailable</body>');
  assert.equal(state.content, false);
  assert.equal(state.challenge, false);
});

test('a real Nitter home/search page is recognized for initial session bootstrap', () => {
  const state = inspectNitterPage('<title>Nitter</title><nav class="navbar"></nav><form action="/search"><input name="q"></form>');
  assert.equal(state.home, true);
  assert.equal(state.challenge, false);
});
