// Download of a player's saved channel list as an extended M3U: a backup that loads back in on the
// Channels page, and a playlist that plays in any IPTV app (the links use this player's login).
import { requireAdmin } from "@/lib/auth";
import { listToM3u, listedChannels } from "@/lib/channel-list";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { guideId, playerChannelName } from "@/lib/epg/serve";
import { playerLogo } from "@/lib/logos";
import { noStore, publicUrl } from "@/lib/player";
import { tvIdOverrides } from "@/lib/tv-ids";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const login = await db.playerLogin.findUnique({
    where: { id },
    select: { id: true, name: true, username: true, passwordEnc: true, sourceId: true, source: { select: { preferFreeLogos: true } } },
  });
  if (!login) return new Response("Not found", noStore({ status: 404 }));

  const base = publicUrl(req);
  const u = encodeURIComponent(login.username);
  const p = encodeURIComponent(decryptSecret(login.passwordEnc));
  const now = new Date();
  const list = await listedChannels(login.id, login.sourceId);
  // The ids this TV sees (they differ from the hubIds after a move to another playlist).
  const ids = await tvIdOverrides(login.id, login.sourceId);
  const body = listToM3u(
    list.map((l) => ({
      number: l.number,
      group: l.group,
      name: playerChannelName(l.channel, now),
      sourceName: l.channel.name,
      category: l.channel.category?.name ?? null,
      guideId: guideId(l.channel),
      logo: playerLogo(l.channel, login.source.preferFreeLogos),
      url: `${base}/live/${u}/${p}/${ids.get(l.channel.id) ?? l.channel.hubId}.ts`,
    })),
    `${base}/xmltv.php?username=${u}&password=${p}`,
  );
  const file = `${login.name.replace(/[^\w -]+/g, "").trim().replace(/\s+/g, "-") || "player"}-channels.m3u`;
  return new Response(
    body,
    noStore({
      headers: {
        "Content-Type": "audio/x-mpegurl; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file}"`,
      },
    }),
  );
}
