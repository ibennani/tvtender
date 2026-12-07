// Bearer tokens for the /mcp endpoint. Only the SHA-256 of a token is stored; the token itself is shown once,
// when it is created. A token acts as the admin who created it, so its changes are audited as that admin.
import type { McpScope } from "@prisma/client";
import { audit } from "../audit";
import { randomToken, sha256 } from "../crypto";
import { db } from "../db";
import { canSignIn } from "../users";

export const TOKEN_PREFIX = "tvt_";
/** How often a token's "last used" is written (a write per call would be noise). */
const USED_EVERY_MS = 60_000;

export type McpAuth = { tokenId: string; scope: McpScope; actorId: string };

export async function createToken(actorId: string, name: string, scope: McpScope) {
  const token = TOKEN_PREFIX + randomToken(32);
  const row = await db.mcpToken.create({
    data: { name, scope, prefix: token.slice(0, 8), tokenHash: sha256(token), createdById: actorId },
  });
  await audit(actorId, "mcp_token.create", row.id, { name, scope });
  return { token, id: row.id };
}

/** Revokes a token. Returns false if it was already revoked or doesn't exist. */
export async function revokeToken(actorId: string, id: string) {
  const res = await db.mcpToken.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (res.count) await audit(actorId, "mcp_token.revoke", id);
  return res.count > 0;
}

/**
 * Who a bearer token acts as, or null. It stops working when it is revoked, or when its creator is disabled,
 * has no password, or is no longer an admin.
 */
export async function authenticate(bearer: string | null): Promise<McpAuth | null> {
  if (!bearer?.startsWith(TOKEN_PREFIX)) return null;
  const row = await db.mcpToken.findUnique({ where: { tokenHash: sha256(bearer) }, include: { createdBy: true } });
  const creator = row?.createdBy;
  if (!row || !creator || row.revokedAt || creator.disabled || creator.role !== "ADMIN" || !canSignIn(creator)) return null;
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > USED_EVERY_MS) {
    await db.mcpToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  }
  return { tokenId: row.id, scope: row.scope, actorId: row.createdById };
}
