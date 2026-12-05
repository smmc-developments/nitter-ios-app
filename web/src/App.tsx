import { FormEvent, PointerEvent as ReactPointerEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { Link, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { Account, api, LogEntry, Tweet } from './api';
import { copyText } from './clipboard';
import { Icon, IconName } from './Icon';

type Theme = 'system' | 'light' | 'dark';
const compactCount = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

function savedTheme(): Theme {
  const value = localStorage.getItem('nitter.theme');
  return value === 'light' || value === 'dark' ? value : 'system';
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#10151d' : '#f8fafc');
}

function useLoad<T>(loader: () => Promise<T>, dependencies: unknown[] = []) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = () => {
    setLoading(true);
    setError('');
    loader().then(setData).catch(error => setError(error instanceof Error ? error.message : String(error))).finally(() => setLoading(false));
  };
  // Callers provide primitive route values as dependencies.
  useEffect(load, dependencies); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload: load };
}

function Page({ title, description, eyebrow = 'Nitter', action, children }: { title: string; description?: string; eyebrow?: string; action?: ReactNode; children: ReactNode }) {
  return <main id="main-content" tabIndex={-1}><header className="page-header"><div className="page-heading"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1>{description && <p>{description}</p>}</div>{action && <div className="page-actions">{action}</div>}</header><div className="page-body">{children}</div></main>;
}

function State({ loading, error, empty }: { loading: boolean; error: string; empty?: boolean }) {
  if (loading) return <div className="state" role="status"><span className="spinner" aria-hidden="true" /><span>Loading</span></div>;
  if (error) return <div className="state error" role="alert"><span className="state-symbol"><Icon name="error" /></span><strong>Unable to load</strong><span>{error}</span></div>;
  if (empty) return <div className="state"><span className="state-symbol"><Icon name="inbox" /></span><strong>Nothing here yet</strong><span>Add accounts or refresh the server to populate this view.</span></div>;
  return null;
}

function formatDate(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' }).format(date);
}

function richText(text: string) {
  const parts = text.split(/(https?:\/\/\S+|@[A-Za-z0-9_]{1,15})/g);
  return parts.map((part, index) => part.startsWith('http')
    ? <a key={index} href={part} target="_blank" rel="noreferrer">{part}</a>
    : <span key={index}>{part}</span>);
}

