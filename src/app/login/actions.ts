"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createSession, hashPassword, verifyPassword } from "@/lib/auth";
import { clientIpFrom } from "@/lib/client-ip";
import { db } from "@/lib/db";
import { isLimited, rateLimit } from "@/lib/ratelimit";
import { verifyTurnstile } from "@/lib/turnstile";

const WINDOW_MS = 15 * 60_000;
const PER_IP = 10; // attempts per IP per window (all attempts)
const FAILS_PER_EMAIL = 20; // failed attempts per email per window, from any IP
const MAX_CONCURRENT = 2; // bcrypt checks at once: keeps CPU free for players during a flood
const MAX_WAITING = 20;

// Compared against when the email doesn't exist, so response time doesn't reveal valid emails.
let dummyHash: Promise<string> | undefined;

let active = 0;
const waiting: (() => void)[] = [];

/** Runs `fn` with at most MAX_CONCURRENT at once; null if too many are already queued. */
async function limited<T>(fn: () => Promise<T>): Promise<T | null> {
  if (active >= MAX_CONCURRENT) {
    if (waiting.length >= MAX_WAITING) return null;
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

export async function login(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  const password = String(formData.get("password") ?? "").slice(0, 1024);
  const ip = clientIpFrom(await headers());

  if (!rateLimit(`login:${ip}`, PER_IP, WINDOW_MS)) redirect("/login?error=rate");
  if (!(await verifyTurnstile(String(formData.get("cf-turnstile-response") ?? ""), ip))) {
    redirect("/login?error=bot");
  }
  // Only failures count per email, so a correct password from the owner isn't blocked by successes.
  if (email && isLimited(`login-fail:${email}`, FAILS_PER_EMAIL)) redirect("/login?error=rate");

  const result = await limited(async () => {
    const user = email ? await db.user.findUnique({ where: { email } }) : null;
    dummyHash ??= hashPassword("not-a-real-password");
    // Unknown and managed (no password) users are checked against a dummy hash so timing is the same,
    // but can never succeed: the result requires a real passwordHash.
    const ok = await verifyPassword(password, user?.passwordHash ?? (await dummyHash));
    return ok && user?.passwordHash && !user.disabled ? user : false;
  });
  if (result === null) redirect("/login?error=busy");
  if (!result) {
    if (email) rateLimit(`login-fail:${email}`, FAILS_PER_EMAIL, WINDOW_MS);
    redirect("/login?error=invalid");
  }

  await db.user.update({ where: { id: result.id }, data: { lastLoginAt: new Date() } });
  await createSession(result.id);
  redirect("/");
}
