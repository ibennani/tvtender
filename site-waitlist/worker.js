// Cloudflare Worker for the "Want us to host it for you?" waitlist on tvtender.app.
// Route: tvtender.app/api/waitlist. Bindings: DB (D1 "tvtender-waitlist"), TURNSTILE_SECRET (secret).
// Stores only the email, the optional TV count and the visitor's country (from Cloudflare); no IP address.
// Table: signups(email TEXT PRIMARY KEY, tvs TEXT, country TEXT, created_at TEXT).

const TVS = new Set(["", "1–3", "4–10", "More than 10"]);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function verify(token, ip, secret) {
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    return await r.json();
  } catch {
    return { success: false };
  }
}

export default {
  async fetch(req, env) {
    if (new URL(req.url).pathname !== "/api/waitlist") return json(404, { ok: false });
    if (req.method !== "POST") return json(405, { ok: false, error: "method" });

    let data;
    try {
      data = await req.json();
    } catch {
      return json(400, { ok: false, error: "bad-request" });
    }
    const email = String(data.email ?? "").trim().toLowerCase();
    const tvs = String(data.tvs ?? "");
    const token = String(data.token ?? "");
    if (email.length > 254 || !EMAIL.test(email)) return json(400, { ok: false, error: "email" });
    if (!TVS.has(tvs)) return json(400, { ok: false, error: "tvs" });
    if (!token) return json(400, { ok: false, error: "verification" });

    const v = await verify(token, req.headers.get("cf-connecting-ip"), env.TURNSTILE_SECRET);
    if (!v.success || (v.hostname && v.hostname !== "tvtender.app")) return json(403, { ok: false, error: "verification" });

    // Signing up twice is fine: keeps the first date, updates the TV count if one was given.
    await env.DB.prepare(
      "INSERT INTO signups (email, tvs, country) VALUES (?, ?, ?) " +
        "ON CONFLICT(email) DO UPDATE SET tvs = COALESCE(excluded.tvs, signups.tvs)",
    )
      .bind(email, tvs || null, req.cf?.country ?? null)
      .run();
    return json(200, { ok: true });
  },
};
