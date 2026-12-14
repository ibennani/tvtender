"use server";

import { invalidateLists } from "@/lib/list-cache";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { DEFAULT_GROUP, MAX_CUSTOM_CHANNELS, channelMatcher, parseM3u } from "@/lib/channel-list";
import { db } from "@/lib/db";
import { requestGuideRefresh } from "@/lib/epg/refresh";
import { playerLogo } from "@/lib/logos";

export type PickChannel = {
  channelId: string | null;
  name: string;
  category: string | null;
  logo: string | null;
  /** Hidden on the playlist (still fine on a player's own list). */
  hidden: boolean;
};
/** What the editor holds: headings and channels, in order. */
export type ListItem = ({ kind: "group"; name: string } | ({ kind: "channel" } & PickChannel)) & { key: string };

const SEARCH_LIMIT = 60;
const CATEGORY_LIMIT = MAX_CUSTOM_CHANNELS;
const GROUP_MAX = 40;

const CHANNEL_SELECT = {
  id: true,
  name: true,
  displayName: true,
  hidden: true,
  logo: true,
  libraryLogo: true,
  orgLogo: true,
  guideLogo: true,
  teamLogo: true,
  logoOverride: true,
  category: { select: { name: true, hidden: true } },
} as const;

type Row = {
  id: string;
  name: string;
  displayName: string | null;
  hidden: boolean;
  logo: string | null;
  libraryLogo: string | null;
  orgLogo: string | null;
  guideLogo: string | null;
  teamLogo: string | null;
  logoOverride: string | null;
  category: { name: string; hidden: boolean } | null;
};

function toPick(c: Row, preferFree: boolean): PickChannel {
  return {
    channelId: c.id,
    name: c.displayName ?? c.name,
    category: c.category?.name ?? null,
    logo: playerLogo(c, preferFree),
    hidden: c.hidden || !!c.category?.hidden,
  };
}

async function loginFor(loginId: string) {
  return db.playerLogin.findUniqueOrThrow({
    where: { id: loginId },
    select: { id: true, name: true, sourceId: true, userId: true, source: { select: { preferFreeLogos: true } } },
  });
}

/** Channels on the player's playlist by name and/or category, for the "Add channels" pane. */
export async function findChannels(loginId: string, q: string, categoryId: string) {
  await requireAdmin();
  const login = await loginFor(loginId);
  const terms = q.trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!terms.length && !categoryId) return { channels: [] as PickChannel[], more: false };
  const limit = categoryId && !terms.length ? CATEGORY_LIMIT : SEARCH_LIMIT;
  const rows = await db.channel.findMany({
    where: {
      sourceId: login.sourceId,
      ...(categoryId ? { categoryId } : {}),
      AND: terms.map((t) => ({
        OR: [{ name: { contains: t, mode: "insensitive" as const } }, { displayName: { contains: t, mode: "insensitive" as const } }],
      })),
    },
    // Visible channels first: the ones the playlist already shows are usually the ones wanted.
    orderBy: [{ hidden: "asc" }, { sortOrder: "asc" }, { id: "asc" }],
    take: limit + 1,
    select: CHANNEL_SELECT,
  });
  return { channels: rows.slice(0, limit).map((c) => toPick(c, login.source.preferFreeLogos)), more: rows.length > limit };
}

/** Saves the list and the mode. Nothing reaches the TV before this. */
export async function saveChannelList(loginId: string, custom: boolean, items: ListItem[]) {
  const admin = await requireAdmin();
  const login = await loginFor(loginId);
  // Headings apply to the channels after them.
  let group: string | null = null;
  const seen = new Set<string>();
  const entries: { channelId: string | null; name: string; categoryName: string | null; group: string | null }[] = [];
  for (const it of items) {
    if (it.kind === "group") {
      group = it.name.trim().slice(0, GROUP_MAX) || null;
      continue;
    }
    if (it.channelId && seen.has(it.channelId)) continue;
    if (it.channelId) seen.add(it.channelId);
    entries.push({ channelId: it.channelId, name: String(it.name).slice(0, 200), categoryName: it.category, group });
  }
  if (entries.length > MAX_CUSTOM_CHANNELS) return { error: `A player's list can have up to ${MAX_CUSTOM_CHANNELS} channels.` };
  if (custom && entries.length === 0) return { error: "Add at least one channel, or choose “Same as the playlist”." };

  // Only this playlist's channels; anything else is kept as a missing entry.
  const ids = entries.map((e) => e.channelId).filter((x): x is string => !!x);
  const real = await db.channel.findMany({ where: { id: { in: ids }, sourceId: login.sourceId }, select: { id: true, name: true, category: { select: { name: true } } } });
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
  await audit(admin.userId, "player_login.channels", loginId, { custom, channels: entries.length });
  // Listed channels hidden on the playlist need their guide stored too.
  if (custom) await requestGuideRefresh(login.sourceId);
  revalidatePath("/admin/users");
  revalidatePath(`/admin/players/${loginId}/channels`);
  return { ok: true as const };
}

const key = () => Math.random().toString(36).slice(2, 10);

/** Turns found channels + headings into editor items (shared by import and copy). */
async function toItems(
  loginId: string,
  wanted: { name: string; category: string | null; group: string | null; hubId?: number | null }[],
) {
  const login = await loginFor(loginId);
  const matcher = await channelMatcher(login.sourceId);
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
  const rows = await db.channel.findMany({ where: { id: { in: found.map((f) => f.id) } }, select: CHANNEL_SELECT });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const items: ListItem[] = [];
  let group: string | null = null;
  for (const f of found) {
    // "My channels" is what ungrouped channels are called on the TV (and in exports): no heading.
    const g: string | null = f.group?.trim() && !(f.group.trim() === DEFAULT_GROUP && group === null) ? f.group.trim() : null;
    if (g !== group) {
      group = g;
      if (group) items.push({ kind: "group", name: group, key: key() });
    }
    items.push({ kind: "channel", key: key(), ...toPick(byId.get(f.id)!, login.source.preferFreeLogos) });
  }
  return { items, missing, cut: Math.max(0, wanted.length - MAX_CUSTOM_CHANNELS) };
}

/** Reads an .m3u file (an export from here or any other app's) into the editor. Saves nothing. */
export async function importM3u(loginId: string, text: string) {
  await requireAdmin();
  if (text.length > 20_000_000) return { error: "That file is too big for a channel list." };
  const parsed = parseM3u(text);
  if (!parsed.length) return { error: "No channels found in that file. Pick an .m3u playlist file." };
  return toItems(
    loginId,
    parsed.map((p) => ({ name: p.name, category: p.category, group: p.group, hubId: p.hubId })),
  );
}

/** Copies another player's saved list into the editor (matched by name to this player's playlist). Saves nothing. */
export async function copyList(loginId: string, fromLoginId: string) {
  await requireAdmin();
  const from = await db.playerChannel.findMany({
    where: { loginId: fromLoginId },
    orderBy: { position: "asc" },
    select: { name: true, categoryName: true, group: true },
  });
  if (!from.length) return { error: "That player has no list of its own." };
  return toItems(loginId, from.map((f) => ({ name: f.name, category: f.categoryName, group: f.group })));
}
