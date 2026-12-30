"use server";

import { invalidateLists } from "@/lib/list-cache";
import { revalidatePath } from "next/cache";
import { carriedParam, carryFixes } from "@/lib/carry-fixes";
import { keepTvIds, snapshotTvIds, tvIdsParam } from "@/lib/tv-ids";
import { relinkLists } from "@/lib/channel-list";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { applyBulkCategories, showCategories, skipCategories } from "@/lib/ops/categories";
import { categoryGroup } from "@/lib/categories";
import { createPlayer, revokePlayer } from "@/lib/ops/players";
import { requestGuideRefresh } from "@/lib/epg/refresh";
import { encryptSecret } from "@/lib/crypto";
import { makeSetupLink } from "@/lib/setup-link";
import { CODE_DAYS, newSetupCode, normalizeSetupCode, setupCodeHash, tvAppsOn } from "@/lib/tv-apps";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

// ---------- Player logins ----------

export async function createPlayerLogin(formData: FormData) {
  const admin = await requireAdmin();
  const sourceId = str(formData, "sourceId");
  const userId = str(formData, "userId");
  const made = await createPlayer(admin.userId, { sourceId, name: str(formData, "name"), userId });
  if ("error" in made) {
    if (made.error === "not_found") redirect("/admin/sources");
    if (made.error === "move") redirect(`/admin/users?error=move#user-${userId}`);
    redirect(`/admin/sources/${sourceId}?error=unassigned#owner`);
  }
  const { login, claimed } = made;
  if (claimed) {
    revalidatePath("/admin/sources");
    revalidatePath("/admin");
  }
  if (str(formData, "back") === "home") {
    // "Set up your first TV" on Home goes straight on to connecting it.
    await makeSetupLink(login.id);
    revalidatePath("/admin");
    redirect("/admin");
  }
  if (str(formData, "back") === "users") redirect(`/admin/users?ok=${claimed ? "tvClaimed" : "tv"}&tv=${login.id}#user-${login.userId}`);
  redirect(`/admin/sources/${sourceId}/players?ok=login`);
}

export async function revokePlayerLogin(formData: FormData) {
  const admin = await requireAdmin();
  const id = str(formData, "id");
  const login = await revokePlayer(admin.userId, id);
  revalidatePath(`/admin/sources/${login.sourceId}`);
  revalidatePath("/admin/users");
}

export async function deletePlayerLogin(formData: FormData) {
  const admin = await requireAdmin();
  const id = str(formData, "id");
  const login = await db.playerLogin.delete({ where: { id } });
  invalidateLists(login.sourceId, { loginId: login.id });
  await audit(admin.userId, "player_login.delete", id);
  revalidatePath(`/admin/sources/${login.sourceId}`);
}

/**
 * Points a player login at another of its person's playlists, or at an unassigned one, which then
 * becomes theirs. The username and password stay the same, so the TV app keeps working without being
 * set up again (it just reloads the channel list).
 */
