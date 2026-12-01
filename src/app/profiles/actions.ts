"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, requireUser } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { db } from "@/lib/db";

const MAX_PROFILES = 5;

export async function createProfile(formData: FormData) {
  const session = await requireUser();
  const name = String(formData.get("name") ?? "").trim().slice(0, 40);
  const isKids = formData.get("isKids") === "on";
  if (!name) redirect("/profiles?error=name");

  const count = await db.profile.count({ where: { userId: session.userId } });
  if (count >= MAX_PROFILES) redirect("/profiles?error=limit");

  await db.profile.create({ data: { userId: session.userId, name, isKids } });
  redirect("/profiles");
}

export async function selectProfile(formData: FormData) {
  const session = await requireUser();
  const profileId = String(formData.get("profileId") ?? "");
  // Only allow picking one of the user's own profiles. PIN check arrives in milestone 5.
  const profile = await db.profile.findFirst({ where: { id: profileId, userId: session.userId } });
  if (!profile) redirect("/profiles");

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) await db.session.update({ where: { tokenHash: sha256(token) }, data: { profileId: profile.id } });
  redirect("/");
}
