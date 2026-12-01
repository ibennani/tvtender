// /live/{user}/{pass}/{stream_id}.{ts|m3u8} -> 302 to the provider.
import { redirectToProvider } from "@/lib/redirect-stream";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ username: string; password: string; file: string }> };

async function handle(req: Request, { params }: Params) {
  const { username, password, file } = await params;
  return redirectToProvider(req, "live", username, password, file);
}

export const GET = handle;
export const HEAD = handle;