export async function movePlayerLogin(formData: FormData) {
  const admin = await requireAdmin();
  const id = str(formData, "id");
  const to = str(formData, "sourceId");
  const back = ["from", "users"].includes(str(formData, "back")) ? str(formData, "back") : "to";
  const login = await db.playerLogin.findUniqueOrThrow({ where: { id }, select: { id: true, userId: true, sourceId: true, name: true } });
  const target = await db.source.findUnique({ where: { id: to }, select: { id: true, ownerUserId: true } });
  const fail = (): never =>
    redirect(back === "users" ? `/admin/users?error=move#user-${login.userId}` : `/admin/sources/${login.sourceId}/players?error=move`);
  // Logins belong to their person, so they point only at that person's playlists. An unassigned
  // playlist is claimed for the person on the way: picking it for their TV gives it to them.
  if (!target || (target.ownerUserId !== null && target.ownerUserId !== login.userId)) return fail();
  let claimed = false;
  let fixes: string | null = null;
  let ids: string | null = null;
  if (target.id !== login.sourceId) {
    // The ids the TV sees now, so its favourites can follow it (taken before it points elsewhere).
    const snap = await snapshotTvIds(id).catch((err) => (console.error("[tv ids]", err), []));
    if (target.ownerUserId === null) {
      claimed = await db.$transaction(async (tx) => {
        // Only if it's still unassigned (someone may have given it away meanwhile).
        const n = await tx.source.updateMany({ where: { id: target.id, ownerUserId: null }, data: { ownerUserId: login.userId } });
        if (n.count === 0) return false;
        await tx.playerLogin.deleteMany({ where: { sourceId: target.id, revokedAt: { not: null } } });
        await tx.playerLogin.update({ where: { id }, data: { sourceId: target.id } });
        return true;
      });
      if (!claimed) return fail();
      await audit(admin.userId, "source.assign", target.id, { from: null, to: login.userId, via: "player" });
    } else {
      await db.playerLogin.update({ where: { id }, data: { sourceId: target.id } });
    }
    await audit(admin.userId, "player_login.move", id, { name: login.name, from: login.sourceId, to: target.id });
    invalidateLists(login.sourceId, { loginId: id });
    invalidateLists(target.id);
    // The admin's fixes on the old playlist come along (fills blanks only; never fails the move).
    fixes = carriedParam(await carryFixes(login.sourceId, target.id).catch((err) => (console.error("[fixes]", err), null)));
    // Its own channel list, if any, is matched to the new playlist's channels by name.
    await relinkLists(target.id, [id]).catch((err) => console.error("[lists]", err));
    // The new playlist's matching channels keep their old ids on this TV.
    ids = tvIdsParam(await keepTvIds(id, target.id, snap).catch((err) => (console.error("[tv ids]", err), null)));
  }
  revalidatePath(`/admin/sources/${login.sourceId}`);
  revalidatePath(`/admin/sources/${target.id}`);
  revalidatePath("/admin/users");
  revalidatePath("/admin/sources");
  revalidatePath("/admin");
  const ok = `${claimed ? "movedClaimed" : "moved"}${fixes ? `&fixes=${fixes}` : ""}${ids ? `&ids=${ids}` : ""}`;
  if (back === "users") redirect(`/admin/users?ok=${ok}#user-${login.userId}`);
  redirect(`/admin/sources/${back === "from" ? login.sourceId : target.id}/players?ok=${ok}`);
}

// ---------- Categories ----------

/** "Don't import any hidden category": the one-click clean-up. */
export async function skipHiddenCategories(formData: FormData) {
  const admin = await requireAdmin();
  const sourceId = str(formData, "sourceId");
  const ids = (await db.category.findMany({ where: { sourceId, hidden: true, skipped: false }, select: { id: true } })).map((c) => c.id);
  const count = await skipCategories(sourceId, ids);
  await audit(admin.userId, "categories.skip", sourceId, { scope: "hidden", count });
  await requestGuideRefresh(sourceId);
  redirect(`/admin/sources/${sourceId}/categories?ok=${count}&did=skip`);
}

/**
 * Bulk show/hide/don't import. Optional `group` limits it to one group code (e.g. US); `q` is a comma-separated
 * keyword filter. scope: "matching" (group + q), "others" (in the group/source but NOT matching q), "all".
 */
export async function bulkCategories(formData: FormData) {
  const admin = await requireAdmin();
  const sourceId = str(formData, "sourceId");
  const q = str(formData, "q");
  const group = str(formData, "group");
  const mode = str(formData, "mode");
  const scope = str(formData, "scope");
  const { count } = await applyBulkCategories(admin.userId, {
    sourceId,
    q,
    group,
    mode: mode === "skip" || mode === "show" ? mode : "hide",
    scope,
  });
  const back = new URLSearchParams({
    ...(group ? { group } : {}),
    ...(q ? { q } : {}),
    ok: String(count),
    ...(mode === "skip" ? { did: "skip" } : {}),
  });
  redirect(`/admin/sources/${sourceId}/categories?${back}`);
}

