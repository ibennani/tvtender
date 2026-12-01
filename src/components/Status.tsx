import { CalendarDays, CircleAlert, CircleCheck, CircleDashed, CirclePause, Clock, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ServiceStatus } from "@/lib/status";

export type Tone = "success" | "warning" | "error" | "info" | "neutral";

export const TONE_ICON: Record<Tone, LucideIcon> = {
  success: CircleCheck,
  warning: TriangleAlert,
  error: CircleAlert,
  info: Info,
  neutral: CircleDashed,
};

/** Tone for serviceStatus() levels, for the plain-language headline on user pages. */
export const LEVEL_TONE: Record<ServiceStatus["level"], Tone> = { ok: "success", problem: "warning", ended: "error", unknown: "neutral" };

/** Small icon + short label, e.g. ✔ Working. With `iconOnly` the label becomes the tooltip. */
export function Status({
  tone,
  label,
  icon,
  title,
  iconOnly,
}: {
  tone: Tone;
  label: string;
  icon?: LucideIcon;
  title?: string;
  iconOnly?: boolean;
}) {
  const Icon = icon ?? TONE_ICON[tone];
  return (
    <span className={`status ${tone}`} title={title ?? (iconOnly ? label : undefined)}>
      <Icon size={16} strokeWidth={2} aria-hidden="true" />
      {iconOnly ? <span className="sr-only">{label}</span> : label}
    </span>
  );
}

/** Presence dot for players and people: filled = has connected, hollow = never. */
export function Dot({ tone, hollow, label }: { tone: Tone; hollow?: boolean; label: string }) {
  return <span className={`dot ${tone}${hollow ? " hollow" : ""}`} role="img" aria-label={label} title={label} />;
}

/** A playlist's state as one short status, from serviceStatus() plus its expiry date. */
export function SourceStatus({
  st,
  expiresAt,
  enabled,
  warnDays = 7,
  iconOnly,
  now = new Date(),
}: {
  st: ServiceStatus;
  expiresAt: Date | null;
  enabled: boolean;
  warnDays?: number;
  iconOnly?: boolean;
  now?: Date;
}) {
  const title = st.detail ?? undefined;
  if (!enabled) return <Status tone="neutral" icon={CirclePause} label="Paused" title={title} iconOnly={iconOnly} />;
  if (st.level === "ended") return <Status tone="error" label="Expired" title={title} iconOnly={iconOnly} />;
  if (st.level === "problem") return <Status tone="error" label="Problem" title={title ?? st.headline} iconOnly={iconOnly} />;
  if (st.level === "unknown")
    return st.checkedAt ? (
      <Status tone="warning" icon={Clock} label="Not checked" title={title} iconOnly={iconOnly} />
    ) : (
      <Status tone="neutral" icon={Clock} label="Setting up" title={title} iconOnly={iconOnly} />
    );
  const days = expiresAt ? Math.ceil((expiresAt.getTime() - now.getTime()) / 86_400_000) : null;
  if (days != null && days <= warnDays)
    return <Status tone="warning" icon={Clock} label={`Expires in ${days} day${days === 1 ? "" : "s"}`} title={title} iconOnly={iconOnly} />;
  return <Status tone="success" label="Working" title={title} iconOnly={iconOnly} />;
}

/**
 * When a subscription runs out, as one short status: red once expired, amber within warnDays (the
 * Alerts expiry setting), otherwise plain. The exact date is in the tooltip.
 */
export function ExpiryStatus({
  expiresAt,
  warnDays = 7,
  now = new Date(),
}: {
  expiresAt: Date | null;
  warnDays?: number;
  now?: Date;
}) {
  if (!expiresAt) return <Status tone="neutral" icon={CalendarDays} label="No expiry date" />;
  const date = expiresAt.toLocaleDateString();
  const days = Math.ceil((expiresAt.getTime() - now.getTime()) / 86_400_000);
  if (days <= 0) return <Status tone="error" label="Expired" title={`Expired ${date}`} />;
  const label = `Expires in ${days} day${days === 1 ? "" : "s"}`;
  if (days <= warnDays) return <Status tone="warning" icon={Clock} label={label} title={date} />;
  return <Status tone="neutral" icon={CalendarDays} label={label} title={date} />;
}
