// Visitor IP for rate limits. Prefer X-Real-IP: the reverse proxy sets it from the real client address
// (Caddy: `header_up X-Real-IP {client_ip}`), overwriting whatever the client sent, so it can't be
// spoofed. CF-Connecting-IP is only trustworthy when the origin accepts Cloudflare traffic alone.
type HeaderBag = { get(name: string): string | null };

export function clientIpFrom(h: HeaderBag): string {
  return (
    h.get("x-real-ip")?.trim() ||
    h.get("cf-connecting-ip")?.trim() ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}