function Lightbox({ images, index, onClose }: { images: string[]; index: number; onClose: () => void }) {
  const [current, setCurrent] = useState(index);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  const drag = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const moved = useRef(0);

  const applyView = (next: { zoom: number; x: number; y: number }) => { viewRef.current = next; setView(next); };

  const clampOffset = (zoom: number, x: number, y: number) => {
    if (zoom <= 1) return { x: 0, y: 0 };
    const halfX = (window.innerWidth * (zoom - 1)) / 2;
    const halfY = (window.innerHeight * (zoom - 1)) / 2;
    return { x: Math.max(-halfX, Math.min(halfX, x)), y: Math.max(-halfY, Math.min(halfY, y)) };
  };
  const clamp = (x: number, y: number) => clampOffset(viewRef.current.zoom, x, y);

  const step = (delta: number) => {
    setCurrent(previous => {
      const next = (previous + delta + images.length) % images.length;
      if (next !== previous) applyView({ zoom: 1, x: 0, y: 0 });
      return next;
    });
  };

  useEffect(() => {
    const previous = document.body.style.overflow;
    const focused = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    rootRef.current?.querySelector<HTMLButtonElement>('.lightbox-close')?.focus();
    return () => {
      document.body.style.overflow = previous;
      if (focused?.isConnected) focused.focus();
    };
  }, []);

  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
      const { zoom, x, y } = viewRef.current;
      const next = Math.max(1, Math.min(6, zoom * factor));
      if (next === zoom) return;
      const ratio = next / zoom;
      applyView({ zoom: next, x: next <= 1 ? 0 : x * ratio, y: next <= 1 ? 0 : y * ratio });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        const buttons = rootRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
        if (!buttons?.length) return;
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      } else if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
      else if (event.key === '+' || event.key === '=') applyView({ zoom: Math.min(6, viewRef.current.zoom * 1.25), x: 0, y: 0 });
      else if (event.key === '-') applyView({ zoom: Math.max(1, viewRef.current.zoom / 1.25), x: 0, y: 0 });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]); // eslint-disable-line react-hooks/exhaustive-deps

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; cx: number; cy: number; zoom: number; x: number; y: number } | null>(null);
  const pinched = useRef(false);

  const onPointerDown = (event: ReactPointerEvent<HTMLImageElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    moved.current = 0;
    pinched.current = false;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        cx: (a.x + b.x) / 2,
        cy: (a.y + b.y) / 2,
        ...viewRef.current,
      };
      drag.current = null;
      setDragging(true);
    } else if (viewRef.current.zoom > 1) {
      drag.current = { px: event.clientX, py: event.clientY, ox: viewRef.current.x, oy: viewRef.current.y };
    }
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLImageElement>) => {
    const pointer = pointers.current.get(event.pointerId);
    if (!pointer) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (Math.abs(distance - pinch.current.distance) > 8) pinched.current = true;
      const ratio = distance / pinch.current.distance;
      const next = Math.max(1, Math.min(6, pinch.current.zoom * ratio));
      const focalX = (a.x + b.x) / 2 - window.innerWidth / 2;
      const focalY = (a.y + b.y) / 2 - window.innerHeight / 2;
      const x = focalX * (1 - ratio) + pinch.current.x * ratio;
      const y = focalY * (1 - ratio) + pinch.current.y * ratio;
      const clamped = clampOffset(next, x, y);
      applyView({ zoom: next, x: clamped.x, y: clamped.y });
    } else if (drag.current && pointers.current.size === 1) {
      const dx = event.clientX - drag.current.px;
      const dy = event.clientY - drag.current.py;
      moved.current = Math.max(moved.current, Math.hypot(dx, dy));
      const clamped = clamp(drag.current.ox + dx, drag.current.oy + dy);
      applyView({ ...viewRef.current, x: clamped.x, y: clamped.y });
    }
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLImageElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) { drag.current = null; setDragging(false); }
  };
  const onImageClick = () => {
    if (pinched.current) { pinched.current = false; return; }
    if (moved.current > 6) { moved.current = 0; return; }
    applyView(viewRef.current.zoom > 1 ? { zoom: 1, x: 0, y: 0 } : { zoom: 2.5, x: 0, y: 0 });
  };

  return <div className="lightbox" ref={rootRef} data-dragging={dragging} role="dialog" aria-modal="true" aria-label="Image preview" onClick={onClose}>
    <button type="button" className="lightbox-close" onClick={event => { event.stopPropagation(); onClose(); }} aria-label="Close preview"><Icon name="close" /></button>
    {images.length > 1 && <>
      <button type="button" className="lightbox-nav prev" onClick={event => { event.stopPropagation(); step(-1); }} aria-label="Previous image"><Icon name="left" /></button>
      <button type="button" className="lightbox-nav next" onClick={event => { event.stopPropagation(); step(1); }} aria-label="Next image"><Icon name="right" /></button>
    </>}
    <div className="lightbox-stage" onClick={event => event.stopPropagation()}>
      <img src={images[current]} alt={`Post attachment ${current + 1} of ${images.length}`} draggable={false}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onClick={onImageClick} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }} />
    </div>
    {images.length > 1 && <div className="lightbox-counter">{current + 1} / {images.length}</div>}
    <div className="lightbox-hint">{view.zoom > 1 ? 'Drag to pan · pinch or scroll to zoom' : 'Click, pinch or scroll to zoom'}</div>
  </div>;
}

function Media({ tweet }: { tweet: Pick<Tweet, 'photoURLs' | 'videoPosterURL' | 'videoURL'> }) {
  const [preview, setPreview] = useState<{ images: string[]; index: number } | null>(null);
  if (tweet.videoURL) return <video className="media single" controls preload="metadata" poster={tweet.videoPosterURL ?? undefined} src={tweet.videoURL} />;
  if (!tweet.photoURLs.length) return null;
  const photos = tweet.photoURLs.slice(0, 4);
  return <>
    <div className={`media-grid count-${photos.length}`}>
      {photos.map((url, index) => <button type="button" className="media-thumb" onClick={() => setPreview({ images: photos, index })} key={url}><img src={url} alt={`Post attachment ${index + 1}`} loading="lazy" /></button>)}
    </div>
    {preview && <Lightbox images={preview.images} index={preview.index} onClose={() => setPreview(null)} />}
  </>;
}

