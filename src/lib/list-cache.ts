// Saved answers for the player lists (live channels and categories, the XMLTV guide, and in the VOD branch
// films and series). Each answer is kept on disk, gzipped, per source and per player login, and served from
// there. A saved answer is rebuilt in the background once it is older than LIST_CACHE_MAX_AGE_MIN (served
// meanwhile), and every LIST_CACHE_REFRESH_MIN at the latest. Admin changes drop the saved answer at once;
// provider syncs and guide refreshes mark it stale: it is still served while a new one is built in the background.
// Nothing is held in memory but the bookkeeping: an answer is a file, streamed out in chunks.
//
// State lives on globalThis: Next.js gives each route its own module graph, and the queue, the in-flight
// builds and the invalidation counters must be shared by all of them.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { createGunzip, createGzip } from "node:zlib";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PassThrough, Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { PlayerContext } from "./player";

/** Bump when the saved answer's layout or the builders' output format changes. */
const FORMAT = 1;
const minutes = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};
const MAX_AGE_MS = minutes("LIST_CACHE_MAX_AGE_MIN", 60) * 60_000;
const REFRESH_MS = minutes("LIST_CACHE_REFRESH_MIN", 240) * 60_000;
const SCAN_MS = 5 * 60_000;
/** A rebuild with fewer than this share of the saved answer's items (or bytes) is not saved. */
const KEEP_RATIO = 0.8;
/** After this many identical rebuilds in a row that are all rejected, the smaller answer is accepted. */
const CONSISTENT_REJECTS = 3;

// The settings that change what the builders write but aren't in the database: a new value gets its own folder.
const CFG = createHash("sha256")
  .update([process.env.LOGO_LIBRARY ?? "", process.env.GUIDE_DAYS ?? ""].join("|"))
  .digest("hex")
  .slice(0, 8);
const ROOT = join(process.env.LIST_CACHE_DIR || "/var/tmp/tvtender-lists", `v${FORMAT}-${CFG}`);

type Meta = {
  endpoint: string;
  params: Record<string, string>;
  sourceId: string;
  loginId: string;
  createdAt: number;
  items: number;
  rawBytes: number;
  etag: string;
  contentType: string;
  gz: string; // file name in the same folder
  stale?: boolean;
  rejected?: { items: number; times: number };
};

/** Built answer: what the builders return. `tick` counts items (channels, programmes, rows) as they are written. */
/**
 * What a builder returns. `incomplete` (optional) is asked once the body has been read: true when part of the answer
 * could not be had (a provider request failed and was skipped), so the answer is sent but not saved.
 */
export type Built = { contentType: string; body: (tick: (n: number) => void) => ReadableStream<Uint8Array>; incomplete?: () => boolean };

type State = {
  seq: number;
  all: Record<string, number>;
  gens: Map<string, number>;
  inflight: Map<string, Promise<void>>;
  queued: Set<string>;
  queue: (() => Promise<void>)[];
  working: boolean;
  timer?: ReturnType<typeof setInterval>;
};
const G = globalThis as typeof globalThis & { __tvtListCache?: State };
const state: State = (G.__tvtListCache ??= {
  seq: 0,
  all: {},
  gens: new Map(),
  inflight: new Map(),
  queued: new Set(),
  queue: [],
  working: false,
});

const log = (msg: string) => console.warn(`[list-cache] ${msg}`);

/** A short answer, as one piece of text. */
export function textBuilt(text: string, count: number, contentType: string): Built {
  return {
    contentType,
    body: (tick) => {
      tick(count);
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      });
    },
  };
}

// ---------- Invalidation ----------

// Live lists and the guide are one group, films and series another: a change to one group does not discard a
// film list that takes a minute to build.
const GROUPS = ["live", "vod"];
const groupOf = (endpoint: string) => (/^(vod-|series)/.test(endpoint) ? "vod" : "live");
const groupsFor = (only?: string[]) => (only ? [...new Set(only.map(groupOf))] : GROUPS);

