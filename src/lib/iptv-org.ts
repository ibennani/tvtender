// The iptv-org channel database (https://github.com/iptv-org/database, public domain), read from
// its JSON API once a day and kept in memory as a slim index. Used for logo links today; the same
// index (names, alternative names, country per channel id) can serve guide matching later.
// Only the two lists are downloaded: logos stay hotlinked from wherever they live.
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import StreamArray from "stream-json/streamers/StreamArray";
import { compact } from "./names";
import { safeJsonOptions } from "./safe-json";

const API = "https://iptv-org.github.io/api";
const TTL_MS = 24 * 3_600_000;
const TIMEOUT_MS = 60_000;
const USER_AGENT = "Mozilla/5.0 (compatible; tv-tender)";

// Values from the streaming JSON parser are slices of its text chunks; keeping one keeps the whole
// chunk alive (45 MB instead of 15 MB for this index). Copy what the index keeps.
const own = (s: string) => Buffer.from(s, "utf8").toString("utf8");

export const iptvOrgEnabled = () => process.env.IPTV_ORG !== "off";

/** One channel known by a name key: its iptv-org id and lowercase country code ("uk", "us"). */
export type OrgEntry = { code: string; id: string };
export type IptvOrgIndex = {
  /** Compact name key ("bbcone") → channels with that name or alternative name, one per country. */
  byKey: Map<string, OrgEntry[]>;
  /** Lowercase country codes in use. */
  codes: Set<string>;
  /** Channel id → the best logo URL for players. */
  logos: Map<string, string>;
  at: number;
};

type RawLogo = { channel: string; feed: string | null; in_use: boolean; tags?: string[]; width?: number; height?: number; format: string | null; url: string };
type RawChannel = { id: string; name: string; alt_names?: string[]; country: string; closed: string | null };

// TV apps (TiviMate, Smarters) can't show SVG or AVIF; GIF/APNG are rare and often animated.
const FORMAT_RANK: Record<string, number> = { PNG: 3, WebP: 2, JPEG: 1 };

/** Higher is better: in use, the channel's main logo (no feed), a format TVs show, plain colours, a usable size. */
function logoScore(l: RawLogo): number {
  const fmt = FORMAT_RANK[l.format ?? ""];
  if (!fmt || !/^https:\/\//i.test(l.url)) return -1;
  const tags = l.tags ?? [];
  let s = fmt;
  if (l.in_use) s += 20;
  if (!l.feed) s += 10;
  if (tags.some((t) => t === "white" || t === "black" || t === "dark")) s -= 5; // made for a specific background
  if ((l.width ?? 0) >= 100) s += 2;
  return s;
}

async function streamJson<T>(file: string, onItem: (item: T) => void): Promise<number> {
  const res = await fetch(`${API}/${file}`, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok || !res.body) throw new Error(`${file}: HTTP ${res.status}`);
  const parser = StreamArray.withParser(safeJsonOptions);
  const body = Readable.fromWeb(res.body as unknown as WebReadableStream);
  body.on("error", (err) => parser.destroy(err));
  body.pipe(parser);
  let n = 0;
  for await (const { value } of parser as AsyncIterable<{ key: number; value: T }>) {
    onItem(value);
    n++;
  }
  if (n === 0) throw new Error(`${file}: empty list`);
  return n;
}

async function download(): Promise<IptvOrgIndex> {
  // Logos first: only channels with a usable logo are worth indexing for now.
  const best = new Map<string, { url: string; score: number }>();
  await streamJson<RawLogo>("logos.json", (l) => {
    const score = logoScore(l);
    if (score < 0) return;
    const cur = best.get(l.channel);
    if (!cur || score > cur.score) best.set(own(l.channel), { url: own(l.url), score });
  });
  const logos = new Map<string, string>();
  for (const [id, b] of best) logos.set(id, b.url);
  best.clear();

  // Then names. Open channels before closed ones and main names before alternative names, so a key
  // shared by several channels in one country points at the likeliest one.
  const open: RawChannel[] = [];
  const closed: RawChannel[] = [];
  await streamJson<RawChannel>("channels.json", (c) => {
    if (!logos.has(c.id) || !c.country) return;
    const slim = { id: c.id, name: c.name, alt_names: c.alt_names?.length ? c.alt_names : undefined, country: c.country, closed: c.closed };
    (c.closed ? closed : open).push(slim);
  });
  const byKey = new Map<string, OrgEntry[]>();
  const codes = new Set<string>();
  const add = (name: string, c: RawChannel) => {
    const key = compact(name);
    if (key.length < 2) return;
    const code = c.country.toLowerCase();
    const list = byKey.get(key) ?? [];
    if (list.some((e) => e.code === code)) return; // first one wins
    list.push({ code, id: own(c.id) });
    byKey.set(key, list);
    codes.add(code);
  };
  for (const group of [open, closed]) {
    for (const c of group) add(c.name, c);
    for (const c of group) for (const alt of c.alt_names ?? []) add(alt, c);
  }
  return { byKey, codes, logos, at: Date.now() };
}

let cached: IptvOrgIndex | null = null;
let pending: Promise<IptvOrgIndex | null> | null = null;

/** The index, refreshed once a day. Null when switched off or never reachable; yesterday's on a failed refresh. */
export async function iptvOrg(): Promise<IptvOrgIndex | null> {
  if (!iptvOrgEnabled()) return null;
  if (cached && Date.now() - cached.at < TTL_MS) return cached;
  pending ??= download()
    .then((idx) => {
      cached = idx;
      console.log(`[iptv-org] ${idx.logos.size} logos, ${idx.byKey.size} name keys`);
      return idx;
    })
    .catch((err) => {
      console.error(`[iptv-org] download failed: ${err instanceof Error ? err.message : err}`);
      if (cached) cached.at = Date.now() - TTL_MS + 3_600_000; // try again in an hour
      return cached;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
