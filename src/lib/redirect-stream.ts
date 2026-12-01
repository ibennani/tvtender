import { decryptSecret } from "./crypto";
import { recordPlay } from "./activity";
import { db } from "./db";
import { authenticatePlayer, noStore, playerChannelWhere, providerStreamUrl } from "./player";

/**
 * Shared by /live/... and /timeshift/...: checks the player login and that the channel is
 * visible, then redirects to the provider. Only the redirect passes through this server.
 */
export async function redirectToProvider(
  req: Request,
  kind: "live" | "timeshift",
  username: string,
  password: string,
  file: string,
  middle: string[] = [],
) {
  // Next.js has already URL-decoded the dynamic segments.
  const ctx = await authenticatePlayer(req, username, password);
  if (!ctx) return new Response("Invalid login", noStore({ status: 401 }));

  const m = /^(\d+)(?:\.(ts|m3u8))?$/.exec(file);
  if (!m) return new Response("Not found", noStore({ status: 404 }));
  const hubId = Number(m[1]); // our stable id; the provider gets its own stream id
  const ext = m[2] ?? "ts";

  const visible = await db.channel.findFirst({
    where: { ...playerChannelWhere(ctx), hubId },
    select: { id: true, streamId: true, streamUrlEnc: true, name: true, displayName: true },
  });
  if (!visible) return new Response("Not found", noStore({ status: 404 }));

  // M3U sources: each channel has its own URL from the playlist. No catch-up API there.
  let target: string | null;
  if (ctx.source.type === "M3U") {
    if (kind !== "live" || !visible.streamUrlEnc) return new Response("Not found", noStore({ status: 404 }));
    target = decryptSecret(visible.streamUrlEnc);
  } else {
    target = providerStreamUrl(ctx, kind, [...middle, `${visible.streamId}.${ext}`].join("/"));
  }
  if (!target) return new Response("No server URL configured", noStore({ status: 503 }));
  recordPlay(req, ctx.login.id, `${visible.displayName ?? visible.name}${kind === "timeshift" ? " (catch-up)" : ""}`);
  return new Response(null, noStore({ status: 302, headers: { Location: target } }));
}
