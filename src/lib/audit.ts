import type { Prisma } from "@prisma/client";
import { db } from "./db";

export async function audit(
  actorUserId: string | null,
  action: string,
  target?: string,
  details?: Prisma.InputJsonValue,
): Promise<void> {
  await db.auditLog.create({ data: { actorUserId, action, target, details } });
}
