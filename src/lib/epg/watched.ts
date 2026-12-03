// What people actually watch, for the Guide matches page: channels started on a playlist's players in
// the last few days, so the admin fixes the guide for those first. Plays are logged by name
// (see src/lib/activity.ts), so they're matched back to channels by the name players see.
import type { Prisma } from "@prisma/client";
import { db } from "../db";

export const WATCHED_DAYS = 7;

export type Watched = { plays: number; lastAt: Date };

/** Channel name as players see it → plays in the last WATCHED_DAYS days on this playlist's players. */
export async function recentPlays(sourceId: string): Promise<Map<string, Watched>> {
  const since = new Date(Date.now() - WATCHED_DAYS * 86_400_000);
  const rows = await db.playerEvent.groupBy({
    by: ["channel"],
    where: { kind: "PLAY", at: { gte: since }, channel: { not: null }, login: { sourceId } },
    _count: { _all: true },
    _max: { at: true },
  });
  const out = new Map<string, Watched>();
  for (const r of rows) {
    const name = r.channel!.replace(/ \(catch-up\)$/, "");
    const cur = out.get(name);
    const lastAt = r._max.at ?? since;
    if (cur) {
      cur.plays += r._count._all;
      if (lastAt > cur.lastAt) cur.lastAt = lastAt;
    } else out.set(name, { plays: r._count._all, lastAt });
  }
  return out;
}

/** Visible channels watched lately that have no guide (and the admin hasn't said "no guide"). */
export async function watchedWithoutGuide(sourceId: string, visibleWhere: Prisma.ChannelWhereInput): Promise<number> {
  const plays = await recentPlays(sourceId);
  if (!plays.size) return 0;
  const missing = await db.channel.findMany({
    // epgMatchHow is null when nothing matched; "manual" means the admin chose (often "no guide"), "event" a built event guide.
    where: { AND: [visibleWhere, { epgMatch: null }, { OR: [{ epgMatchHow: null }, { epgMatchHow: { notIn: ["manual", "event", "named"] } }] }] },
    select: { name: true, displayName: true },
  });
  return missing.filter((c) => plays.has(c.displayName ?? c.name)).length;
}
