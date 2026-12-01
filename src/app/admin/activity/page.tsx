import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";

// Player activity now lives in each person's card on Admin -> People. Old links (and older alerts)
// land there, on the right person when ?user= is given.
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ user?: string }> }) {
  await requireAdmin();
  const { user } = await searchParams;
  redirect(user && /^[a-z0-9]+$/i.test(user) ? `/admin/users#user-${user}` : "/admin/users");
}
