import { AlertRules } from "@/components/AlertRules";
import { MessageBar } from "@/components/MessageBar";
import { SubmitButton } from "@/components/SubmitButton";
import { alertSettings } from "@/lib/alerts";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { matchedName } from "@/lib/epg/match";
import { guideStatus } from "@/lib/epg/refresh";
import { envGuideDays, envLogoLibrary, GUIDE_DAYS_RANGE, loadGuideSettings } from "@/lib/guide-settings";
import { playerHttpUrl } from "@/lib/player";
import { timeAgo } from "@/lib/status";
import { appVersion } from "@/lib/version";
import { createGroup, deleteGroup, renameGroup } from "../users/group-actions";
import { saveGuideSettings } from "./actions";

const NOTICES: Record<string, [string, "success" | "info"]> = {
  guide: ["Guide settings saved. Every playlist is matched again within a minute or two; check Guide matches afterwards.", "success"],
  guideSame: ["No change to the guide settings.", "info"],
  alerts: ["Alert settings saved and checked.", "success"],
  groupAdded: ["Group added. Pick it in the Group dropdown on each person's card (People).", "success"],
  groupRenamed: ["Group renamed.", "success"],
  groupDeleted: ["Group deleted. Its people are now in No group.", "success"],
};
const ERRORS: Record<string, string> = {
  days: "Enter the days of guide to keep (1 to 14).",
  groupName: "Enter a group name.",
  groupExists: "There's already a group with that name.",
};
const small = { fontSize: "13px" } as const;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireAdmin();
  const { ok, error } = await searchParams;
  const [guide, alerts, groups, publicUrl] = await Promise.all([
    loadGuideSettings(),
    alertSettings(),
    db.userGroup.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { users: true } } } }),
    Promise.resolve(process.env.PUBLIC_URL?.replace(/\/+$/, "") || null),
  ]);

  // Ignore words: how many channel names contain each (as text), with one example and how it now reads.
  const ignore = guide.ignoreWords;
  const counts = ignore.length
    ? await db.$queryRaw<{ word: string; count: bigint; example: string | null }[]>`
        SELECT w.word, count(c.id) AS count, min(c.name) AS example
        FROM unnest(${ignore.map((w) => w.replace(/[\\%_]/g, "\\$&"))}::text[], ${ignore}::text[]) AS w(pattern, word)
        LEFT JOIN "Channel" c ON c.name ILIKE '%' || w.pattern || '%'
        GROUP BY w.word`.catch((err) => (console.error("[ignore words]", err), [])) // counts are a nicety: never break the page
    : [];
  const byWord = new Map(counts.map((r) => [r.word, r]));
  const ignoreRows = ignore.map((word) => ({ word, count: Number(byWord.get(word)?.count ?? 0), example: byWord.get(word)?.example ?? null }));

  const status = guideStatus();
  const ver = appVersion();
  const notice = ok ? NOTICES[ok] : undefined;

  return (
    <>
      <div className="page-head">
        <h1>Settings</h1>
        <nav className="tabs" aria-label="Sections">
          <a href="#guide">Guide</a>
          <a href="#alerts">Alerts</a>
          <a href="#groups">Groups</a>
          <a href="#about">About</a>
        </nav>
      </div>
      {notice && <MessageBar tone={notice[1]}>{notice[0]}</MessageBar>}
      {error && ERRORS[error] && <MessageBar tone="error">{ERRORS[error]}</MessageBar>}

      <h2 id="guide">Guide</h2>
      <div className="card ignore-card">
        <form action={saveGuideSettings} className="settings-form">
          <label className="setting-row">
            <span>
              Days of guide kept
              <span className="sub">
                {GUIDE_DAYS_RANGE[0]} to {GUIDE_DAYS_RANGE[1]}. More days means a bigger guide for players to download.
                {guide.guideDaysFromEnv && ` Default ${envGuideDays()} (server env file).`}
              </span>
            </span>
            <input type="number" name="guideDays" min={GUIDE_DAYS_RANGE[0]} max={GUIDE_DAYS_RANGE[1]} required defaultValue={guide.guideDays} style={{ width: 80 }} />
          </label>
          <label className="setting-row">
            <span>
              Fallback logos from the tv-logos library
              <span className="sub">
                For channels with no logo from the playlist or a guide feed. Off stops new library matches.
                {guide.logoLibraryFromEnv && ` Default ${envLogoLibrary() ? "on" : "off"} (server env file).`}
              </span>
            </span>
            <input type="checkbox" className="switch" role="switch" name="logoLibrary" defaultChecked={guide.logoLibrary} aria-label="Fallback logos from the tv-logos library" />
          </label>
          <div className="setting-row stacked">
            <span>
              Ignore words
              <span className="sub">
                Words in channel names that aren&apos;t part of the channel&apos;s name, like a provider&apos;s tags (BACKUP, MULTI
                AUDIO, ★). Matching skips them, as it already does for HD, FHD, UHD, 4K, VIP, RAW, 60FPS, EAST and LIVE. Words
                are removed only as whole words, so “backup” leaves “Backups” alone; symbols are removed wherever they appear.
              </span>
            </span>
            <textarea
              name="words"
              rows={Math.min(8, Math.max(3, ignore.length + 1))}
              defaultValue={ignore.join("\n")}
              placeholder={"One per line, e.g.\nBACKUP\nMULTI AUDIO\n★"}
              aria-label="Ignore words, one per line"
            />
          </div>
          <div className="row-form" style={{ justifyContent: "space-between" }}>
            <span className="muted" style={small}>Saving a change matches every playlist again, which takes a minute or two.</span>
            <SubmitButton pendingText="Saving…">Save guide settings</SubmitButton>
          </div>
        </form>
        {ignoreRows.length > 0 && (
          <div className="table-wrap">
            <table className="dense">
              <thead>
                <tr>
                  <th>Ignore word</th>
                  <th>Channel names with it (all playlists)</th>
                  <th>For example</th>
                </tr>
              </thead>
              <tbody>
                {ignoreRows.map((r) => (
                  <tr key={r.word}>
                    <td>{r.word}</td>
                    <td>{r.count.toLocaleString()}</td>
                    <td>
                      {r.example ? (
                        <>
                          {r.example}
                          <span className="sub">matched as “{matchedName(r.example)}”</span>
                        </>
                      ) : (
                        <span className="muted">not in any channel name</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <h2 id="alerts">Alerts</h2>
      <p className="muted" style={{ marginTop: 0, ...small }}>Checked every 15 minutes. Open alerts are on the Alerts page.</p>
      <AlertRules cfg={alerts} />

      <h2 id="groups">Groups</h2>
      <div className="card groups-card">
        {groups.length === 0 ? (
          <p className="hint" style={{ marginTop: 0 }}>
            Sort people into groups such as Family or Friends to filter People and Playlists. Each person can be in one group;
            pick it on their card on People.
          </p>
        ) : (
          groups.map((g) => (
            <div key={g.id} className="list-row group-row">
              <form action={renameGroup} className="row-form">
                <input type="hidden" name="id" value={g.id} />
                <input name="name" defaultValue={g.name} required maxLength={40} aria-label={`Name of group ${g.name}`} />
                <SubmitButton className="secondary" pendingText="Saving…">Rename</SubmitButton>
              </form>
              <span className="muted" style={small}>
                {g._count.users} {g._count.users === 1 ? "person" : "people"}
              </span>
              <span className="spacer" />
              <form action={deleteGroup}>
                <input type="hidden" name="id" value={g.id} />
                <button type="submit" className="link danger-link" title="Its people move to No group; nothing else changes">
                  Delete
                </button>
              </form>
            </div>
          ))
        )}
        <form action={createGroup} className="row-form">
          <input name="name" required maxLength={40} placeholder="New group, e.g. Family" aria-label="New group name" />
          <SubmitButton className="secondary" pendingText="Adding…">+ Add group</SubmitButton>
        </form>
      </div>

      <h2 id="about">About this server</h2>
      <div className="card">
        <div className="table-wrap">
          <table className="dense about-table">
            <tbody>
              <tr>
                <th>Version</th>
                <td>
                  TV Tender {ver.version}
                  {ver.release ? "" : " (development build)"}
                  {ver.commit && <span className="muted"> · build {ver.commit}</span>}
                  {ver.notesUrl && (
                    <>
                      {" · "}
                      <a href={ver.notesUrl} target="_blank" rel="noreferrer">
                        What&apos;s new
                      </a>
                    </>
                  )}
                </td>
              </tr>
              <tr><th>Address</th><td>{publicUrl ?? <span className="muted">not set (PUBLIC_URL)</span>}</td></tr>
              <tr>
                <th>Plain-http address for TV apps</th>
                <td>{playerHttpUrl() ?? <span className="muted">not set (PLAYER_HTTP_URL)</span>}</td>
              </tr>
              <tr><th>Channel sync</th><td>every 12 hours per playlist</td></tr>
              <tr><th>Account check</th><td>every hour</td></tr>
              <tr>
                <th>Guide refresh</th>
                <td>
                  every 12 hours · {status.running ? "running now" : `last ${status.lastRunAt ? timeAgo(status.lastRunAt) : "not since the app started"}`}
                </td>
              </tr>
              <tr><th>Alerts</th><td>checked every 15 minutes</td></tr>
            </tbody>
          </table>
        </div>
        <p className="muted" style={{ margin: "8px 0 0", ...small }}>
          Read-only. These come from the server&apos;s env file; values saved above win over its defaults.
        </p>
      </div>
    </>
  );
}
