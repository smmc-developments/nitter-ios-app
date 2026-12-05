import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import express from 'express';
import type { Fetcher } from '../src/fetcher.js';
import type { ImageCache } from '../src/image-cache.js';

const dataDir = mkdtempSync(join(tmpdir(), 'nitter-tweet-route-'));
process.env.DATA_DIR = dataDir;
process.env.NITTER_BASE_URL = 'https://nitter.example/nitter/';

const { createRouter } = await import('../src/routes.js');
const database = await import('../src/db.js');
assert.equal(database.default.name, join(dataDir, 'nitter.db'));

test.after(() => {
  database.default.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function setup() {
  const fetchedPaths: string[] = [];
  const fetcher = {
    fetchPage: async (path: string) => {
      fetchedPaths.push(path);
      const html = `
        <div class="conversation">
          <div class="before-tweet">
            <div class="timeline-item" data-username="parentuser">
              <a class="tweet-link" href="/parentuser/status/1234567889"></a>
              <div class="tweet-body">
                <div class="tweet-header">
                  <a class="fullname">Parent User</a><a class="username">@parentuser</a>
                </div>
                <div class="tweet-content">Parent</div>
                <div class="attachments"><div class="attachment">
                  <a class="still-image"><img src="/pic/parent.jpg"></a>
                </div></div>
              </div>
            </div>
          </div>
          <div class="main-tweet">
            <div class="timeline-item" data-username="nasa">
              <a class="tweet-link" href="/nasa/status/1234567890"></a>
              <div class="tweet-body">
                <div class="tweet-header">
                  <a class="fullname">NASA</a><a class="username">@nasa</a>
                </div>
                <div class="tweet-content">Hello</div>
              </div>
            </div>
          </div>
          <div class="replies">
            <div class="timeline-item" data-username="replyuser">
              <a class="tweet-link" href="/replyuser/status/1234567891"></a>
              <div class="tweet-body">
                <div class="tweet-header">
                  <a class="fullname">Reply User</a><a class="username">@replyuser</a>
                </div>
                <div class="tweet-content">Reply</div>
              </div>
            </div>
          </div>
        </div>`;
      return { html, baseUrl: 'https://upstream.example' };
    },
  } as unknown as Fetcher;
  const scheduler = { isRunning: false, run: async () => {} };
  const imageCache = {} as ImageCache;
  const app = express();
  app.use('/api', createRouter(fetcher, scheduler, imageCache, 'test-secret'));
  return { app, fetchedPaths };
}

async function withServer<T>(app: express.Express, run: (base: string) => Promise<T>): Promise<T> {
  const server = app.listen(0);
  try {
    const address = server.address();
    assert(address && typeof address !== 'string');
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
  }
}

test('tweet route fetches the tweet and its replies for valid params', async () => {
  const { app, fetchedPaths } = setup();
  await withServer(app, async base => {
    const response = await fetch(`${base}/api/tweet/NASA/1234567890`);
    assert.equal(response.status, 200);
    assert.deepEqual(fetchedPaths, ['/nasa/status/1234567890']);
    const body = await response.json() as {
      tweet: { id: string; statusURL: string; parent: { id: string; photoURLs: string[] } } | null;
      replies: Array<{ id: string; authorHandle: string; statusURL: string }>;
    };
    assert.equal(body.tweet?.id, '1234567890');
    assert.equal(body.replies.length, 1);
    assert.equal(body.replies[0].id, '1234567891');
    assert.equal(body.replies[0].authorHandle, 'replyuser');
    assert.equal(body.tweet?.statusURL, 'https://nitter.example/nitter/nasa/status/1234567890');
    assert.equal(body.replies[0].statusURL, 'https://nitter.example/nitter/replyuser/status/1234567891');
    assert.equal(body.tweet?.parent.id, '1234567889');
    const photo = new URL(body.tweet!.parent.photoURLs[0]);
    assert.equal(photo.origin, base);
    assert.equal(photo.pathname, '/api/proxy');
    assert.equal(photo.searchParams.get('url'), 'https://upstream.example/pic/parent.jpg');
    assert.ok(photo.searchParams.get('sig'));
  });
});

test('cached reply parents include signed photos and video in feed and timeline responses', async () => {
  database.addAccount('replymedia');
  const [reply] = (await import('../src/parser.js')).parseTimeline(`<div class="timeline-item">
    <a class="tweet-link" href="/replymedia/status/444"></a><div class="tweet-body">
    <div class="tweet-header"><a class="username">@replymedia</a></div><div class="tweet-content">Reply</div>
    </div></div>`, 'replymedia').tweets;
  database.upsertTweet(reply);
  database.storeParentTweet('444', {
    id: '111', statusUrl: 'https://upstream.example/parent/status/111',
    authorName: 'Parent', authorHandle: 'parent', avatarUrl: null, date: null, text: 'Original',
    photoUrls: ['https://upstream.example/pic/parent.jpg'],
    videoPosterUrl: 'https://upstream.example/pic/poster.jpg',
    videoUrl: 'https://upstream.example/video/parent.mp4',
  }, 'found');
  const { app } = setup();
  await withServer(app, async base => {
    for (const path of ['/api/feed', '/api/timeline/replymedia']) {
      const response = await fetch(base + path);
      const body = await response.json() as { tweets: Array<Record<string, any>> };
      const post = body.tweets.find(post => post.id === '444')!;
      assert.deepEqual(post.photoURLs, [], 'Parent pictures must not become the reply attachments');
      for (const [url, source] of [
        [post.parent.photoURLs[0], '/pic/parent.jpg'],
        [post.parent.videoPosterURL, '/pic/poster.jpg'],
        [post.parent.videoURL, '/video/parent.mp4'],
      ]) {
        const signed = new URL(url);
        assert.equal(signed.origin, base);
        assert.equal(signed.searchParams.get('url'), 'https://upstream.example' + source);
        assert.ok(signed.searchParams.get('sig'));
      }
    }
  });
});

test('feed and timeline links use the current instance for cached reposts and missing URLs', async () => {
  database.addAccount('resharer');
  const cachedTweet = {
    id: '1234567893',
    account_username: 'resharer',
    author_name: 'Original Author',
    author_handle: '@original',
    avatar_url: null,
    date: '2026-09-29T12:00:00Z',
    text_content: 'Cached post',
    status_url: 'https://old-instance.example/original/status/1234567893#summary',
    reply_count: 0,
    retweet_count: 0,
    like_count: 0,
    view_count: 0,
    photo_urls: null,
    video_poster_url: null,
    video_url: null,
    retweeted_by: 'Resharer',
    is_pinned: 0,
    quoted_text: null,
    quoted_handle: null,
  };
  database.upsertTweet(cachedTweet);
  database.upsertTweet({ ...cachedTweet, id: '1234567894', status_url: null });
  database.upsertTweet({ ...cachedTweet, id: '1234567895', author_handle: null, status_url: 'https://old-instance.example/original/status/1234567895' });

  const { app } = setup();
  await withServer(app, async base => {
    for (const path of ['/api/feed', '/api/timeline/resharer']) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 200);
      const body = await response.json() as { tweets: Array<{ id: string; statusURL: string }> };
      for (const id of ['1234567893', '1234567894', '1234567895']) {
        assert.equal(body.tweets.find(tweet => tweet.id === id)?.statusURL, `https://nitter.example/nitter/original/status/${id}`);
      }
    }
  });
});