/** Group picker save: groups newly ticked are shown in full, groups newly unticked are hidden. */
export async function applyCategoryGroups(formData: FormData) {
  const admin = await requireAdmin();
  const sourceId = str(formData, "sourceId");
  const show = new Set(formData.getAll("show").map(String));
  const was = new Set(formData.getAll("was").map(String));

  const cats = await db.category.findMany({ where: { sourceId }, select: { id: true, name: true } });
  const toShow: string[] = [];
  const toHide: string[] = [];
  for (const c of cats) {
    const g = categoryGroup(c.name);
    if (show.has(g) && !was.has(g)) toShow.push(c.id);
    else if (!show.has(g) && was.has(g)) toHide.push(c.id);
  }
  await showCategories(sourceId, toShow);
  await db.category.updateMany({ where: { id: { in: toHide } }, data: { hidden: true } });
  invalidateLists(sourceId);
  await audit(admin.userId, "categories.groups", sourceId, { show: [...show], shown: toShow.length, hidden: toHide.length });
  await requestGuideRefresh(sourceId);
  redirect(`/admin/sources/${sourceId}/categories?ok=${toShow.length + toHide.length}`);
}

export async function toggleCategory(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  const cat = await db.category.findUniqueOrThrow({ where: { id } });
  if (cat.hidden) await showCategories(cat.sourceId, [id]);
  else await db.category.update({ where: { id }, data: { hidden: true } });
  invalidateLists(cat.sourceId);
  await requestGuideRefresh(cat.sourceId);
  revalidatePath(`/admin/sources/${cat.sourceId}/categories`);
}

/** One category to "Don't import". */
export async function skipCategory(formData: FormData) {
  const admin = await requireAdmin();
  const id = str(formData, "id");
  const cat = await db.category.findUniqueOrThrow({ where: { id } });
  await skipCategories(cat.sourceId, [id]);
  await audit(admin.userId, "categories.skip", cat.sourceId, { name: cat.name });
  await requestGuideRefresh(cat.sourceId);
  revalidatePath(`/admin/sources/${cat.sourceId}/categories`);
}

/** New categories start visible, hidden, or not imported. */
export async function setNewCategories(formData: FormData) {
  await requireAdmin();
  const sourceId = str(formData, "sourceId");
  const value = str(formData, "value");
  await db.source.update({
    where: { id: sourceId },
    data: { hideNewCategories: value === "hidden", skipNewCategories: value === "skip" },
  });
  revalidatePath(`/admin/sources/${sourceId}/categories`);
}

// ---------- TV Tender app setup codes (Settings → TV Tender apps) ----------

/** People → player details → "Create setup code" (or "New code"): replaces any code the player had. */
export async function createAppCode(formData: FormData) {
  const admin = await requireAdmin();
  const id = str(formData, "id");
  if (!(await tvAppsOn())) redirect("/admin/users?error=appsOff");
  const code = newSetupCode();
  const login = await db.playerLogin.update({
    where: { id, revokedAt: null },
    data: {
      appCodeHash: setupCodeHash(normalizeSetupCode(code)!),
      appCodeEnc: encryptSecret(code),
      appCodeExpiresAt: new Date(Date.now() + CODE_DAYS * 86_400_000),
    },
    select: { id: true, userId: true },
  });
  await audit(admin.userId, "player_login.app_code", login.id);
  redirect(`/admin/users?ok=appCode&tv=${login.id}#user-${login.userId}`);
}

/** People → player details → "Cancel code". */
export async function cancelAppCode(formData: FormData) {
  const admin = await requireAdmin();
  const id = str(formData, "id");
  const login = await db.playerLogin.update({
    where: { id },
    data: { appCodeHash: null, appCodeEnc: null, appCodeExpiresAt: null },
    select: { id: true, userId: true },
  });
  await audit(admin.userId, "player_login.app_code_cancel", login.id);
  redirect(`/admin/users?ok=appCodeCancelled&tv=${login.id}#user-${login.userId}`);
}
