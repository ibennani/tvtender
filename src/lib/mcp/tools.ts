// The MCP tools. Each one calls the same lib/ops function as the admin pages, so validation and the audit log
// are shared. Read tools never change anything. Manage tools are only registered for MANAGE tokens.
// Nothing here returns provider details (playlist address, provider login, account notes): playlist errors go
// through redactLogin, and players are shown by name only.
import { Prisma } from "@prisma/client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getHeapStatistics } from "node:v8";
import { z } from "zod";
import { openAlerts, resolvedAlerts } from "../alerts";
import { audit } from "../audit";
import { categoryGroup } from "../categories";
import { decryptSecret } from "../crypto";
import { db } from "../db";
import { guideStatus, startGuideRefresh } from "../epg/refresh";
import { addressSecrets, redactLogin } from "../redact";
import { visibleChannelWhere } from "../player";
import { applyBulkCategories, getNewCategorySettings, setNewCategorySettings } from "../ops/categories";
import { copyPlayerList, createPlayer, deletePlayer, entriesFor, GROUP_MAX, renamePlayer, revokePlayer, savePlayerList } from "../ops/players";
import { startPlaylistSync } from "../ops/sync";
import { setPlayerVod, setSourceVod, setVodCategoriesHidden } from "../ops/vod";
import { appVersion } from "../version";
import { userLabel } from "../users";
import type { McpAuth } from "./tokens";

export type ToolContext = { auth: McpAuth; baseUrl: string };

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (data: unknown): Result => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
const fail = (message: string): Result => ({ isError: true, content: [{ type: "text", text: message }] });
/** A request refused before anything changed. Thrown inside a tool, it comes back as a tool error with this text. */
class Refuse extends Error {}

// Plain messages for the errors the lib functions return. Anything else is passed through as it is written.
const MESSAGES: Record<string, string> = {
  not_found: "Not found.",
  unassigned: "That playlist has no owner. Give the player a userId (a person) to assign it to.",
  move: "That playlist belongs to another person.",
  not_xtream: "Films and series are only for Xtream playlists.",
  not_revoked: "Revoke the player first (revoke_player). Only a revoked player can be deleted. Nothing was changed.",
  nothing_to_set: "Give live and/or filmsAndSeries. Nothing was changed.",
};

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().trim().min(1).max(max);
const nameTerms = (q?: string) => {
  const terms = (q ?? "").toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
  return terms.length ? { OR: terms.map((t) => ({ name: { contains: t, mode: "insensitive" as const } })) } : {};
};
const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);

