// What each saved player list contains (see list-cache.ts). A builder reads the database and returns the
// answer as a stream; the same code runs for a request, a rebuild after a change, and the background refresh.
import { db } from "./db";
import { xmltvBuilt, guideId, playerChannelName } from "./epg/serve";
import { playerLogo } from "./logos";
import { after, LIST_SELECT, listedChannels, listedGroups, type OutputChannel } from "./channel-list";
import { textBuilt, type Built } from "./list-cache";
import { playerChannelWhere, visibleChannelWhere, type PlayerContext } from "./player";
import { tvIdOverrides } from "./tv-ids";
import { vodCategoryBuilt, vodListBuilt } from "./vod";
import { addCategory, categoriesById, type CategoryRef } from "./with-category";

const PAGE = 2000;

export type Params = Record<string, string>;

/** The login and its source, the way authenticatePlayer returns them, for work that runs without a request. */
export async function loadScope(loginId: string): Promise<PlayerContext | null> {
  const login = await db.playerLogin.findUnique({
    where: { id: loginId },
    include: { user: { select: { disabled: true } }, source: { include: { urls: true } } },
  });
  if (!login || login.revokedAt || login.user.disabled || !login.source.enabled) return null;
  return { login, source: login.source };
}

export async function buildList(ctx: PlayerContext, endpoint: string, params: Params): Promise<Built> {
  switch (endpoint) {
    case "live-categories":
      return liveCategories(ctx);
    case "live-streams":
      return liveStreams(ctx, params.category ?? null);
    case "xmltv":
      return xmltvBuilt(ctx.source.id, ctx.source.preferFreeLogos, playerChannelWhere(ctx), params.tidy === "1");
    case "vod-categories":
      return vodCategoryBuilt(ctx, params.kind === "SERIES" ? "SERIES" : "FILM");
    case "vod-streams":
      return vodListBuilt(ctx, "FILM", "get_vod_streams", params.category ?? null);
    case "series":
      return vodListBuilt(ctx, "SERIES", "get_series", params.category ?? null);
    default:
      throw new Error(`unknown player list: ${endpoint}`);
  }
}

async function liveCategories(ctx: PlayerContext): Promise<Built> {
  let rows: { category_id: string; category_name: string; parent_id: number }[];
  if (ctx.login.customList) {
    rows = listedGroups(await listedChannels(ctx.login.id, ctx.source.id)).map((g) => ({ category_id: g.id, category_name: g.name, parent_id: 0 }));
  } else {
    const cats = await db.category.findMany({
      where: { sourceId: ctx.source.id, hidden: false, channels: { some: { hidden: false } } },
      orderBy: { sortOrder: "asc" },
      select: { extId: true, name: true },
    });
    rows = cats.map((c) => ({ category_id: c.extId, category_name: c.name, parent_id: 0 }));
  }
  return textBuilt(JSON.stringify(rows), rows.length, "application/json");
}

function streamJson(ctx: PlayerContext, c: OutputChannel, num: number, cat: string, now: Date, ids: Map<string, number>) {
  return JSON.stringify({
    num,
    name: playerChannelName(c, now),
    stream_type: "live",
    stream_id: ids.get(c.id) ?? c.hubId, // this TV's id for the channel (see tv-ids.ts)
    stream_icon: playerLogo(c, ctx.source.preferFreeLogos) ?? "",
    epg_channel_id: guideId(c),
    added: "0",
    is_adult: 0,
    category_id: cat,
    category_ids: cat && /^\d+$/.test(cat) ? [Number(cat)] : [],
    custom_sid: "",
    tv_archive: c.tvArchive ? 1 : 0,
    direct_source: "",
    tv_archive_duration: c.tvArchiveDays ?? 0,
  });
}

/** A player's own list: at most a few hundred channels, numbered by their place in the list. */
async function listedStreams(ctx: PlayerContext, categoryId: string | null): Promise<Built> {
  const now = new Date();
  const list = (await listedChannels(ctx.login.id, ctx.source.id)).filter((l) => !categoryId || l.groupId === categoryId);
  const ids = await tvIdOverrides(ctx.login.id, ctx.source.id);
  const text = `[${list.map((l) => streamJson(ctx, l.channel, l.number, l.groupId, now, ids)).join(",")}]`;
  return textBuilt(text, list.length, "application/json; charset=utf-8");
}

/** Streams the (possibly 50k+) channel list as a JSON array, 2000 rows per query. */
async function liveStreams(ctx: PlayerContext, categoryExtId: string | null): Promise<Built> {
  if (ctx.login.customList) return listedStreams(ctx, categoryExtId);
  const where = {
    ...visibleChannelWhere(ctx.source.id),
    ...(categoryExtId ? { category: { is: { extId: categoryExtId, hidden: false } } } : {}),
  };
  const enc = new TextEncoder();
  return {
    contentType: "application/json; charset=utf-8",
    body: (tick) => {
      let last: { id: string; sortOrder: number } | undefined;
      let categories: Map<string, CategoryRef> | undefined;
      let index = 0;
      let first = true;
      let done = false;
      let ids: Map<string, number> | undefined;
      const now = new Date(); // event names are read relative to one moment per list
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (done) return;
          ids ??= await tvIdOverrides(ctx.login.id, ctx.source.id);
          categories ??= await categoriesById(ctx.source.id);
          if (first) controller.enqueue(enc.encode("["));
          const rows = addCategory(
            await db.channel.findMany({ where: after(where, last), orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: PAGE, select: LIST_SELECT }),
            categories,
          );
          const parts: string[] = [];
          for (const c of rows) {
            index++;
            parts.push(streamJson(ctx, c, c.number ?? index, c.category?.extId ?? "", now, ids));
          }
          tick(parts.length);
          if (parts.length) controller.enqueue(enc.encode((first ? "" : ",") + parts.join(",")));
          first = false;
          if (rows.length < PAGE) {
            controller.enqueue(enc.encode("]"));
            controller.close();
            done = true;
          } else {
            last = rows[rows.length - 1];
          }
        },
      });
    },
  };
}