/** A counter that moves on every invalidation: a build that started before a change must not be saved. */
function gen(sourceId: string, endpoint: string) {
  const g = groupOf(endpoint);
  return Math.max(state.all[g] ?? 0, state.gens.get(`${sourceId}|${g}`) ?? 0);
}

/**
 * Something that changes what a source's lists say. `loginId` limits it to one player login. `data` means a
 * provider sync or guide refresh: saved answers are kept as the baseline for the 80 % check and rebuilt before the
 * next answer (films and series: in the background, the saved one is sent meanwhile). Without it (admin changes) the saved answers are deleted: hidden means hidden.
 */
// `hard` keeps a change hard inside a provider sync (it hides channels an admin chose to hide).
/** The saved lists a change can touch: channel lists and the guide, or films and series. */
export const LIVE_LISTS = ["live-categories", "live-streams", "xmltv"];
export const VOD_LISTS = ["vod-categories", "vod-streams", "series"];

/** Lists that take a minute to build: after a sync they are rebuilt in the background while the saved one is sent. */
const SLOW_LISTS = ["vod-streams", "series"];

export type Invalidation = { loginId?: string; data?: boolean; only?: string[]; hard?: boolean };

// Set by asSync(): the rest of a provider sync or guide refresh runs inside it. Shared like the rest of the state.
const G2 = globalThis as typeof globalThis & { __tvtListCacheSync?: AsyncLocalStorage<true> };
const inSync = (G2.__tvtListCacheSync ??= new AsyncLocalStorage<true>());

/**
 * Runs a provider sync or guide refresh. Every list change made inside it counts as data: the saved answers keep
 * being served and are rebuilt in the background. (Dropping them would send the next TV to a cold build, and
 * the check against a cut-off provider answer would have nothing to compare with.)
 */
export const asSync = <T>(fn: () => Promise<T>) => inSync.run(true, fn);

export function invalidateLists(sourceId: string, opts: Invalidation = {}) {
  // A change made inside a provider sync is about the channels; films and series have their own refresh.
  if (!opts.data && !opts.hard && inSync.getStore()) opts = { ...opts, data: true, only: opts.only ?? LIVE_LISTS };
  for (const g of groupsFor(opts.only)) state.gens.set(`${sourceId}|${g}`, ++state.seq);
  dropOrStale(opts.loginId ? join(ROOT, sourceId, opts.loginId) : join(ROOT, sourceId), opts);
}

/** A guide feed changed: one source's own feed, or a shared feed (which every source may use). */
export function invalidateFeed(sourceId: string | null, opts: Invalidation = {}) {
  if (sourceId) invalidateLists(sourceId, opts);
  else invalidateAllLists(opts);
}

/** Every source at once: shared guide feeds and the logo setting. */
export function invalidateAllLists(opts: Invalidation = {}) {
  for (const g of groupsFor(opts.only)) state.all[g] = ++state.seq;
  dropOrStale(ROOT, opts);
}

/** Deletes the saved answers in `dir`, or (with `data`) marks them stale, for the endpoints in `only` if given. */
function dropOrStale(dir: string, opts: Invalidation) {
  if (!existsSync(dir)) return;
  if (!opts.data && !opts.only) return void rmSync(dir, { recursive: true, force: true });
  for (const file of metaFiles(dir)) {
    const meta = readMeta(file);
    if (!meta) continue;
    if (opts.only && !opts.only.includes(meta.endpoint)) continue;
    if (!opts.data) {
      // An admin change to some lists only: those saved answers go, the others stay.
      tryUnlink(file);
      tryUnlink(join(dirname(file), meta.gz));
    } else if (!meta.stale) writeMeta(file, { ...meta, stale: true });
  }
}

function metaFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".json")) out.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

// ---------- Files ----------

const entryDir = (sourceId: string, loginId: string) => join(ROOT, sourceId, loginId);

function nameOf(endpoint: string, params: Record<string, string>) {
  const sorted = Object.keys(params).sort().map((k) => [k, params[k]]);
  return createHash("sha256").update(JSON.stringify([endpoint, sorted])).digest("hex").slice(0, 40);
}

