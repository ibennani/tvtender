"use server";

// Per-channel logo choice and the per-source "prefer free logos" setting. Logos are URLs only.
import { invalidateLists } from "@/lib/list-cache";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Back to the logos page the form came from (same filters and page), never anywhere else. */
function backTo(sourceId: string, back: string, extra = "") {
  const base = `/admin/sources/${sourceId}/logos`;
  const path = back.startsWith(`${base}?`) || back === base ? back : base;
  return extra ? `${path}${path.includes("?") ? "&" : "?"}${extra}` : path;
}

/** value: "auto" (clear), "none", "provider" | "library" | "org" | "guide" | "team" (pin that logo), or "url" with a custom URL. */
export async function setChannelLogo(formData: FormData) {
  const admin = await requireAdmin();
  const channel = await db.channel.findUnique({
    where: { id: str(formData, "id") },
    select: { id: true, sourceId: true, name: true, logo: true, libraryLogo: true, orgLogo: true, guideLogo: true, teamLogo: true },
  });
  if (!channel) redirect("/admin/sources");
  const back = str(formData, "back");
  const value = str(formData, "value");

  let override: string | null;
  if (value === "auto") override = null;
  else if (value === "none") override = "none";
  else if (value === "provider") override = channel.logo;
  else if (value === "library") override = channel.libraryLogo;
  else if (value === "org") override = channel.orgLogo;
  else if (value === "guide") override = channel.guideLogo;
  else if (value === "team") override = channel.teamLogo;
  else {
    const url = str(formData, "url").slice(0, 1000);
    if (!/^https?:\/\/[^\s]+$/i.test(url)) redirect(backTo(channel.sourceId, back, "error=logourl"));
    override = url;
  }
  await db.channel.update({ where: { id: channel.id }, data: { logoOverride: override } });
  invalidateLists(channel.sourceId);
  await audit(admin.userId, "channel.logo", channel.id, { name: channel.name, logo: override ?? "auto" });
  revalidatePath(`/admin/sources/${channel.sourceId}/logos`);
  redirect(backTo(channel.sourceId, back));
}

export async function setPreferFreeLogos(formData: FormData) {
  const admin = await requireAdmin();
  const id = str(formData, "sourceId");
  const on = str(formData, "on") === "1";
  await db.source.update({ where: { id }, data: { preferFreeLogos: on } });
  invalidateLists(id);
  await audit(admin.userId, "source.preferFreeLogos", id, { on });
  revalidatePath(`/admin/sources/${id}/logos`);
  redirect(backTo(id, str(formData, "back")));
}
