// Batch "Test playlists" (Admin -> Sources -> Test playlists): checks pasted M3U / Xtream links one by
// one without saving anything. Xtream logins (get.php?username=…&password=…) get an account check;
// the playlist itself is downloaded to a temp file and counted (always for plain M3U links, on
// request for Xtream ones). Video is never fetched.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadTo } from "./epg/xmltv";
import { PlaylistError, describePlaylistUrl, readPlaylist } from "./m3u";
import { describeFetchError, probeAccount, probeLiveCategories, USER_AGENT, XtreamError } from "./xtream";

export const MAX_SCAN_URLS = 100;
const PLAYLIST_TIMEOUT_MS = 60_000;

export type ScanResult = {
  /** Host and username only: the password is never echoed back. */
  label: string;
  ok: boolean;
  kind: "xtream" | "m3u" | null;
  /** Xtream account status, e.g. "Active", "Expired", "Banned". */
  status?: string;
  trial?: boolean;
  expiresAt?: string | null;
  maxConnections?: number | null;
  activeConnections?: number | null;
  categories?: number | null;
  channels?: number | null;
  groups?: number | null;
  hasGuide?: boolean;
  /** Something worth knowing even though it works (e.g. M3U download blocked). */
  note?: string;
  error?: string;
  ms: number;
};

function xtreamLogin(u: URL) {
  const username = u.searchParams.get("username");
  const password = u.searchParams.get("password");
  if (!username || !password || !/\/(get|player_api)\.php$/i.test(u.pathname)) return null;
  return { base: `${u.protocol}//${u.host}`, username, password };
}

export function labelFor(input: string): string {
  try {
    const u = new URL(input);
    const x = xtreamLogin(u);
    return x ? `${u.host} · ${x.username}` : describePlaylistUrl(input);
  } catch {
    return input.slice(0, 60);
  }
}

async function countPlaylist(url: string) {
  const dir = await mkdtemp(join(tmpdir(), "m3u-scan-"));
  try {
    const path = join(dir, "playlist.m3u");
    try {
      await downloadTo(url, path, USER_AGENT, PLAYLIST_TIMEOUT_MS);
    } catch (err) {
      const m = describeFetchError(err);
      const hint = /HTTP (401|403)\b/.test(m) ? " (login rejected?)" : /HTTP (884|[6-9]\d\d)\b/.test(m) ? " (provider blocks M3U downloads)" : "";
      throw new PlaylistError(`Playlist download failed: ${m}${hint}`);
    }
    const groups = new Set<string>();
    const { header, entries } = await readPlaylist(path, async (e) => {
      if (e.group) groups.add(e.group);
    });
    return { channels: entries, groups: groups.size, hasGuide: header.guideUrls.length > 0 };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const msg = (err: unknown) => (err instanceof XtreamError || err instanceof PlaylistError ? err.message : describeFetchError(err)).slice(0, 300);

export async function scanPlaylist(input: string, opts: { countChannels: boolean }): Promise<ScanResult> {
  const started = Date.now();
  const label = labelFor(input);
  const done = (r: Omit<ScanResult, "label" | "ms">): ScanResult => ({ label, ms: Date.now() - started, ...r });

  let u: URL;
  try {
    u = new URL(input);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
  } catch {
    return done({ ok: false, kind: null, error: "Not a valid http(s) URL" });
  }

  const x = xtreamLogin(u);
  if (x) {
    try {
      const info = await probeAccount(x.base, x.username, x.password);
      const active = /^active$/i.test(info.status) && (!info.expiresAt || info.expiresAt.getTime() > Date.now());
      const r: ScanResult = {
        label,
        ms: 0,
        ok: active,
        kind: "xtream",
        status: info.status,
        trial: info.trial,
        expiresAt: info.expiresAt?.toISOString() ?? null,
        maxConnections: info.maxConnections,
        activeConnections: info.activeConnections,
        error: active ? undefined : /^active$/i.test(info.status) ? "Subscription has expired" : `Account is ${info.status.toLowerCase()}`,
      };
      r.categories = await probeLiveCategories(x.base, x.username, x.password).catch(() => null);
      if (active && opts.countChannels) {
        try {
          Object.assign(r, await countPlaylist(input));
        } catch (err) {
          r.note = `Xtream login works, but ${msg(err).replace(/^Playlist/, "the playlist")}`;
        }
      }
      return { ...r, ms: Date.now() - started };
    } catch (err) {
      if (err instanceof XtreamError) return done({ ok: false, kind: "xtream", error: err.message });
      // Not an Xtream API (or it's down): fall through and try it as a plain playlist.
      try {
        const counted = await countPlaylist(input);
        return done({ ok: counted.channels > 0, kind: "m3u", ...counted, note: `Xtream API didn't answer (${msg(err)}); the playlist works` });
      } catch (err2) {
        const a = msg(err), b = msg(err2).replace(/^Playlist download failed: /, "");
        return done({ ok: false, kind: "xtream", error: a === b ? a : `${a}; playlist: ${b}` });
      }
    }
  }

  try {
    const counted = await countPlaylist(input);
    return done({ ok: counted.channels > 0, kind: "m3u", ...counted, error: counted.channels ? undefined : "No live channels" });
  } catch (err) {
    return done({ ok: false, kind: "m3u", error: msg(err) });
  }
}
