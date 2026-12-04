const paths = {
  feed: 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 8h8M8 12h8M8 16h5',
  accounts: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M15 3.13a4 4 0 0 1 0 7.75M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  logs: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9l3 3-3 3M13 15h4',
  settings: 'm9 3-.7 2.3-2 .9-2.1-.6-1.5 2.6L4.3 10v2l-1.6 1.8 1.5 2.6 2.1-.6 2 .9L9 19h3l.7-2.3 2-.9 2.1.6 1.5-2.6-1.6-1.8v-2l1.6-1.8-1.5-2.6-2.1.6-2-.9L12 3H9ZM13.5 11a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  refresh: 'M20 7v5h-5M4 17v-5h5M6.1 7a7 7 0 0 1 11.5-1L20 9M4 15l2.4 3A7 7 0 0 0 17.9 17',
  add: 'M12 5v14M5 12h14',
  upload: 'M12 16V3M7 8l5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  chat: 'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z',
  repost: 'm16 3 4 4-4 4M4 11V9a2 2 0 0 1 2-2h14M8 21l-4-4 4-4M20 13v2a2 2 0 0 1-2 2H4',
  heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z',
  views: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  share: 'M12 16V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6',
  check: 'm5 12 4 4L19 6',
  error: 'M12 8v5M12 17h.01M10.3 3.9 1.8 18.6A1.6 1.6 0 0 0 3.2 21h17.6a1.6 1.6 0 0 0 1.4-2.4L13.7 3.9a2 2 0 0 0-3.4 0Z',
  inbox: 'M4 4h16l2 11v5H2v-5L4 4ZM2 15h6l2 3h4l2-3h6',
  pin: 'm9 3-1 6-3 3v2h14v-2l-3-3-1-6H9ZM12 14v7',
  quote: 'M4 5h6v7H6c0 3 1 4 3 5l-2 2c-3-2-4-4-4-8V6a1 1 0 0 1 1-1ZM16 5h6v7h-4c0 3 1 4 3 5l-2 2c-3-2-4-4-4-8V6a1 1 0 0 1 1-1Z',
  copy: 'M9 9h12v12H9V9ZM5 15H3V3h12v2',
  server: 'M4 3h16v7H4V3ZM4 14h16v7H4v-7ZM7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6',
  key: 'm15 7 5-4 1 1-4 5M17 5l2 2M14.5 9.5a6 6 0 1 1-8.5 0 6 6 0 0 1 8.5 0Z',
  palette: 'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.6-3.2 1.5 1.5 0 0 1 1.2-2.4H18a3 3 0 0 0 3-3A9.4 9.4 0 0 0 12 3ZM7 10h.01M10 6.5h.01M15 6.5h.01M18 10h.01',
  system: 'M3 4h18v13H3V4ZM8 21h8M12 17v4',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z',
  close: 'm6 6 12 12M6 18 18 6',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  remove: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM17 8h5',
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return <svg className={`icon ${className}`} viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}
