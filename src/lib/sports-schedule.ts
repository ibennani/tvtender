// The real game schedule, from ESPN's public scoreboard (no key, no account). Only what the Sports page
// shows is kept: teams, start, live state and score, TV networks. Nothing about the hub's users is sent.

export type League = "MLB" | "NFL" | "NHL" | "NCAAF" | "NCAAB" | "NASCAR";
export const LEAGUES: League[] = ["NFL", "NHL", "MLB", "NCAAF", "NCAAB", "NASCAR"];
export const LEAGUE_NAME: Record<League, string> = {
  MLB: "MLB",
  NFL: "NFL",
  NHL: "NHL",
  NCAAF: "College football",
  NCAAB: "College basketball",
  NASCAR: "NASCAR",
};
export const PRO: ReadonlySet<League> = new Set<League>(["NFL", "NHL", "MLB"]);

// Scoreboard path and query per league. College: FBS football (group 80) and Division I men's basketball (group 50).
const PATH: Record<League, string> = {
  NFL: "football/nfl/scoreboard?",
  NHL: "hockey/nhl/scoreboard?",
  MLB: "baseball/mlb/scoreboard?",
  NCAAF: "football/college-football/scoreboard?groups=80&limit=300&",
  NCAAB: "basketball/mens-college-basketball/scoreboard?groups=50&limit=400&",
  NASCAR: "racing/nascar-premier/scoreboard?",
};

const BASE = process.env.SPORTS_SCHEDULE_URL || "https://site.api.espn.com/apis/site/v2/sports";
const CACHE_MS = 10 * 60_000;

export type Team = { name: string; location: string; short: string; abbr: string; logo: string | null; score: string | null };
export type ScheduledGame = {
  id: string;
  league: League;
  name: string;
  start: Date;
  live: boolean;
  /** ESPN's status line: "Q3 5:12", "Halftime", "End 2nd" while live. */
  status: string;
  tv: string[];
  /** Away team first. Empty for races. */
  teams: Team[];
};

type Espn = {
  events?: {
    id: string;
    name: string;
    date: string;
    status?: { type?: { state?: string; shortDetail?: string } };
    competitions?: {
      broadcasts?: { names?: string[] }[];
      competitors?: { homeAway?: string; score?: string; team?: { name?: string; location?: string; shortDisplayName?: string; abbreviation?: string; logo?: string } }[];
    }[];
  }[];
};

// Dark-background versions of ESPN's team logos (the admin pages are dark).
const darkLogo = (url: string | undefined) => (url ? url.replace(/\/500\/(?:scoreboard\/)?/, "/500-dark/") : null);

function games(league: League, data: Espn): ScheduledGame[] {
  // Finished games are left out.
  return (data.events ?? []).filter((e) => e.status?.type?.state !== "post").map((e) => {
    const c = e.competitions?.[0];
    const state = e.status?.type?.state;
    const teams =
      league === "NASCAR"
        ? []
        : (c?.competitors ?? [])
            .slice()
            .sort((a) => (a.homeAway === "away" ? -1 : 1))
            .map((x) => ({
              name: x.team?.name ?? "",
              location: x.team?.location ?? "",
              short: x.team?.shortDisplayName ?? "",
              abbr: x.team?.abbreviation ?? "",
              logo: darkLogo(x.team?.logo),
              score: state === "in" ? (x.score ?? null) : null,
            }));
    return {
      id: `${league}-${e.id}`,
      league,
      name: e.name,
      start: new Date(e.date),
      live: state === "in",
      status: e.status?.type?.shortDetail ?? "",
      tv: [...new Set((c?.broadcasts ?? []).flatMap((b) => b.names ?? []))],
      teams,
    };
  });
}

// Per league and Eastern day: the last scoreboard read (kept up to STALE_MS for the TV guide, which
// never waits on ESPN) and the read in progress.
const STALE_MS = 6 * 3_600_000;
type Day = { at: number; games: ScheduledGame[] | null; pending: Promise<ScheduledGame[]> | null };
const store = new Map<string, Day>();

function day(league: League, date: string): Promise<ScheduledGame[]> {
  const key = `${league}|${date}`;
  const d = store.get(key) ?? { at: 0, games: null, pending: null };
  store.set(key, d);
  if (d.games && Date.now() - d.at < CACHE_MS) return Promise.resolve(d.games);
  if (d.pending) return d.pending;
  for (const [k, v] of store) if (Date.now() - v.at >= STALE_MS && !v.pending && k !== key) store.delete(k);
  d.pending = fetch(`${BASE}/${PATH[league]}dates=${date}`, { signal: AbortSignal.timeout(8000), cache: "no-store" })
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<Espn>;
    })
    .then((j) => {
      d.games = games(league, j);
      d.at = Date.now();
      return d.games;
    })
    .finally(() => (d.pending = null));
  return d.pending;
}