test('post links use the default Nitter instance when none is configured', async () => {
  const configuredBaseUrl = process.env.NITTER_BASE_URL;
  delete process.env.NITTER_BASE_URL;
  try {
    const { app } = setup();
    await withServer(app, async base => {
      const response = await fetch(`${base}/api/tweet/nasa/1234567890`);
      const body = await response.json() as { tweet: { statusURL: string } };
      assert.equal(body.tweet.statusURL, 'https://nitter.click/nasa/status/1234567890');
    });
  } finally {
    process.env.NITTER_BASE_URL = configuredBaseUrl;
  }
});

test('automatic mode emits canonical xnotme links regardless of the upstream host', async () => {
  process.env.NITTER_AUTO_INSTANCE = 'true';
  try {
    const { app } = setup();
    await withServer(app, async base => {
      const response = await fetch(`${base}/api/tweet/nasa/1234567890`);
      assert.equal(response.status, 200);
      const body = await response.json() as { tweet: { statusURL: string }; replies: Array<{ statusURL: string }> };
      assert.equal(body.tweet.statusURL, 'https://xnotme.com/nasa/status/1234567890');
      assert.equal(body.replies[0].statusURL, 'https://xnotme.com/replyuser/status/1234567891');
    });
  } finally {
    delete process.env.NITTER_AUTO_INSTANCE;
  }
});

test('timeline route emits decodable defaults for malformed legacy rows', async () => {
  database.addAccount('legacy');
  database.upsertTweet({
    id: '1234567892',
    account_username: 'legacy',
    author_name: null,
    author_handle: null,
    avatar_url: null,
    date: null,
    text_content: null,
    status_url: null,
    reply_count: 0,
    retweet_count: 0,
    like_count: 0,
    view_count: 0,
    photo_urls: null,
    video_poster_url: null,
    video_url: null,
    retweeted_by: null,
    is_pinned: 0,
    quoted_text: null,
    quoted_handle: null,
  });
  database.default.prepare(`
    UPDATE tweets SET photo_urls = 'not-json', reply_count = NULL WHERE id = ?
  `).run('1234567892');

  const { app } = setup();
  await withServer(app, async base => {
    const response = await fetch(`${base}/api/timeline/legacy`);
    assert.equal(response.status, 200);
    const body = await response.json() as { tweets: Array<Record<string, unknown>> };
    assert.deepEqual(body.tweets, [{
      id: '1234567892',
      authorName: '',
      authorHandle: '',
      avatarURL: null,
      date: null,
      text: '',
      statusURL: null,
      replyCount: 0,
      retweetCount: 0,
      likeCount: 0,
      viewCount: 0,
      photoURLs: [],
      videoPosterURL: null,
      videoURL: null,
      retweetedBy: null,
      isPinned: false,
      quotedText: null,
      quotedHandle: null,
      quotedTweet: null,
      parent: null,
    }]);
  });
});