function TweetHeader({ tweet }: { tweet: Pick<Tweet, 'authorHandle' | 'authorName' | 'avatarURL' | 'date'> }) {
  const handle = (tweet.authorHandle ?? '').replace(/^@/, '');
  return <div className="tweet-head">
    <div className="avatar">{tweet.avatarURL ? <img src={tweet.avatarURL} alt="" /> : handle.slice(0, 1).toUpperCase()}</div>
    <div className="identity"><strong>{tweet.authorName || handle}</strong><span>@{handle}</span></div>
    <time dateTime={tweet.date ?? undefined}>{formatDate(tweet.date)}</time>
  </div>;
}

function QuotedPost({ tweet }: { tweet: Tweet }) {
  const quote = tweet.quotedTweet;
  if (quote) return <section className="quote original-post" aria-label="Original post">
    <span className="quote-label"><Icon name="quote" />Original post</span>
    <TweetHeader tweet={quote} />
    {quote.text && <div className="tweet-text">{richText(quote.text)}</div>}
    <Media tweet={quote} />
    <Link className="thread-link" to={`/tweet/${encodeURIComponent(quote.authorHandle)}/${encodeURIComponent(quote.id)}`}>Open original post<Icon name="arrow" /></Link>
  </section>;
  // Older servers and cached rows still supply the original text-only fields.
  return tweet.quotedText ? <section className="quote" aria-label="Original post">
    {tweet.quotedHandle && <strong>@{tweet.quotedHandle.replace(/^@/, '')}</strong>}
    <div className="tweet-text">{richText(tweet.quotedText)}</div>
  </section> : null;
}

function ShareButton({ url }: { url: string | null }) {
  const [status, setStatus] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');

  useEffect(() => {
    if (status !== 'copied') return;
    const timer = setTimeout(() => setStatus('idle'), 1500);
    return () => clearTimeout(timer);
  }, [status]);

  const share = async () => {
    if (!url) return;
    setStatus('copying');
    try {
      await copyText(url);
      setStatus('copied');
    } catch {
      setStatus('error');
    }
  };

  return <>
    <button type="button" className="quiet share-button" data-state={status} title={url ? 'Copy Nitter link' : 'No post link available'} disabled={!url || status === 'copying'} onClick={() => void share()} aria-live="polite"><Icon name={status === 'copied' ? 'check' : status === 'copying' ? 'refresh' : 'share'} className={status === 'copying' ? 'is-spinning' : ''} />{status === 'copied' ? 'Copied' : status === 'copying' ? 'Copying...' : 'Share'}</button>
    {status === 'error' && <span className="share-error" role="alert">Unable to copy the link. <a href={url ?? undefined} target="_blank" rel="noreferrer">Open the Nitter post</a> to copy its URL.</span>}
  </>;
}

function TweetCard({ tweet, detail = false }: { tweet: Tweet; detail?: boolean }) {
  const handle = (tweet.authorHandle ?? '').replace(/^@/, '');
  const body = <>
    {tweet.retweetedBy && <div className="context"><Icon name="repost" />Reposted by {tweet.retweetedBy}</div>}
    {tweet.isPinned && <div className="context"><Icon name="pin" />Pinned post</div>}
    <TweetHeader tweet={tweet} />
    {tweet.parent && <section className="parent" aria-label="Replying to"><strong>@{tweet.parent.authorHandle}</strong><span>{tweet.parent.text}</span><Media tweet={{ photoURLs: tweet.parent.photoURLs ?? [], videoPosterURL: tweet.parent.videoPosterURL ?? null, videoURL: tweet.parent.videoURL ?? null }} /></section>}
    <div className="tweet-text">{richText(tweet.text ?? '')}</div>
    <Media tweet={tweet} />
    <QuotedPost tweet={tweet} />
    <div className="metrics">{([
      ['chat', tweet.replyCount, 'replies'], ['repost', tweet.retweetCount, 'reposts'],
      ['heart', tweet.likeCount, 'likes'], ['views', tweet.viewCount, 'views'],
    ] as const).map(([icon, count, label]) => <span className="metric" key={label} title={`${count.toLocaleString()} ${label}`}><Icon name={icon} /><span>{compactCount.format(count)}<span className="sr-only"> {label}</span></span></span>)}</div>
  </>;
  return <article className={`tweet ${detail ? 'detail' : ''}`}><div className="tweet-body">{body}<div className="tweet-actions">{!detail && <Link className="thread-link" to={`/tweet/${handle}/${tweet.id}`}><Icon name="chat" />Open conversation</Link>}<ShareButton url={tweet.statusURL} /></div></div></article>;
}

