// Player (PlayerLogin) operations shared by the admin pages and the MCP tools. Callers check who is
// allowed (requireAdmin on the web, the token's owner for MCP) and pass that person's id in as `actorId`.
// Nothing here redirects or reads cookies, so both entry points run the same validation and audit.
import { audit } from "../audit";
import { DEFAULT_GROUP, MAX_CUSTOM_CHANNELS, channelMatcher } from "../channel-list";
import { db } from "../db";
import { invalidateLists } from "../list-cache";
import { encryptSecret } from "../crypto";
import { requestGuideRefresh } from "../epg/refresh";
import { generatePlayerPassword, generatePlayerUsername } from "../player";
import { NO_SETUP_LINK } from "../setup-link";
import { userLabel } from "../users";

/** Where the change came from. MCP calls are marked in the audit log; web calls keep their old entries. */
export type Via = { via?: "mcp"; tokenId?: string };
const meta = (v?: Via) => (v?.via ? { via: v.via, tokenId: v.tokenId ?? null } : {});

export const GROUP_MAX = 40;
export const NAME_MAX = 60;

/** One entry of a player's list: a channel on the playlist, or nothing (missing) when channelId is null. */
export type ListEntry = { channelId: string | null; name: string; categoryName: string | null; group: string | null };

/** The editor's items (headings and channels, in order) turned into list entries. Duplicates are dropped. */
export function listEntries(
  items: ({ kind: "group"; name: string } | { kind: "channel"; channelId: string | null; name: string; category: string | null })[],
): ListEntry[] {
  let group: string | null = null;
  const seen = new Set<string>();
  const entries: ListEntry[] = [];
  for (const it of items) {
    if (it.kind === "group") {
      // Headings apply to the channels after them.
      group = it.name.trim().slice(0, GROUP_MAX) || null;
      continue;
    }
    if (it.channelId && seen.has(it.channelId)) continue;
    if (it.channelId) seen.add(it.channelId);
    entries.push({ channelId: it.channelId, name: String(it.name).slice(0, 200), categoryName: it.category, group });
  }
  return entries;
}

export async function createPlayer(
  actorId: string,
  input: { sourceId: string; name?: string; userId?: string | null },
  via?: Via,
): Promise<
  | { ok: true; login: { id: string; name: string; sourceId: string; userId: string }; claimed: boolean }
  | { error: "not_found" | "unassigned" | "move" }
> {
  const name = (input.name ?? "").trim().slice(0, NAME_MAX) || "TV";
  const userId = input.userId || null;
  const source = await db.source.findUnique({ where: { id: input.sourceId }, include: { owner: true } });
  if (!source) return { error: "not_found" };
  // Players belong to a person. Picking an unassigned playlist gives it to that person; without a
  // person an unassigned playlist must be given to someone first.
  let owner = source.owner;
  let claimed = false;
  if (!owner && userId) {
    const n = await db.source.updateMany({ where: { id: source.id, ownerUserId: null }, data: { ownerUserId: userId } });
    if (n.count === 0) return { error: "move" };
    await db.playerLogin.deleteMany({ where: { sourceId: source.id, revokedAt: { not: null } } });
    await audit(actorId, "source.assign", source.id, { from: null, to: userId, via: "player", ...meta(via) });
    owner = await db.user.findUniqueOrThrow({ where: { id: userId } });
    claimed = true;
  }
  if (!owner) return { error: "unassigned" };
  if (userId && owner.id !== userId) return { error: "move" };

  const login = await db.playerLogin.create({
    data: {
      userId: owner.id,
      sourceId: source.id,
      name,
      username: await generatePlayerUsername(userLabel(owner)),
      passwordEnc: encryptSecret(generatePlayerPassword()),
      // A new player gets films & series when its playlist has them on, so nobody has to find the player's own switch.
      vodEnabled: source.type === "XTREAM" && source.vodEnabled,
    },
  });
  await audit(actorId, "player_login.create", login.id, { sourceId: source.id, name, ...meta(via) });
  return { ok: true, login: { id: login.id, name: login.name, sourceId: login.sourceId, userId: login.userId }, claimed };
}

export async function revokePlayer(actorId: string, loginId: string, via?: Via) {
  const login = await db.playerLogin.update({ where: { id: loginId }, data: { revokedAt: new Date(), ...NO_SETUP_LINK } });
  invalidateLists(login.sourceId, { loginId });
  await audit(actorId, "player_login.revoke", loginId, meta(via));
  return login;
}

/**
 * Deletes a revoked player with its watch history, own list and channel ids, in one transaction. Same rule as
 * the web UI's delete: only a revoked player can go. The revoked check is repeated inside the transaction.
 */
export async function deletePlayer(actorId: string, loginId: string, via?: Via) {
  const res = await db.$transaction(async (tx) => {
    const login = await tx.playerLogin.findUnique({ where: { id: loginId }, select: { name: true, revokedAt: true, sourceId: true } });
    if (!login) return { error: "not_found" } as const;
    if (!login.revokedAt) return { error: "not_revoked" } as const;
    await tx.playerEvent.deleteMany({ where: { loginId } });
    await tx.playerChannel.deleteMany({ where: { loginId } });
    await tx.tvChannelId.deleteMany({ where: { loginId } });
    await tx.playerLogin.delete({ where: { id: loginId } });
    return { ok: true as const, name: login.name, sourceId: login.sourceId };
  });
  if ("ok" in res) {
    invalidateLists(res.sourceId as string, { loginId });
    await audit(actorId, "player_login.delete", loginId, { name: res.name, ...meta(via) });
  }
  return res;
}