test('refreshed wrapped quote originals replace text-only snapshots and receive signed media URLs', async () => {
  const { parseTimeline } = await import('../src/parser.js');
  database.addAccount('quoteauthor');
  const [tweet] = parseTimeline(`<div class="timeline-item" data-username="quoteauthor">
    <a class="tweet-link" href="/quoteauthor/status/333"></a><div class="tweet-body">
      <div class="tweet-header"><a class="username">@quoteauthor</a></div><div class="tweet-content">Comment</div>
      <div class="quote"><a class="quote-link" href="/original/status/222#m"></a>
        <a class="fullname">Original Author</a><a class="username">@original</a><img class="avatar mini" src="/pic/avatar.jpg">
        <div class="quote-text">Original post</div>
        <div class="quote-media-container"><div class="attachments">
          <div class="attachment"><a class="still-image"><img src="/pic/original.jpg"></a></div>
          <div class="attachment"><video poster="/pic/poster.jpg"><source src="/video/original.mp4"></video></div>
        </div></div>
      </div>
    </div></div>`, 'quoteauthor', 'https://old-instance.example').tweets;
  const staleQuote = JSON.parse(tweet.quoted_tweet!);
  staleQuote.photoUrls = [];
  staleQuote.videoPosterUrl = null;
  staleQuote.videoUrl = null;
  database.upsertTweet({ ...tweet, quoted_tweet: JSON.stringify(staleQuote) });
  database.upsertTweet(tweet);
  assert.ok(database.getTimeline('quoteauthor', 10)[0].quoted_tweet);
  assert.equal(database.getAccount('original'), undefined, 'Quoted authors need not be followed');
  const { app } = setup();
  await withServer(app, async base => {
    for (const path of ['/api/timeline/quoteauthor', '/api/feed']) {
      const response = await fetch(base + path);
      const body = await response.json() as { tweets: Array<Record<string, any>> };
      const post = body.tweets.find(post => post.id === '333')!;
      assert.equal(post.text, 'Comment');
      assert.equal(post.quotedTweet.id, '222');
      assert.equal(post.quotedTweet.authorName, 'Original Author');
      assert.equal(post.quotedTweet.text, 'Original post');
      assert.equal(post.quotedTweet.statusURL, 'https://nitter.example/nitter/original/status/222');
      for (const [field, source] of [
        ['avatarURL', '/pic/avatar.jpg'], ['videoPosterURL', '/pic/poster.jpg'], ['videoURL', '/video/original.mp4'],
      ]) {
        const url = new URL(post.quotedTweet[field]);
        assert.equal(url.origin, base);
        assert.equal(url.pathname, '/api/proxy');
        assert.equal(url.searchParams.get('url'), 'https://old-instance.example' + source);
        assert.ok(url.searchParams.get('sig'));
      }
      assert.equal(new URL(post.quotedTweet.photoURLs[0]).searchParams.get('url'), 'https://old-instance.example/pic/original.jpg');
    }
  });
  database.default.prepare('UPDATE tweets SET quoted_tweet = ? WHERE id = ?').run('{bad', '333');
  await withServer(app, async base => {
    const response = await fetch(base + '/api/timeline/quoteauthor');
    const body = await response.json() as { tweets: Array<Record<string, unknown>> };
    assert.equal(response.status, 200);
    assert.equal(body.tweets[0].quotedTweet, null);
    assert.equal(body.tweets[0].quotedText, 'Original post');
  });
});

test('tweet route rejects encoded traversal in username', async () => {
  const { app, fetchedPaths } = setup();
  await withServer(app, async base => {
    const response = await fetch(`${base}/api/tweet/..%2F..%2Fsearch/123`);
    assert.equal(response.status, 400);
    assert.deepEqual(fetchedPaths, []);
  });
});

test('tweet route rejects encoded slashes and non-numeric tweet IDs', async () => {
  const { app, fetchedPaths } = setup();
  await withServer(app, async base => {
    for (const path of ['/api/tweet/nasa/12%2F34', '/api/tweet/nasa/abc', '/api/tweet/nasa/123%3Ffoo']) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 400, path);
    }
    assert.deepEqual(fetchedPaths, []);
  });
});