function Feed() {
  const feed = useLoad(api.feed);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try { await api.refresh(); } catch { /* Feed reload still reports connectivity errors. */ }
    setTimeout(() => { feed.reload(); setRefreshing(false); }, 1200);
  };
  return <Page title="Latest" eyebrow="Your timeline" description="A little less noise. A little more of what matters." action={<button className="tonal" onClick={refresh} disabled={refreshing}><Icon name="refresh" className={refreshing ? 'is-spinning' : ''} />{refreshing ? 'Refreshing...' : 'Refresh'}</button>}>
    <State loading={feed.loading} error={feed.error} empty={!feed.data?.tweets.length} />
    <section className="stream" aria-label="Latest posts">{feed.data?.tweets.map(tweet => <TweetCard tweet={tweet} key={tweet.id} />)}</section>
  </Page>;
}

function Timeline() {
  const { username = '' } = useParams();
  const timeline = useLoad(() => api.timeline(username), [username]);
  return <Page title={`@${username}`} eyebrow="Profile" description="Posts, replies, and the conversations in between."><State loading={timeline.loading} error={timeline.error} empty={!timeline.data?.tweets.length} /><section className="stream" aria-label={`Posts from @${username}`}>{timeline.data?.tweets.map(tweet => <TweetCard tweet={tweet} key={tweet.id} />)}</section></Page>;
}

function TweetDetail() {
  const { username = '', id = '' } = useParams();
  const detail = useLoad(() => api.tweet(username, id), [username, id]);
  return <Page title="Conversation" eyebrow="A closer look"><State loading={detail.loading} error={detail.error} />{detail.data?.tweet && <TweetCard tweet={detail.data.tweet} detail />}<h2 className="section-title"><Icon name="chat" />Replies</h2><section className="stream replies" aria-label="Replies">{detail.data?.replies.map(tweet => <TweetCard tweet={tweet} key={tweet.id} />)}</section></Page>;
}

function Accounts() {
  const accounts = useLoad(api.accounts);
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const add = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try { await api.addAccount(username); setUsername(''); accounts.reload(); } catch (error) { setError(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); }
  };
  const remove = async (account: Account) => {
    if (!confirm(`Stop following @${account.username}?`)) return;
    await api.removeAccount(account.username); accounts.reload();
  };
  const importCsv = async (file?: File) => {
    if (!file) return;
    setBusy(true); setError('');
    const names = (await file.text()).split(/[\n,]/).map(value => value.trim().replace(/^@/, '')).filter(value => /^[A-Za-z0-9_]{1,15}$/.test(value));
    for (const name of new Set(names)) await api.addAccount(name).catch(() => undefined);
    setBusy(false); accounts.reload();
  };
  return <Page title="Accounts" eyebrow="Make it yours" description="Good company makes a better timeline." action={<span className="count"><Icon name="accounts" />{accounts.data?.length ?? 0} followed</span>}>
    <form className="add-account" onSubmit={add}>
      <div className="section-heading"><span className="section-symbol"><Icon name="accounts" /></span><div><h2>Follow someone new</h2><p>Add a profile to bring their posts into your feed.</p></div></div>
      <div className="add-account-row"><div className="form-field"><label htmlFor="account-username">Add a profile</label><div className="input-prefix"><span className="at" aria-hidden="true">@</span><input id="account-username" value={username} onChange={event => setUsername(event.target.value)} placeholder="username" autoCapitalize="none" autoComplete="off" spellCheck={false} required /></div></div><button disabled={busy}><Icon name="add" />Add</button></div>
      <div className="import-row"><label className="file-button"><Icon name="upload" />Import CSV<input type="file" accept=".csv,text/csv" aria-label="Import accounts from CSV" onChange={event => void importCsv(event.target.files?.[0])} /></label><span className="field-hint">Already have a list? Bring it along.</span></div>
    </form>
    {error && <div className="inline-error">{error}</div>}<State loading={accounts.loading} error={accounts.error} empty={!accounts.data?.length} />
    <section className="account-list" aria-label="Followed accounts">{accounts.data?.map(account => <article className="account" key={account.username}><Link to={`/account/${account.username}`}><div className="avatar">{account.avatar_url ? <img src={account.avatar_url} alt="" /> : account.username[0].toUpperCase()}</div><div><strong>{account.display_name || account.username}</strong><span>@{account.username}</span>{account.fetch_error && <small>{account.fetch_error}</small>}</div></Link><button className="danger quiet" onClick={() => void remove(account)}><Icon name="remove" />Remove</button></article>)}</section>
  </Page>;
}

