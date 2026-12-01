"use server";

import { createHash, timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { createSession, hashPassword } from "@/lib/auth";
import { clientIpFrom } from "@/lib/client-ip";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/ratelimit";

const sha256 = (s: string) => createHash("sha256").update(s).digest();

/** First-run setup: the code from the server log + the first admin's email and password. */
export async function completeSetup(formData: FormData) {
  if ((await db.user.count()) > 0) redirect("/login");
  const ip = clientIpFrom(await headers());
  // The code has ~40 bits; a few tries per window keeps guessing hopeless.
  if (!rateLimit(`setup:${ip}`, 10, 15 * 60_000) || !rateLimit("setup:all", 30, 15 * 60_000)) redirect("/setup?error=rate");

  const code = String(formData.get("code") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
  const email = String(formData.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  const password = String(formData.get("password") ?? "").slice(0, 1024);
  const confirm = String(formData.get("confirm") ?? "").slice(0, 1024);

  const row = await db.setupCode.findUnique({ where: { id: 1 } });
  if (!row) redirect("/setup?error=nocode");
  const ok = code.length === 8 && timingSafeEqual(sha256(code), Buffer.from(row.codeHash, "hex"));
  if (!ok) redirect("/setup?error=code");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) redirect("/setup?error=email");
  if (password.length < 10) redirect("/setup?error=short");
  if (password !== confirm) redirect("/setup?error=match");

  const passwordHash = await hashPassword(password);
  // Only one first admin, even if two people submit at once.
  const user = await db.$transaction(async (tx) => {
    if ((await tx.user.count()) > 0) return null;
    const gone = await tx.setupCode.deleteMany({ where: { id: 1, codeHash: row.codeHash } });
    if (gone.count !== 1) return null;
    return tx.user.create({
      data: { email, role: "ADMIN", passwordHash, profiles: { create: { name: email.split("@")[0] } } },
      select: { id: true },
    });
  });
  if (!user) redirect("/login");
  await audit(user.id, "setup.admin", user.id, { email });
  await createSession(user.id);
  redirect("/admin");
}
