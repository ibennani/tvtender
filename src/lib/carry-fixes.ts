// When a player switches to another playlist (or its playlist is deleted and its players move on),
// the admin's work on the old playlist comes along: guide fixes, logo choices, renamed and hidden
// channels, hidden categories. Channels are paired by name (country prefix and HD/4K tags ignored),
// so "US: CNN HD" carries to "|US| CNN FHD". Only blanks are filled: anything already set on the new
// playlist stays. If the new playlist's channels are still loading, the fixes wait on the playlist
// (Source.pendingFixes) and are applied when its sync finishes, even if the old playlist is gone.
import { invalidateLists } from "./list-cache";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { channelCountry, keyOf, splitPrefix, words } from "./epg/match";
import { feedsForSource, requestGuideRefresh } from "./epg/refresh";
import { isSyncRunning } from "./sync";

type Fix = { n: string; c: string | null; guide?: string; logo?: string; rename?: string; hidden?: true };
type Snapshot = { channels: Fix[]; hiddenCats: string[] };
export type Carried = { guide: number; logos: number; names: number; hiddenChannels: number; hiddenCats: number };

const BATCH = 1000;

function chanKeys(name: string, categoryName: string | null) {
  const k = keyOf(words(splitPrefix(name).rest));
  const cc = channelCountry({ name, categoryName });
  return { exact: `${cc ?? "*"}:${k}`, loose: k };
}
const catKey = (name: string) => words(name).join(" ");

async function snapshot(sourceId: string): Promise<Snapshot | null> {
  const [chans, cats] = await Promise.all([
    db.channel.findMany({
      where: {
        sourceId,
        OR: [{ epgOverride: { not: null } }, { logoOverride: { not: null } }, { displayName: { not: null } }, { hidden: true }],
      },
      select: { name: true, displayName: true, epgOverride: true, logoOverride: true, hidden: true, category: { select: { name: true } } },
    }),
    db.category.findMany({ where: { sourceId, hidden: true }, select: { name: true } }),
  ]);
  if (!chans.length && !cats.length) return null;
  return {
    channels: chans.map((c) => ({
      n: c.name,
      c: c.category?.name ?? null,
      ...(c.epgOverride ? { guide: c.epgOverride } : {}),
      ...(c.logoOverride ? { logo: c.logoOverride } : {}),
      ...(c.displayName ? { rename: c.displayName } : {}),
      ...(c.hidden ? { hidden: true as const } : {}),
    })),
    hiddenCats: [...new Set(cats.map((c) => catKey(c.name)))],
  };
}

/** One value per new channel, only when every old channel it pairs with agrees on that value. */
function pick<T>(olds: Fix[] | undefined, get: (f: Fix) => T | undefined): T | undefined {
  if (!olds) return undefined;
  const vals = new Set(olds.map(get));
  if (vals.size !== 1) return undefined;
  return [...vals][0];
}

async function apply(targetId: string, snap: Snapshot): Promise<Carried> {
  const out: Carried = { guide: 0, logos: 0, names: 0, hiddenChannels: 0, hiddenCats: 0 };
  const exact = new Map<string, Fix[]>();
  const loose = new Map<string, Fix[]>();
  for (const f of snap.channels) {
    const k = chanKeys(f.n, f.c);
    exact.set(k.exact, [...(exact.get(k.exact) ?? []), f]);
    loose.set(k.loose, [...(loose.get(k.loose) ?? []), f]);
  }

  const chans = await db.channel.findMany({
    where: { sourceId: targetId },
    select: { id: true, name: true, displayName: true, epgOverride: true, logoOverride: true, hidden: true, category: { select: { name: true } } },
  });
  // Guide fixes only carry when the guide id exists in the new playlist's feeds (or it's "none").
  const wanted = [...new Set(snap.channels.map((f) => f.guide).filter((g): g is string => !!g && g !== "none"))];
  const feeds = await feedsForSource(targetId);
  const found = wanted.length
    ? await db.epgChannel.findMany({
        where: { epgSourceId: { in: feeds.map((f) => f.id) }, xmltvId: { in: wanted } },
        select: { epgSourceId: true, xmltvId: true },
      })
    : [];
  const rank = new Map(feeds.map((f, i) => [f.id, i]));
  const feedFor = new Map<string, string>();
  for (const e of found.sort((a, b) => (rank.get(a.epgSourceId) ?? 0) - (rank.get(b.epgSourceId) ?? 0)))
    if (!feedFor.has(e.xmltvId)) feedFor.set(e.xmltvId, e.epgSourceId);

  const guide: { id: string; g: string; f: string | null }[] = [];
  const logos: { id: string; v: string }[] = [];
  const names: { id: string; v: string }[] = [];
  const hide: string[] = [];
  for (const c of chans) {
    const k = chanKeys(c.name, c.category?.name ?? null);
    const olds = exact.get(k.exact) ?? loose.get(k.loose);
    if (!olds) continue;
    const g = pick(olds, (f) => f.guide);
    if (g && !c.epgOverride && (g === "none" || feedFor.has(g))) guide.push({ id: c.id, g, f: g === "none" ? null : feedFor.get(g)! });
    const l = pick(olds, (f) => f.logo);
    if (l && !c.logoOverride) logos.push({ id: c.id, v: l });
    const r = pick(olds, (f) => f.rename);
    if (r && !c.displayName) names.push({ id: c.id, v: r });
    if (pick(olds, (f) => f.hidden) && !c.hidden) hide.push(c.id);
  }

  for (let i = 0; i < guide.length; i += BATCH) {
    const b = guide.slice(i, i + BATCH);
    out.guide += await db.$executeRaw`
      UPDATE "Channel" AS c SET "epgOverride" = t.g, "epgMatch" = CASE WHEN t.g = 'none' THEN NULL ELSE t.g END,
        "epgMatchFeedId" = t.f, "epgMatchHow" = 'manual'
      FROM unnest(${b.map((x) => x.id)}::text[], ${b.map((x) => x.g)}::text[], ${b.map((x) => x.f)}::text[]) AS t(id, g, f)
      WHERE c."id" = t.id AND c."epgOverride" IS NULL`;
  }
  for (let i = 0; i < logos.length; i += BATCH) {
    const b = logos.slice(i, i + BATCH);
    out.logos += await db.$executeRaw`
      UPDATE "Channel" AS c SET "logoOverride" = t.v
      FROM unnest(${b.map((x) => x.id)}::text[], ${b.map((x) => x.v)}::text[]) AS t(id, v)
      WHERE c."id" = t.id AND c."logoOverride" IS NULL`;
  }
  for (let i = 0; i < names.length; i += BATCH) {
    const b = names.slice(i, i + BATCH);
    out.names += await db.$executeRaw`
      UPDATE "Channel" AS c SET "displayName" = t.v
      FROM unnest(${b.map((x) => x.id)}::text[], ${b.map((x) => x.v)}::text[]) AS t(id, v)
      WHERE c."id" = t.id AND c."displayName" IS NULL`;
  }
  for (let i = 0; i < hide.length; i += BATCH) {
    out.hiddenChannels += (await db.channel.updateMany({ where: { id: { in: hide.slice(i, i + BATCH) }, hidden: false }, data: { hidden: true } })).count;
  }

  if (snap.hiddenCats.length) {
    const hiddenKeys = new Set(snap.hiddenCats);
    const cats = await db.category.findMany({ where: { sourceId: targetId, hidden: false }, select: { id: true, name: true } });
    const ids = cats.filter((c) => hiddenKeys.has(catKey(c.name))).map((c) => c.id);
    if (ids.length) out.hiddenCats = (await db.category.updateMany({ where: { id: { in: ids } }, data: { hidden: true } })).count;
  }

  if (total(out)) invalidateLists(targetId, { hard: true }); // hides channels: the old list must not be sent
  if (out.guide || out.hiddenChannels || out.hiddenCats || out.names) await requestGuideRefresh(targetId);
  return out;
}