function readMeta(file: string): Meta | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Meta;
  } catch {
    return null;
  }
}

/** Writes via a temp file and rename, so a reader never sees half a meta file. */
function writeMeta(file: string, meta: Meta) {
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, JSON.stringify(meta));
  renameSync(tmp, file);
}

/** The saved answer for this name, if its meta and file are both there. */
function readEntry(dir: string, name: string): { meta: Meta; gzPath: string } | null {
  const meta = readMeta(join(dir, `${name}.json`));
  if (!meta) return null;
  const gzPath = join(dir, meta.gz);
  return existsSync(gzPath) ? { meta, gzPath } : null;
}

const tryUnlink = (p: string) => {
  try {
    unlinkSync(p);
  } catch {}
};

// ---------- Serving ----------


// Next.js route handlers drop Content-Encoding and Content-Length from a Response (send-response.js), so answers
// leave unpacked: the file is stored gzipped on disk and unpacked while it streams. ETag and 304 still work.
const CACHE_HEADERS = { "Cache-Control": "private, max-age=0, must-revalidate" };

/** A saved answer, streamed from disk (unpacked on the fly). */
function fromFile(req: Request, meta: Meta, gzPath: string, from: "hit" | "stale"): Response {
  // X-List-Cache: hit (saved), stale (saved, being rebuilt), miss (built for this request).
  const base = { ...CACHE_HEADERS, "Content-Type": meta.contentType, ETag: `W/"${meta.etag}"`, "X-List-Cache": from };
  if ((req.headers.get("if-none-match") ?? "").includes(meta.etag)) return new Response(null, { status: 304, headers: base });
  const body = Readable.toWeb(createReadStream(gzPath).pipe(createGunzip())) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, { headers: base });
}

/**
 * Answers a player list request from the saved copy, or builds it. `ctx` is the logged-in player (from
 * authenticatePlayer); `params` are the request's own parameters (e.g. category), which are part of the key.
 */
export async function serveList(req: Request, ctx: PlayerContext, endpoint: string, params: Record<string, string> = {}): Promise<Response> {
  startScheduler();
  const dir = entryDir(ctx.source.id, ctx.login.id);
  const name = nameOf(endpoint, params);
  const key = join(dir, name);
  const saved = readEntry(dir, name);

  // A saved answer is sent at once when it is fresh, when it is only older than the max age, and, for the lists
  // that take a minute to build (films and series), also when a sync marked it stale: a new one is built in the
  // background, one at a time. Other lists marked stale by a sync or guide refresh are rebuilt before answering (below).
  if (saved && (!saved.meta.stale || SLOW_LISTS.includes(endpoint))) {
    const old = saved.meta.stale || Date.now() - saved.meta.createdAt > MAX_AGE_MS;
    if (old) enqueue(key, () => rebuild(ctx, endpoint, params, key, saved.meta));
    return fromFile(req, saved.meta, saved.gzPath, old ? "stale" : "hit");
  }

  // Single-flight: whoever gets here first holds the key until its build is saved (or dropped). The marker is
  // set before the first await, so requests arriving meanwhile wait for it and then answer from the saved copy.
  const running = state.inflight.get(key);
  if (running) {
    await running;
    return serveList(req, ctx, endpoint, params);
  }
  let release!: () => void;
  const marker = new Promise<void>((r) => (release = r));
  state.inflight.set(key, marker);
  const done = () => {
    if (state.inflight.get(key) === marker) state.inflight.delete(key);
    release();
  };

  // Stale (a provider sync or guide refresh changed it): rebuild before answering, so a TV never sees the old
  // guide after a refresh. The saved copy is the baseline for the 80 % check and is sent if the rebuild fails.
  if (saved) {
    try {
      await rebuild(ctx, endpoint, params, key, saved.meta);
    } catch (err) {
      log(`rebuild of ${endpoint} for source ${ctx.source.id} failed (${(err as Error)?.name ?? "error"}): the saved copy is served`);
      done();
      return fromFile(req, saved.meta, saved.gzPath, "stale");
    }
    done();
    return serveList(req, ctx, endpoint, params);
  }

  // Nothing saved: answer as the builder streams, and save the same bytes while the client reads.
  const gen0 = gen(ctx.source.id, endpoint);
  let built: Built;
  try {
    built = await buildFor(ctx, endpoint, params);
  } catch (err) {
    done();
    throw err;
  }
  let written: ReturnType<typeof writeEntry>;
  try {
    written = writeEntry(dir, name, built, { tee: true });
  } catch (err) {
    done();
    throw err;
  }
  void written.finished
    .then((w) => finish(ctx, endpoint, params, dir, name, w, null, gen0))
    .catch((err) => log(`saving ${endpoint} for source ${ctx.source.id} failed (${(err as Error)?.name ?? "error"})`))
    .finally(done);
  return new Response(written.client!, { headers: { ...CACHE_HEADERS, "Content-Type": built.contentType, "X-List-Cache": "miss" } });
}