export function registerTools(server: McpServer, ctx: ToolContext) {
  const { auth } = ctx;
  const via = { via: "mcp" as const, tokenId: auth.tokenId };
  const actor = auth.actorId;
  const canManage = auth.scope === "MANAGE";

  function add<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    run: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
    write = false,
  ) {
    if (write && !canManage) return;
    // The SDK validates `args` against `shape` before calling; the cast only restores the typed view of it.
    const handler = async (args: Record<string, unknown>): Promise<Result> => {
      try {
        const out = await run(args as z.infer<z.ZodObject<S>>);
        // The lib functions report a refused change as { error }: say so, and change nothing more.
        if (out && typeof out === "object" && "error" in out && typeof (out as { error: unknown }).error === "string") {
          const code = (out as { error: string }).error;
          return fail(MESSAGES[code] ?? code);
        }
        return ok(out);
      } catch (err) {
        if (err instanceof Refuse) return fail(err.message);
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") return fail("Not found.");
        console.error(`[mcp] ${name} failed:`, err instanceof Error ? err.message : err);
        return fail("The tool failed on the server. The server log has the details.");
      }
    };
    server.registerTool(name, { description, inputSchema: shape, annotations: { readOnlyHint: !write } }, handler as never);
  }

  // ---------- Read ----------

  add("list_playlists", "Playlists: id, name, type, on/off, owner, last sync and check, last error (provider details removed) and counts.", {}, async () => {
    const rows = await db.source.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        type: true,
        enabled: true,
        vodEnabled: true,
        lastSyncAt: true,
        lastCheckedAt: true,
        lastError: true,
        playlistUrlEnc: true,
        urls: { select: { url: true } },
        owner: { select: { name: true, email: true } },
        _count: { select: { channels: true, categories: true } },
      },
    });
    return rows.map((s) => {
      // Server addresses and logins never leave the server, not even inside an error text.
      const secrets = addressSecrets([...s.urls.map((u) => u.url), ...(s.playlistUrlEnc ? [decryptSecret(s.playlistUrlEnc)] : [])]);
      return {
        id: s.id,
        name: s.name,
        type: s.type,
        enabled: s.enabled,
        vodEnabled: s.vodEnabled,
        owner: s.owner ? userLabel(s.owner) : null,
        lastSyncAt: s.lastSyncAt,
        lastCheckedAt: s.lastCheckedAt,
        lastError: s.lastError ? redactLogin(s.lastError, secrets) : null,
        channels: s._count.channels,
        categories: s._count.categories,
      };
    });
  });

  add(
    "list_categories",
    "Categories of a playlist. kind: live (channel groups), films or series. q: comma-separated words, any matches. hidden: true for hidden only, false for shown only. Paged.",
    {
      sourceId: id,
      kind: z.enum(["live", "films", "series"]),
      q: z.string().max(200).optional(),
      hidden: z.boolean().optional(),
      page: z.number().int().min(1).max(10_000).optional(),
      pageSize: z.number().int().min(1).max(200).optional(),
    },
    async ({ sourceId, kind, q, hidden, page = 1, pageSize = 100 }) => {
      const skip = (page - 1) * pageSize;
      const hiddenWhere = hidden === undefined ? {} : { hidden };
      if (kind === "live") {
        const where = { sourceId, ...nameTerms(q), ...hiddenWhere };
        const [total, rows] = await Promise.all([
          db.category.count({ where }),
          db.category.findMany({
            where,
            orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
            skip,
            take: pageSize,
            select: { id: true, name: true, hidden: true, skipped: true, providerChannels: true },
          }),
        ]);
        return { total, page, pages: Math.max(1, Math.ceil(total / pageSize)), items: rows.map((c) => ({ ...c, group: categoryGroup(c.name) })) };
      }
      const where = { sourceId, kind: kind === "films" ? ("FILM" as const) : ("SERIES" as const), ...nameTerms(q), ...hiddenWhere };
      const [total, rows] = await Promise.all([
        db.vodCategory.count({ where }),
        db.vodCategory.findMany({ where, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], skip, take: pageSize, select: { id: true, name: true, hidden: true } }),
      ]);
      return { total, page, pages: Math.max(1, Math.ceil(total / pageSize)), items: rows };
    },
  );

  add(
    "list_players",
    "Players (TV logins): id, name, playlist, owner, own list or same as playlist, films on/off, last activity. Logins and addresses are not shown; use get_player_login for those.",
    { sourceId: id.optional(), includeRevoked: z.boolean().optional() },
    async ({ sourceId, includeRevoked }) => {
      const rows = await db.playerLogin.findMany({
        where: { ...(sourceId ? { sourceId } : {}), ...(includeRevoked ? {} : { revokedAt: null }) },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          customList: true,
          vodEnabled: true,
          revokedAt: true,
          lastUsedAt: true,
          lastPlayAt: true,
          lastChannel: true,
          lastListAt: true,
          lastGuideAt: true,
          user: { select: { name: true, email: true } },
          source: { select: { name: true } },
        },
      });
      return rows.map((p) => ({
        id: p.id,
        name: p.name,
        playlist: p.source.name,
        owner: userLabel(p.user),
        ownList: p.customList,
        vodEnabled: p.vodEnabled,
        revoked: p.revokedAt !== null,
        lastUsedAt: p.lastUsedAt,
        lastPlayAt: p.lastPlayAt,
        lastChannel: p.lastChannel,
        lastListAt: p.lastListAt,
        lastGuideAt: p.lastGuideAt,
      }));
    },
  );

  add("get_channel_list", "A player's channel list in order (number, group, name, category, missing). If it is the playlist's own, says so and gives the count.", { loginId: id }, async ({ loginId }) => {
    const login = await db.playerLogin.findUniqueOrThrow({ where: { id: loginId }, select: { customList: true, sourceId: true, name: true } });
    if (!login.customList) {
      const visible = await db.channel.count({ where: visibleChannelWhere(login.sourceId) });
      return { player: login.name, mode: "same_as_playlist", visibleChannels: visible };
    }
    const rows = await db.playerChannel.findMany({
      where: { loginId },
      orderBy: { position: "asc" },
      select: { position: true, group: true, name: true, categoryName: true, channelId: true },
    });
    return {
      player: login.name,
      mode: "own_list",
      channels: rows.map((r) => ({ number: r.position + 1, group: r.group, name: r.name, category: r.categoryName, missing: r.channelId === null })),
    };
  });

  add("list_alerts", "Open alerts (and, with includeResolved, those closed in the last 7 days).", { includeResolved: z.boolean().optional() }, async ({ includeResolved }) => {
    const shape = (a: { id: string; kind: string; title: string; detail: string | null; href: string | null; openedAt: Date; lastSeenAt: Date; resolvedAt: Date | null }) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      detail: a.detail ? redactLogin(a.detail) : null,
      href: a.href,
      openedAt: a.openedAt,
      lastSeenAt: a.lastSeenAt,
      resolvedAt: a.resolvedAt,
    });
    const [open, resolved] = await Promise.all([openAlerts(), includeResolved ? resolvedAlerts(7) : Promise.resolve([])]);
    return { open: open.map(shape), resolved: resolved.map(shape) };
  });

  add("recent_activity", "Latest player activity (channel starts, list and guide downloads) and the latest playlist syncs.", { limit: z.number().int().min(1).max(100).optional() }, async ({ limit = 30 }) => {
    const [events, syncs] = await Promise.all([
      db.playerEvent.findMany({
        orderBy: { at: "desc" },
        take: limit,
        select: { at: true, kind: true, channel: true, login: { select: { name: true, source: { select: { name: true } } } } },
      }),
      db.syncLog.findMany({
        orderBy: { startedAt: "desc" },
        take: 10,
        select: { type: true, status: true, startedAt: true, finishedAt: true, message: true, source: { select: { name: true } } },
      }),
    ]);
    return {
      events: events.map((e) => ({ at: e.at, kind: e.kind, channel: e.channel, player: e.login.name, playlist: e.login.source.name })),
      syncs: syncs.map((s) => ({
        playlist: s.source.name,
        type: s.type,
        status: s.status,
        startedAt: s.startedAt,
        finishedAt: s.finishedAt,
        message: s.message ? redactLogin(s.message) : null,
      })),
    };
  });

  add("server_status", "Server: version, memory, uptime, the guide (running, last refresh) and open alerts.", {}, async () => {
    const mem = process.memoryUsage();
    const g = guideStatus();
    return {
      version: appVersion(),
      uptimeSeconds: Math.round(process.uptime()),
      memoryMB: { rss: mb(mem.rss), heapUsed: mb(mem.heapUsed), heapLimit: mb(getHeapStatistics().heap_size_limit) },
      guide: {
        running: g.running,
        progress: g.running ? g.progress : null,
        lastRunAt: g.lastRunAt,
        lastRun: g.lastRun ? { seconds: Math.round(g.lastRun.tookMs / 1000), feeds: g.lastRun.feeds, failedFeeds: g.lastRun.failed.length } : null,
      },
      openAlerts: await db.alert.count({ where: { resolvedAt: null } }),
    };
  });

  // ---------- Manage (only for MANAGE tokens) ----------

  add(
    "create_player",
    "Create a player (TV login) on a playlist. userId is needed when the playlist has no owner yet. Returns the player's id; use get_player_login for its login.",
    { sourceId: id, name: text(60).optional(), userId: id.optional() },
    async ({ sourceId, name, userId }) => {
      const made = await createPlayer(actor, { sourceId, name, userId: userId ?? null }, via);
      if ("error" in made) return made;
      return { ok: true, playerId: made.login.id, name: made.login.name, playlistClaimed: made.claimed };
    },
    true,
  );

  add("rename_player", "Rename a player.", { loginId: id, name: text(60) }, async ({ loginId, name }) => {
    const res = await renamePlayer(actor, loginId, name, via);
    if ("error" in res) return res;
    return { ok: true, name: res.login.name };
  }, true);

  add("revoke_player", "Revoke a player's login. Its TV stops working until a new player is made.", { loginId: id }, async ({ loginId }) => {
    const login = await revokePlayer(actor, loginId, via);
    return { ok: true, playerId: login.id, revoked: true };
  }, true);

  add(
    "set_channel_list",
    "Set a player's own channel list (custom: true) by channel name, in the order given, with optional category and group (heading). custom: false returns the player to the playlist's channels. Channels not found are reported back.",
    {
      loginId: id,
      custom: z.boolean(),
      channels: z
        .array(z.object({ name: text(200), category: z.string().max(200).nullish(), group: z.string().max(GROUP_MAX).nullish() }))
        .max(400)
        .optional(),
    },
    async ({ loginId, custom, channels = [] }) => {
      if (!custom) {
        const res = await savePlayerList(actor, loginId, false, [], via);
        return "error" in res ? res : { ok: true, mode: "same_as_playlist" };
      }
      const login = await db.playerLogin.findUniqueOrThrow({ where: { id: loginId }, select: { sourceId: true } });
      const { entries, missing, cut } = await entriesFor(
        login.sourceId,
        channels.map((c) => ({ name: c.name, category: c.category ?? null, group: c.group ?? null })),
      );
      const res = await savePlayerList(actor, loginId, true, entries, via);
      if ("error" in res) return res;
      return { ok: true, mode: "own_list", channels: res.channels, missing: missing.slice(0, 50), missingCount: missing.length, cut };
    },
    true,
  );

  add("copy_channel_list", "Copy one player's own list to another player (matched by name to the other player's playlist).", { toLoginId: id, fromLoginId: id }, async ({ toLoginId, fromLoginId }) => {
    return copyPlayerList(actor, toLoginId, fromLoginId, via);
  }, true);

  add(
    "set_category_visibility",
    "Show, hide or don't import (live only) categories. Pick them with q (comma-separated words), group (live only, e.g. US), ids, or scope all. scope others = the group's categories that do NOT match q (live only).",
    {
      sourceId: id,
      kind: z.enum(["live", "films", "series"]),
      mode: z.enum(["show", "hide", "skip"]),
      q: z.string().max(200).optional(),
      group: z.string().max(20).optional(),
      scope: z.enum(["matching", "others", "all"]).optional(),
      ids: z.array(id).max(5000).optional(),
    },
    async ({ sourceId, kind, mode, q, group, scope, ids }) => {
      if (!q && !group && !ids?.length && scope !== "all") throw new Refuse("Give a search (q), a group, ids, or scope all. Nothing was changed.");
      if (kind === "live") {
        const res = await applyBulkCategories(actor, { sourceId, q, group, mode, scope, ids }, via);
        return { ok: true, changed: res.count, hidden: res.hidden };
      }
      if (mode === "skip") throw new Refuse("Films and series can only be shown or hidden.");
      if (scope === "others") throw new Refuse("scope others only works for live channel categories.");
      const res = await setVodCategoriesHidden(actor, { sourceId, kind: kind === "films" ? "FILM" : "SERIES", hidden: mode === "hide", q, ids }, via);
      return { ok: true, changed: res.count };
    },
    true,
  );

  add(
    "get_new_category_settings",
    "What a playlist does with categories that first appear in a sync. live: visible, hidden, or skip (not imported). filmsAndSeries: hidden or visible (one setting for both).",
    { sourceId: id },
    async ({ sourceId }) => getNewCategorySettings(sourceId),
  );

  add(
    "set_new_category_settings",
    "Change what new categories do, per playlist. live: visible | hidden | skip (skip = not imported). filmsAndSeries: visible | hidden. Give at least one. Only the given setting changes; it applies to categories that appear in later syncs.",
    { sourceId: id, live: z.enum(["visible", "hidden", "skip"]).optional(), filmsAndSeries: z.enum(["visible", "hidden"]).optional() },
    async ({ sourceId, live, filmsAndSeries }) => {
      if (!live && !filmsAndSeries) throw new Refuse("Give live and/or filmsAndSeries. Nothing was changed.");
      return setNewCategorySettings(actor, sourceId, { live, filmsAndSeries }, via);
    },
    true,
  );

  add(
    "delete_player",
    "Delete a player completely: its TV login, watch history, own channel list and channel ids. Only a revoked player can be deleted (revoke_player first). Cannot be undone.",
    { loginId: id },
    async ({ loginId }) => {
      const res = await deletePlayer(actor, loginId, via);
      if ("error" in res) return res;
      return { ok: true, deleted: true, name: res.name };
    },
    true,
  );

  add(
    "set_vod_enabled",
    "Films & series on or off: for a playlist (sourceId) or for one player (loginId). Give exactly one.",
    { sourceId: id.optional(), loginId: id.optional(), enabled: z.boolean() },
    async ({ sourceId, loginId, enabled }) => {
      if (!!sourceId === !!loginId) throw new Refuse("Give either sourceId (playlist) or loginId (player), not both. Nothing was changed.");
      if (sourceId) return setSourceVod(actor, sourceId, enabled, via);
      return setPlayerVod(actor, loginId!, enabled, via);
    },
    true,
  );

  add("start_sync", "Start a channel sync of a playlist in the background.", { sourceId: id }, async ({ sourceId }) => {
    const exists = await db.source.findUnique({ where: { id: sourceId }, select: { id: true } });
    if (!exists) return { error: "not_found" };
    return startPlaylistSync(actor, sourceId, via);
  }, true);

  add("start_guide_refresh", "Start a guide refresh for all playlists (in the background; a refresh already running is run again afterwards).", {}, async () => {
    const alreadyRunning = guideStatus().running;
    startGuideRefresh();
    await audit(actor, "guide.refresh", undefined, via);
    return { ok: true, alreadyRunning };
  }, true);

  add("get_player_login", "A player's TV login: the server address, username and password. Shown in the audit log as viewed by MCP.", { loginId: id }, async ({ loginId }) => {
    const login = await db.playerLogin.findUniqueOrThrow({
      where: { id: loginId },
      select: { name: true, username: true, passwordEnc: true, revokedAt: true },
    });
    await audit(actor, "player_login.view", loginId, via);
    return { name: login.name, server: ctx.baseUrl, username: login.username, password: decryptSecret(login.passwordEnc), revoked: login.revokedAt !== null };
  }, true);
}
