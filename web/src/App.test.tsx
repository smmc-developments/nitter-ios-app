import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from './App';
import type { Tweet } from './api';

const tweet: Tweet = {
  id: '1234567890',
  authorName: 'NASA',
  authorHandle: 'nasa',
  avatarURL: null,
  date: '2026-09-29T12:00:00Z',
  text: 'Hello from space',
  statusURL: 'https://nitter.example/nitter/nasa/status/1234567890',
  replyCount: 1,
  retweetCount: 2,
  likeCount: 3,
  viewCount: 4,
  photoURLs: [],
  videoPosterURL: null,
  videoURL: null,
  retweetedBy: null,
  isPinned: false,
  quotedText: null,
  quotedHandle: null,
  parent: null,
};

function mockTweets(post = tweet, replies: Tweet[] = []) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ tweets: [post], tweet: post, replies }),
  }));
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ tweets: [] }) }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('renders the feed shell', async () => {
  render(<MemoryRouter><App /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Latest' })).toBeInTheDocument();
  expect(await screen.findByText('Nothing here yet')).toBeInTheDocument();
});

test('renders settings fields', () => {
  render(<MemoryRouter initialEntries={['/settings']}><App /></MemoryRouter>);
  expect(screen.getByLabelText('Server URL')).toBeInTheDocument();
  expect(screen.getByLabelText('API key')).toBeInTheDocument();
});

test('renders server logs', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({
      entries: [{ id: 1, ts: '2026-09-10T18:04:33.421Z', level: 'warn', scope: 'routes', message: 'Auth failed for GET /api/feed' }],
      latest: 1,
    }),
  }));
  render(<MemoryRouter initialEntries={['/logs']}><App /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Server Logs' })).toBeInTheDocument();
  expect(await screen.findByText('Auth failed for GET /api/feed')).toBeInTheDocument();
  expect(screen.getByText('WARN')).toBeInTheDocument();
  expect(screen.getByText(/routes/)).toBeInTheDocument();
});

test.each(['/', '/account/nasa', '/tweet/nasa/1234567890'])('shares the Nitter post link on %s', async path => {
  mockTweets();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  // The companion server's origin must not be used in the shared link.
  localStorage.setItem('nitter.server', 'https://reader.example');
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);

  fireEvent.click(await screen.findByRole('button', { name: 'Share' }));

  expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(tweet.statusURL);
  expect(screen.getByRole('heading', { name: path.startsWith('/tweet') ? 'Conversation' : path.startsWith('/account') ? '@nasa' : 'Latest' })).toBeInTheDocument();
});

test('shares the reply rather than the main conversation post', async () => {
  const reply = { ...tweet, id: '1234567891', text: 'A reply', statusURL: 'https://nitter.example/nitter/nasa/status/1234567891' };
  mockTweets(tweet, [reply]);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<MemoryRouter initialEntries={['/tweet/nasa/1234567890']}><App /></MemoryRouter>);
  const replyCard = (await screen.findByText('A reply')).closest('article')!;

  fireEvent.click(within(replyCard).getByRole('button', { name: 'Share' }));

  expect(await within(replyCard).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(reply.statusURL);
});

test('only confirms copying after the clipboard write completes', async () => {
  mockTweets();
  let completeCopy!: () => void;
  const writeText = vi.fn().mockImplementation(() => new Promise<void>(resolve => { completeCopy = resolve; }));
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<MemoryRouter><App /></MemoryRouter>);

  fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
  expect(screen.getByRole('button', { name: 'Copying...' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
  await act(async () => completeCopy());
  expect(screen.getByRole('button', { name: 'Copied' })).toBeEnabled();
});

test('resets the copied confirmation', async () => {
  mockTweets();
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  render(<MemoryRouter><App /></MemoryRouter>);
  const share = await screen.findByRole('button', { name: 'Share' });
  vi.useFakeTimers();

  await act(async () => fireEvent.click(share));
  expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1500));
  expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
});

