import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseTimeline } from '../src/parser.js';
import { readQuotedTweet } from '../src/quoted-tweet.js';

test('quotes preserve original author, date, link, text, and media separately from the outer post', () => {
  const html = readFileSync(new URL('../../ios/NitterTests/Fixtures/timeline.html', import.meta.url), 'utf8');
  const base = 'https://instance.example';
  const tweet = parseTimeline(html, 'nasa', base).tweets[2];
  const quote = readQuotedTweet(tweet.quoted_tweet);
  assert.deepEqual(quote, {
    id: '1949000000000000099',
    statusUrl: base + '/ESA/status/1949000000000000099',
    authorName: 'European Space Agency',
    authorHandle: 'ESA',
    avatarUrl: base + '/pic/esa-avatar.jpg',
    date: '2026-07-18T13:30:00.000Z',
    text: 'Congratulations on the launch!',
    photoUrls: [base + '/pic/esa-launch.jpg'],
    videoPosterUrl: null,
    videoUrl: null,
  });
  assert.equal(tweet.author_handle, 'NASA');
  assert.equal(tweet.quoted_text, quote?.text);
  assert.equal(tweet.photo_urls, null, 'Quoted photos must not become the outer post attachments');
  assert.ok(tweet.video_url, 'The outer post retains its own video');
});

for (const wrapped of [false, true]) test(`${wrapped ? 'wrapped' : 'legacy direct'} quoted photos stay separate from the comment attachments`, () => {
  const media = `<div class="attachments"><div class="gallery-row">
    <div class="attachment"><a class="still-image"><img src="/pic/original-one.jpg"></a></div>
    <div class="attachment"><a class="still-image"><img src="/pic/original-two.jpg"></a></div>
  </div></div>`;
  const html = `<div class="timeline-item" data-username="alice">
    <a class="tweet-link" href="/alice/status/111"></a><div class="tweet-body">
      <div class="tweet-header"><a class="username">@alice</a></div>
      <div class="tweet-content">My comment</div>
      <div class="attachments"><div class="attachment"><a class="still-image"><img src="/pic/comment.jpg"></a></div></div>
      <div class="quote quote-big"><a class="quote-link" href="/original/status/222#m"></a>
        <div class="tweet-name-row"><a class="fullname">Original Author</a><a class="username">@original</a></div>
        <div class="quote-text">Original pictures</div>
        ${wrapped ? `<div class="quote-media-container">${media}</div>` : media}
      </div>
    </div></div>`;
  const tweet = parseTimeline(html, 'alice', 'https://instance.example').tweets[0];
  assert.deepEqual(JSON.parse(tweet.photo_urls!), ['https://instance.example/pic/comment.jpg']);
  assert.deepEqual(readQuotedTweet(tweet.quoted_tweet)?.photoUrls, [
    'https://instance.example/pic/original-one.jpg',
    'https://instance.example/pic/original-two.jpg',
  ]);
  assert.equal(tweet.video_url, null);
});

for (const wrapped of [false, true]) test(`${wrapped ? 'wrapped' : 'legacy direct'} media-only quotes keep their original video separate from the comment`, () => {
  const html = `<div class="timeline-item" data-username="alice">
    <a class="tweet-link" href="/alice/status/111"></a><div class="tweet-body">
      <div class="tweet-header"><a class="username">@alice</a></div>
      <div class="tweet-content">My comment</div>
      <div class="attachments"><div class="attachment"><a class="still-image"><img src="/pic/comment.jpg"></a></div></div>
      <div class="quote"><a class="quote-link" href="/original/status/222#m"></a>
        <div class="tweet-name-row"><a class="fullname">Original Author</a><a class="username">@original</a></div>
        <div class="quote-text"></div>
        ${wrapped ? '<div class="quote-media-container">' : ''}
        <div class="attachments"><div class="attachment"><img src="/pic/video-poster.jpg">
          <a class="video-download" href="/video/token/https%3A%2F%2Fvideo.twimg.com%2Foriginal.mp4"></a>
        </div></div>
        ${wrapped ? '</div>' : ''}
      </div>
    </div></div>`;
  const tweet = parseTimeline(html, 'alice', 'https://instance.example').tweets[0];
  const quote = readQuotedTweet(tweet.quoted_tweet);
  assert.equal(tweet.text_content, 'My comment');
  assert.deepEqual(JSON.parse(tweet.photo_urls!), ['https://instance.example/pic/comment.jpg']);
  assert.equal(tweet.video_url, null);
  assert.equal(quote?.id, '222');
  assert.equal(quote?.text, '');
  assert.equal(quote?.videoPosterUrl, 'https://instance.example/pic/video-poster.jpg');
  assert.equal(quote?.videoUrl, 'https://video.twimg.com/original.mp4');
});

test('quotes without a usable original link retain their legacy text preview', () => {
  const html = `<div class="timeline-item" data-username="alice"><a class="tweet-link" href="/alice/status/111"></a>
    <div class="tweet-body"><div class="tweet-content">Comment</div><div class="quote">
      <a class="username">@original</a><div class="quote-text">First line<br>Read <a href="https://example.com/full">example.com/…</a></div>
    </div></div></div>`;
  const tweet = parseTimeline(html, 'alice').tweets[0];
  assert.equal(tweet.quoted_tweet, null);
  assert.equal(tweet.quoted_text, 'First line\nRead https://example.com/full');
  assert.equal(tweet.quoted_handle, 'original');
});

test('malformed cached quote snapshots are ignored rather than breaking the feed', () => {
  for (const value of [undefined, null, '', '{bad', 'null', '[]', '{}',
    JSON.stringify({ id: '../bad', authorHandle: 'original', statusUrl: '/original/status/1' }),
    JSON.stringify({ id: '1', authorHandle: 'bad/handle', statusUrl: '/bad/status/1' })]) {
    assert.equal(readQuotedTweet(value), null);
  }
  const quote = readQuotedTweet(JSON.stringify({
    id: '1', authorHandle: 'original', statusUrl: '/original/status/1',
    photoUrls: ['https://pbs.twimg.com/image.jpg', null, 123], text: null,
  }));
  assert.equal(quote?.authorName, 'original');
  assert.equal(quote?.text, '');
  assert.deepEqual(quote?.photoUrls, ['https://pbs.twimg.com/image.jpg']);
});
