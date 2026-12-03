import Link from "next/link";
import { countFixes } from "@/lib/carry-fixes";
import { carriedNote } from "@/lib/carry-fixes";
import { tvIdsNote } from "@/lib/tv-ids";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { describePlaylistUrl } from "@/lib/m3u";
import { isSyncRunning } from "@/lib/sync";
import { visibleChannelWhere } from "@/lib/player";
import { WATCHED_DAYS, watchedWithoutGuide } from "@/lib/epg/watched";
import { ArrowLeft, RefreshCw, StickyNote } from "lucide-react";
import { Menu } from "@/components/Menu";
import { MessageBar } from "@/components/MessageBar";
import { PlayerLoginDetails } from "@/components/PlayerLoginDetails";
import { RowDisclosure } from "@/components/RowDisclosure";
import { SourceStatus, Status } from "@/components/Status";
import { appName } from "@/lib/activity";
import { alertSettings } from "@/lib/alerts";
import { serviceStatus, timeAgo } from "@/lib/status";
import { assignSource, deleteSource, syncSourceAction, testSourceAction, updateSource } from "../actions";
import { AutoRefresh } from "../AutoRefresh";
import { FeedTable } from "@/components/FeedTable";
import { GuideCoverage, type GuideStats } from "@/components/GuideCoverage";
import { RenameSourceForm } from "@/components/RenameSourceForm";
import { addFeed, refreshGuideNow } from "@/app/admin/guides/actions";
import { createPlayerLogin, deletePlayerLogin, movePlayerLogin, revokePlayerLogin } from "../player-actions";
import { userLabel } from "@/lib/users";
import { SubmitButton } from "@/components/SubmitButton";
import { streamsInUse } from "@/lib/streams";

const ERRORS: Record<string, string> = {
  test: "Connection test failed. See the error below.",
  urls: "Enter at least one server URL.",
  confirm: "Tick the confirmation box to delete.",
  epgurl: "Enter a valid http(s) XMLTV URL.",
  epgbuiltin: "The provider's own guide can't be deleted. Disable it instead.",
  playlisturl: "Enter the playlist's full http(s) URL.",
  name: "Enter a name.",
  rename: "You can't rename that playlist.",
  move: "That playlist belongs to someone else now. Pick another one.",
  unassigned: "Give this playlist to someone first: players belong to a person.",
  hasPlayers: "Players use this playlist, so it can't change owner. Move them to another of the owner's playlists, or revoke them, first.",
  owner: "That person doesn't exist any more.",
};
const NOTICES: Record<string, string> = {
  renamed: "Playlist renamed.",
  created: "Playlist added and login verified. The first channel sync is running.",
  createdXtream:
    "That playlist link is an Xtream Codes login, so it was added as Xtream Codes (adds the provider's guide and catch-up). The first channel sync is running.",
  saved: "Changes saved.",
  test: "Connection OK.",
  sync: "Sync started.",
  login: "Player added. Enter these details in TiviMate or IPTV Smarters.",
  assigned: "Owner saved. You can add players for them now.",
  unassigned: "The playlist is back in the unassigned pool.",
  moved: "Player moved. Its username and password are unchanged; the app picks up the new channel list when it next reloads it, and channel numbers may change.",
  movedClaimed: "Playlist given to them and the player moved to it. Its username and password are unchanged; the app picks up the new channel list when it next reloads it, and channel numbers may change.",
  epg: "Guide feed added. Click the refresh button (↻) next to the guide count to load it.",
  epgedit: "Feed saved. A new time shift is applied at the next guide refresh (within a few minutes).",
  guide: "Guide refresh started. It takes a few minutes; see progress under EPG."
};

function maskUser(u: string) {
  return u.length <= 4 ? "••••" : `${u.slice(0, 4)}${"•".repeat(Math.min(8, u.length - 4))}`;
}

