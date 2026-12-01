import { deleteFeed, moveFeedUp, toggleFeed } from "@/app/admin/guides/actions";
import { Menu } from "@/components/Menu";
import { Status } from "@/components/Status";

export type FeedRowData = {
  id: string;
  name: string;
  url: string | null;
  enabled: boolean;
  lastSyncAt: Date | null;
  lastError: string | null;
  channelCount: number;
  programCount: number;
  dataUntil: Date | null;
};

const LOW_MS = 6 * 3_600_000; // same threshold as the feed alert (src/lib/alerts.ts)
const until = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

function ago(d: Date | null) {
  if (!d) return "never";
  const m = Math.round((Date.now() - d.getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/** Guide feeds in priority order, one row each, with health and a ⋯ menu. Used for shared and per-source feeds. */
export function FeedTable({ feeds }: { feeds: FeedRowData[] }) {
  if (!feeds.length) return <p className="empty">No feeds yet.</p>;
  return (
    <div className="feed-list">
      {feeds.map((e, i) => (
        <div key={e.id} className={`list-row feed-row${e.enabled ? "" : " off"}`}>
          {!e.enabled ? (
            <Status tone="neutral" label="Disabled" iconOnly />
          ) : e.lastError ? (
            <Status tone="error" label="Last download failed" iconOnly />
          ) : e.lastSyncAt ? (
            <Status tone="success" label="Working" iconOnly />
          ) : (
            <Status tone="neutral" label="Not downloaded yet" iconOnly />
          )}
          <span className="feed-name">
            <strong>{e.url ? e.name : "Provider guide"}</strong>
            <span className="muted feed-url" title={e.url ?? undefined}>{e.url ?? "xmltv.php"}</span>
            {e.lastError && <span className="error feed-url" title={e.lastError}>{e.lastError}</span>}
          </span>
          <span className="spacer" />
          <span className="muted feed-stats">
            {e.channelCount.toLocaleString()} channels · {e.programCount.toLocaleString()} programmes · {ago(e.lastSyncAt)}
            {e.enabled && e.dataUntil && (() => {
              const left = e.dataUntil.getTime() - Date.now();
              const cls = left <= 0 ? "error" : left < LOW_MS ? "warn-text" : undefined;
              return (
                <>
                  {" · "}
                  <span className={cls} title="How far ahead this feed's guide data reaches">
                    {left <= 0 ? "guide data ran out" : `guide until ${until(e.dataUntil)}`}
                  </span>
                </>
              );
            })()}
          </span>
          <Menu label={`More actions for ${e.url ? e.name : "the provider guide"}`}>
            {i > 0 && (
              <form action={moveFeedUp}>
                <input type="hidden" name="id" value={e.id} />
                <button type="submit" className="menu-item" title="Earlier feeds win when several have the same channel">
                  Move up
                </button>
              </form>
            )}
            <form action={toggleFeed}>
              <input type="hidden" name="id" value={e.id} />
              <button type="submit" className="menu-item">{e.enabled ? "Disable" : "Enable"}</button>
            </form>
            {e.url && (
              <form action={deleteFeed}>
                <input type="hidden" name="id" value={e.id} />
                <button type="submit" className="menu-item danger">Delete</button>
              </form>
            )}
          </Menu>
        </div>
      ))}
    </div>
  );
}
