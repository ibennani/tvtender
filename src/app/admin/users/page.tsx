import { CirclePause, ListVideo } from "lucide-react";
import { carriedNote } from "@/lib/carry-fixes";
import { tvIdsNote } from "@/lib/tv-ids";
import Link from "next/link";
import { Ago, EVENT_LABEL, flag } from "@/components/ActivityBits";
import { AutoSubmitSelect } from "@/components/AutoSubmitSelect";
import { Menu } from "@/components/Menu";
import { MessageBar } from "@/components/MessageBar";
import { PlayerLoginDetails } from "@/components/PlayerLoginDetails";
import { RowDisclosure } from "@/components/RowDisclosure";
import { Dot, SourceStatus, Status, type Tone } from "@/components/Status";
import { appName, deviceHint, ONLINE_MS } from "@/lib/activity";
import { alertSettings } from "@/lib/alerts";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { serviceStatus, timeAgo } from "@/lib/status";
import { userLabel } from "@/lib/users";
import { setIdleAlerts } from "../alerts/actions";
import { assignSource } from "../sources/actions";
import { createPlayerLogin, movePlayerLogin, revokePlayerLogin } from "../sources/player-actions";
import { setUserGroup } from "./group-actions";
import { allowSignIn, createManagedUser, createUser, deleteUser, removeSignIn, resetPassword, setUserDisabled } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";
import { streamsInUse } from "@/lib/streams";

const ERRORS: Record<string, string> = {
  email: "Enter a valid email address.",
  name: "Enter a name.",
  password: "Passwords must be at least 10 characters.",
  exists: "Someone with that email already exists.",
  self: "You can't do that to your own account.",
  managed: "That person has no website login. Use “Allow website login” to give them one.",
  adminLogin: "Admins always keep a website login.",
  move: "That playlist belongs to someone else now. Pick another one.",
  confirmDelete: "Tick the box to confirm deleting that person.",
  hasPlayers: "Players use that playlist, so it can't change owner. Move or revoke them first.",
  owner: "That person doesn't exist any more.",
};
const NOTICES: Record<string, string> = {
  created: "Person added.",
  deleted: "Person deleted. Their players stopped working and were removed.",
  createdManaged: "Person added. Add a player for their TV below and pick its playlist.",
  reset: "Password reset. They were signed out of all devices.",
  signIn: "They can now sign in to the website.",
  managed: "Website login removed and they were signed out. Their playlists and players are unchanged.",
  tv: "Player added. Type the server, username and password shown below into the TV app.",
  tvClaimed: "Playlist given to them and player added. Type the server, username and password shown below into the TV app.",
  unassigned: "Playlist moved back to the unassigned pool.",
  moved: "Playlist changed. The player keeps the same login and picks up the new channels the next time the app reloads its list; channel numbers may change.",
  movedClaimed: "Playlist given to them and the player switched to it. The player keeps the same login and picks up the new channels the next time the app reloads its list; channel numbers may change.",
};

