// Films & series switches and category visibility shared by the admin pages (vod-actions) and the MCP tools.
// Callers check who is allowed and pass that person's id in as `actorId`.
import { VOD_LISTS, invalidateLists } from "../list-cache";
import type { VodKind } from "@prisma/client";
import { audit } from "../audit";
import { db } from "../db";
import { refreshVodCategories } from "../vod";
import type { Via } from "./players";

const meta = (v?: Via) => (v?.via ? { via: v.via, tokenId: v.tokenId ?? null } : {});

/** The playlist's Films & series switch. Only Xtream playlists have films and series. */
export async function setSourceVod(actorId: string, sourceId: string, on: boolean, via?: Via) {
  const source = await db.source.findUnique({ where: { id: sourceId }, select: { type: true } });
  if (!source) return { error: "not_found" } as const;
  if (source.type !== "XTREAM") return { error: "not_xtream" } as const;
  await db.source.update({ where: { id: sourceId }, data: { vodEnabled: on } });
  // A sync reads the category lists only while the switch is on, so switching on reads them now: the picker isn't empty.
  // A list that fails is retried by the next sync.
  if (on) await refreshVodCategories(sourceId).catch((err) => console.error("[vod] categories after switch on:", err instanceof Error ? err.message : "failed"));
  invalidateLists(sourceId, { only: VOD_LISTS });
  await audit(actorId, "source.vodEnabled", sourceId, { on, ...meta(via) });
  return { ok: true as const };
}

/** A player's own Films & series switch. Players also need the playlist's switch on. */
export async function setPlayerVod(actorId: string, loginId: string, on: boolean, via?: Via) {
  const login = await db.playerLogin.update({ where: { id: loginId }, data: { vodEnabled: on } });
  invalidateLists(login.sourceId, { loginId, only: VOD_LISTS });
  await audit(actorId, "player_login.vodEnabled", loginId, { on, ...meta(via) });
  return { ok: true as const };
}

/**
 * Shows (hidden: false) or hides (hidden: true) film or series categories. `q` is a comma-separated keyword
 * filter (any term matches); `ids` limits it to those categories. Only categories that differ are changed.
 */
export async function setVodCategoriesHidden(
  actorId: string,
  input: { sourceId: string; kind: VodKind; hidden: boolean; q?: string; ids?: string[] },
  via?: Via,
) {
  const q = (input.q ?? "").trim();
  const terms = q.toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
  const res = await db.vodCategory.updateMany({
    where: {
      sourceId: input.sourceId,
      kind: input.kind,
      hidden: !input.hidden,
      ...(input.ids ? { id: { in: input.ids } } : {}),
      ...(terms.length ? { OR: terms.map((t) => ({ name: { contains: t, mode: "insensitive" as const } })) } : {}),
    },
    data: { hidden: input.hidden },
  });
  invalidateLists(input.sourceId, { only: VOD_LISTS });
  await audit(actorId, "vod.categories", input.sourceId, {
    kind: input.kind,
    hidden: input.hidden,
    count: res.count,
    search: q.slice(0, 100),
    ...meta(via),
  });
  return { count: res.count };
}