const total = (c: Carried) => c.guide + c.logos + c.names + c.hiddenChannels + c.hiddenCats;

/**
 * Copies the old playlist's fixes to the new one. Returns what was copied, "pending" when the new
 * playlist is still loading (applied after its sync), or null when there was nothing to copy.
 */
export async function carryFixes(fromId: string, toId: string): Promise<Carried | "pending" | null> {
  if (fromId === toId) return null;
  const snap = await snapshot(fromId);
  if (!snap) return null;
  const loading = isSyncRunning(toId) || (await db.channel.count({ where: { sourceId: toId } })) === 0;
  if (loading) {
    await db.source.update({ where: { id: toId }, data: { pendingFixes: snap as unknown as Prisma.InputJsonValue } });
    return "pending";
  }
  const c = await apply(toId, snap);
  return total(c) ? c : null;
}

/** After a successful channel sync: applies fixes that were waiting for the channels to load. */
export async function applyPendingFixes(sourceId: string): Promise<Carried | null> {
  const s = await db.source.findUnique({ where: { id: sourceId }, select: { pendingFixes: true } });
  if (!s?.pendingFixes) return null;
  const c = await apply(sourceId, s.pendingFixes as unknown as Snapshot);
  await db.source.update({ where: { id: sourceId }, data: { pendingFixes: Prisma.DbNull } });
  return c;
}

/** Query value for the redirect after a switch: "pending", or counts "g.l.n.h.c". */
export function carriedParam(c: Carried | "pending" | null): string | null {
  if (!c) return null;
  if (c === "pending") return "pending";
  return [c.guide, c.logos, c.names, c.hiddenChannels, c.hiddenCats].join(".");
}

/** "Your fixes came along: 37 EPG fixes, 12 logos and 25 hidden categories." */
export function carriedNote(param: string | undefined): string | null {
  if (!param) return null;
  if (param === "pending") return "Your fixes from the old playlist (guides, logos, hidden channels) will be copied over as soon as its channels finish loading.";
  const [g, l, n, h, c] = param.split(".").map((x) => Number(x) || 0);
  const parts = [
    [g, "EPG fix", "EPG fixes"],
    [l, "logo", "logos"],
    [n, "renamed channel", "renamed channels"],
    [h, "hidden channel", "hidden channels"],
    [c, "hidden category", "hidden categories"],
  ]
    .filter(([v]) => (v as number) > 0)
    .map(([v, one, many]) => `${v} ${v === 1 ? one : many}`);
  if (!parts.length) return null;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `Your fixes from the old playlist came along: ${list}.`;
}

/** For the delete hint: EPG fixes (manual guide matches) and other changes (logos, names, hidden). */
export async function countFixes(sourceId: string): Promise<{ epg: number; other: number }> {
  const [epg, other, cats] = await Promise.all([
    db.channel.count({ where: { sourceId, epgOverride: { not: null } } }),
    db.channel.count({
      where: { sourceId, epgOverride: null, OR: [{ logoOverride: { not: null } }, { displayName: { not: null } }, { hidden: true }] },
    }),
    db.category.count({ where: { sourceId, hidden: true } }),
  ]);
  return { epg, other: other + cats };
}