const ACTIVE_STREAM_MS = 15 * 60_000;
const small = { fontSize: "13px" } as const;

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; ok?: string; tv?: string; n?: string; fixes?: string; ids?: string; group?: string }>;
}) {
  const admin = await requireAdmin();
  const { error, ok, tv, n, fixes, ids, group: filter = "" } = await searchParams;
  const [unassigned, allUsers, { idleDays, expiryDays }, groups] = await Promise.all([
    db.source.findMany({ where: { ownerUserId: null }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, enabled: true } }),
    db.user.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        disabled: true,
        groupId: true,
        lastLoginAt: true,
        passwordHash: true, // only checked for null below, never rendered
        _count: { select: { sessions: true } },
        sources: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            name: true,
            type: true,
            enabled: true,
            expiresAt: true,
            maxConnections: true,
            activeConnections: true,
            activeCheckedAt: true,
            lastError: true,
            lastCheckedAt: true,
            lastSyncAt: true,
            urls: { select: { lastOkAt: true, lastError: true } },
          },
        },
        playerLogins: {
          where: { revokedAt: null },
          orderBy: { createdAt: "asc" },
          include: { events: { orderBy: { at: "desc" }, take: 12 }, _count: { select: { channels: true } } },
        },
      },
    }),
    alertSettings(),
    db.userGroup.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const now = Date.now();

  // Groups: filter tabs and one section per group. "none" = people without a group.
  const groupIds = new Set(groups.map((g) => g.id));
  const groupOf = (u: { groupId: string | null }) => (u.groupId && groupIds.has(u.groupId) ? u.groupId : "none");
  const active = filter === "none" || groupIds.has(filter) ? filter : "";
  const users = active ? allUsers.filter((u) => groupOf(u) === active) : allUsers;
  const sections = groups.length
    ? [...groups.map((g) => ({ key: g.id, name: g.name })), { key: "none", name: "No group" }]
        .filter((sec) => !active || sec.key === active)
        .map((sec) => ({ ...sec, users: users.filter((u) => groupOf(u) === sec.key) }))
        .filter((sec) => sec.users.length > 0 || sec.key !== "none")
    : [{ key: "all", name: "", users }];
  const tabCount = (key: string) => (key ? allUsers.filter((u) => groupOf(u) === key).length : allUsers.length);
  const summary = (list: typeof users) => {
    const players = list.flatMap((u) => u.playerLogins);
    const idle = players.filter((l) => l.idleAlerts && l.lastUsedAt && now - l.lastUsedAt.getTime() > idleDays * 86_400_000).length;
    return [
      `${list.length} ${list.length === 1 ? "person" : "people"}`,
      `${players.length} player${players.length === 1 ? "" : "s"}`,
      idle ? `${idle} not seen for ${idleDays}+ days` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const groupOptions = [{ value: "", label: "No group" }, ...groups.map((g) => ({ value: g.id, label: g.name }))];

  return (
    <>
      <div className="page-head">
        <h1>People</h1>
        {groups.length > 0 && (
          <nav className="tabs" aria-label="Show a group">
            {[{ key: "", name: "All" }, ...groups.map((g) => ({ key: g.id, name: g.name })), { key: "none", name: "No group" }].map((t) => (
              <Link
                key={t.key || "all"}
                href={t.key ? `/admin/users?group=${t.key}` : "/admin/users"}
                className={active === t.key ? "active" : undefined}
                aria-current={active === t.key ? "page" : undefined}
              >
                {t.name} <span className="n">{tabCount(t.key)}</span>
              </Link>
            ))}
          </nav>
        )}
      </div>
      {error && ERRORS[error] && <MessageBar tone="error">{ERRORS[error]}</MessageBar>}
      {ok && NOTICES[ok] && (
        <MessageBar tone="success">
          {NOTICES[ok]}
          {ok === "deleted" && Number(n) > 0 && ` ${n} playlist${n === "1" ? " is" : "s are"} back in the unassigned pool, ready to give to someone else.`}
          {carriedNote(fixes) && ` ${carriedNote(fixes)}`}
          {tvIdsNote(ids) && ` ${tvIdsNote(ids)}`}
        </MessageBar>
      )}
      <p className="muted" style={{ fontSize: "13px", marginTop: 0 }}>
        Each person&apos;s playlists (subscriptions) and players (TV app logins). A player&apos;s playlist dropdown switches it
        without changing its login on the device.
      </p>

      {sections.map((sec) => (
      <section key={sec.key} className="people-group" aria-label={sec.name || undefined}>
        {sec.name && (
          <div className="people-group-head">
            <h2>{sec.name}</h2>
            <span className="meta">{summary(sec.users)}</span>
          </div>
        )}
      {sec.users.length === 0 && <p className="empty card">Nobody in {sec.name} yet. Pick it in the Group dropdown on a person's card.</p>}
      <div style={{ display: "grid", gap: "12px" }}>
        {sec.users.map((u) => {
          const signIn = u.passwordHash != null;
          const isSelf = u.id === admin.userId;
          const label = userLabel(u);
          const playlistOptions = u.sources.map((s) => ({ value: s.id, label: s.enabled ? s.name : `${s.name} (paused)` }));
          // A player can use one of the person's playlists or take one from the unassigned pool.
          const playerOptions = [
            ...playlistOptions.map((o) => ({ ...o, group: unassigned.length ? `${label}'s playlists` : undefined })),
            ...unassigned.map((s) => ({ value: s.id, label: `${s.name} (unassigned${s.enabled ? "" : ", paused"})`, group: "Unassigned (gives it to them)" })),
          ];
          const playersOn = (sourceId: string) => u.playerLogins.filter((l) => l.sourceId === sourceId);
          return (
            <section key={u.id} id={`user-${u.id}`} className="card" style={{ scrollMarginTop: "1rem" }}>
              {/* Who; Account settings fold out under the name */}
              <RowDisclosure
                className="card-head"
                toggleText={`Account${u._count.sessions > 0 ? ` · ${u._count.sessions} session${u._count.sessions === 1 ? "" : "s"}` : ""}`}
                toggleLabel={`Account settings for ${label}`}
                head={
                  <>
                    <h2>{label}</h2>
                    {u.name && u.email && <span className="muted" style={small}>{u.email}</span>}
                    {u.role === "ADMIN" && <span className="badge admin">admin</span>}
                    {u.disabled && <Status tone="neutral" icon={CirclePause} label="Disabled" />}
                    {groups.length > 0 && (
                      <form action={setUserGroup} className="row-form group-pick">
                        <input type="hidden" name="userId" value={u.id} />
                        {active && <input type="hidden" name="back" value={active} />}
                        <AutoSubmitSelect name="groupId" value={groupIds.has(u.groupId ?? "") ? u.groupId! : ""} options={groupOptions} label={`Group for ${label}`} />
                      </form>
                    )}
                    <span className="spacer" />
                    <span className="muted" style={{ fontSize: "12px" }}>
                      {!signIn
                        ? "managed · no website login"
                        : u.lastLoginAt
                          ? `website: signed in ${timeAgo(u.lastLoginAt)}`
                          : "website: never signed in"}
                    </span>
                  </>
                }
              >
                <div className="account-panel">
                <div style={{ display: "flex", gap: "8px 12px", flexWrap: "wrap", alignItems: "center" }}>
                  {!isSelf && (
                    <form action={setUserDisabled}>
                      <input type="hidden" name="userId" value={u.id} />
                      <input type="hidden" name="disabled" value={String(!u.disabled)} />
                      <button type="submit" className={u.disabled ? "secondary" : "danger"}>
                        {u.disabled ? "Enable" : "Disable"}
                      </button>
                    </form>
                  )}
                  {signIn ? (
                    <>
                      <form action={resetPassword} className="inline">
                        <input type="hidden" name="userId" value={u.id} />
                        <input
                          name="password"
                          type="password"
                          placeholder="New password"
                          minLength={10}
                          required
                          autoComplete="new-password"
                          aria-label={`New password for ${label}`}
                        />
                        <button type="submit" className="secondary">Reset password</button>
                      </form>
                      {!isSelf && u.role !== "ADMIN" && (
                        <form action={removeSignIn}>
                          <input type="hidden" name="userId" value={u.id} />
                          <button type="submit" className="link" title="Signs them out; playlists and players stay">
                            Remove website login
                          </button>
                        </form>
                      )}
                    </>
                  ) : (
                    <form action={allowSignIn} className="inline">
                      <input type="hidden" name="userId" value={u.id} />
                      <input name="email" type="email" placeholder="Email" defaultValue={u.email ?? ""} required aria-label={`Email for ${label}`} />
                      <input
                        name="password"
                        type="password"
                        placeholder="Password"
                        minLength={10}
                        required
                        autoComplete="new-password"
                        aria-label={`Password for ${label}`}
                      />
                      <button type="submit" className="secondary">Allow website login</button>
                    </form>
                  )}
                </div>
                {!isSelf && (
                  <form action={deleteUser} className="inline danger-zone">
                    <input type="hidden" name="userId" value={u.id} />
                    <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", margin: 0 }}>
                      <input type="checkbox" name="confirm" required />
                      Delete {label} for good
                    </label>
                    <button type="submit" className="danger">Delete person</button>
                    <span className="muted" style={small}>
                      {u.sources.length > 0
                        ? `${u.sources.length} playlist${u.sources.length === 1 ? " goes" : "s go"} back to unassigned`
                        : "No playlists"}
                      {u.playerLogins.length > 0
                        ? ` · ${u.playerLogins.length} player${u.playerLogins.length === 1 ? "" : "s"} stop${u.playerLogins.length === 1 ? "s" : ""} working and ${u.playerLogins.length === 1 ? "is" : "are"} deleted`
                        : " · no players"}
                      . Use Disable instead to pause them and keep everything.
                    </span>
                  </form>
                )}
                </div>
              </RowDisclosure>

              {/* Playlists */}
              <div className="section-head list-row">
                <h3>Playlists <span className="count">{u.sources.length}</span></h3>
              </div>
              {u.sources.map((s) => {
                const st = serviceStatus(s, null);
                const players = playersOn(s.id);
                const streaming = players.filter((l) => l.lastPlayAt && now - l.lastPlayAt.getTime() < ACTIVE_STREAM_MS).length;
                return (
                  <div key={s.id} className="list-row">
                    <Link href={`/admin/sources/${s.id}`} className="row-name">{s.name}</Link>
                    <SourceStatus st={st} expiresAt={s.expiresAt} enabled={s.enabled} warnDays={expiryDays} />
                    <span className="muted" style={small}>
                      {s.type === "M3U" ? "M3U" : "Xtream"}
                      {s.expiresAt && ` · expires ${s.expiresAt.toISOString().slice(0, 10)}`}
                      {` · ${players.length} player${players.length === 1 ? "" : "s"}`}
                      {streaming > 0 && ` · ${streaming} started a channel in the last 15 min`}
                    </span>
                    {(() => {
                      const inUse = streamsInUse(s);
                      if (!inUse) return null;
                      const full = s.maxConnections != null && inUse >= s.maxConnections;
                      return (
                        <Status
                          tone={full ? "warning" : "neutral"}
                          label={`${inUse}${s.maxConnections != null ? ` of ${s.maxConnections}` : ""} stream${inUse === 1 && s.maxConnections == null ? "" : "s"} in use`}
                          title={`The provider's count, ${Math.max(1, Math.round((Date.now() - s.activeCheckedAt!.getTime()) / 60_000))} min ago`}
                        />
                      );
                    })()}
                    {s.maxConnections != null && players.length > s.maxConnections && (
                      <Status tone="warning" label={`provider allows ${s.maxConnections} at once`} title="More players than the provider allows streams at once" />
                    )}
                    <span className="spacer" />
                    {players.length === 0 && (
                      <Menu label={`More actions for ${s.name}`}>
                        <form action={assignSource}>
                          <input type="hidden" name="id" value={s.id} />
                          <input type="hidden" name="ownerUserId" value="" />
                          <input type="hidden" name="back" value="users" />
                          <button type="submit" className="menu-item">Unassign (back to the pool)</button>
                        </form>
                      </Menu>
                    )}
                  </div>
                );
              })}

              {/* Players; "+ New player" folds out the add form, like Account */}
              {playerOptions.length > 0 ? (
                <RowDisclosure
                  className="section-head"
                  toggleText="+ New player"
                  toggleLabel={`Add a player for ${label}`}
                  head={
                    <>
                      <h3>Players <span className="count">{u.playerLogins.length}</span></h3>
                      <span className="spacer" />
                    </>
                  }
                >
                  <form action={createPlayerLogin} className="row-form new-player-form">
                    <input type="hidden" name="back" value="users" />
                    <input type="hidden" name="userId" value={u.id} />
                    <input name="name" placeholder="e.g. Living room TV" maxLength={60} aria-label="Player name" />
                    {u.sources.length === 1 && unassigned.length === 0 ? (
                      <input type="hidden" name="sourceId" value={u.sources[0].id} />
                    ) : (
                      <select name="sourceId" defaultValue={u.sources.find((s) => s.enabled)?.id ?? playerOptions[0].value} aria-label="Playlist">
                        {[...new Set(playerOptions.map((o) => o.group))].map((g) => {
                          const opts = playerOptions.filter((o) => o.group === g).map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ));
                          return g ? <optgroup key={g} label={g}>{opts}</optgroup> : opts;
                        })}
                      </select>
                    )}
                    <SubmitButton className="secondary" pendingText="Adding…">Add player</SubmitButton>
                  </form>
                </RowDisclosure>
              ) : (
                <div className="section-head list-row">
                  <h3>Players <span className="count">{u.playerLogins.length}</span></h3>
                  <span className="spacer" />
                  <span className="muted" style={{ fontSize: "12px" }}>
                    No playlists to use: <Link href={`/admin/sources?add=1&owner=${u.id}#add-source`}>add one</Link> first.
                  </span>
                </div>
              )}
              {u.playerLogins.map((l) => {
                const seen = l.lastUsedAt ? now - l.lastUsedAt.getTime() : null;
                const online = seen != null && seen < ONLINE_MS;
                const idle = seen != null && seen > idleDays * 86_400_000;
                const [tone, dotLabel]: [Tone, string] =
                  seen == null ? ["neutral", "Never connected"] : online ? ["success", "Online"] : idle ? ["warning", `Not seen for ${idleDays}+ days`] : ["neutral", "Offline"];
                const app = appName(l.lastUserAgent);
                const player = appName(l.lastPlayerUa);
                const device = deviceHint(l.lastPlayerUa) ?? deviceHint(l.lastUserAgent);
                return (
                  <RowDisclosure
                    key={l.id}
                    className="player-row"
                    toggleLabel={`Login and details for ${l.name}`}
                    defaultOpen={tv === l.id}
                    head={
                      <>
                        <Dot tone={tone} hollow={seen == null} label={dotLabel} />
                        <strong className="row-name">{l.name}</strong>
                        <span className="muted" style={small}>
                          {l.username} · {seen == null ? "never connected" : online ? "online now" : `seen ${timeAgo(l.lastUsedAt!)}`}
                          {l.lastChannel && ` · last watched ${l.lastChannel}`}
                          {!l.idleAlerts && " · spare (no idle alerts)"}
                        </span>
                        <span className="spacer" />
                        <Link
                          href={`/admin/players/${l.id}/channels`}
                          className="player-channels"
                          title={l.customList ? "This player has its own channel list" : "This player gets the playlist's channels"}
                        >
                          <ListVideo size={14} aria-hidden="true" />
                          {l.customList ? `Own list · ${l._count.channels}` : "Channels"}
                        </Link>
                        {playerOptions.length > 1 ? (
                          <form action={movePlayerLogin} className="row-form">
                            <input type="hidden" name="id" value={l.id} />
                            <input type="hidden" name="back" value="users" />
                            <AutoSubmitSelect name="sourceId" value={l.sourceId} options={playerOptions} label={`Playlist for ${l.name}`} />
                          </form>
                        ) : (
                          <span className="muted" style={small}>{u.sources.find((s) => s.id === l.sourceId)?.name}</span>
                        )}
                      </>
                    }
                    actions={
                      <Menu label={`More actions for ${l.name}`}>
                        <form action={setIdleAlerts}>
                          <input type="hidden" name="id" value={l.id} />
                          <input type="hidden" name="on" value={l.idleAlerts ? "0" : "1"} />
                          <button type="submit" className="menu-item" title={`Alert when this player hasn't connected for ${idleDays} days`}>
                            {l.idleAlerts ? "Idle alerts: on (turn off for a spare player)" : "Idle alerts: off (turn on)"}
                          </button>
                        </form>
                        <Link href={`/admin/sources/${l.sourceId}/players`} className="menu-item">Open its playlist</Link>
                        <form action={revokePlayerLogin}>
                          <input type="hidden" name="id" value={l.id} />
                          <button type="submit" className="menu-item danger">Revoke (stops working now)</button>
                        </form>
                      </Menu>
                    }
                  >
                    <div style={{ display: "grid", gap: "8px" }}>
                        <PlayerLoginDetails login={l} />
                        <table>
                          <tbody>
                            <tr>
                              <td className="muted" style={{ width: 170 }}>App / device</td>
                              <td>
                                {app ?? <span className="muted">unknown</span>}
                                {player && player !== app && <span className="muted"> · plays with {player}</span>}
                                {device && <span className="muted"> · {device}</span>}
                              </td>
                            </tr>
                            <tr>
                              <td className="muted">Channel list / guide</td>
                              <td>
                                list <Ago at={l.lastListAt} warnAfterDays={2} /> · guide <Ago at={l.lastGuideAt} warnAfterDays={2} />
                              </td>
                            </tr>
                            <tr>
                              <td className="muted">Last address</td>
                              <td>{l.lastIp ? <>{l.lastIp} {flag(l.lastCountry)}</> : <span className="muted">—</span>}</td>
                            </tr>
                            {l.events.length > 0 && (
                              <tr>
                                <td className="muted" style={{ verticalAlign: "top" }}>Recent activity</td>
                                <td>
                                  {l.events.map((e) => (
                                    <div key={e.id}>
                                      <span className="muted" title={e.at.toISOString()}>{timeAgo(e.at)}</span> · {EVENT_LABEL[e.kind]}
                                      {e.channel ? ` ${e.channel}` : ""}
                                      {e.country && <span className="muted"> · {flag(e.country)}</span>}
                                    </div>
                                  ))}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                        <p className="muted" style={{ margin: 0, fontSize: "12px" }}>
                          The server only hands out redirects, so it knows when a channel was started, not how long it was watched.
                        </p>
                    </div>
                  </RowDisclosure>
                );
              })}

            </section>
          );
        })}
      </div>
      </section>
      ))}

      <h2>Add a person</h2>
      <div className="card add-person">
        <form action={createManagedUser} className="row-form">
          <span className="add-kind" title="You run their playlists and players; they never sign in. You can give them a website login later under Account.">
            Watches TV only
          </span>
          <input name="name" required maxLength={100} placeholder="Name, e.g. Mom" aria-label="Name" />
          <input name="email" type="email" placeholder="Email (optional)" aria-label="Email (optional)" />
          {groups.length > 0 && (
            <select key={active} name="groupId" defaultValue={active === "none" ? "" : active} aria-label="Group">
              {groupOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          )}
          <SubmitButton pendingText="Adding…">Add person</SubmitButton>
        </form>
        <form action={createUser} className="row-form">
          <span className="add-kind" title="Signs in to this website. A default profile is created automatically.">Can sign in</span>
          <input name="email" type="email" required placeholder="Email" aria-label="Email" />
          <input name="name" placeholder="Name" aria-label="Name" />
          <input name="password" type="password" minLength={10} required autoComplete="new-password" placeholder="Password (10+)" aria-label="Password" />
          <select name="role" defaultValue="USER" aria-label="Role">
            <option value="USER">User</option>
            <option value="ADMIN">Admin</option>
          </select>
          {groups.length > 0 && (
            <select key={active} name="groupId" defaultValue={active === "none" ? "" : active} aria-label="Group">
              {groupOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          )}
          <SubmitButton pendingText="Adding…">Add person</SubmitButton>
        </form>
        <p className="muted" style={{ fontSize: "12px", margin: 0 }}>
          Most people only watch TV: you manage their playlists and players. You can give them a website login later under Account.
        </p>
      </div>

    </>
  );
}
