"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { hashPassword, requireAdmin } from "@/lib/auth";
import { evaluateAlerts } from "@/lib/alerts";
import { db } from "@/lib/db";

const MIN_PASSWORD = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const emailFrom = (formData: FormData) => String(formData.get("email") ?? "").trim().toLowerCase();

/** The Group picked in an Add person form, if it still exists. */
async function groupFrom(formData: FormData) {
  const id = String(formData.get("groupId") ?? "");
  if (!id) return null;
  return (await db.userGroup.findUnique({ where: { id }, select: { id: true } }))?.id ?? null;
}

async function emailTaken(email: string, exceptUserId?: string) {
  const u = await db.user.findUnique({ where: { email }, select: { id: true } });
  return u != null && u.id !== exceptUserId;
}

/** A user who can sign in to the website. */
export async function createUser(formData: FormData) {
  const admin = await requireAdmin();
  const email = emailFrom(formData);
  const name = String(formData.get("name") ?? "").trim() || null;
  const password = String(formData.get("password") ?? "");
  const role = formData.get("role") === "ADMIN" ? "ADMIN" : "USER";

  if (!EMAIL_RE.test(email)) redirect("/admin/users?error=email");
  if (password.length < MIN_PASSWORD) redirect("/admin/users?error=password");
  if (await emailTaken(email)) redirect("/admin/users?error=exists");

  const user = await db.user.create({
    data: {
      email,
      name,
      role,
      passwordHash: await hashPassword(password),
      groupId: await groupFrom(formData),
      profiles: { create: { name: name ?? email.split("@")[0] } },
    },
  });
  await audit(admin.userId, "user.create", user.id, { email, role });
  redirect("/admin/users?ok=created");
}

/** A managed user: just a name; the admin runs their sources and TV logins, no website login. */
export async function createManagedUser(formData: FormData) {
  const admin = await requireAdmin();
  const name = String(formData.get("name") ?? "").trim().slice(0, 100);
  const email = emailFrom(formData) || null;

  if (!name) redirect("/admin/users?error=name");
  if (email && !EMAIL_RE.test(email)) redirect("/admin/users?error=email");
  if (email && (await emailTaken(email))) redirect("/admin/users?error=exists");

  const user = await db.user.create({
    data: { name, email, role: "USER", passwordHash: null, groupId: await groupFrom(formData), profiles: { create: { name } } },
  });
  await audit(admin.userId, "user.create", user.id, { managed: true, name });
  redirect(`/admin/users?ok=createdManaged#user-${user.id}`);
}

export async function setUserDisabled(formData: FormData) {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const disabled = formData.get("disabled") === "true";
  if (userId === admin.userId) redirect("/admin/users?error=self");

  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { disabled } }),
    // Disabling signs the user out everywhere.
    ...(disabled ? [db.session.deleteMany({ where: { userId } })] : []),
  ]);
  await audit(admin.userId, disabled ? "user.disable" : "user.enable", userId);
  revalidatePath("/admin/users");
}

export async function resetPassword(formData: FormData) {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const password = String(formData.get("password") ?? "");
  if (password.length < MIN_PASSWORD) redirect("/admin/users?error=password");
  const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  if (!user?.passwordHash) redirect("/admin/users?error=managed");

  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(password) } }),
    db.session.deleteMany({ where: { userId } }),
  ]);
  await audit(admin.userId, "user.reset_password", userId);
  redirect("/admin/users?ok=reset");
}

/** Managed user -> can sign in: give them an email and password. */
export async function allowSignIn(formData: FormData) {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const email = emailFrom(formData);
  const password = String(formData.get("password") ?? "");

  if (!EMAIL_RE.test(email)) redirect("/admin/users?error=email");
  if (password.length < MIN_PASSWORD) redirect("/admin/users?error=password");
  if (await emailTaken(email, userId)) redirect("/admin/users?error=exists");

  await db.user.update({ where: { id: userId }, data: { email, passwordHash: await hashPassword(password) } });
  await audit(admin.userId, "user.allow_sign_in", userId, { email });
  redirect("/admin/users?ok=signIn");
}

/** Can sign in -> managed: clears the password and signs them out everywhere. Admins always keep a login. */
export async function removeSignIn(formData: FormData) {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  if (userId === admin.userId) redirect("/admin/users?error=self");
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user) redirect("/admin/users");
  if (user.role === "ADMIN") redirect("/admin/users?error=adminLogin");

  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { passwordHash: null } }),
    db.session.deleteMany({ where: { userId } }),
  ]);
  await audit(admin.userId, "user.remove_sign_in", userId);
  redirect("/admin/users?ok=managed");
}

/**
 * Deletes a person for good. Their playlists go back to the unassigned pool (with channels, categories
 * and guide setup intact); their players are deleted, so those TVs stop working; their website
 * sessions and profiles go too. Audit entries they made stay, without their name.
 */
export async function deleteUser(formData: FormData) {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  if (userId === admin.userId) redirect("/admin/users?error=self");
  if (formData.get("confirm") !== "on") redirect(`/admin/users?error=confirmDelete#user-${userId}`);
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true, _count: { select: { sources: true, playerLogins: true } } },
  });
  if (!user) redirect("/admin/users");

  // Playlists are unassigned explicitly (the foreign key would too) so the audit entry can count them.
  const released = await db.$transaction(async (tx) => {
    const r = await tx.source.updateMany({ where: { ownerUserId: userId }, data: { ownerUserId: null } });
    await tx.user.delete({ where: { id: userId } });
    return r.count;
  });
  await audit(admin.userId, "user.delete", userId, {
    name: user.name,
    email: user.email,
    playlistsUnassigned: released,
    playersDeleted: user._count.playerLogins,
  });
  await evaluateAlerts().catch(() => {}); // idle alerts for their players clear now, not in 15 minutes
  revalidatePath("/admin", "layout");
  redirect(`/admin/users?ok=deleted${released ? `&n=${released}` : ""}`);
}