export default async function SourceDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; ok?: string; fixes?: string; ids?: string; feed?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { error, ok, fixes, ids, feed } = await searchParams;

  const source = await db.source.findUnique({
    where: { id },
    include: {
      owner: { select: { email: true, name: true, passwordHash: true } },
      urls: { orderBy: { priority: "asc" } },
      syncLogs: { orderBy: { startedAt: "desc" }, where: { type: "CHANNELS" }, take: 10 },
      playerLogins: { orderBy: { createdAt: "asc" } },
      epgSources: { orderBy: { priority: "asc" } },
      _count: { select: { channels: true, categories: true } },
    },
  });
  if (!source) notFound();

  // The owner's other sources, and their TV logins, so a login can move here without changing.
  const people = await db.user.findMany({ orderBy: [{ name: "asc" }, { email: "asc" }], select: { id: true, name: true, email: true } });
  const activePlayers = source.playerLogins.filter((l) => !l.revokedAt).length;
  const ownFixes = source.playerLogins.length > 0 ? await countFixes(id) : { epg: 0, other: 0 };
  const otherSources = !source.ownerUserId ? [] : await db.source.findMany({
    where: { ownerUserId: source.ownerUserId, id: { not: id } },
    orderBy: [{ enabled: "desc" }, { createdAt: "desc" }], // same order deleteSource picks from
    select: { id: true, name: true, playerLogins: { where: { revokedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, username: true } } },
  });
  const pool = !source.ownerUserId ? [] : await db.source.findMany({
    where: { ownerUserId: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true },
  });
  const otherLogins = otherSources.flatMap((o) => o.playerLogins.map((l) => ({ ...l, sourceName: o.name })));

  const running = isSyncRunning(id) || source.syncLogs[0]?.status === "RUNNING";
  const [visibleCategories, visibleChannels] = await Promise.all([
    db.category.count({ where: { sourceId: id, hidden: false } }),
    db.channel.count({
      where: { sourceId: id, hidden: false, OR: [{ categoryId: null }, { category: { is: { hidden: false } } }] },
    }),
  ]);
  const guideLog = await db.syncLog.findFirst({ where: { sourceId: id, type: "EPG" }, orderBy: { startedAt: "desc" } });
  const isM3u = source.type === "M3U";
  let playlistShown: string | null = null;
  if (isM3u && source.playlistUrlEnc) {
    try {
      playlistShown = describePlaylistUrl(decryptSecret(source.playlistUrlEnc));
    } catch {
      playlistShown = "(can't decrypt: APP_SECRET changed?)";
    }
  }
  const guideStats = (guideLog?.stats ?? {}) as GuideStats;
  const watchedNoGuide = await watchedWithoutGuide(id, visibleChannelWhere(id));
  const st = serviceStatus(source, null);
  const { expiryDays } = await alertSettings();
  // After "Add player", open the new player's login so it can be typed into the TV.
  const newest = ok === "login" ? [...source.playerLogins].reverse().find((l) => !l.revokedAt)?.id : undefined;

  const lastLog = source.syncLogs[0];
  const syncTone = (s: string) => (s === "ERROR" ? "error" : s === "RUNNING" ? "info" : "success");
  const syncLabel = (s: string) => (s === "OK" ? "OK" : s.toLowerCase());

  return (
    <>
      {running && <AutoRefresh seconds={3} />}
      <Link href="/admin/sources" className="back-link"><ArrowLeft size={14} aria-hidden="true" /> Playlists</Link>
      <div className="page-head">
        <h1>{source.name}</h1>
        <SourceStatus st={st} expiresAt={source.expiresAt} enabled={source.enabled} warnDays={expiryDays} />
        <span className="spacer" />
        <form action={syncSourceAction}>
          <input type="hidden" name="id" value={id} />
          <SubmitButton disabled={running} pendingText="Starting sync…">{running ? "Syncing…" : "Sync channels now"}</SubmitButton>
        </form>
        <form action={testSourceAction}>
          <input type="hidden" name="id" value={id} />
          <SubmitButton className="secondary" pendingText="Testing…">Test connection</SubmitButton>
        </form>
      </div>
      {error && ERRORS[error] && <MessageBar tone="error">{ERRORS[error]}</MessageBar>}
      {ok && NOTICES[ok] && <MessageBar tone="success">{NOTICES[ok]}{carriedNote(fixes) && ` ${carriedNote(fixes)}`}{tvIdsNote(ids) && ` ${tvIdsNote(ids)}`}</MessageBar>}
      {source.lastError && (
        <MessageBar tone="error" title="Last error" dismissible={false}><span style={{ wordBreak: "break-word" }}>{source.lastError}</span></MessageBar>
      )}
      {source.notes && (
        <div className="card" style={{ marginBottom: "12px", whiteSpace: "pre-wrap" }}>
          <span className="muted"><StickyNote size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Notes </span>
          <a href="#edit" style={{ fontSize: "13px" }}>edit</a>
          <div style={{ marginTop: "4px" }}>{source.notes}</div>
        </div>
      )}

      <div className="card statstrip">
        <div className="stat">
          <div className="value">{source._count.channels.toLocaleString()}</div>
          <div className="label">Channels · {source._count.categories} categories</div>
        </div>
        <div className="stat">
          <div className="value">{visibleChannels.toLocaleString()} <span className="of">of {source._count.channels.toLocaleString()}</span></div>
          <div className="label">
            Visible · {visibleCategories}/{source._count.categories} categories ·{" "}
            <Link href={`/admin/sources/${id}/categories`}>Choose</Link>
          </div>
        </div>
        <div className="stat">
          <div className="value">{source.expiresAt ? source.expiresAt.toLocaleDateString() : "—"}</div>
          <div className="label">Subscription expires</div>
        </div>
        <div className="stat">
          <div className="value">
            {streamsInUse(source) != null ? (
              <>{streamsInUse(source)} <span className="of">of {source.maxConnections ?? "?"} in use</span></>
            ) : (
              source.maxConnections ?? "—"
            )}
          </div>
          <div className="label">
            Streams at once
            {streamsInUse(source) != null && ` · checked ${Math.max(1, Math.round((Date.now() - source.activeCheckedAt!.getTime()) / 60_000))} min ago`}
          </div>
        </div>
        <div className="stat owner" id="owner">
          {activePlayers === 0 ? (
            <form action={assignSource} className="row-form">
              <input type="hidden" name="id" value={id} />
              <select name="ownerUserId" defaultValue={source.ownerUserId ?? ""} aria-label="Owner">
                <option value="">Unassigned</option>
                {people.map((u) => (
                  <option key={u.id} value={u.id}>{userLabel(u)}</option>
                ))}
              </select>
              <SubmitButton className="secondary" pendingText="Saving…">{source.owner ? "Change" : "Assign"}</SubmitButton>
            </form>
          ) : (
            <div className="value">{source.owner ? userLabel(source.owner) : "unassigned"}</div>
          )}
          <div className="label">
            Owner · {isM3u ? "M3U playlist" : `login ${maskUser(source.username)}`}
            {activePlayers > 0 && ` · fixed while ${activePlayers} player${activePlayers === 1 ? " uses" : "s use"} it`}
          </div>
        </div>
      </div>

      <h2>Connection</h2>
      <div className="card">
        {isM3u ? (
          <p style={{ margin: 0 }}>
            <code style={{ wordBreak: "break-all" }}>{playlistShown}</code>
            <span className="muted" style={{ fontSize: "12px" }}>
              {" "}· M3U playlist, login hidden. Downloaded on every sync; groups become categories; no movies, series or catch-up.
            </span>
          </p>
        ) : (
          <div>
            {source.urls.map((u, i) => (
              <div key={u.id} className="list-row" style={i === 0 ? { paddingTop: 0 } : undefined}>
                {u.lastError ? (
                  <Status tone="error" label="Failing" title={u.lastError} iconOnly />
                ) : u.lastOkAt ? (
                  <Status tone="success" label="Working" iconOnly />
                ) : (
                  <Status tone="neutral" label="Not tried yet" iconOnly />
                )}
                <span style={{ wordBreak: "break-all" }}>{u.url}</span>
                {i === 0 && source.urls.length > 1 && <span className="badge">first choice</span>}
                <span className="spacer" />
                <span className="meta" title={u.lastOkAt?.toLocaleString()}>
                  {u.lastOkAt ? `worked ${timeAgo(u.lastOkAt)}` : "never worked"}
                </span>
                {u.lastError && (
                  <span className="error" style={{ flexBasis: "100%", fontSize: 12, paddingLeft: 24 }}>{u.lastError}</span>
                )}
              </div>
            ))}
          </div>
        )}
        {source.syncLogs.length === 0 ? (
          <p className="empty" style={{ marginTop: "8px" }}>No syncs yet.</p>
        ) : (
          <details style={{ marginTop: "8px" }}>
            <summary className="sync-summary">
              Last sync <Status tone={syncTone(lastLog.status)} label={syncLabel(lastLog.status)} />{" "}
              <span className="muted">{timeAgo(lastLog.startedAt)}</span>
              {lastLog.message && <span style={{ color: "var(--text)", wordBreak: "break-word" }}> · {lastLog.message}</span>}
            </summary>
            <div className="table-wrap">
              <table className="dense">
                <thead>
                  <tr><th>Started</th><th>Type</th><th>Status</th><th>Details</th></tr>
                </thead>
                <tbody>
                  {source.syncLogs.map((l) => (
                    <tr key={l.id}>
                      <td style={{ whiteSpace: "nowrap" }} title={l.startedAt.toLocaleString()}>{timeAgo(l.startedAt)}</td>
                      <td>{l.type.toLowerCase()}</td>
                      <td><Status tone={syncTone(l.status)} label={syncLabel(l.status)} /></td>
                      <td style={{ wordBreak: "break-word" }}>{l.message ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </div>

      <h2 id="player-logins">Players</h2>
      <div className="card">
        <p className="muted" style={{ marginTop: 0, fontSize: "13px" }}>
          In TiviMate / IPTV Smarters choose <strong>Xtream Codes</strong>. Players get only the visible channels; streams play
          straight from the provider.
          {source.owner && (
            <>
              {" "}They belong to {userLabel(source.owner)}
              {source.owner.passwordHash ? " (also on their Account page)" : ""}; the provider allows {source.maxConnections ?? "?"} stream(s) at once.
            </>
          )}
        </p>
        {source.playerLogins.length === 0 && <p className="empty">No players yet.</p>}
        <div>
          {source.playerLogins.map((l) => (
            <RowDisclosure
              key={l.id}
              className={`player-row${l.revokedAt ? " revoked" : ""}`}
              toggleLabel={`Login and details for ${l.name}`}
              defaultOpen={l.id === newest}
              head={
                <>
                  <strong className="row-name">{l.name}</strong>
                  {l.revokedAt ? (
                    <Status tone="error" label="Revoked" />
                  ) : (
                    <span className="muted" style={{ fontSize: "13px" }}>
                      {l.username} · {l.lastUsedAt ? `last used ${timeAgo(l.lastUsedAt)}` : "not used yet"}
                      {l.lastUserAgent ? ` · ${appName(l.lastUserAgent) ?? l.lastUserAgent.slice(0, 40)}` : ""}
                    </span>
                  )}
                  <span className="spacer" />
                </>
              }
              actions={
                <Menu label={`More actions for ${l.name}`}>
                  {l.revokedAt ? (
                    <form action={deletePlayerLogin}>
                      <input type="hidden" name="id" value={l.id} />
                      <button type="submit" className="menu-item">Delete</button>
                    </form>
                  ) : (
                    <form action={revokePlayerLogin}>
                      <input type="hidden" name="id" value={l.id} />
                      <button type="submit" className="menu-item danger">Revoke (stops working now)</button>
                    </form>
                  )}
                </Menu>
              }
            >
              {l.revokedAt ? (
                <p className="muted" style={{ margin: 0 }}>Revoked {l.revokedAt.toLocaleString()}: this login no longer works.</p>
              ) : (
                <div style={{ display: "grid", gap: "8px" }}>
                  <PlayerLoginDetails login={l} />
                  {otherSources.length + pool.length > 0 && (
                    <form action={movePlayerLogin} className="inline">
                      <input type="hidden" name="id" value={l.id} />
                      <input type="hidden" name="back" value="from" />
                      <label>
                        Switch this player to another playlist (same username and password)
                        <select name="sourceId" defaultValue={(otherSources[0] ?? pool[0]).id}>
                          {pool.length === 0 ? (
                            otherSources.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)
                          ) : (
                            <>
                              {otherSources.length > 0 && (
                                <optgroup label={`${source.owner ? userLabel(source.owner) : ""}'s playlists`}>
                                  {otherSources.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                                </optgroup>
                              )}
                              <optgroup label="Unassigned (gives it to them)">
                                {pool.map((o) => <option key={o.id} value={o.id}>{o.name} (unassigned)</option>)}
                              </optgroup>
                            </>
                          )}
                        </select>
                      </label>
                      <button type="submit" className="secondary">Switch</button>
                    </form>
                  )}
                </div>
              )}
            </RowDisclosure>
          ))}
        </div>
        {otherLogins.length > 0 && (
          <div style={{ marginTop: "12px" }}>
            <p style={{ margin: "0 0 4px", fontSize: "13px" }}>
              <strong>{source.owner && userLabel(source.owner)}&apos;s players on other playlists.</strong>{" "}
              <span className="muted">Moving one here keeps its username and password.</span>
            </p>
            <table>
              <tbody>
                {otherLogins.map((l) => (
                  <tr key={l.id}>
                    <td>{l.name}</td>
                    <td className="muted">{l.username}</td>
                    <td className="muted">on {l.sourceName}</td>
                    <td style={{ textAlign: "right" }}>
                      <form action={movePlayerLogin}>
                        <input type="hidden" name="id" value={l.id} />
                        <input type="hidden" name="sourceId" value={id} />
                        <button type="submit" className="secondary">Move here</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!source.owner ? (
          <p style={{ marginBottom: 0 }}>
            This playlist is <strong>unassigned</strong>. <a href="#owner">Give it to someone</a>, or pick it when adding a
            player on People.
          </p>
        ) : (
          <form action={createPlayerLogin} className="inline" style={{ marginTop: "8px" }}>
            <input type="hidden" name="sourceId" value={id} />
            <input name="name" placeholder="e.g. Living room TiviMate" maxLength={60} aria-label="Player name" />
            <SubmitButton className="secondary" pendingText="Adding…">+ Add player</SubmitButton>
          </form>
        )}
      </div>

      <h2 id="guide">Guide (EPG)</h2>
      <div className="card">
        <div className="list-row guide-head" style={{ paddingTop: 0 }}>
          <span>
            {guideLog?.status === "OK" && guideStats.visible != null ? (
              <>
                <GuideCoverage stats={{ ...guideStats, visible: guideStats.visible }} stacked />
              </>
            ) : (
              <span className="muted">Not matched to a guide yet</span>
            )}
          </span>
          {watchedNoGuide > 0 && (
            <Link href={`/admin/sources/${id}/guide`} title={`Started on this playlist's players in the last ${WATCHED_DAYS} days`}>
              <Status tone="warning" label={`${watchedNoGuide} watched without a guide`} />
            </Link>
          )}
          <Link href={`/admin/sources/${id}/guide`}>Review matches →</Link>
          <Link href={`/admin/sources/${id}/logos`} title="Channels without a logo get one from free logo libraries at each guide refresh">
            Channel logos →
          </Link>
          <span className="spacer" />
          <form action={refreshGuideNow}>
            <input type="hidden" name="back" value={`/admin/sources/${id}?ok=guide#guide`} />
            <SubmitButton className="icon-btn" pendingText="" title="Refresh guide now">
              <RefreshCw size={16} aria-hidden="true" />
              <span className="sr-only">Refresh guide now</span>
            </SubmitButton>
          </form>
        </div>
        <FeedTable feeds={source.epgSources} editing={feed} page={`/admin/sources/${source.id}`} />
        <form action={addFeed} className="inline" style={{ marginTop: "8px" }}>
          <input type="hidden" name="sourceId" value={id} />
          <input name="name" placeholder="Name (optional)" maxLength={80} aria-label="Feed name" />
          <input name="url" type="url" required placeholder="XMLTV URL (.xml or .xml.gz)" aria-label="XMLTV URL" style={{ flex: 1, minWidth: 260 }} />
          <SubmitButton className="secondary" pendingText="Adding…">Add feed</SubmitButton>
        </form>
        <p className="muted" style={{ margin: "6px 0 0", fontSize: "12px" }}>
          This playlist&apos;s feeds are tried first, then the <Link href="/admin/guides">shared feeds</Link>; earlier feeds win.
        </p>
      </div>

      <h2 id="edit">Edit</h2>
      <div className="card">
        <RenameSourceForm id={id} name={source.name} back={`/admin/sources/${id}`} />
        <form action={updateSource} className="edit-grid">
          <input type="hidden" name="id" value={id} />
          {isM3u ? (
            <>
              <label className="wide">
                New playlist URL (leave blank to keep the current one)
                <input name="url" type="url" placeholder={playlistShown ?? ""} />
              </label>
              <label>
                Max simultaneous streams (shown to players)
                <input name="maxConnections" type="number" min={1} max={99} defaultValue={source.maxConnections ?? ""} style={{ width: 120 }} />
              </label>
            </>
          ) : (
            <>
              <label className="tall">
                Server URLs (one per line, best first)
                <textarea name="urls" rows={4} defaultValue={source.urls.map((u) => u.url).join("\n")} required />
              </label>
              <label>
                Username
                <input name="username" defaultValue={source.username} autoComplete="off" />
              </label>
              <label>
                New password (blank keeps the current one)
                <input name="password" type="password" autoComplete="new-password" />
              </label>
            </>
          )}
          <label className="wide">
            Notes (only admins see them)
            <textarea name="notes" rows={2} maxLength={2000} defaultValue={source.notes ?? ""} style={{ fontFamily: "inherit", fontSize: "inherit" }} />
          </label>
          <div className="wide row-form" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <input type="checkbox" className="switch" role="switch" name="enabled" defaultChecked={source.enabled} /> Enabled (included in scheduled syncs)
            </label>
            <SubmitButton pendingText="Saving…">Save</SubmitButton>
          </div>
        </form>

        <form action={deleteSource} className="inline danger-zone">
          <input type="hidden" name="id" value={id} />
          <label style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <input type="checkbox" name="confirm" required /> Delete this playlist and all its channels and guide data
          </label>
          <button type="submit" className="danger">Delete playlist</button>
          {source.playerLogins.length > 0 &&
            (otherSources.length > 0 ? (
              <span className="muted" style={{ fontSize: "12px" }}>
                Its players move to {otherSources[0].name}, keeping their logins
                {ownFixes.epg || ownFixes.other ? `, and your ${ownFixes.epg ? (ownFixes.other ? "EPG fixes and other changes" : "EPG fixes") : "channel changes"} go with them` : ""}.
              </span>
            ) : (
              <span className="warn-text" style={{ fontSize: "12px" }}>
                Its players are deleted too
                {ownFixes.epg || ownFixes.other
                  ? `, and your ${[ownFixes.epg ? `${ownFixes.epg} EPG fix${ownFixes.epg === 1 ? "" : "es"}` : "", ownFixes.other ? `${ownFixes.other} other change${ownFixes.other === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")} ${ownFixes.epg + ownFixes.other === 1 ? "is" : "are"} lost`
                  : ""}
                . Add the new playlist first, then delete this one.
              </span>
            ))}
        </form>
      </div>
    </>
  );
}
