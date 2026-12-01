"use server";

// Admin → Settings: the guide section (days kept, tv-logos library, ignore words).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { requestGuideRefresh } from "@/lib/epg/refresh";
import { clampDays, guideSettings, loadGuideSettings, parseIgnoreWords } from "@/lib/guide-settings";

export async function saveGuideSettings(formData: FormData) {
  const admin = await requireAdmin();
  const days = Number(formData.get("guideDays"));
  if (!Number.isFinite(days) || days < 1) redirect("/admin/settings?error=days#guide");
  const next = {
    guideDays: clampDays(days),
    logoLibrary: formData.get("logoLibrary") === "on",
    ignoreWords: parseIgnoreWords(String(formData.get("words") ?? "")),
  };
  const before = await guideSettings();
  await db.guideSettings.upsert({ where: { id: 1 }, create: { id: 1, ...next }, update: next });
  const changed =
    before.guideDays !== next.guideDays ||
    before.logoLibrary !== next.logoLibrary ||
    JSON.stringify(before.ignoreWords) !== JSON.stringify(next.ignoreWords);
  await loadGuideSettings();
  if (changed) {
    await audit(admin.userId, "settings.guide", undefined, next);
    const sources = await db.source.findMany({ where: { enabled: true }, select: { id: true } });
    for (const s of sources) await requestGuideRefresh(s.id);
  }
  revalidatePath("/admin/settings");
  revalidatePath("/admin/guides");
  redirect(`/admin/settings?ok=${changed ? "guide" : "guideSame"}#guide`);
}
