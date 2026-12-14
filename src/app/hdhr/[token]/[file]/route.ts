// HDHomeRun address of one player login: /hdhr/<token>/discover.json, lineup.json, lineup_status.json and
// device.xml (see src/lib/hdhomerun.ts). The token is the secret; a wrong or revoked one gets nothing.
import { noStore, authenticateHdhr, publicUrl } from "@/lib/player";
import { hdhrDeviceXml, hdhrDiscover, hdhrLineup, hdhrLineupStatus } from "@/lib/hdhomerun";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string; file: string }> };

const FILES = new Set(["discover.json", "lineup.json", "lineup_status.json", "device.xml"]);

async function handle(req: Request, { params }: Params) {
  const { token, file } = await params;
  if (!FILES.has(file)) return new Response("Not found", noStore({ status: 404 }));
  const ctx = await authenticateHdhr(req, token, false);
  if (!ctx) return new Response("Invalid login", noStore({ status: 401 }));
  const base = publicUrl(req);
  switch (file) {
    case "discover.json":
      return Response.json(hdhrDiscover(base, token, ctx), noStore());
    case "lineup_status.json":
      return Response.json(hdhrLineupStatus, noStore());
    case "device.xml":
      return new Response(hdhrDeviceXml(base, token, ctx), noStore({ headers: { "Content-Type": "application/xml; charset=utf-8" } }));
    default:
      return hdhrLineup(base, token, ctx);
  }
}

export const GET = handle;
export const HEAD = handle;
