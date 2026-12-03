// Matches provider channels to guide-feed channels.
//
// Provider names look like "US: FOX SPORTS 1 HD", "RK: ABC NEWS LIVE ᴿᴬᵂ", "UK: ITV 1 +1 ◉".
// Feed channels look like id="FS1.Fox.Sports.1.HD.us2" / display-name "Fox Sports 1",
// id="WNYW-DT.us_locals1", or id="<hash>" / display-name "ABC News Live".
// Both sides are reduced to the same compact key ("foxsports1", "abcnewslive") and looked up
// within the same country. Only exact key matches are applied automatically; looser
// candidates are offered as suggestions in the admin UI.

export type FeedChannel = { feedId: string; xmltvId: string; name: string };
export type MatchTarget = { feedId: string; xmltvId: string };
export type MatchHow = "provider" | "name" | "sibling" | "callsign" | "station";

const DROP = new Set([
  "hd", "fhd", "uhd", "sd", "hq", "lq", "hevc", "h264", "h265", "raw", "vip", "4k", "8k", "1080p", "720p",
  "2160p", "3840p", "60fps", "50fps", "30fps", "25fps", "fps", "east", "channel", "network", "dt", "live",
]);

// A feed channel called just "News" or "Music" (a genre, not a channel) would otherwise match any
// provider channel or group header that reduces to the same word. Not used for indexing.
const GENERIC = new Set(
  "news music local sport sports movie movies film films kids cinema series comedy drama documentary documentaries entertainment weather info shopping radio tv general event events ppv religion religious lifestyle nature replay".split(" "),
);
const isGeneric = (ws: string[]) => {
  const kept = ws.filter((w) => !DROP.has(w));
  return kept.length === 1 && GENERIC.has(kept[0]);
};

const COUNTRY_ALIASES: Record<string, string> = { gb: "uk", en: "uk" };
const KNOWN_COUNTRIES = new Set(
  "us uk ca au nz ie de at ch fr be nl lu es pt it gr tr pl cz sk hu ro bg hr rs si ba mk al se no dk fi is ee lv lt ru ua by mx br ar cl co pe ve ec uy py bo in pk bd lk np my sg id th vn ph jp kr cn hk tw za ng ke eg ma dz tn sa ae qa kw bh om jo lb sy iq ir il".split(" "),
);

function normCountry(cc: string | null | undefined): string | null {
  if (!cc) return null;
  const c = cc.toLowerCase();
  const a = COUNTRY_ALIASES[c] ?? c;
  return KNOWN_COUNTRIES.has(a) ? a : null;
}

/** Lowercase words with superscripts folded (ᴴᴰ → hd), "&" → "and", punctuation removed. */
export function words(name: string): string[] {
  const s = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // accents/combining marks left by NFKD
    .replace(/\([^)]{1,3}\)/g, " ") // provider tags: (D) (A) (PC) (H) (S) (BK)
    .replace(/&/g, " and ")
    .toLowerCase()
    .replace(/\b\d{2,3} ?fps\b/g, " ") // "⁵⁰ FPS"
    .replace(/\+/g, " plus ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return s ? s.split(" ") : [];
}

const PREFIX = /^\s*([A-Za-z0-9&+]{2,6})\s*[:|]\s*/;
// The same tag between bars or brackets: "┃UK┃ SKY ACTION", "|US| CNN", "[US] CNN".
const BOXED_PREFIX = /^\s*[┃|│[]\s*([A-Za-z0-9&+]{2,6})\s*[┃|│\]]\s*/;
// A call sign only counts when the name looks like a local station: "(KTTV)", "NBC KOMU", "WHEC NBC 10".
const STATION_CONTEXT = /\b(ABC|NBC|CBS|FOX|CW|PBS|MYTV|MY ?NETWORK|UNIVISION|UNIM[AÁ]S|TELEMUNDO|ION|IND|ME ?TV)\b|\b\d{1,2}\b/i;

