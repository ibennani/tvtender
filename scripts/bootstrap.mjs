// Runs on every container start, before the app. When the database has no users yet:
//   - ADMIN_EMAIL / ADMIN_PASSWORD set: creates that admin (the old way, still supported), or
//   - otherwise: prints a one-time setup code; the first visitor to /setup who enters it creates the admin.
// Once any user exists it does nothing (and removes a leftover setup code).
import { createHash, randomInt } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();
// No 0/O, 1/I/L: easy to read off a log and type.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => {
  const c = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${c.slice(0, 4)}-${c.slice(4)}`;
};
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

try {
  if ((await db.user.count()) > 0) {
    await db.setupCode.deleteMany();
    console.log("[bootstrap] users exist, skipping");
  } else {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    if (email && password && password.length >= 10) {
      await db.user.create({
        data: {
          email,
          role: "ADMIN",
          passwordHash: await bcrypt.hash(password, 12),
          profiles: { create: { name: email.split("@")[0] } },
        },
      });
      await db.setupCode.deleteMany();
      console.log(`[bootstrap] created admin ${email}. You can now remove ADMIN_PASSWORD from the env file.`);
    } else {
      const code = newCode();
      // Stored as a hash: the code only ever appears in this log. A new one is made on every start until setup is done.
      await db.setupCode.upsert({ where: { id: 1 }, create: { id: 1, codeHash: sha256(code.replace("-", "")) }, update: { codeHash: sha256(code.replace("-", "")), createdAt: new Date() } });
      const line = "-".repeat(60);
      console.log(`[setup] ${line}`);
      console.log("[setup] No admin account yet. Open /setup on this server and enter");
      console.log(`[setup]   Setup code: ${code}`);
      console.log(`[setup] ${line}`);
    }
  }
} finally {
  await db.$disconnect();
}
