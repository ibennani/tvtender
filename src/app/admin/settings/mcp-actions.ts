"use server";

// Admin → Settings → Assistant: the /mcp switch and its tokens.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { mcpEnabled, setMcpEnabled } from "@/lib/mcp/settings";
import { createToken, revokeToken } from "@/lib/mcp/tokens";

export type TokenState = { token: string; name: string; scope: "READ" | "MANAGE" } | { error: string } | null;

export async function saveMcpEnabled(formData: FormData) {
  const admin = await requireAdmin();
  const on = formData.get("on") === "1";
  if (on === (await mcpEnabled())) redirect("/admin/settings#assistant");
  await setMcpEnabled(admin.userId, on);
  revalidatePath("/admin/settings");
  redirect(`/admin/settings?ok=${on ? "mcpOn" : "mcpOff"}#assistant`);
}

/** Creates a token. The plain token is returned once, to the form that made it; only its hash is stored. */
export async function createMcpToken(_prev: TokenState, formData: FormData): Promise<TokenState> {
  const admin = await requireAdmin();
  const name = String(formData.get("name") ?? "").trim().slice(0, 60);
  const scope = formData.get("scope") === "MANAGE" ? "MANAGE" : "READ";
  if (!name) return { error: "Enter a name for the token, such as Claude read only." };
  const made = await createToken(admin.userId, name, scope);
  revalidatePath("/admin/settings");
  return { token: made.token, name, scope };
}

export async function revokeMcpToken(formData: FormData) {
  const admin = await requireAdmin();
  await revokeToken(admin.userId, String(formData.get("id") ?? ""));
  revalidatePath("/admin/settings");
  redirect("/admin/settings?ok=mcpRevoked#assistant");
}
