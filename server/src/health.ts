import type { RequestHandler } from 'express';

interface RefreshStatus {
  running: boolean;
  stalled: boolean;
  lastProgressAt: string | null;
}

export function createHealthHandler(
  fetcher: { readonly isReady: boolean },
  scheduler: { readonly status: RefreshStatus },
): RequestHandler {
  return (_req, res) => {
    const refresh = scheduler.status;
    const ok = fetcher.isReady && !refresh.stalled;
    res.status(ok ? 200 : 503).json({ ok, refresh });
  };
}
