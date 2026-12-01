// Catch-up: /timeshift/{user}/{pass}/{duration}/{start}/{stream_id}.ts -> 302 to the provider.
import { noStore } from "@/lib/player";
import { redirectToProvider } from "@/lib/redirect-stream";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ path: string[] }> };

async function handle(req: Request, { params }: Params) {
  const { path } = await params;
  if (path.length !== 5) return new Response("Not found", noStore({ status: 404 }));
  const [username, password, duration, start, file] = path;
  if (!/^\d+$/.test(duration) || !/^[\d:-]+$/.test(start)) return new Response("Not found", noStore({ status: 404 }));
  return redirectToProvider(req, "timeshift", username, password, file, [duration, start]);
}

export const GET = handle;
export const HEAD = handle;
