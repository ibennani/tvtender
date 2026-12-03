"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { destroySession, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/ratelimit";
import { testSource } from "@/lib/sync";

/**
 * "Check now" on the home page: asks the provider right away (one account-info API call for Xtream,
 * a playlist download for M3U). Owners can check their own sources, admins any source.
 */
export async function checkSourceNow(formData: FormData) {
  const session = await requireUser();
  const id = String(formData.get("id") ?? "");
  const source = await db.source.findUnique({ where: { id }, select: { ownerUserId: true, enabled: true } });
  const allowed = source && (session.user.role === "ADMIN" || source.ownerUserId === session.userId);
  if (!allowed) redirect("/?error=check");
  // A paused source isn't checked, and a check in the last minute is recent enough.
  if (source.enabled && rateLimit(`check:${id}`, 1, 60_000)) {
    if (!rateLimit(`check-user:${session.userId}`, 10, 15 * 60_000)) redirect("/?error=checkrate");
    await testSource(id);
  }
  revalidatePath("/");
  redirect(`/#s-${encodeURIComponent(id)}`);
}

export async function logout() {
  await destroySession();
  redirect("/login");
}

/** Renames a source. Admins can rename any source; other users only sources they own. */
export async function renameSource(formData: FormData) {
  const session = await requireUser();
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "").trim().slice(0, 80);
  const back = String(formData.get("back") ?? "");
  // Only redirect back to known pages.
  const target = back === "/account" || back === "/admin/sources" || back === `/admin/sources/${id}` || back === `/admin/sources/${id}/settings` ? back : "/account";

  const source = await db.source.findUnique({ where: { id }, select: { ownerUserId: true, name: true } });
  const allowed = source && (session.user.role === "ADMIN" || source.ownerUserId === session.userId);
  if (!allowed) redirect(`${target}?error=rename`);
  if (!name) redirect(`${target}?error=name`);
  if (name !== source.name) {
    await db.source.update({ where: { id }, data: { name } });
    await audit(session.userId, "source.rename", id, { from: source.name, to: name });
  }
  revalidatePath(target);
  redirect(`${target}?ok=renamed`);
}
