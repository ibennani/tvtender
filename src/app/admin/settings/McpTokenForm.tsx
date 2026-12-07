"use client";

import { useActionState } from "react";
import { CopyField } from "@/components/CopyButton";
import { MessageBar } from "@/components/MessageBar";
import { SubmitButton } from "@/components/SubmitButton";
import { createMcpToken, type TokenState } from "./mcp-actions";

/** Creates a token and shows it once, with a copy button. Leaving the page loses it: create another then. */
export function McpTokenForm() {
  const [state, action] = useActionState<TokenState, FormData>(createMcpToken, null);
  const made = state && "token" in state ? state : null;
  const failed = state && "error" in state ? state.error : null;
  return (
    <>
      <form action={action} className="row-form" style={{ flexWrap: "wrap" }}>
        <input name="name" required maxLength={60} placeholder="Name, e.g. Claude read only" aria-label="Token name" style={{ minWidth: 220 }} />
        <select name="scope" aria-label="Access" defaultValue="READ">
          <option value="READ">Read only</option>
          <option value="MANAGE">Read and change</option>
        </select>
        <SubmitButton pendingText="Creating…">Create token</SubmitButton>
      </form>
      {failed && <MessageBar tone="error">{failed}</MessageBar>}
      {made && (
        <div className="card" style={{ marginTop: 12 }}>
          <p style={{ marginTop: 0 }}>
            Token for <strong>{made.name}</strong> ({made.scope === "MANAGE" ? "read and change" : "read only"}). Copy it now: it is not shown
            again.
          </p>
          <CopyField label="Token" value={made.token} />
        </div>
      )}
    </>
  );
}
