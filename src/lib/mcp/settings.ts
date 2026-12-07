// The /mcp switch (Admin → Settings → Assistant). Off until an admin turns it on; while off, /mcp answers 404.
import { audit } from "../audit";
import { db } from "../db";

export async function mcpEnabled(): Promise<boolean> {
  const row = await db.mcpSettings.findUnique({ where: { id: 1 }, select: { enabled: true } });
  return row?.enabled ?? false;
}

export async function setMcpEnabled(actorId: string, enabled: boolean) {
  await db.mcpSettings.upsert({ where: { id: 1 }, create: { id: 1, enabled }, update: { enabled } });
  await audit(actorId, "settings.mcp", undefined, { enabled });
}