function Logs() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [level, setLevel] = useState('info');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const latestRef = useRef(0);

  const load = async (full: boolean, currentLevel: string) => {
    try {
      const response = await api.logs(full ? 0 : latestRef.current, 500, currentLevel);
      // A smaller latest than our watermark means the server restarted and
      // reset its ids — resync from scratch.
      if (full || response.latest < latestRef.current) setEntries(response.entries);
      else setEntries(previous => [...previous, ...response.entries].slice(-1000));
      latestRef.current = Math.max(latestRef.current, response.latest);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    latestRef.current = 0;
    void load(true, level);
    const timer = setInterval(() => void load(false, level), 5000);
    return () => clearInterval(timer);
  }, [level]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async () => {
    const text = entries.map(entry => `[${entry.ts}] [${entry.scope}] [${entry.level}] ${entry.message}`).join('\n');
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return <Page title="Server Logs" eyebrow="Behind the scenes" description="A clear view of what your server is doing." action={<span className="log-actions">
    <select value={level} onChange={event => setLevel(event.target.value)} aria-label="Minimum level">
      {['debug', 'info', 'warn', 'error'].map(option => <option key={option} value={option}>{option}</option>)}
    </select>
    <button className="tonal" onClick={() => void copy()} disabled={!entries.length}><Icon name={copied ? 'check' : 'copy'} />{copied ? 'Copied' : 'Copy'}</button>
  </span>}>
    <State loading={loading && !entries.length} error={entries.length ? '' : error} empty={!entries.length && !error} />
    <section className="log-stream">{[...entries].reverse().map(entry => <div className={`log-entry level-${entry.level}`} key={entry.id}>
      <span className="log-meta"><time dateTime={entry.ts}>{formatTime(entry.ts)}</time><strong className="log-badge">{entry.level.toUpperCase()}</strong><span className="log-scope">{entry.scope}</span></span>
      <span className="log-message">{entry.message}</span>
    </div>)}</section>
  </Page>;
}

function Settings() {
  const [server, setServer] = useState(localStorage.getItem('nitter.server') ?? '');
  const [key, setKey] = useState(localStorage.getItem('nitter.apiKey') ?? '');
  const [theme, setTheme] = useState<Theme>(savedTheme);
  const [message, setMessage] = useState('');
  const [feedback, setFeedback] = useState<'info' | 'success' | 'error'>('info');
  const save = (event: FormEvent) => {
    event.preventDefault();
    localStorage.setItem('nitter.server', server.trim().replace(/\/$/, ''));
    localStorage.setItem('nitter.apiKey', key.trim());
    localStorage.setItem('nitter.theme', theme);
    applyTheme(theme);
    setMessage('Settings saved');
    setFeedback('success');
  };
  const test = async () => {
    setMessage('Testing...');
    setFeedback('info');
    try { await api.health(); setMessage('Server is reachable'); setFeedback('success'); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); setFeedback('error'); }
  };
  return <Page title="Settings" eyebrow="Your space" description="A reader that feels right for you."><form className="settings" onSubmit={save}>
    <section className="settings-section" aria-labelledby="connection-heading">
      <div className="section-heading"><span className="section-symbol"><Icon name="server" /></span><div><h2 id="connection-heading">Connection</h2><p>Connect to your own corner of the web.</p></div></div>
      <div className="form-field"><label htmlFor="server-url">Server URL</label><input id="server-url" type="url" value={server} onChange={event => setServer(event.target.value)} placeholder="Same origin" aria-describedby="server-hint" /><p className="field-hint" id="server-hint">Leave blank when the web app is hosted by your Nitter server.</p></div>
      <div className="form-field"><label htmlFor="api-key">API key</label><input id="api-key" type="password" value={key} onChange={event => setKey(event.target.value)} autoComplete="off" placeholder="Enter your API key" aria-describedby="key-hint" /><p className="field-hint" id="key-hint">Your key stays in this browser.</p></div>
    </section>
    <section className="settings-section" aria-labelledby="appearance-heading">
      <div className="section-heading"><span className="section-symbol"><Icon name="palette" /></span><div><h2 id="appearance-heading">Look & feel</h2><p>Find your comfortable light.</p></div></div>
      <fieldset className="theme-picker"><legend>Appearance</legend><div className="theme-options">{([
        ['system', 'system', 'System'], ['light', 'sun', 'Light'], ['dark', 'moon', 'Dark'],
      ] as const).map(([value, icon, label]) => <label className="theme-option" key={value}><input type="radio" name="appearance" value={value} checked={theme === value} onChange={() => setTheme(value)} /><Icon name={icon} /><span>{label}</span></label>)}</div></fieldset>
    </section>
    <div className="button-row"><button type="submit"><Icon name="check" />Save</button><button type="button" className="secondary" onClick={() => void test()}><Icon name="refresh" />Test connection</button></div>
    {message && <output className="feedback" data-tone={feedback} role={feedback === 'error' ? 'alert' : 'status'}><Icon name={feedback === 'success' ? 'check' : feedback === 'error' ? 'error' : 'refresh'} className={feedback === 'info' ? 'is-spinning' : ''} />{message}</output>}
  </form></Page>;
}

