import { headers } from "next/headers";
import { decryptSecret } from "@/lib/crypto";
import { playerHttpUrl } from "@/lib/player";

type Login = { username: string; passwordEnc: string };

async function baseUrl() {
  const env = process.env.PUBLIC_URL?.replace(/\/+$/, "");
  if (env) return env;
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <label>
      {label}
      <input readOnly value={value} style={{ fontFamily: "ui-monospace, Consolas, monospace" }} />
    </label>
  );
}

/** What a user types into TiviMate / IPTV Smarters ("Xtream Codes" login), plus M3U/EPG links. */
export async function PlayerLoginDetails({ login }: { login: Login }) {
  const base = await baseUrl();
  const password = decryptSecret(login.passwordEnc);
  const http = playerHttpUrl();
  const q = `username=${encodeURIComponent(login.username)}&password=${encodeURIComponent(password)}`;
  return (
    <div style={{ display: "grid", gap: "0.6rem" }}>
      <div style={{ display: "grid", gap: "0.6rem", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
        <Field label="Server" value={base} />
        <Field label="Username" value={login.username} />
        <Field label="Password" value={password} />
      </div>
      {http && (
        <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
          If the app logs in but channels won&apos;t play (common with Android&apos;s built-in player), use server{" "}
          <code>{http}</code> instead: same username and password.
        </p>
      )}
      <details>
        <summary className="muted" style={{ cursor: "pointer" }}>M3U and EPG links (for apps without Xtream login)</summary>
        <div style={{ display: "grid", gap: "0.6rem", marginTop: "0.6rem" }}>
          <Field label="M3U playlist" value={`${base}/get.php?${q}&type=m3u_plus&output=ts`} />
          <Field label="EPG (XMLTV)" value={`${base}/xmltv.php?${q}`} />
          {http && <Field label="M3U playlist (plain http, if channels won't play)" value={`${http}/get.php?${q}&type=m3u_plus&output=ts`} />}
        </div>
      </details>
    </div>
  );
}