/** Renames a player. Only the MCP tool uses it: the web UI has no rename yet. */
export async function renamePlayer(actorId: string, loginId: string, name: string, via?: Via) {
  const clean = name.trim().slice(0, NAME_MAX);
  if (!clean) return { error: "Enter a name for the player." } as const;
  const before = await db.playerLogin.findUniqueOrThrow({ where: { id: loginId }, select: { name: true } });
  const login = await db.playerLogin.update({ where: { id: loginId }, data: { name: clean } });
  await audit(actorId, "player_login.rename", loginId, { from: before.name, to: clean, ...meta(via) });
  return { ok: true as const, login };
}

/** Saves a player's own list (or switches it back to "same as the playlist") and returns the outcome. */
export async function savePlayerList(actorId: string, loginId: string, custom: boolean, entries: ListEntry[], via?: Via) {
  if (entries.length > MAX_CUSTOM_CHANNELS) return { error: `A player's list can have up to ${MAX_CUSTOM_CHANNELS} channels.` } as const;
  if (custom && entries.length === 0) return { error: "Add at least one channel, or choose “Same as the playlist”." } as const;
  const login = await db.playerLogin.findUniqueOrThrow({ where: { id: loginId }, select: { id: true, sourceId: true } });

  // Only this playlist's channels; anything else is kept as a missing entry.
  const ids = entries.map((e) => e.channelId).filter((x): x is string => !!x);
  const real = await db.channel.findMany({
    where: { id: { in: ids }, sourceId: login.sourceId },
    select: { id: true, name: true, category: { select: { name: true } } },
  });
  const byId = new Map(real.map((c) => [c.id, c]));

  await db.$transaction([
    db.playerChannel.deleteMany({ where: { loginId } }),
    db.playerChannel.createMany({
      data: entries.map((e, position) => {
        const c = e.channelId ? byId.get(e.channelId) : undefined;
        return {
          loginId,
          position,
          group: e.group,
          channelId: c?.id ?? null,
          // The provider's name (not a rename) so it can be found again by name.
          name: c?.name ?? e.name,
          categoryName: c ? (c.category?.name ?? null) : e.categoryName,
        };
      }),
    }),
    db.playerLogin.update({ where: { id: loginId }, data: { customList: custom } }),
  ]);
  invalidateLists(login.sourceId, { loginId });
  await audit(actorId, "player_login.channels", loginId, { custom, channels: entries.length, ...meta(via) });
  // Listed channels hidden on the playlist need their guide stored too.
  if (custom) await requestGuideRefresh(login.sourceId);
  return { ok: true as const, channels: entries.length };
}

/**
 * Finds each wanted channel on a playlist: same name first, then the name without country or HD tags
 * (see channelMatcher). A channel is listed once. Saves nothing.
 */
export async function findWanted(sourceId: string, wanted: { name: string; category: string | null; group: string | null; hubId?: number | null }[]) {
  const matcher = await channelMatcher(sourceId);
  const used = new Set<string>();
  const found: { id: string; group: string | null }[] = [];
  const missing: string[] = [];
  for (const w of wanted.slice(0, MAX_CUSTOM_CHANNELS)) {
    const c = matcher.find(w, used);
    if (c) {
      used.add(c.id);
      found.push({ id: c.id, group: w.group });
    } else missing.push(w.name);
  }
  return { found, missing, cut: Math.max(0, wanted.length - MAX_CUSTOM_CHANNELS) };
}

/**
 * Wanted channels (name, category, heading) turned into list entries for a playlist: the ones found, the
 * names not found, and how many were cut off at the list's limit. Saves nothing.
 */
export async function entriesFor(
  sourceId: string,
  wanted: { name: string; category: string | null; group: string | null; hubId?: number | null }[],
) {
  const { found, missing, cut } = await findWanted(sourceId, wanted);
  const rows = await db.channel.findMany({
    where: { id: { in: found.map((f) => f.id) } },
    select: { id: true, name: true, category: { select: { name: true } } },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  // Same heading rule as the editor's import: "My channels" is what ungrouped channels are called on
  // the TV, so it is only kept as a heading when it follows another heading.
  let current: string | null = null;
  const entries: ListEntry[] = found.map((f) => {
    const c = byId.get(f.id)!;
    const g: string | null = f.group?.trim() && !(f.group.trim() === DEFAULT_GROUP && current === null) ? f.group.trim() : null;
    current = g;
    return { channelId: c.id, name: c.name, categoryName: c.category?.name ?? null, group: g };
  });
  return { entries, missing, cut };
}

/** Copies another player's saved list onto this player, matched by name to this player's playlist. */
export async function copyPlayerList(actorId: string, toLoginId: string, fromLoginId: string, via?: Via) {
  const from = await db.playerChannel.findMany({
    where: { loginId: fromLoginId },
    orderBy: { position: "asc" },
    select: { name: true, categoryName: true, group: true },
  });
  if (!from.length) return { error: "That player has no list of its own." } as const;
  const to = await db.playerLogin.findUniqueOrThrow({ where: { id: toLoginId }, select: { sourceId: true } });
  const { entries, missing, cut } = await entriesFor(
    to.sourceId,
    from.map((f) => ({ name: f.name, category: f.categoryName, group: f.group })),
  );
  const saved = await savePlayerList(actorId, toLoginId, true, entries, { ...via });
  if ("error" in saved) return saved;
  return { ok: true as const, copied: entries.length, missing: missing.length, cut };
}