const destinations: Array<{ to: string; label: string; icon: IconName }> = [
  { to: '/', label: 'Feed', icon: 'feed' },
  { to: '/accounts', label: 'Accounts', icon: 'accounts' },
  { to: '/logs', label: 'Logs', icon: 'logs' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

function Navigation({ mobile = false }: { mobile?: boolean }) {
  const { pathname } = useLocation();
  return <nav className={mobile ? 'mobile-nav' : 'primary-nav'} aria-label={mobile ? 'Mobile navigation' : 'Primary navigation'}>
    {destinations.map(({ to, label, icon }) => {
      const active = to === '/' ? pathname === '/' || pathname.startsWith('/tweet/')
        : to === '/accounts' ? pathname === '/accounts' || pathname.startsWith('/account/')
          : pathname === to;
      return <Link className={`nav-link${active ? ' active' : ''}`} to={to} key={to} aria-current={active ? 'page' : undefined}><span className="nav-icon"><Icon name={icon} /></span><span className="nav-label">{label}</span></Link>;
    })}
  </nav>;
}

function App() {
  useEffect(() => {
    const sync = () => applyTheme(savedTheme());
    sync();
    const preference = window.matchMedia?.('(prefers-color-scheme: dark)');
    preference?.addEventListener('change', sync);
    return () => preference?.removeEventListener('change', sync);
  }, []);
  return <>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <div className="app-shell"><aside className="navigation-drawer">
      <Link to="/" className="brand" aria-label="Nitter home"><span className="brand-mark" aria-hidden="true">N</span><span className="brand-copy"><strong>Nitter</strong><span>A quieter kind of social.</span></span></Link>
      <Navigation />
      <div className="aside-note"><span className="aside-symbol"><Icon name="inbox" /></span><strong>More signal.<br />Less noise.</strong><p>Your people. Your pace.<br />A little room to breathe.</p></div>
    </aside><div className="content"><Routes><Route path="/" element={<Feed />} /><Route path="/accounts" element={<Accounts />} /><Route path="/logs" element={<Logs />} /><Route path="/settings" element={<Settings />} /><Route path="/account/:username" element={<Timeline />} /><Route path="/tweet/:username/:id" element={<TweetDetail />} /><Route path="*" element={<Page title="Not found"><div className="state"><Icon name="inbox" />This page does not exist.</div></Page>} /></Routes></div><Navigation mobile /></div>
  </>;
}

export default App;