// ---------- Building ----------

type Builder = (ctx: PlayerContext, endpoint: string, params: Record<string, string>) => Promise<Built>;
let testBuilder: Builder | null = null;

/** Tests only (e2e/list-cache-rules.test.mjs): a stand-in for the database builders, so the saving rules run without Postgres. */
export function setBuilderForTests(fn: Builder | null) {
  testBuilder = fn;
}

async function buildFor(ctx: PlayerContext, endpoint: string, params: Record<string, string>) {
  if (testBuilder) return testBuilder(ctx, endpoint, params);
  const { buildList } = await import("./list-builders");
  return buildList(ctx, endpoint, params);
}

type Written = { ok: boolean; items: number; rawBytes: number; etag: string; tmp: string; gzName: string; contentType: string; incomplete: boolean };

/**
 * Streams a built answer into a gzip file. With `tee`, the client gets the same bytes as the file is written,
 * so the first request is no slower than before.
 */
function writeEntry(dir: string, name: string, built: Built, opts: { tee: boolean }) {
  mkdirSync(dir, { recursive: true });
  const version = randomBytes(6).toString("hex");
  const gzName = `${name}.${version}.gz`;
  const tmp = join(dir, `${gzName}.tmp`);
  let items = 0;
  let rawBytes = 0;
  const hash = createHash("sha256");
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      rawBytes += chunk.length;
      cb(null, chunk);
    },
  });
  const src = Readable.fromWeb(built.body((n) => (items += n)) as never);
  const finished: Promise<Written> = pipeline(src, tap, createGzip(), createWriteStream(tmp)).then(
    () => ({ ok: true, items, rawBytes, etag: hash.digest("hex").slice(0, 32), tmp, gzName, contentType: built.contentType, incomplete: built.incomplete?.() ?? false }),
    () => {
      tryUnlink(tmp);
      return { ok: false, items, rawBytes, etag: "", tmp, gzName, contentType: built.contentType, incomplete: true };
    },
  );
  let client: ReadableStream<Uint8Array> | undefined;
  if (opts.tee) {
    const out = new PassThrough();
    tap.pipe(out);
    client = Readable.toWeb(out) as unknown as ReadableStream<Uint8Array>;
  }
  return { finished, client, contentType: built.contentType };
}

