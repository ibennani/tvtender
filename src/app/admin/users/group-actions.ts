"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";

// Groups of people, e.g. Family or Friends. They only organise the admin pages.

const nameFrom = (f: FormData) => String(f.get("name") ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
const taken = async (name: string, except?: string) =>
  !!(await db.userGroup.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(except ? { id: { not: except } } : {}) } }));

export async function createGroup(formData: FormData) {
  const admin = await requireAdmin();
  const name = nameFrom(formData);
  if (!name) redirect("/admin/settings?error=groupName#groups");
  if (await taken(name)) redirect("/admin/settings?error=groupExists#groups");
  const g = await db.userGroup.create({ data: { name } });
  await audit(admin.userId, "group.create", g.id, { name });
  revalidatePath("/admin/users");
  redirect("/admin/settings?ok=groupAdded#groups");
}

export async function renameGroup(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const name = nameFrom(formData);
  if (!name) redirect("/admin/settings?error=groupName#groups");
  if (await taken(name, id)) redirect("/admin/settings?error=groupExists#groups");
  const before = await db.userGroup.update({ where: { id }, data: { name } });
  await audit(admin.userId, "group.rename", id, { name: before.name });
  revalidatePath("/admin/users");
  revalidatePath("/admin/sources");
  redirect("/admin/settings?ok=groupRenamed#groups");
}

/** People in it become ungrouped; nothing else changes. */
export async function deleteGroup(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const g = await db.userGroup.delete({ where: { id }, include: { _count: { select: { users: true } } } }).catch(() => null);
  if (g) await audit(admin.userId, "group.delete", id, { name: g.name, people: g._count.users });
  revalidatePath("/admin/sources");
  revalidatePath("/admin/users");
  redirect("/admin/settings?ok=groupDeleted#groups");
}

/** The Group dropdown on a person's card (saves on change). Empty value = no group. */
export async function setUserGroup(formData: FormData) {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const groupId = String(formData.get("groupId") ?? "") || null;
  if (groupId && !(await db.userGroup.findUnique({ where: { id: groupId }, select: { id: true } }))) redirect("/admin/users");
  await db.user.update({ where: { id: userId }, data: { groupId } });
  await audit(admin.userId, "user.group", userId, { groupId });
  revalidatePath("/admin/sources");
  const back = String(formData.get("back") ?? "");
  redirect(`/admin/users${back ? `?group=${encodeURIComponent(back)}` : ""}#user-${userId}`);
}
