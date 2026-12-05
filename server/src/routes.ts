import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { pipeline, Readable } from 'stream';
import {
  listAccounts, addAccount, getAccount, removeAccount,
  getFeed, getTimeline, type ParentTweetSnapshot, type TweetRow,
} from './db.js';
import { parseConversation, parseParentTweet } from './parser.js';
import type { Fetcher } from './fetcher.js';
import { isAllowedImageUrl, isAllowedVideoUrl, type ImageCache } from './image-cache.js';
import { createLogger, errorMessage, getLogs, LOG_LEVELS, type LogLevel } from './logger.js';
import { shareBaseUrl } from './instances.js';
import { MediaNotFoundError } from './media-errors.js';
import { readQuotedTweet } from './quoted-tweet.js';

interface FetchScheduler {
  readonly isRunning: boolean;
  run(fullRefresh?: boolean): Promise<void>;
}

const log = createLogger('routes');

export function createRouter(
  fetcher: Fetcher,
  scheduler: FetchScheduler,
  imageCache: ImageCache,
  proxySecret: string,
) {
const router = Router();
const nitterBaseUrl = shareBaseUrl();
const allowedImage = (url: string) => isAllowedImageUrl(url, fetcher.nitterBaseUrls);
const allowedVideo = (url: string) => isAllowedVideoUrl(url, fetcher.nitterBaseUrls);

router.post('/fetch', (_req, res) => {
  if (scheduler.isRunning) {
    return res.status(409).json({ error: 'Fetch already in progress' });
  }
  void scheduler.run(true).catch(err => log.error(`Client-triggered fetch failed: ${String(err)}`));
  res.json({ ok: true, message: 'Fetch started' });
});

// ---------- accounts ----------

router.get('/accounts', (req, res) => {
  const accounts = listAccounts();
  log(`GET /accounts — returning ${accounts.length} account(s)`);
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json(accounts.map(a => ({
    ...a,
    fetch_error: a.fetch_error ? errorMessage(a.fetch_error) : null,
    avatar_url: a.avatar_url ? proxyUrl(baseUrl, a.avatar_url, proxySecret) : null,
  })));
});

router.post('/accounts', (req, res) => {
  const raw = req.body?.username;
  log(`POST /accounts — username: "${raw}"`);
  const username = (raw as string)?.trim().replace(/^@/, '');
  if (!username || !/^[A-Za-z0-9_]{1,15}$/.test(username)) {
    log(`POST /accounts — invalid username: "${username}"`);
    return res.status(400).json({ error: 'Invalid username' });
  }
  const lower = username.toLowerCase();
  if (getAccount(lower)) {
    log(`POST /accounts — @${lower} already exists (409)`);
    return res.status(409).json({ error: 'Account already exists' });
  }
  const account = addAccount(lower);
  log(`POST /accounts — @${lower} created`);
  res.status(201).json(account);
});

router.delete('/accounts/:username', (req, res) => {
  const username = req.params.username.toLowerCase();
  log(`DELETE /accounts/${username}`);
  const removed = removeAccount(username);
  log(`DELETE /accounts/${username} — removed: ${removed}`);
  res.json({ ok: removed });
});

// ---------- feed ----------

router.get('/feed', (req, res) => {
  const limit = parseLimit(req.query.limit, 100, 1_000);
  const before = req.query.before as string | undefined;
  log(`GET /feed — limit: ${limit}, before: ${before ?? 'none'}`);
  const tweets = getFeed(limit, before);
  log(`GET /feed — returning ${tweets.length} tweet(s)`);
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json({ tweets: tweets.map(t => formatTweet(t, baseUrl)) });
});

router.get('/timeline/:username', (req, res) => {
  const username = req.params.username.toLowerCase();
  const limit = parseLimit(req.query.limit, 20, 100);
  const before = req.query.before as string | undefined;
  log(`GET /timeline/${username} — limit: ${limit}, before: ${before ?? 'none'}`);
  const tweets = getTimeline(username, limit, before);
  log(`GET /timeline/${username} — returning ${tweets.length} tweet(s)`);
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json({ tweets: tweets.map(t => formatTweet(t, baseUrl)) });
});

// ---------- tweet detail ----------

router.get('/tweet/:username/:id', async (req, res) => {
  const username = req.params.username.toLowerCase();
  const tweetId = req.params.id;
  log(`GET /tweet/${username}/${tweetId}`);
  // Params are interpolated into the upstream request path — reject anything
  // that could alter it (e.g. encoded slashes or dot segments).
  if (!/^[a-z0-9_]{1,15}$/.test(username) || !/^\d{1,20}$/.test(tweetId)) {
    log(`GET /tweet/${username}/${tweetId} — rejected invalid parameters (400)`);
    return res.status(400).json({ error: 'Invalid username or tweet ID' });
  }
  try {
    const { html, baseUrl: instanceUrl } = await fetcher.fetchPage(`/${username}/status/${tweetId}`);
    const { tweet: mainTweet, replies } = parseConversation(html, username, tweetId, instanceUrl);
    log(`GET /tweet/${username}/${tweetId} — main: ${mainTweet ? 'found' : 'missing'}, replies: ${replies.length}`);
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    res.json({
      tweet: mainTweet ? formatTweet(mainTweet, baseUrl, parseParentTweet(html, instanceUrl)) : null,
      replies: replies.map(reply => formatTweet(reply, baseUrl)),
    });
  } catch (err: any) {
    const msg = errorMessage(err);
    log.error(`GET /tweet/${username}/${tweetId} FAILED: ${msg}`);
    res.status(502).json({ error: msg });
  }
});

// ---------- logs ----------

router.get('/logs', (req, res) => {
  const limit = parseLimit(req.query.limit, 200, 1_000);
  const rawAfter = typeof req.query.after === 'string' ? Number.parseInt(req.query.after, 10) : 0;
  const after = Number.isFinite(rawAfter) && rawAfter > 0 ? rawAfter : 0;
  const rawLevel = typeof req.query.level === 'string' ? req.query.level.trim().toLowerCase() : 'debug';
  if (!LOG_LEVELS.includes(rawLevel as LogLevel) || rawLevel === 'silent') {
    return res.status(400).json({ error: 'Invalid level' });
  }
  const result = getLogs({ limit, after, minLevel: rawLevel as LogLevel });
  // Debug — the iOS logs view polls this endpoint; info would flood the buffer.
  log.debug(`GET /logs — returning ${result.entries.length} entr(ies) after=${after}`);
  res.json(result);
});

// ---------- image proxy ----------

router.get('/proxy', async (req, res) => {
  const url = req.query.url as string;
  const expires = req.query.expires as string;
  const signature = req.query.sig as string;
  if (!url || !expires || !signature || !isValidProxySignature(url, expires, signature, proxySecret)) {
    log('GET /proxy — rejected invalid or expired signature');
    return res.status(403).json({ error: 'Invalid or expired image URL' });
  }
  if (!allowedImage(url) && !allowedVideo(url)) {
    log(`GET /proxy — rejected upstream URL ${url.slice(0, 160)}`);
    return res.status(400).json({ error: 'Missing or invalid url param' });
  }
  try {
    if (allowedVideo(url)) {
      const abort = new AbortController();
      req.on('aborted', () => abort.abort());
      res.on('close', () => {
        if (!res.writableEnded) abort.abort();
      });
      const requestHeaders: Record<string, string> = {};
      if (req.headers.range) requestHeaders.range = req.headers.range;
      const ifRange = req.headers['if-range'];
      if (ifRange) requestHeaders['if-range'] = Array.isArray(ifRange) ? ifRange[0] : ifRange;
      const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
      const upstream = await fetcher.fetchMedia(url, requestHeaders, abort.signal, method, allowedVideo);
      // Redirect hops are re-validated inside fetchMedia; here make sure the
      // final response is actually a video so attacker-controlled HTML/JS is
      // never served from this origin.
      const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
      if (!contentType.startsWith('video/') && !contentType.startsWith('application/octet-stream')) {
        await upstream.body?.cancel();
        log.warn(`GET /proxy — rejected upstream content-type "${contentType.slice(0, 80)}" for ${url.slice(0, 120)}`);
        return res.status(502).json({ error: 'Upstream response is not a video' });
      }
      for (const name of [
        'content-type', 'content-length', 'content-range', 'accept-ranges',
        'etag', 'last-modified',
      ]) {
        const value = upstream.headers.get(name);
        if (value) res.setHeader(name, value);
      }
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(upstream.status);
      if (req.method === 'HEAD' || !upstream.body) return res.end();
      pipeline(Readable.fromWeb(upstream.body as any), res, err => {
        if (err && err.name !== 'AbortError' && (err as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') {
          log.warn(`GET /proxy — video stream failed: ${err.message}`);
        }
      });
      return;
    }
    log(`GET /proxy — cache lookup ${url.slice(0, 120)}`);
    const image = await imageCache.get(url);
    const cacheControl = 'public, max-age=86400';
    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Cache-Control', cacheControl);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(image.body);
  } catch (err: any) {
    const disconnected = req.aborted || res.destroyed;
    const cancelled = err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
    if (disconnected && cancelled) {
      // Browsers abandon media requests when scrolling, seeking, or leaving
      // the page. Aborting their upstream fetch is expected, not a failure.
      log.debug('GET /proxy cancelled — client disconnected');
      return;
    }
    if (err instanceof MediaNotFoundError) {
      log.debug(`GET /proxy — media unavailable: ${err.message}`);
      if (disconnected) return;
      if (res.headersSent) { res.destroy(); return; }
      res.setHeader('Cache-Control', 'no-store');
      res.status(err.status).json({ error: 'Media not found' });
      return;
    }
    const msg = errorMessage(err);
    log.error(`GET /proxy FAILED: ${msg}`);
    // Never try to send an error response to a closed socket or overwrite
    // headers from a response that has already started streaming.
    if (disconnected) return;
    if (res.headersSent) { res.destroy(); return; }
    res.status(502).json({ error: msg });
  }
});

// ---------- helpers ----------

function statusUrl(row: TweetRow): string | null {
  // Cached URLs may belong to a previously configured instance. Rebuild the
  // public link using the current instance and the original author's handle.
  const handle = row.author_handle?.replace(/^@/, '')
    || row.status_url?.match(/\/([A-Za-z0-9_]{1,15})\/status\/\d+/)?.[1];
  return handle ? `${nitterBaseUrl}/${encodeURIComponent(handle)}/status/${encodeURIComponent(row.id)}` : null;
}

function formatTweet(row: TweetRow, baseUrl?: string, parentOverride?: ParentTweetSnapshot | null) {
  const proxy = baseUrl ? (url: string | null) => url ? proxyUrl(baseUrl, url, proxySecret) : null : (url: string | null) => url;
  const proxyArr = baseUrl ? (urls: string[]) => urls.map(u => proxyUrl(baseUrl, u, proxySecret)) : (urls: string[]) => urls;
  const quote = readQuotedTweet(row.quoted_tweet);
  const parent = parentOverride === undefined ? (row.parent_id ? {
    id: row.parent_id,
    statusUrl: row.parent_status_url ?? null,
    authorName: row.parent_author_name ?? '',
    authorHandle: row.parent_author_handle ?? '',
    avatarUrl: row.parent_avatar_url ?? null,
    date: row.parent_date ?? null,
    text: row.parent_text ?? '',
    photoUrls: parsePhotoUrls(row.parent_photo_urls ?? null),
    videoPosterUrl: row.parent_video_poster_url ?? null,
    videoUrl: row.parent_video_url ?? null,
  } : null) : parentOverride;
  return {
    id: row.id,
    authorName: row.author_name ?? '',
    authorHandle: row.author_handle ?? '',
    avatarURL: proxy(row.avatar_url),
    date: row.date,
    text: row.text_content ?? '',
    statusURL: statusUrl(row),
    replyCount: row.reply_count ?? 0,
    retweetCount: row.retweet_count ?? 0,
    likeCount: row.like_count ?? 0,
    viewCount: row.view_count ?? 0,
    photoURLs: proxyArr(parsePhotoUrls(row.photo_urls)),
    videoPosterURL: proxy(row.video_poster_url),
    videoURL: proxy(row.video_url),
    retweetedBy: row.retweeted_by,
    isPinned: row.is_pinned === 1,
    quotedText: row.quoted_text,
    quotedHandle: row.quoted_handle,
    quotedTweet: quote ? {
      id: quote.id,
      statusURL: `${nitterBaseUrl}/${quote.authorHandle}/status/${quote.id}`,
      authorName: quote.authorName,
      authorHandle: quote.authorHandle,
      avatarURL: proxy(quote.avatarUrl),
      date: quote.date,
      text: quote.text,
      photoURLs: proxyArr(quote.photoUrls),
      videoPosterURL: proxy(quote.videoPosterUrl),
      videoURL: proxy(quote.videoUrl),
    } : null,
    parent: parent ? {
      id: parent.id,
      statusURL: parent.statusUrl,
      authorName: parent.authorName,
      authorHandle: parent.authorHandle,
      avatarURL: proxy(parent.avatarUrl),
      date: parent.date,
      text: parent.text,
      photoURLs: proxyArr(parent.photoUrls ?? []),
      videoPosterURL: proxy(parent.videoPosterUrl ?? null),
      videoURL: proxy(parent.videoUrl ?? null),
    } : null,
  };
}

function parsePhotoUrls(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter(url => typeof url === 'string') : [];
  } catch {
    return [];
  }
}

return router;
}

function parseLimit(value: unknown, fallback: number, maximum: number): number {
  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : fallback;
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), maximum) : fallback;
}

function proxyUrl(baseUrl: string, url: string, secret: string): string {
  // Stable for a full UTC day so client caches are not invalidated on every feed request.
  const day = 24 * 60 * 60;
  const expires = String((Math.floor(Date.now() / 1000 / day) + 2) * day);
  const sig = createHmac('sha256', secret).update(`${expires}\n${url}`).digest('hex');
  return `${baseUrl}/api/proxy?url=${encodeURIComponent(url)}&expires=${expires}&sig=${sig}`;
}

function isValidProxySignature(url: string, expires: string, signature: string, secret: string): boolean {
  const expiry = Number(expires);
  if (!Number.isInteger(expiry) || expiry < Date.now() / 1000 || expiry > Date.now() / 1000 + 49 * 60 * 60) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(`${expires}\n${url}`).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, 'hex');
  } catch {
    return false;
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
