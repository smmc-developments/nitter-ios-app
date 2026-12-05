# Nitter Apps

Native iOS and responsive web clients for reading Twitter/X timelines through Nitter, with a companion Node.js server that handles anti-bot bypass, feed aggregation, and media proxying.

## How It Works

Twitter/X content is accessed through a public Nitter instance, defaulting to nitter.click. The companion server launches a real system Chrome browser via Chrome DevTools Protocol and uses Playwright for challenge-aware timeline and media requests.

The server fetches timelines, stores tweets in SQLite, and serves a REST API plus the production web app. Both clients use the same accounts, feed, and signed media URLs.

## Project Structure

```
ios/          Xcode project (iOS 17+, SwiftUI, Swift 6)
server/       Node.js server (TypeScript, Express, Playwright, Chromium)
web/          Responsive web app (React, TypeScript, Vite)
```

## iOS App

- **Feed** — Merged, deduplicated timeline from all watched accounts with pull-to-refresh
- **Accounts** — Add/remove Twitter handles, CSV import, automatic background fetching
- **Settings** — Server URL, API key, System/Light/Dark appearance toggle
- **Tweet Detail** — Full tweet view with replies, parent context, and in-app navigation
- **Media** — Photo grid (single full-width, multi two-column), video playback via native AVPlayer
- **Links** — Clickable URLs detected and rendered inline in tweet text

### Build