test('shows an error and a link when copying fails', async () => {
  mockTweets();
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Permission denied')) } });
  render(<MemoryRouter><App /></MemoryRouter>);

  fireEvent.click(await screen.findByRole('button', { name: 'Share' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to copy the link');
  expect(screen.getByRole('link', { name: 'Open the Nitter post' })).toHaveAttribute('href', tweet.statusURL);
  expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Share' })).toBeEnabled());
});

test('disables sharing when a post has no link', async () => {
  mockTweets({ ...tweet, statusURL: null });
  render(<MemoryRouter><App /></MemoryRouter>);
  expect(await screen.findByRole('button', { name: 'Share' })).toBeDisabled();
});

const original = {
  id: '987654321',
  authorName: 'European Space Agency',
  authorHandle: 'ESA',
  avatarURL: 'https://reader.example/api/proxy?avatar',
  date: '2026-09-29T11:00:00Z',
  text: 'The original launch announcement\nhttps://example.com/launch',
  statusURL: 'https://xnotme.com/ESA/status/987654321',
  photoURLs: ['https://reader.example/api/proxy?original-photo'],
  videoPosterURL: null,
  videoURL: null,
};

test.each(['/', '/account/nasa', '/tweet/nasa/1234567890'])('reply previews show the original picture and open its lightbox on %s', async path => {
  mockTweets({ ...tweet, parent: original });
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
  const parent = await screen.findByRole('region', { name: 'Replying to' });
  const picture = within(parent).getByRole('img', { name: 'Post attachment 1' });
  expect(picture).toHaveAttribute('src', original.photoURLs[0]);
  fireEvent.click(picture.closest('button')!);
  expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Post attachment 1 of 1' })).toHaveAttribute('src', original.photoURLs[0]);
});

test('reply previews play original videos and remain compatible with older text-only parent responses', async () => {
  mockTweets({ ...tweet, parent: { ...original, photoURLs: [], videoURL: 'https://reader.example/parent.mp4', videoPosterURL: 'https://reader.example/parent-poster.jpg' } });
  const view = render(<MemoryRouter><App /></MemoryRouter>);
  const parent = await screen.findByRole('region', { name: 'Replying to' });
  expect(parent.querySelector('video')).toHaveAttribute('src', 'https://reader.example/parent.mp4');
  expect(parent.querySelector('video')).toHaveAttribute('controls');
  view.unmount();
  const { photoURLs, videoPosterURL, videoURL, ...legacy } = original;
  mockTweets({ ...tweet, parent: legacy });
  render(<MemoryRouter><App /></MemoryRouter>);
  expect(await screen.findByRole('region', { name: 'Replying to' })).toHaveTextContent(original.text.replace(/\s+/g, ' '));
  expect(screen.queryByRole('img', { name: 'Post attachment 1' })).not.toBeInTheDocument();
});

test.each(['/', '/account/nasa', '/tweet/nasa/1234567890'])('shows the complete original beneath a quote-post on %s', async path => {
  mockTweets({ ...tweet, text: 'My comment on the launch', quotedText: original.text, quotedHandle: 'ESA', quotedTweet: original });
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
  const quote = await screen.findByRole('region', { name: 'Original post' });
  expect(screen.getByText('My comment on the launch')).toBeInTheDocument();
  expect(within(quote).getByText('European Space Agency')).toBeInTheDocument();
  expect(within(quote).getByText('@ESA')).toBeInTheDocument();
  expect(within(quote).getByRole('link', { name: 'https://example.com/launch' })).toHaveAttribute('href', 'https://example.com/launch');
  expect(within(quote).getByRole('link', { name: 'Open original post' })).toHaveAttribute('href', '/tweet/ESA/987654321');
  expect(within(quote).getByRole('img', { name: 'Post attachment 1' })).toHaveAttribute('src', original.photoURLs[0]);
  expect(screen.getAllByRole('button', { name: 'Share' })).toHaveLength(1);
  fireEvent.click(within(quote).getByRole('img', { name: 'Post attachment 1' }).closest('button')!);
  expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Post attachment 1 of 1' })).toHaveAttribute('src', original.photoURLs[0]);
});

test('a media-only quoted video uses the original video and poster rather than the comment media', async () => {
  mockTweets({
    ...tweet,
    photoURLs: ['https://reader.example/comment.jpg'],
    quotedTweet: { ...original, text: '', photoURLs: [], videoURL: 'https://reader.example/original.mp4', videoPosterURL: 'https://reader.example/original-poster.jpg' },
  });
  render(<MemoryRouter><App /></MemoryRouter>);
  const quote = await screen.findByRole('region', { name: 'Original post' });
  const video = quote.querySelector('video')!;
  expect(video).toHaveAttribute('src', 'https://reader.example/original.mp4');
  expect(video).toHaveAttribute('poster', 'https://reader.example/original-poster.jpg');
  expect(video).toHaveAttribute('controls');
  expect(screen.getByRole('img', { name: 'Post attachment 1' })).toHaveAttribute('src', 'https://reader.example/comment.jpg');
});

test('older cached quotes keep their text and links without showing a missing handle', async () => {
  mockTweets({ ...tweet, quotedText: 'Original text\nhttps://example.com/original', quotedHandle: null });
  render(<MemoryRouter><App /></MemoryRouter>);
  const quote = await screen.findByRole('region', { name: 'Original post' });
  expect(quote).toHaveTextContent('Original text');
  expect(quote).not.toHaveTextContent('@null');
  expect(quote).not.toHaveTextContent('@undefined');
  expect(within(quote).getByRole('link', { name: 'https://example.com/original' })).toHaveAttribute('href', 'https://example.com/original');
});

test('regular retweets still show the original post and the reposting label without a quote wrapper', async () => {
  mockTweets({ ...tweet, authorName: 'Original author', authorHandle: 'original', retweetedBy: 'NASA' });
  render(<MemoryRouter><App /></MemoryRouter>);
  expect(await screen.findByText('Reposted by NASA')).toBeInTheDocument();
  expect(screen.getByText('Original author')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Original post' })).not.toBeInTheDocument();
});

test.each([
  ['/account/nasa', 'Accounts'],
  ['/tweet/nasa/1234567890', 'Feed'],
  ['/settings', 'Settings'],
])('keeps both navigation layouts in sync on %s', async (path, destination) => {
  mockTweets();
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
  for (const name of ['Primary navigation', 'Mobile navigation']) {
    const navigation = screen.getByRole('navigation', { name });
    expect(within(navigation).getByRole('link', { name: destination })).toHaveAttribute('aria-current', 'page');
    expect(navigation.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(navigation.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  }
  expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main-content');
  expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
});

test('segmented appearance settings save the theme without changing connection settings behavior', () => {
  render(<MemoryRouter initialEntries={['/settings']}><App /></MemoryRouter>);
  expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();
  fireEvent.change(screen.getByLabelText('Server URL'), { target: { value: 'https://reader.example/' } });
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: '  test-key  ' } });
  fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(localStorage.getItem('nitter.theme')).toBe('dark');
  expect(localStorage.getItem('nitter.server')).toBe('https://reader.example');
  expect(localStorage.getItem('nitter.apiKey')).toBe('test-key');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(screen.getByRole('status')).toHaveTextContent('Settings saved');
});

test('system appearance follows the device while an explicit light theme remains light', () => {
  const handlers: Array<() => void> = [];
  const preference = { matches: false, addEventListener: vi.fn((_event, handler) => handlers.push(handler)), removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', vi.fn(() => preference));
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  document.head.append(meta);
  try {
    render(<MemoryRouter initialEntries={['/settings']}><App /></MemoryRouter>);
    preference.matches = true;
    act(() => handlers.forEach(handler => handler()));
    expect(document.documentElement.dataset.theme).toBe('system');
    expect(meta.content).toBe('#10151d');
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    act(() => handlers.forEach(handler => handler()));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(meta.content).toBe('#f8fafc');
  } finally { meta.remove(); }
});

test('photo previews contain keyboard focus and restore it on close', async () => {
  mockTweets({ ...tweet, photoURLs: ['https://reader.example/one.jpg', 'https://reader.example/two.jpg'] });
  render(<MemoryRouter><App /></MemoryRouter>);
  const thumbnail = (await screen.findByRole('img', { name: 'Post attachment 1' })).closest('button')!;
  thumbnail.focus();
  fireEvent.click(thumbnail);
  const close = screen.getByRole('button', { name: 'Close preview' });
  expect(close).toHaveFocus();
  fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
  expect(screen.getByRole('button', { name: 'Next image' })).toHaveFocus();
  fireEvent.keyDown(window, { key: 'Tab' });
  expect(close).toHaveFocus();
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(screen.getByRole('img', { name: 'Post attachment 2 of 2' })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Image preview' })).not.toBeInTheDocument();
  expect(thumbnail).toHaveFocus();
});

test('account controls remain labelled and add/remove only after their normal actions', async () => {
  let accounts = [{ username: 'nasa', display_name: 'NASA', avatar_url: null, fetch_error: null }];
  const fetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
    if (options?.method === 'POST') accounts = [...accounts, { username: 'esa', display_name: 'ESA', avatar_url: null, fetch_error: null }];
    if (options?.method === 'DELETE') accounts = accounts.filter(account => account.username !== 'esa');
    return Promise.resolve({ ok: true, json: () => Promise.resolve(accounts) });
  });
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<MemoryRouter initialEntries={['/accounts']}><App /></MemoryRouter>);
  expect(await screen.findByText('NASA')).toBeInTheDocument();
  expect(screen.getByLabelText('Import accounts from CSV')).toHaveAttribute('type', 'file');
  fireEvent.change(screen.getByLabelText('Add a profile'), { target: { value: 'esa' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  const profile = (await screen.findByText('ESA')).closest('article')!;
  expect(fetch).toHaveBeenCalledWith('/api/accounts', expect.objectContaining({ method: 'POST', body: JSON.stringify({ username: 'esa' }) }));
  fireEvent.click(within(profile).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(screen.queryByText('ESA')).not.toBeInTheDocument());
  expect(fetch).toHaveBeenCalledWith('/api/accounts/esa', expect.objectContaining({ method: 'DELETE' }));
});

test('connection errors use error feedback rather than a success confirmation', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({ error: 'Server is unavailable' }) }));
  render(<MemoryRouter initialEntries={['/settings']}><App /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Server is unavailable');
  expect(screen.getByRole('alert')).toHaveAttribute('data-tone', 'error');
});