// ESPN's dates are US Eastern days.
const etDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d).replace(/-/g, "");
const etHour = (d: Date) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(d));

/** Eastern days from `now` to `end`, plus yesterday after midnight (late games can still be on). */
function dates(now: Date, end: Date): string[] {
  const out = new Set<string>();
  for (let t = now.getTime(); t < end.getTime() + 86_400_000; t += 86_400_000) out.add(etDate(new Date(Math.min(t, end.getTime()))));
  if (etHour(now) < 6) out.add(etDate(new Date(now.getTime() - 86_400_000)));
  return [...out];
}

const unique = (list: ScheduledGame[]) => {
  const seen = new Set<string>();
  return list.filter((g) => !seen.has(g.id) && seen.add(g.id));
};

/** Games live now or starting before `end`, plus the leagues whose schedule couldn't be read. */
export async function loadSchedule(now: Date, end: Date): Promise<{ games: ScheduledGame[]; failed: League[] }> {
  const ds = dates(now, end);
  const failed: League[] = [];
  const all = await Promise.all(
    LEAGUES.map(async (league) => {
      try {
        return (await Promise.all(ds.map((d) => day(league, d)))).flat();
      } catch (e) {
        console.warn(`[sports] ${league} schedule: ${e instanceof Error ? e.message : e}`);
        failed.push(league);
        return [];
      }
    }),
  );
  const list = all.flat().filter((g) => g.live || (g.start >= new Date(now.getTime() - 15 * 60_000) && g.start < end));
  return { games: unique(list), failed };
}

/**
 * Whatever schedule is at hand, without waiting: for the TV guide, which must not hang on ESPN.
 * Starts a read in the background when the stored one is old; uses up to 6-hour-old data meanwhile.
 */
export function peekSchedule(now: Date, end: Date): ScheduledGame[] {
  const out: ScheduledGame[] = [];
  for (const league of LEAGUES)
    for (const date of dates(now, end)) {
      const d = store.get(`${league}|${date}`);
      if (!d?.games || Date.now() - d.at >= CACHE_MS) day(league, date).catch((e) => console.warn(`[sports] ${league} schedule: ${e instanceof Error ? e.message : e}`));
      if (d?.games && Date.now() - d.at < STALE_MS) out.push(...d.games);
    }
  return unique(out);
}

// ---- Naming a game: shared by the Sports page and the event guide ----

// Words in a text, lower case without accents or punctuation, padded so " blue jackets " is found as a phrase.
export const words = (s: string) =>
  ` ${s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

/** How a team is named in guides: pros by nickname ("Buccaneers"), colleges by school ("Kentucky", "Kennesaw St"). */
export function teamTerms(league: League, t: Team): string[] {
  const raw = PRO.has(league) ? [t.name] : [t.location, t.short];
  const out = new Set<string>();
  for (const r of raw) {
    const w = words(r).trim();
    if (w.length < 3) continue;
    out.add(w);
    if (/ st$/.test(w)) out.add(w.replace(/ st$/, " state"));
    if (/ state$/.test(w)) out.add(w.replace(/ state$/, " st"));
  }
  return [...out];
}

/** True when a text names this game: both teams, or NASCAR for a race. */
export function namesGame(g: ScheduledGame, text: string, terms = g.teams.map((t) => teamTerms(g.league, t))): boolean {
  const t = words(text);
  if (g.league === "NASCAR") return / nascar | cup series /.test(t);
  return terms.length === 2 && terms.every((team) => team.some((n) => t.includes(` ${n} `)));
}

/** Studio shows, highlights and replays that name both teams but aren't the game. */
export const NOT_A_GAME = /\b(?:classics?|replay|rewind|encore|highlights?|hlts|full race|countdown|pre-?game|post-?game|pre-?race|post-?race|preview|recap|in \d+|show|talk|podcast|magazine|breakdown|mic'?d up|avant-match|après-match)\b/i;

/** Typical length, for guide entries (ESPN gives no end time). */
export const GAME_HOURS: Record<League, number> = { NFL: 3.5, NCAAF: 3.5, NHL: 2.75, MLB: 3, NCAAB: 2.25, NASCAR: 3.5 };

/** The scheduled game an event channel's parsed event is, when its time is within 90 minutes. */
export function gameForEvent(ev: { title: string; description: string | null; start: Date }, games: ScheduledGame[]): ScheduledGame | null {
  if (NOT_A_GAME.test(ev.title)) return null;
  const text = `${ev.title} ${ev.description ?? ""}`;
  return games.find((g) => Math.abs(ev.start.getTime() - g.start.getTime()) <= 90 * 60_000 && namesGame(g, text)) ?? null;
}
