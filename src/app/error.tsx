"use client";

// Shown instead of Next's bare "Application error" page. The common cause is a page opened before
// an update: its buttons point at the old version, so clicking one fails. Those reload by
// themselves (once a minute at most, so a real fault can't loop); anything else gets a short message.
import { useEffect } from "react";
import { MessageBar } from "@/components/MessageBar";

const STALE = /Failed to find Server Action|Server Action .* was not found on the server|failed-to-find-server-action|unexpected response was received from the server|ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i;
const KEY = "iptvhub-reloaded-at";

function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Storage blocked: still reload, the browser stops a loop on its own via the next error.
  }
  window.location.reload();
  return true;
}

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const stale = STALE.test(`${error?.name ?? ""} ${error?.message ?? ""}`);
  useEffect(() => {
    if (stale) reloadOnce();
    else console.error(error);
  }, [error, stale]);

  return (
    <main style={{ maxWidth: 560, margin: "48px auto", padding: "0 16px" }}>
      <MessageBar
        tone={stale ? "info" : "error"}
        dismissible={false}
        title={stale ? "This site was just updated" : "Something went wrong"}
      >
        {stale ? "Reloading the page. If you were saving something, do it again." : "Reload the page and check whether your last change was saved."}
      </MessageBar>
      <p style={{ marginTop: 12, display: "flex", gap: 8 }}>
        <button type="button" onClick={() => window.location.reload()}>Reload</button>
        {!stale && (
          <button type="button" className="secondary" onClick={() => reset()}>Try again</button>
        )}
      </p>
    </main>
  );
}
