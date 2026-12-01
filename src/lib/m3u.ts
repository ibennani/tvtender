// M3U / M3U Plus / M3U8 channel playlists. Read line by line from a temp file, so a 50 MB
// playlist never sits in memory. Video is never fetched: only the playlist text.
//
//   #EXTM3U url-tvg="http://…/guide.xml.gz"
//   #EXTINF:-1 tvg-id="CNN.us" tvg-name="CNN" tvg-logo="http://…" group-title="US| NEWS",CNN HD
//   http://provider/user/pass/12345.ts
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { open } from "node:fs/promises";

export class PlaylistError extends Error {}

export type PlaylistEntry = {
  name: string;
  url: string;
  group: string | null;
  tvgId: string | null;
  logo: string | null;
  chno: number | null;
};

export type PlaylistHeader = { guideUrls: string[] };

const ATTR = /([A-Za-z0-9_-]+)="([^"]*)"/g;
// Movies and series in "m3u_plus" playlists: the player here only offers live TV.
const VOD_PATH = /\/(movie|movies|series)\//i;
const VOD_EXT = /\.(mp4|mkv|avi|mov|wmv|flv|m4v|webm)(\?|$)/i;
// Tags that only appear in HLS media/master playlists (a single stream, not a channel list).
const HLS_TAG = /^#EXT-X-(TARGETDURATION|STREAM-INF|MEDIA-SEQUENCE|VERSION|ENDLIST|KEY|MAP)\b/;

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(ATTR)) out[m[1].toLowerCase()] = m[2];
  return out;
}

/** Title after the first comma that is outside quotes: `#EXTINF:-1 a="x,y",Title, With Comma`. */
function extinfTitle(line: string): string {
  let q = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') q = !q;
    else if (line[i] === "," && !q) return line.slice(i + 1).trim();
  }
  return "";
}

function splitGuideUrls(v: string | undefined): string[] {
  if (!v) return [];
  return v
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));
}

async function isGzip(path: string) {
  const fh = await open(path, "r");
  try {
    const b = Buffer.alloc(2);
    await fh.read(b, 0, 2, 0);
    return b[0] === 0x1f && b[1] === 0x8b;
  } finally {
    await fh.close();
  }
}

/** Streams a playlist file, calling `onEntry` for each live channel (awaited, for batched writes). */
export async function readPlaylist(
  path: string,
  onEntry: (e: PlaylistEntry) => Promise<void>,
): Promise<{ header: PlaylistHeader; entries: number; skippedVod: number }> {
  const raw = createReadStream(path);
  const input = (await isGzip(path)) ? raw.pipe(createGunzip()) : raw;
  const lines = createInterface({ input, crlfDelay: Infinity });

  const header: PlaylistHeader = { guideUrls: [] };
  let pending: Omit<PlaylistEntry, "url"> | null = null;
  let group: string | null = null; // from #EXTGRP, applies to the next entry
  let first = true;
  let sawExtinf = false;
  let entries = 0;
  let skippedVod = 0;
  let lineNo = 0;

  for await (const rawLine of lines) {
    const line = (first ? rawLine.replace(/^﻿/, "") : rawLine).trim();
    if (!line) continue;
    lineNo++;
    if (first) {
      first = false;
      if (/^<\?xml|^<tv[\s>]/i.test(line)) throw new PlaylistError("This is an XMLTV guide, not a playlist. Add it as a guide feed instead.");
      if (/^[{[]/.test(line)) throw new PlaylistError("The URL returned JSON, not an M3U playlist.");
      if (/^<(!doctype|html)/i.test(line)) throw new PlaylistError("The URL returned a web page, not an M3U playlist (wrong URL or login?).");
    }
    if (HLS_TAG.test(line)) {
      throw new PlaylistError("This .m3u8 is a single HLS stream, not a channel list. Use the provider's playlist URL instead.");
    }
    if (line.startsWith("#EXTM3U")) {
      const a = parseAttrs(line);
      header.guideUrls.push(...splitGuideUrls(a["url-tvg"] ?? a["x-tvg-url"] ?? a["tvg-url"]));
      continue;
    }
    if (line.startsWith("#EXTINF")) {
      sawExtinf = true;
      const a = parseAttrs(line);
      const name = (extinfTitle(line) || a["tvg-name"] || "").slice(0, 300);
      const chno = Number(a["tvg-chno"] ?? a["channel-number"]);
      pending = {
        name: name || "Channel",
        group: (a["group-title"] || group || null)?.slice(0, 300) ?? null,
        tvgId: a["tvg-id"] ? a["tvg-id"].slice(0, 300) : null,
        logo: /^https?:\/\//i.test(a["tvg-logo"] ?? "") ? a["tvg-logo"].slice(0, 1000) : null,
        chno: Number.isSafeInteger(chno) && chno > 0 && chno < 1e7 ? chno : null,
      };
      group = null;
      continue;
    }
    if (line.startsWith("#EXTGRP:")) {
      // Usually between #EXTINF and the URL; group-title still wins when both are given.
      const g = line.slice(8).trim().slice(0, 300) || null;
      if (pending) pending.group ??= g;
      else group = g;
      continue;
    }
    if (line.startsWith("#")) continue; // #EXTVLCOPT, #KODIPROP, comments

    // A URL line.
    if (!pending) {
      if (lineNo > 200 && !sawExtinf) break;
      continue;
    }
    if (!/^(https?|rtmps?|rtsp|udp|rtp):\/\//i.test(line)) {
      pending = null;
      continue;
    }
    if (VOD_PATH.test(line) || VOD_EXT.test(line)) {
      skippedVod++;
      pending = null;
      continue;
    }
    entries++;
    await onEntry({ ...pending, url: line.slice(0, 2000) });
    pending = null;
  }
  if (!sawExtinf) throw new PlaylistError("No channels found: this doesn't look like an M3U playlist.");
  return { header, entries, skippedVod };
}

/**
 * Stable 31-bit stream id from the stream URL, so admin edits (hidden, number, guide match) survive
 * re-syncs. Collisions within one playlist are resolved by the caller.
 */
export function streamIdFor(url: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 1) || 1;
}

/** Host + path with credentials and query removed, for showing a playlist URL in the admin UI. */
export function describePlaylistUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.length > 30 ? `${u.pathname.slice(0, 30)}…` : u.pathname;
    return `${u.protocol}//${u.host}${path}${u.search ? "?…" : ""}`;
  } catch {
    return "(invalid URL)";
  }
}