Requires Xcode 16+ and macOS. Uses [XcodeGen](https://github.com/yonaskolb/XcodeGen) — regenerate the Xcode project from `ios/project.yml` after any file changes.

```bash
cd ios
xcodegen generate
open Nitter.xcodeproj
```

## Web App

The web app uses Material 3 color roles, neutral slate surfaces, restrained blue accents, rounded cards, and self-hosted Roboto typography. Navigation adapts from a desktop drawer to a tablet rail and a mobile bottom bar. Light, dark, and system appearance settings, keyboard focus states, reduced-motion support, and touch-friendly controls are included.

The Docker image serves the web app at the server root. Set `WEB_USERNAME` and `WEB_PASSWORD` to protect it with the browser's HTTP Basic login prompt. These credentials protect only the web pages and assets; `/api` continues to use `API_KEY`, which must be entered under **Settings** on first use and is stored only in that browser.

Both web credential variables must be set together or both left empty. For local frontend development, start the server on port 3000 and run:

```bash
cd web
npm ci
npm run dev
```

Vite proxies `/api` and `/health` to the local server. Run `npm run build` and `npm test` to validate production changes.

Each post has a **Share** button that copies its public Nitter link using the server's configured `NITTER_BASE_URL`, including for cached posts from a previous instance.

Quote-posts show the original author's name, avatar, date, text, and attached photos/video in a separate card beneath the comment, with an **Open original post** link. Both direct attachments and the `quote-media-container` wrapper used by current Nitter instances are supported. The server stores this preview from the timeline HTML, so it does not add extra upstream page requests for every quote. Older cached quotes keep their text preview until their timelines are refreshed; no data reset is needed. Original-post media uses the same restricted, signed proxy as other post media.

Replying-to previews also include the original post's photos and video. Older text-only parent previews are repaired through the normal bounded parent-enrichment budget, without repeatedly fetching parents that genuinely have no media or deleting cached context when a retry fails.

### Automatic Nitter Instances

To avoid manually switching instances, add this to `server/.env` and recreate the server container:

```dotenv
NITTER_AUTO_INSTANCE=true
```

The server discovers Nitter instances advertised by [xnotme.com](https://xnotme.com/) (formerly xxcancel.com), refreshes the list every 15 minutes, and tries up to three candidate instances per request. Timeline redirects have their own bounded hop limit and must stay on the requested route at a configured or discovered instance. Failed instances cool down for five minutes. `NITTER_BASE_URL` remains a fallback if discovery is unavailable; setting it to `https://xnotme.com` or the legacy `https://xxcancel.com` also enables automatic mode, with `https://nitter.click` as the fallback.

In automatic mode, Share copies stable `https://xnotme.com/username/status/id` links. Timelines, images, and videos are fetched from the actual Nitter instances, with separate browser sessions and a restricted media allowlist. Availability still depends on xnotme and the public instances; anti-bot challenges and rate limits can prevent access. Pagination cursors may not work across different instances.

Browser challenges are checked against page content, including checks with empty titles; a session is not considered ready until actual Nitter content appears. Media failures have separate cooldowns and do not disable a working timeline instance. Real HTTP 429 limits, explicit access blocks, and redirects to unrecognized sites still fail rather than being hidden or followed unsafely.

Browser session bootstrap has a 95-second absolute deadline, including page creation, navigation, challenge polling, and cleanup. An expired bootstrap closes its page and releases the shared session wait so automatic failover can continue; page cleanup is bounded to five seconds. Stuck page creation/cleanup, an unexpected Chrome exit, or a lost DevTools connection triggers a server restart rather than repeatedly reusing a broken browser. If a refresh makes no request progress for 15 minutes, a watchdog also cancels its workers and exits the server with an error so Docker's `restart: unless-stopped` policy starts a clean process. Late results from an abandoned cycle cannot write tweets or account state. `/health` includes refresh progress and returns HTTP 503 for a stalled refresh or broken browser. Non-Docker deployments should use a process supervisor with restart-on-failure enabled.

Discovery permits bounded redirects only between the known dispatcher domains on its fixed discovery path. If discovery fails, the server retains its current instance pool and logs the underlying network error when available (for example, DNS, TLS, or connection timeout), without exposing authentication headers.

Startup logs identify **direct** or **automatic** instance mode. Timeline timeouts trigger failover only in automatic mode; direct-mode errors explain that failover is disabled, while exhausted automatic requests list the attempted instances. Playwright request dumps and authentication headers are excluded from logs and client error messages.

HTTP 418 is treated as an instance block and triggers failover in automatic mode. Instance outages retry on the normal fetch interval instead of putting individual accounts on daily failure backoff, including accounts with saved HTTP 418 errors from older versions. After upgrading, use **Fetch** in the app to retry immediately; no account or database reset is needed.

To confirm the setting in a deployed container, run this from `server/`:

```bash
docker compose -f docker-compose.release.yml exec nitter printenv NITTER_AUTO_INSTANCE
```

If it prints `false`, set `NITTER_AUTO_INSTANCE=true` in `server/.env` and run `docker compose -f docker-compose.release.yml up -d --force-recreate` from `server/`. Editing `.env` or restarting the same container alone does not update its environment.

## Server

### Production Deployment (Docker Compose)

The release Compose file pulls the published image from GitHub Container Registry instead of building it locally. Docker Compose reads deployment settings from `server/.env`.

```bash
cd server
cp .env.example .env
openssl rand -hex 32
openssl rand -hex 32
```

Put the two generated values in `.env` as `API_KEY` and `PROXY_SECRET`. They must be different and remain stable across upgrades. Also set `WEB_USERNAME` and a strong `WEB_PASSWORD` for browser access. Enter `API_KEY` in the iOS app's Settings tab and web app Settings page. Do not commit `.env`.

Set `NITTER_VERSION` to a released version such as `1.0.1` for reproducible deployments, or leave it as `latest` to track the newest release. If the GHCR package is private, authenticate using a GitHub personal access token with `read:packages`:

```bash
echo "$GHCR_TOKEN" | docker login ghcr.io --username YOUR_GITHUB_USERNAME --password-stdin
```

Pull and start the service:

```bash
docker compose -f docker-compose.release.yml pull
docker compose -f docker-compose.release.yml up -d
docker compose -f docker-compose.release.yml logs -f
```

The server is available at `http://localhost:3000` by default. Set `HOST_PORT` in `.env` to expose a different host port. For internet-facing deployments, place it behind an HTTPS reverse proxy and do not expose port 3000 directly.

For Caddy, a basic site block is sufficient. Caddy supplies the forwarded host and HTTPS protocol that the server uses to generate signed media URLs:

```caddyfile
nitter.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

#### Persistent Data

The release Compose file uses the explicitly named Docker volume `nitter-ios-app-data`, mounted at `/app/data`. Container recreation and image upgrades preserve:

- `nitter.db` — accounts, tweets, cursors, and timeline membership
- `images/` — cached image data
- `proxy-secret` — fallback media signing secret

On the first start after upgrading from an older release, the server automatically renames the legacy `xcancel.db` database and its SQLite sidecar files to `nitter.db` before opening it.

The renamed iOS target intentionally retains its original bundle identifier so installing Nitter upgrades the existing app and preserves its settings and local data.

Inspect the volume with:

```bash
docker volume inspect nitter-ios-app-data
```

Back it up before upgrades:

```bash
docker run --rm \
  -v nitter-ios-app-data:/data:ro \
  -v "$PWD":/backup \
  alpine tar czf /backup/nitter-ios-app-data.tar.gz -C /data .
```

#### Upgrades

Update `NITTER_VERSION` in `.env`, then recreate the service using the new image:

```bash
docker compose -f docker-compose.release.yml pull
docker compose -f docker-compose.release.yml up -d --remove-orphans
docker image prune -f
```

To stop the service without deleting persistent data:

```bash
docker compose -f docker-compose.release.yml down
```

Do not pass `--volumes` to `docker compose down` unless you intend to delete the database and media cache.

### Local Docker Build

Use the development Compose file to build the server from the current checkout:

```bash
cd server
cp .env.example .env
docker compose up --build -d --remove-orphans
```

### Local Development (macOS)

Requires Node.js 20+ and Chromium installed (via `npx playwright install chromium`).

```bash
cd server
npm install
cp .env.example .env
# Edit .env and set API_KEY

npm run dev
```

### API Key

The server uses bearer token authentication. Set `API_KEY` in `.env` and enter the same value in the iOS app's Settings tab. The one exception is the media proxy (`/api/proxy`), which uses signed HMAC URLs instead.

Set `ALLOW_INSECURE_NO_AUTH=true` only for isolated local testing.

### Configuration

| Variable | Default | Description |
|---|---|---|
| `API_KEY` | *(required)* | Bearer token for API authentication |
| `PROXY_SECRET` | *(required by release Compose)* | Stable HMAC signing key for media URLs |
| `ALLOW_INSECURE_NO_AUTH` | `false` | Disable auth for local testing |
| `NITTER_BASE_URL` | `https://nitter.click` | Nitter instance used for timelines and media |
| `NITTER_AUTO_INSTANCE` | `false` | Discover instances through xnotme and switch on failures; use `NITTER_BASE_URL` as fallback |
| `FETCH_MINUTES` | `15` | Minutes between automatic fetch cycles |
| `LOG_LEVEL` | `info` | Server output: `debug`, `info`, `warn`, `error`, or `silent` |
| `LOG_BUFFER_SIZE` | `1000` | Recent log entries kept for `/api/logs` (Settings → Server Logs in the app) |
| `MAX_ACCOUNTS_PER_CYCLE` | `40` | Max accounts fetched per automatic cycle |
| `FETCH_CONCURRENCY` | `2` | Simultaneous fetch requests |
| `FETCH_START_INTERVAL_MS` | `1000` | Delay between starting each fetch |
| `MAX_PAGES_PER_ACCOUNT` | `5` | Pages to follow per account for backfill |
| `INCLUDE_REPLIES` | `true` | Include replies in timeline |
| `MAX_PARENT_ENRICHMENTS` | `20` | Parent context fetches per cycle |

The release Compose file also accepts `NITTER_VERSION` (`latest`) and `HOST_PORT` (`3000`) for image selection and host port mapping. Existing `XCANCEL_VERSION` values remain supported during migration, but new deployments should use `NITTER_VERSION`. `PORT`, `DATA_DIR`, `CHROME_PATH`, and `NODE_ENV` are configured inside the image and should not be overridden.

### API Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/feed` | Bearer | Merged feed from all accounts (limit up to 1000) |
| `GET` | `/api/accounts` | Bearer | List all watched accounts |
| `POST` | `/api/accounts` | Bearer | Add accounts (`{ handles: ["handle1", "handle2"] }`) |
| `DELETE` | `/api/accounts/:handle` | Bearer | Remove an account |
| `GET` | `/api/tweet/:username/:id` | Bearer | Tweet detail with replies |
| `POST` | `/api/fetch` | Bearer | Trigger an immediate fetch cycle |
| `GET` | `/api/status` | — | Server status |
| `GET` | `/api/proxy` | Signed URL | Proxy images and video |

### Data

Persistent data is stored in a Docker volume at `/app/data/`:
- `nitter.db` — SQLite database (tweets, accounts, timeline membership)
- `images/` — Cached media files (512 MB limit, 7-day expiry)
- `proxy-secret` — Auto-generated HMAC key (persists across restarts)

## How It Works (Details)

### Anti-Bot Bypass

Nitter instances apply different anti-bot controls. The server launches a real system Chrome with `--remote-debugging-port`, connects via Playwright's `connectOverCDP`, bootstraps the configured instance in the browser, and then uses the browser's HTTP context for timeline requests.

On macOS, Chrome runs with the native display. On Linux/Docker, `xvfb` provides a virtual display.

### Feed Scheduling

Accounts are prioritized by activity: new > active (24h) > warm (7d) > dormant (7d+). Repeated upstream failures back off from one hour to one day. Each account tracks its own cursor position for pagination, and tweets not observed for 30 days are pruned.

### Retweet Attribution

Nitter multi-user pages only show the retweeter's display name, not their handle. The server resolves this by fetching individual account pages and joining via a `tweet_timelines` table, enabling per-account retweet attribution.

### Media Proxy

The server proxies Nitter media through the browser context with signed HMAC URLs (stable for ~24 hours). The iOS app uses `CachedAsyncImage` with request coalescing for efficient loading.

Video content is proxied with HTTP range support for seeking, and played natively via AVPlayer.

Missing media returns HTTP 404/410 without marking its Nitter instance as unhealthy. Missing images are cached for five minutes to avoid repeated prefetch attempts. Expected client cancellations and missing-media prefetch messages are debug-only; genuine upstream failures remain visible in the logs.

## CI/CD

Pull requests into `main` run the GitHub Actions CI workflow:

- Type-check and test the Node.js server
- Build the server Docker image
- Generate the Xcode project, build the iOS app, and run its unit tests in a simulator
- Upload the iOS `.xcresult` bundle for troubleshooting

Pushes to `main` verify the server and then run [semantic-release](https://semantic-release.gitbook.io/). Releases follow Conventional Commits:

| Commit | Release |
|---|---|
| `fix: correct media URL parsing` | Patch (`1.0.1`) |
| `feat: add account groups` | Minor (`1.1.0`) |
| `feat!: replace the API format` | Major (`2.0.0`) |
| `docs:`, `test:`, `ci:`, `chore:` | No release |

Each release creates a Git tag and GitHub release, then publishes multi-architecture (`linux/amd64` and `linux/arm64`) images to GitHub Container Registry:

```bash
docker pull ghcr.io/smmc-developments/nitter-ios-app:latest
```

Images are tagged with the full version, minor version, major version, and `latest`, for example `1.2.3`, `1.2`, `1`, and `latest`.

If GitHub rejects semantic-release's Git-notes metadata after the version tag is pushed, the workflow recovers the GitHub release from that existing tag. Other release errors still fail the job. Rerunning a tagged release also retries Docker publication, and Docker always builds the exact release commit.

To recover a partial release or failed Docker publication after `main` has moved on, run the **Release** workflow manually on `main` with `recover_tag` set to the existing version tag (for example, `v1.9.1`). Recovery never deletes or moves tags, preserves existing published release notes, and only accepts the latest stable tag on `main` to prevent rolling back the `latest`, major, or minor image tags.

## License

Licensed under the [MIT License](LICENSE).
