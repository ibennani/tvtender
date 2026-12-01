import { timeAgo } from "@/lib/status";

/** Country flag emoji plus code, e.g. "🇺🇸 US". */
export function flag(cc: string | null) {
  return cc ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) + " " + cc : "";
}

/** "3 hours ago", red once older than `warnAfterDays`; exact UTC time on hover. */
export function Ago({ at, warnAfterDays }: { at: Date | null; warnAfterDays?: number }) {
  if (!at) return <span className="muted">never</span>;
  const old = warnAfterDays != null && Date.now() - at.getTime() > warnAfterDays * 86_400_000;
  return (
    <span className={old ? "error" : undefined} title={at.toISOString().replace("T", " ").slice(0, 16) + " UTC"}>
      {timeAgo(at)}
    </span>
  );
}

export const EVENT_LABEL = { PLAY: "Started", LIST: "Downloaded channel list", GUIDE: "Downloaded guide" } as const;