/** Decides whether a finished build replaces the saved copy. Returns what happened. */
function finish(
  ctx: PlayerContext,
  endpoint: string,
  params: Record<string, string>,
  dir: string,
  name: string,
  res: Written,
  baseline: Meta | null,
  gen0: number,
): "stored" | "kept" | "discarded" {
  const sourceId = ctx.source.id;
  const file = join(dir, `${name}.json`);
  const where = `${endpoint} for source ${sourceId}, player ${ctx.login.id}`;
  // The saved copy (if any) stays as it is, but counts as fresh again: the next retry comes after the max age.
  const keepBaseline = (why: string, rejected?: Meta["rejected"]) => {
    tryUnlink(res.tmp);
    if (baseline) writeMeta(file, { ...baseline, stale: false, createdAt: Date.now(), rejected: rejected ?? baseline.rejected });
    log(baseline ? `kept the saved ${where}: ${why}` : `not saved ${where}: ${why}`);
    return "kept" as const;
  };
  if (gen(sourceId, endpoint) !== gen0) {
    tryUnlink(res.tmp);
    return "discarded";
  }
  if (!res.ok) return keepBaseline("the new build failed");
  if (res.incomplete) return keepBaseline("part of the answer could not be had");
  if (res.items === 0) return keepBaseline("the new build is empty");
  if (baseline && (res.items < KEEP_RATIO * baseline.items || (baseline.rawBytes > 0 && res.rawBytes < KEEP_RATIO * baseline.rawBytes))) {
    const times = baseline.rejected && baseline.rejected.items === res.items ? baseline.rejected.times + 1 : 1;
    if (times < CONSISTENT_REJECTS) {
      return keepBaseline(`new ${res.items} items against ${baseline.items} saved`, { items: res.items, times });
    }
    log(`took ${res.items} items for ${where} after ${times} identical builds (saved ${baseline.items})`);
  }
  try {
    renameSync(res.tmp, join(dir, res.gzName));
    writeMeta(file, {
      endpoint,
      params,
      sourceId,
      loginId: ctx.login.id,
      createdAt: Date.now(),
      items: res.items,
      rawBytes: res.rawBytes,
      etag: res.etag,
      contentType: res.contentType,
      gz: res.gzName,
    });
  } catch {
    // The folder was dropped by a change while this was building: nothing to keep.
    tryUnlink(res.tmp);
    return "discarded";
  }
  if (baseline && baseline.gz !== res.gzName) tryUnlink(join(dir, baseline.gz));
  return "stored";
}

/** Rebuilds a saved answer in the background: one at a time across the process. */
async function rebuild(ctx: PlayerContext, endpoint: string, params: Record<string, string>, key: string, baseline: Meta | null) {
  const dir = dirname(key);
  const name = key.slice(dir.length + 1);
  const gen0 = gen(ctx.source.id, endpoint);
  const built = await buildFor(ctx, endpoint, params);
  const written = writeEntry(dir, name, built, { tee: false });
  const outcome = finish(ctx, endpoint, params, dir, name, await written.finished, baseline, gen0);
  return outcome;
}

// ---------- Queue and schedule ----------

function enqueue(key: string, job: () => Promise<unknown>) {
  if (state.queued.has(key) || state.inflight.has(key)) return;
  state.queued.add(key);
  state.queue.push(async () => {
    if (state.inflight.has(key)) {
      state.queued.delete(key);
      return; // a request is building it right now
    }
    const run = (async () => {
      try {
        await job();
      } catch (err) {
        log(`a background rebuild failed (${(err as Error)?.name ?? "error"})`);
      }
    })();
    state.inflight.set(key, run);
    await run;
    state.inflight.delete(key);
    state.queued.delete(key);
  });
  void kick();
}

async function kick() {
  if (state.working) return;
  state.working = true;
  try {
    while (state.queue.length) await state.queue.shift()!();
  } finally {
    state.working = false;
  }
}

function startScheduler() {
  if (state.timer) return;
  state.timer = setInterval(scan, SCAN_MS);
  state.timer.unref?.();
}

/** Every saved answer older than the refresh interval (or stale) goes into the queue. */
async function scan() {
  if (!existsSync(ROOT)) return;
  const { loadScope } = await import("./list-builders");
  for (const file of metaFiles(ROOT)) {
    const meta = readMeta(file);
    if (!meta) continue;
    if (!meta.stale && Date.now() - meta.createdAt < REFRESH_MS) continue;
    const key = file.slice(0, -".json".length);
    enqueue(key, async () => {
      const ctx = await loadScope(meta.loginId);
      if (!ctx) {
        rmSync(dirname(file), { recursive: true, force: true }); // revoked, deleted, or disabled: nothing to keep
        return;
      }
      await rebuild(ctx, meta.endpoint, meta.params, key, readMeta(file));
    });
  }
}
