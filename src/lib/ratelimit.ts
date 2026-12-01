// In-memory fixed-window limiter. Fine for a single app container; move to Postgres/Redis if scaled out.
const hits = new Map<string, { count: number; resetAt: number }>();

/** True if `key` has already used up `limit` hits in its current window (does not count a hit). */
export function isLimited(key: string, limit: number): boolean {
  const entry = hits.get(key);
  return !!entry && entry.resetAt > Date.now() && entry.count >= limit;
}

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || entry.resetAt < now) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
    }
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}