/** "US: FOX NEWS HD" → { country: "us", rest: "FOX NEWS HD" }. RK:/PL: etc. are not countries. */
export function splitPrefix(name: string): { prefix: string | null; rest: string } {
  const m = PREFIX.exec(name) ?? BOXED_PREFIX.exec(name);
  return m ? { prefix: m[1], rest: name.slice(m[0].length) } : { prefix: null, rest: name };
}

// ---------- The admin's own ignore words (MatchSettings.ignoreWords) ----------
// A word or phrase made of letters/digits ("backup", "multi audio") is removed wherever those whole
// words appear, in that order; anything else ("★", "[S]") is cut out of the name as written.

let ignoreSeqs: string[][] = [];
let ignoreLiterals: string[] = [];

/** Sets the ignore list for the following matches (callers load it from MatchSettings first). */
export function setIgnoreWords(list: string[]) {
  ignoreSeqs = [];
  ignoreLiterals = [];
  for (const raw of list) {
    const entry = raw.trim();
    if (!entry) continue;
    const ws = words(entry);
    if (ws.length && /^[\p{L}\p{N}\s&+'-]+$/u.test(entry)) ignoreSeqs.push(ws);
    else ignoreLiterals.push(entry.toLowerCase());
  }
}

function dropIgnored(ws: string[]): string[] {
  if (!ignoreSeqs.length) return ws;
  const out: string[] = [];
  for (let i = 0; i < ws.length; ) {
    const seq = ignoreSeqs.find((s) => s.every((w, j) => ws[i + j] === w));
    if (seq) i += seq.length;
    else out.push(ws[i++]);
  }
  return out;
}

function stripIgnored(name: string): string {
  if (!ignoreLiterals.length) return name;
  let s = name;
  for (const lit of ignoreLiterals) {
    let at: number;
    while ((at = s.toLowerCase().indexOf(lit)) >= 0) s = `${s.slice(0, at)} ${s.slice(at + lit.length)}`;
  }
  return s;
}

/** The words of a channel or feed name that matching uses: country prefix and the admin's ignore words removed. */
export function nameWords(name: string): string[] {
  return dropIgnored(words(splitPrefix(stripIgnored(name)).rest));
}

/** What the matcher reads in a name, for the settings preview ("US: CNN HD ᴿᴬᵂ BACKUP" → "cnn"). */
export function matchedName(name: string): string {
  const ws = nameWords(name);
  return ws.filter((w) => !DROP.has(w)).join(" ") || ws.join(" ");
}

export function keyOf(ws: string[]): string {
  const kept = ws.filter((w) => !DROP.has(w));
  while (kept.length > 1 && kept[kept.length - 1] === "and") kept.pop(); // "F1 4K & 3840P"
  return (kept.length ? kept : ws).join("");
}

/** "FS1.Fox.Sports.1.HD.us2" → { country: "us", words: ["fs1","fox","sports","1","hd"] } */
export function parseFeedId(id: string): { country: string | null; words: string[] } {
  const parts = id.split(".");
  let country: string | null = null;
  if (parts.length > 1) {
    const m = /^([a-z]{2})(?:\d+|_[a-z0-9_]+)?$/i.exec(parts[parts.length - 1]);
    if (m && normCountry(m[1])) {
      country = normCountry(m[1]);
      parts.pop();
    }
  }
  if (/^[0-9a-f]{24,}$/i.test(parts.join(""))) return { country, words: [] }; // hash ids carry no name
  // Split CamelCase ("FoxNews" → "Fox News") so ids and names reduce to the same words.
  const joined = parts.join(" ").replace(/([a-z])([A-Z])/g, "$1 $2");
  return { country, words: words(joined) };
}

/** "fs1 fox sports 1" → also "fox sports 1" when the first word is the initials of the rest. */
function withoutInitials(ws: string[]): string[] | null {
  if (ws.length < 3) return null;
  const initials = ws
    .slice(1)
    .map((w) => (/^\d+$/.test(w) ? w : w[0]))
    .join("");
  return ws[0] === initials ? ws.slice(1) : null;
}

/** Group headers some providers list as channels: "===== USA NHL =====", "##### UK #####", "*** SPORTS ***". */
const HEADER = /^\s*(?:[=#*~_]{3,}|-{4,})|(?:[=#*~_]{3,}|-{4,})\s*$/;

const CALLSIGN = /^([KW][A-Z]{2,3})(?:-[A-Z0-9]+)?$/;

// ---------- US local stations by network + channel number + city ----------
// Playlists say "|US| FOX 42 OMAHA"; feeds say "Fox 42 KPTM Omaha" or "US: CBS 3 (KMTV) OMAHA HD".
// The call letters are the only difference, so compare network, number and city words without them.

const NETWORKS = new Set(["abc", "cbs", "nbc", "fox", "cw", "pbs", "ion", "mytv", "telemundo", "univision", "unimas"]);

export type StationKey = { key: string; city: string[] };

/** { key: "fox42", city: ["omaha"] } for "Fox 42 KPTM Omaha"; null when the name isn't network + number + city. */
export function stationKey(name: string, callsign?: string | null): StationKey | null {
  // A call sign in brackets ("(KMTV)", "(KNVNDT)") is dropped before splitting into words.
  const ws = nameWords(name.replace(/\(\s*[KW][A-Z]{2,4}(?:-?DT\d?)?\s*\)/g, " "));
  const i = ws.findIndex((w, j) => NETWORKS.has(w) && /^\d{1,2}$/.test(ws[j + 1] ?? ""));
  if (i < 0) return null;
  const cs = callsign?.toLowerCase();
  const city = [...ws.slice(0, i), ...ws.slice(i + 2)].filter(
    (w) => !DROP.has(w) && w !== cs && w !== `${cs}dt` && !/^\d+$/.test(w),
  );
  return city.length ? { key: `${ws[i]}${ws[i + 1]}`, city } : null;
}

// "FOX 10 XTRA PHOENIX" is a station's second channel, not FOX 10 Phoenix itself.
const SUBCHANNEL = new Set(["xtra", "extra", "plus", "news", "now", "weather", "sports", "too", "more", "classic", "espanol", "es"]);
const sameCity = (a: string[], b: string[]) => {
  const fits = a.every((w) => b.includes(w)) || b.every((w) => a.includes(w));
  return fits && ![...a, ...b].some((w) => SUBCHANNEL.has(w) && !(a.includes(w) && b.includes(w)));
};

export class GuideIndex {
  /** `${country}:${key}` and `*:${key}` → first feed channel by feed priority. */
  private byKey = new Map<string, MatchTarget>();
  /** lowercase xmltv id → canonical feed channel */
  /** lowercase xmltv id → canonical feed channel, with the key of its display name */
  private byId = new Map<string, MatchTarget & { nameKey: string }>();
  private byCallsign = new Map<string, MatchTarget>();
  /** "fox42" → feed channels named network + number + city, in feed priority order */
  private byStation = new Map<string, (MatchTarget & { city: string[]; station: string })[]>();
  readonly size: number;

  /** `feeds` must be in priority order; earlier feeds win ties. */
  constructor(channels: FeedChannel[], feedCountry: Map<string, string | null>) {
    this.size = channels.length;
    for (const c of channels) {
      const t = { feedId: c.feedId, xmltvId: c.xmltvId };
      if (!this.byId.has(c.xmltvId.toLowerCase()))
        this.byId.set(c.xmltvId.toLowerCase(), { ...t, nameKey: keyOf(nameWords(c.name)) });

      const parsed = parseFeedId(c.xmltvId);
      const country = parsed.country ?? normCountry(feedCountry.get(c.feedId) ?? null);
      for (const ws of [nameWords(c.name), parsed.words, withoutInitials(parsed.words)]) {
        if (!ws || !ws.length || isGeneric(ws)) continue;
        const key = keyOf(ws);
        if (key.length < 2) continue;
        this.add(`${country ?? "*"}:${key}`, t);
        this.add(`any:${key}`, t);
      }
      const base = c.xmltvId.split(".")[0];
      const cs = CALLSIGN.exec(base) ?? CALLSIGN.exec(c.name.trim());
      if (cs && (country === "us" || country === "ca" || country === null)) {
        if (!this.byCallsign.has(cs[1])) this.byCallsign.set(cs[1], t);
      }
      if (country === "us" || country === null) {
        // The feed's call sign comes from its id ("kptm.us", "WDEF-DT.us_locals1") or a word of its name.
        const idCs = /^([kw][a-z]{2,3})(?:-?dt\d?)?$/i.exec(base)?.[1] ?? null;
        const sk = stationKey(c.name, idCs);
        if (sk) {
          const list = this.byStation.get(sk.key) ?? [];
          list.push({ ...t, city: sk.city, station: idCs?.toLowerCase() ?? sk.city.join(" ") });
          this.byStation.set(sk.key, list);
        }
      }
    }
  }

  private add(k: string, t: MatchTarget) {
    if (!this.byKey.has(k)) this.byKey.set(k, t);
  }

  resolveId(id: string): (MatchTarget & { nameKey: string }) | null {
    return this.byId.get(id.toLowerCase()) ?? null;
  }

  lookup(key: string, country: string | null): MatchTarget | null {
    if (key.length < 2) return null;
    if (country) return this.byKey.get(`${country}:${key}`) ?? this.byKey.get(`*:${key}`) ?? null;
    return this.byKey.get(`any:${key}`) ?? null;
  }

  callsign(cs: string): MatchTarget | null {
    return this.byCallsign.get(cs) ?? null;
  }

  /** The one station with this network, number and city; null if none, or if two different stations fit. */
  station(sk: StationKey): MatchTarget | null {
    const fits = (this.byStation.get(sk.key) ?? []).filter((s) => sameCity(sk.city, s.city));
    if (!fits.length) return null;
    // Different feeds name one station differently ("kptm" by id, or by city): same call sign, or a call sign vs none, is one station.
    const named = new Set(fits.filter((s) => /^[kw][a-z]{2,3}$/.test(s.station)).map((s) => s.station));
    if (named.size > 1) return null;
    return { feedId: fits[0].feedId, xmltvId: fits[0].xmltvId };
  }
}

export type ChannelForMatch = {
  id: string;
  name: string;
  epgChannelId: string | null;
  epgOverride: string | null;
  categoryName: string | null;
};

/** Country of a provider channel: "US| NEWS" category or "US:" name prefix. */
export function channelCountry(c: { name: string; categoryName: string | null }): string | null {
  // Canadian networks are Canadian even in a provider's "US: TSN SPORT 2" listing.
  if (CA_BRANDS.test(fixTypos(words(splitPrefix(c.name).rest)).join(" "))) return "ca";
  const cat = c.categoryName ? splitPrefix(c.categoryName).prefix : null;
  return normCountry(splitPrefix(c.name).prefix) ?? normCountry(cat);
}

// Not "SportsNet New York/LA/Pittsburgh" (US) or CBC News on US streaming apps.
const CA_BRANDS = /^(tsn|rds)\b|^sportsnet (360|east|west|ontario|pacific|one|world|4k|flames|oilers|canucks|now)\b/;

/** Provider typos and filler: "SPORTSN ET 360" → sportsnet 360, "TSN SPORT 2" → tsn 2. */
function fixTypos(ws: string[]): string[] {
  const s = ws.join(" ").replace(/\bsportsn et\b/g, "sportsnet").replace(/^tsn sports? /, "tsn ");
  return s ? s.split(" ") : [];
}

// US regional sports networks were renamed FOX Sports X → Bally Sports X (2021) → FanDuel Sports
// Network X (2024). Providers still use the old names; guide feeds use the new ones. A few
// regions changed name along the way. Values are the region words in today's feed names.
const RSN_REGIONS: Record<string, string> = {
  "prime ticket": "socal",
  "sportstime ohio": "great lakes",
  "sports time ohio": "great lakes",
  "kansas city": "midwest kansas city",
  "mid west": "midwest st louis",
  midwest: "midwest st louis",
  ohio: "ohio cincinnati",
  carolinas: "south carolinas",
  tennessee: "south tennessee",
  "southwest pl": "southwest san antonio",
  "southwest plus": "southwest san antonio",
  "south east": "southeast",
  "south west": "southwest",
  cincinnati: "ohio cincinnati",
};
const RSN_BRAND = /^(fox|bally|fanduel) sports (network )?|^fox (?=sportstime ohio)/;
const RSN_KEEP = new Set(["east", "west"]); // region words, not feed variants, here

/**
 * "fox sports detroit" → "fanduelsportsdetroit" (the key of "FanDuel Sports Network Detroit HD").
 * "X plus" became "X extra" at FanDuel.
 */
function rsnKeys(ws: string[]): string[] {
  const s = ws.filter((w) => !DROP.has(w) || RSN_KEEP.has(w)).join(" ");
  const m = RSN_BRAND.exec(s);
  if (!m) return [];
  let region = s.slice(m[0].length).trim();
  if (!region || /^\d+$/.test(region) || region === "yes") return []; // FOX Sports 1/2 are national
  const extra = /\s(plus|pl)$/.test(region) && !RSN_REGIONS[region];
  if (extra) region = region.replace(/\s(plus|pl)$/, "");
  const mapped = RSN_REGIONS[region] ?? region;
  return [keyOf(words(`fanduel sports ${mapped}${extra ? " extra" : ""}`))];
}

/** Candidate keys for a provider channel name, best first. */
function channelKeys(c: ChannelForMatch): string[] {
  const ws = nameWords(c.name);
  const keys = [keyOf(ws)];
  // "NBC BRAVO (EAST)" in category "US| NBC": also try "BRAVO".
  const catWords = c.categoryName ? words(splitPrefix(c.categoryName).rest) : [];
  if (ws.length >= 2 && catWords.length && ws[0] === catWords[0]) keys.push(keyOf(ws.slice(1)));
  // Regional sports: as named, then without a bracketed city ("BALLY SPORTS NORTH (MINNESOTA)").
  const bare = nameWords(c.name.replace(/\([^)]*\)/g, " "));
  keys.push(...rsnKeys(ws), ...rsnKeys(bare));
  const fixed = fixTypos(ws);
  if (fixed.join(" ") !== ws.join(" ")) keys.push(keyOf(fixed));
  // "FOX SPORTS YES NETWORK" is the YES Network.
  if (/^(fox|bally) sports yes\b/.test(ws.join(" "))) keys.push("yes");
  return keys.filter((k) => k.length >= 2 && !/^\d+$/.test(k));
}

export type MatchResult = { id: string; target: MatchTarget | null; how: MatchHow | "manual" | "event" | "named" | "separator" | null };

/**
 * Matches one source's channels. Order: admin override, the provider's own id (case-insensitive),
 * exact name key, a sibling channel with the same name that did resolve, then US/CA call sign.
 */
export function matchChannels(channels: ChannelForMatch[], index: GuideIndex): MatchResult[] {
  const results = new Map<string, MatchResult>();
  const sibling = new Map<string, MatchTarget>();

  // Some providers give one generic id to many different channels (every regional "FOX SPORTS X"
  // tagged FOXSports.us). An id shared by 3+ differently named channels is only trusted for
  // channels whose name matches the feed channel's name.
  const namesById = new Map<string, Set<string>>();
  for (const c of channels) {
    if (!c.epgChannelId || c.epgOverride) continue;
    const id = c.epgChannelId.toLowerCase();
    const set = namesById.get(id) ?? new Set<string>();
    set.add(channelKeys(c)[0] ?? "");
    namesById.set(id, set);
  }

  for (const c of channels) {
    if (c.epgOverride) {
      const t = index.resolveId(c.epgOverride);
      results.set(c.id, { id: c.id, target: t ?? null, how: "manual" });
      continue;
    }
    const t = c.epgChannelId ? index.resolveId(c.epgChannelId) : null;
    const shared = t ? (namesById.get(c.epgChannelId!.toLowerCase())?.size ?? 0) >= 3 : false;
    if (t && (!shared || channelKeys(c).includes(t.nameKey))) {
      results.set(c.id, { id: c.id, target: t, how: "provider" });
      const cc = channelCountry(c);
      for (const k of channelKeys(c)) if (!sibling.has(`${cc}:${k}`)) sibling.set(`${cc}:${k}`, t);
    }
  }

  for (const c of channels) {
    if (results.has(c.id)) continue;
    if (HEADER.test(c.name)) {
      // Not a channel: the provider's divider in its own list ("=====USA | NBC====="). Never needs a guide.
      results.set(c.id, { id: c.id, target: null, how: "separator" });
      continue;
    }
    const cc = channelCountry(c);
    let found: MatchResult | null = null;
    for (const k of channelKeys(c)) {
      const t = index.lookup(k, cc);
      if (t) {
        found = { id: c.id, target: t, how: "name" };
        break;
      }
      const s = sibling.get(`${cc}:${k}`);
      if (s) {
        found = { id: c.id, target: s, how: "sibling" };
        break;
      }
    }
    if (!found && (cc === "us" || cc === "ca" || cc === null)) {
      const rest = splitPrefix(c.name).rest.replace(/24\s*\/\s*7/g, " "); // "24/7: DOCTOR WHO" is not WHO-TV
      const context = STATION_CONTEXT.test(rest);
      for (const tok of rest.split(/[^A-Za-z]+/)) {
        if (!/^[KW][A-Z]{2,3}$/.test(tok)) continue;
        if (!context && !rest.includes(`(${tok})`)) continue;
        const t = index.callsign(tok);
        if (t) {
          found = { id: c.id, target: t, how: "callsign" };
          break;
        }
      }
    }
    if (!found && (cc === "us" || cc === null)) {
      const sk = stationKey(c.name);
      const t = sk && index.station(sk);
      if (t) found = { id: c.id, target: t, how: "station" };
    }
    results.set(c.id, found ?? { id: c.id, target: null, how: null });
  }
  return channels.map((c) => results.get(c.id)!);
}

// ---------- Suggestions for the manual matching page ----------

export type Suggestion = FeedChannel & { score: number };

/** Token-overlap candidates for one channel, for an admin to pick from. */
export function suggest(
  c: { name: string; categoryName: string | null },
  pool: (FeedChannel & { words: Set<string>; country: string | null })[],
  limit = 4,
): Suggestion[] {
  const cc = channelCountry(c);
  const mine = new Set(nameWords(c.name).filter((w) => !DROP.has(w)));
  if (!mine.size) return [];
  const scored: Suggestion[] = [];
  for (const f of pool) {
    if (cc && f.country && f.country !== cc) continue;
    let common = 0;
    for (const w of mine) if (f.words.has(w)) common++;
    if (!common) continue;
    const score = common / (mine.size + f.words.size - common);
    if (score >= 0.34) scored.push({ feedId: f.feedId, xmltvId: f.xmltvId, name: f.name, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  return scored.filter((s) => !seen.has(s.xmltvId) && seen.add(s.xmltvId)).slice(0, limit);
}

export function poolEntry(f: FeedChannel, feedCountry: string | null) {
  const parsed = parseFeedId(f.xmltvId);
  const ws = new Set([...nameWords(f.name), ...parsed.words].filter((w) => !DROP.has(w)));
  return { ...f, words: ws, country: parsed.country ?? normCountry(feedCountry) };
}
