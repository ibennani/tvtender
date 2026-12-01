// Open and recently resolved admin alerts as JSON. For now it uses the admin's website session; a
// future phone app will read this to show native notifications.
import { getSession } from "@/lib/auth";
import { openAlerts, resolvedAlerts } from "@/lib/alerts";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  if (!session || session.user.role !== "ADMIN") {
    return Response.json({ error: "admin login required" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const [open, resolved] = await Promise.all([openAlerts(), resolvedAlerts(7)]);
  const shape = (a: (typeof open)[number]) => ({
    id: a.id,
    key: a.key,
    kind: a.kind,
    title: a.title,
    detail: a.detail,
    href: a.href,
    openedAt: a.openedAt,
    lastSeenAt: a.lastSeenAt,
    resolvedAt: a.resolvedAt,
  });
  return Response.json({ open: open.map(shape), resolved: resolved.map(shape) }, { headers: { "Cache-Control": "no-store" } });
}
