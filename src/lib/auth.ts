import "server-only";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "./db";
import { randomToken, sha256 } from "./crypto";

export const SESSION_COOKIE = "iptv_session";
const SESSION_DAYS = 30;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function createSession(userId: string): Promise<void> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  const h = await headers();
  const userAgent = h.get("user-agent")?.slice(0, 300) ?? null;
  await db.session.create({ data: { tokenHash: sha256(token), userId, expiresAt, userAgent } });
  // HTTPS-only behind a TLS proxy (it sets X-Forwarded-Proto). Without one, e.g. http://192.168.1.10:3100 on a
  // home network, browsers would drop a Secure cookie and sign-in could never work. Localhost counts as secure.
  const host = (h.get("host") ?? "").split(":")[0];
  const https = h.get("x-forwarded-proto") === "https" || host === "localhost" || host === "127.0.0.1";
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && https,
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: sha256(token) } });
  jar.delete(SESSION_COOKIE);
}

/** Current session + user, or null. Disabled users and expired sessions count as logged out. */
export const getSession = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true, profile: true },
  });
  if (!session || session.expiresAt < new Date() || session.user.disabled || !session.user.passwordHash) return null;
  return session;
});

export async function requireUser() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

export async function requireAdmin() {
  const session = await requireUser();
  if (session.user.role !== "ADMIN") redirect("/");
  return session;
}

/** Requires a logged-in user who has picked a profile. */
export async function requireProfile() {
  const session = await requireUser();
  if (!session.profile) redirect("/profiles");
  return { ...session, profile: session.profile };
}
