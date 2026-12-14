// HDHomeRun emulation for DVR apps (Plex, Jellyfin, …). Each player login is one "tuner box": it has its
// own address, /hdhr/<token>/…, and its own lineup, the channels that login may see. Numbers are the XMLTV
// ids, so the guide that the login already has (xmltv.php) lines up with the channels. Streams are
// redirects to the provider, like the Xtream and M3U outputs: video never passes through here.
import { createHash } from "node:crypto";
import { listedChannels, OUTPUT_SELECT, type OutputChannel } from "./channel-list";
import { db } from "./db";
import { guideId, playerChannelName } from "./epg/serve";
import { visibleChannelWhere, type PlayerContext } from "./player";
import { tvIdOverrides } from "./tv-ids";

const PAGE = 2000;

/** Eight hex digits, the form DVR apps expect for a device id. Stable per login. */
export function hdhrDeviceId(loginId: string): string {
  return createHash("sha256").update(`hdhr:${loginId}`).digest("hex").slice(0, 8).toUpperCase();
}

const root = (base: string, token: string) => `${base}/hdhr/${token}`;

/** discover.json: what the app reads first. Tuners = the connections the provider allows. */
export function hdhrDiscover(base: string, token: string, ctx: PlayerContext) {
  return {
    FriendlyName: `TV Tender: ${ctx.login.name}`,
    ModelNumber: "HDHR3-CC",
    FirmwareName: "hdhomerun3_cablecard",
    FirmwareVersion: "20150826",
    DeviceID: hdhrDeviceId(ctx.login.id),
    DeviceAuth: "tv-tender",
    BaseURL: root(base, token),
    LineupURL: `${root(base, token)}/lineup.json`,
    TunerCount: Math.max(1, ctx.source.maxConnections ?? 1),
  };
}

/** lineup_status.json: nothing is ever scanned here; the lineup is always ready. */
export const hdhrLineupStatus = { ScanInProgress: 0, ScanPossible: 0, Source: "Cable", SourceList: ["Cable"] };

const xmlEscape = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** device.xml: the description some apps fetch before they trust a device. */
export function hdhrDeviceXml(base: string, token: string, ctx: PlayerContext): string {
  const d = hdhrDiscover(base, token, ctx);
  return `<?xml version="1.0" encoding="UTF-8"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <specVersion><major>1</major><minor>0</minor></specVersion>
  <URLBase>${xmlEscape(base)}</URLBase>
  <device>
    <deviceType>urn:schemas-upnp-org:device:MediaServer:1</deviceType>
    <friendlyName>${xmlEscape(d.FriendlyName)}</friendlyName>
    <manufacturer>Silicondust</manufacturer>
    <modelName>${d.ModelNumber}</modelName>
    <modelNumber>${d.ModelNumber}</modelNumber>
    <serialNumber>${d.DeviceID}</serialNumber>
    <UDN>uuid:${d.DeviceID}</UDN>
  </device>
</root>
`;
}

/**
 * lineup.json, streamed in pages (a provider can list far more channels than fit in memory at once).
 * A channel's GuideNumber is its guide id, so the guide lines up. Plex can't take two channels on one
 * number, so the first channel with a given guide id gets it. A channel with no guide id, or whose guide id
 * an earlier channel already has, is still listed, with its channel number as GuideNumber (position + 1 on
 * the login's own list, otherwise its place in the lineup). It just has no guide of its own.
 */
export async function hdhrLineup(base: string, token: string, ctx: PlayerContext): Promise<Response> {
  const tvIds = await tvIdOverrides(ctx.login.id, ctx.source.id);
  const now = new Date();
  const seen = new Set<string>();
  let any = false;
  const item = (c: OutputChannel, channelNumber: number): string => {
    const guide = guideId(c);
    const number = guide && !seen.has(guide) ? guide : String(channelNumber);
    // Only a numeric guide id equal to this channel number could get here; none exists in practice.
    if (seen.has(number)) return "";
    seen.add(number);
    const json = JSON.stringify({
      GuideNumber: number,
      GuideName: playerChannelName(c, now),
      URL: `${root(base, token)}/auto/v${tvIds.get(c.id) ?? c.hubId}`,
    });
    const piece = (any ? "," : "") + json;
    any = true;
    return piece;
  };

  const enc = new TextEncoder();
  let started = false;
  let cursor: string | undefined;
  const custom = ctx.login.customList ? await listedChannels(ctx.login.id, ctx.source.id) : null;
  let place = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(enc.encode("["));
      }
      if (custom) {
        controller.enqueue(enc.encode(custom.map((l) => item(l.channel, l.number)).join("") + "]"));
        controller.close();
        return;
      }
      const rows = await db.channel.findMany({
        where: visibleChannelWhere(ctx.source.id),
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        take: PAGE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: OUTPUT_SELECT,
      });
      const chunk = rows.map((c) => item(c, ++place)).join("");
      if (chunk) controller.enqueue(enc.encode(chunk));
      if (rows.length < PAGE) {
        controller.enqueue(enc.encode("]"));
        controller.close();
      } else {
        cursor = rows[rows.length - 1].id;
      }
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
