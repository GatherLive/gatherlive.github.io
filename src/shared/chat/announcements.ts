// A countdown is one deadline, persisted with the announcement. No per-second writes.
export function announcementCountdown(body: string, now: number, extendedUntil?: number) {
  const tokens = [...body.matchAll(/\{([^{}]*)\}/gu)].filter(match => /^[\s+\-\d.]*[dhm]?\s*$/iu.test(match[1]));
  if (!tokens.length) return null;
  const value = tokens[0][1].trim().match(/^([1-9]\d{0,4})([dhm]?)$/i);
  const unit = value?.[2].toLowerCase();
  const minutes = Number(value?.[1]) * (unit === 'd' ? 1440 : unit === 'h' ? 60 : 1);
  const extended = Number.isFinite(extendedUntil);
  if (tokens.length !== 1 || !value || minutes > (extended ? 10080 : 60)) {
    const error = new Error(extended ? 'Use one countdown up to 7 days, such as {3d}, {12h}, or {20} minutes.' : 'Use one countdown from {1} to {60} minutes.');
    error.name = 'EngineError';
    throw error;
  }
  const start = tokens[0].index;
  let end = start + tokens[0][0].length;
  // The displayed clock already includes seconds, so omit a redundant English unit.
  end += body.slice(end).match(unit === 'd' ? /^\s*days?\b/iu : unit === 'h' ? /^\s*(?:hours?|hrs?)\b/iu : /^\s*(?:minutes?|mins?)\b/iu)?.[0].length ?? 0;
  const deadline = now + minutes * 60_000;
  return {start, end, endsAt: extended ? Math.min(deadline, extendedUntil) : deadline};
}
