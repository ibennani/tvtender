// HDHomeRun stream address: /hdhr/<token>/auto/v<id> -> 302 to the provider, like /live/… Video never
// passes through this server. The id is the TV id from the lineup (the same ids as the Xtream output).
import { authenticateHdhr, noStore } from "@/lib/player";
import { redirectForLogin } from "@/lib/redirect-stream";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string; file: string }> };

async function handle(req: Request, { params }: Params) {
  const { token, file } = await params;
  const m = /^v(\d+)$/.exec(file);
  if (!m) return new Response("Not found", noStore({ status: 404 }));
  const ctx = await authenticateHdhr(req, token, true);
  if (!ctx) return new Response("Invalid login", noStore({ status: 401 }));
  return redirectForLogin(req, ctx, "live", `${m[1]}.ts`);
}

export const GET = handle;
export const HEAD = handle;
