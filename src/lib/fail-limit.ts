// Failed player logins per client IP. Ten failures within a minute block that IP for five minutes:
// its requests get 429 with Retry-After. Successful logins are never counted and never refused, so a
// TV with the right login keeps working even while a guesser from the same address is blocked.
// In-memory, like ratelimit.ts; one app container. The table is capped so that many addresses can't
// grow it without limit.

const MAX_FAILS = 10;
const FAIL_WINDOW_MS = 60_000;
const BLOCK_MS = 5 * 60_000;
const MAX_IPS = 5_000;

type Entry = { windowStart: number; fails: number; blockedUntil: number };
const entries = new Map<string, Entry>();

/** Seconds until this address may try again after too many failures, or 0. */
export function blockedSeconds(ip: string, now = Date.now()): number {
  const e = entries.get(ip);
  return e && e.blockedUntil > now ? Math.ceil((e.blockedUntil - now) / 1000) : 0;
}

/** Counts one failed login from `ip`. Failures while blocked don't extend the block. */
export function recordFailure(ip: string, now = Date.now()): void {
  let e = entries.get(ip);
  if (!e) {
    if (entries.size >= MAX_IPS) makeRoom(now);
    e = { windowStart: now, fails: 0, blockedUntil: 0 };
    entries.set(ip, e);
  }
  if (e.blockedUntil > now) return;
  if (now - e.windowStart >= FAIL_WINDOW_MS) {
    e.windowStart = now;
    e.fails = 0;
  }
  e.fails += 1;
  if (e.fails >= MAX_FAILS) {
    e.blockedUntil = now + BLOCK_MS;
    e.fails = 0;
  }
}

/** Drops addresses that are no longer blocked or counting; if still full, the oldest one goes. */
function makeRoom(now: number) {
  for (const [ip, e] of entries) {
    if (e.blockedUntil <= now && now - e.windowStart >= FAIL_WINDOW_MS) entries.delete(ip);
  }
  if (entries.size >= MAX_IPS) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) entries.delete(oldest);
  }
}
