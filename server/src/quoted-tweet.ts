export interface QuotedTweetSnapshot {
  id: string;
  statusUrl: string;
  authorName: string;
  authorHandle: string;
  avatarUrl: string | null;
  date: string | null;
  text: string;
  photoUrls: string[];
  videoPosterUrl: string | null;
  videoUrl: string | null;
}

// Old rows have no snapshot. Malformed cached metadata must not break a feed.
export function readQuotedTweet(value: string | null | undefined): QuotedTweetSnapshot | null {
  if (!value) return null;
  try {
    const quote = JSON.parse(value);
    if (!quote || typeof quote !== 'object'
      || typeof quote.id !== 'string' || !/^\d{1,20}$/.test(quote.id)
      || typeof quote.authorHandle !== 'string' || !/^[A-Za-z0-9_]{1,15}$/.test(quote.authorHandle)
      || typeof quote.statusUrl !== 'string') return null;
    const optionalString = (value: unknown) => typeof value === 'string' && value ? value : null;
    return {
      id: quote.id,
      statusUrl: quote.statusUrl,
      authorName: optionalString(quote.authorName) ?? quote.authorHandle,
      authorHandle: quote.authorHandle,
      avatarUrl: optionalString(quote.avatarUrl),
      date: optionalString(quote.date),
      text: typeof quote.text === 'string' ? quote.text : '',
      photoUrls: Array.isArray(quote.photoUrls) ? quote.photoUrls.filter((url: unknown) => typeof url === 'string') : [],
      videoPosterUrl: optionalString(quote.videoPosterUrl),
      videoUrl: optionalString(quote.videoUrl),
    };
  } catch {
    return null;
  }
}
