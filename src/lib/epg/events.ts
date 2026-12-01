// Event / PPV channels: providers put the event in the channel name ("NEXT | WU YIZE - MICHAEL
// HOLT | Mon 30 Nov 13:00 UTC (UK) | 8K EXCLUSIVE | UK: MAX PPV 36") and send no guide. We read the
// event and its start time from the name and build a small guide for it when a player asks:
// "Upcoming: …" until it starts, the event (3 hours unless the name gives an end), then "Ended: …".
// Event channels without a readable event get their own name in 12-hour blocks, so TVs never show
// "No information". Nothing is stored: names change with every playlist sync anyway.
//
// No imports on purpose: the parser is tested against real channel names with plain Node.

export type GuideEntry = { start: Date; stop: Date; title: string; description: string | null };
export type ParsedEvent = { title: string; description: string | null; start: Date; stop: Date };

const HOUR = 3_600_000;
const EVENT_LENGTH = 3 * HOUR;
const BLOCK = 12 * HOUR;
/** Guide window around now that players get for event channels. */
export const EVENT_PAST = 6 * HOUR;
export const EVENT_AHEAD = 48 * HOUR;
/** An event that ended longer ago than this is a stale name: the channel gets a plain guide. */
const STALE = 24 * HOUR;

/** Guide id players get for an event channel. */
export const eventGuideId = (hubId: number) => `event-${hubId}`;

const EVENT_CATEGORY = /\b(?:PPV|EVENTS?|EVENTOS?|EVENEMENTS?)\b/i;

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};
const DAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

const ZONES: Record<string, string> = {
  utc: "UTC", gmt: "UTC", z: "UTC",
  uk: "Europe/London", bst: "Europe/London",
  cet: "Europe/Paris", cest: "Europe/Paris",
  eet: "Europe/Helsinki", eest: "Europe/Helsinki",
  et: "America/New_York", est: "America/New_York", edt: "America/New_York",
  ct: "America/Chicago", cst: "America/Chicago", cdt: "America/Chicago",
  mt: "America/Denver", mst: "America/Denver", mdt: "America/Denver",
  pt: "America/Los_Angeles", pst: "America/Los_Angeles", pdt: "America/Los_Angeles",
  aest: "Australia/Sydney", aedt: "Australia/Sydney", nzdt: "Pacific/Auckland", nzst: "Pacific/Auckland",
};
const ZONE_WORD = Object.keys(ZONES).filter((z) => z !== "z").join("|");

/** Time zone assumed when the name gives none, from the channel's country. */
const COUNTRY_ZONE: Record<string, string> = {
  us: "America/New_York", ca: "America/New_York", mx: "America/Mexico_City", br: "America/Sao_Paulo",
  ar: "America/Argentina/Buenos_Aires", uk: "Europe/London", gb: "Europe/London", ie: "Europe/Dublin",
  pt: "Europe/Lisbon", fr: "Europe/Paris", de: "Europe/Berlin", it: "Europe/Rome", es: "Europe/Madrid",
  nl: "Europe/Amsterdam", be: "Europe/Brussels", at: "Europe/Vienna", ch: "Europe/Zurich", se: "Europe/Stockholm",
  no: "Europe/Oslo", dk: "Europe/Copenhagen", pl: "Europe/Warsaw", fi: "Europe/Helsinki", is: "Atlantic/Reykjavik",
  gr: "Europe/Athens", tr: "Europe/Istanbul", au: "Australia/Sydney", nz: "Pacific/Auckland", za: "Africa/Johannesburg",
  in: "Asia/Kolkata",
};

export function isEventCategory(name: string | null | undefined) {
  return !!name && EVENT_CATEGORY.test(name);
}

// ---------- time zones ----------

/** Offset (ms) of a zone from UTC at a given instant. */
const formats = new Map<string, Intl.DateTimeFormat>();
function zoneOffset(at: number, zone: string): number {
  if (zone === "UTC") return 0;
  let fmt = formats.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", minute: "numeric", second: "numeric",
    });
    formats.set(zone, fmt);
  }
  const parts = fmt.formatToParts(new Date(at));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - (at - (at % 1000));
}

/** A wall-clock time in a zone (or a fixed offset in minutes) as a UTC instant. */
function wallToUtc(y: number, mo: number, d: number, h: number, mi: number, zone: string | number): number {
  const guess = Date.UTC(y, mo, d, h, mi);
  if (typeof zone === "number") return guess - zone * 60_000;
  let t = guess - zoneOffset(guess, zone);
  t = guess - zoneOffset(t, zone);
  return t;
}

/** Calendar date of an instant in a zone. */
function wallDate(at: number, zone: string | number) {
  const off = typeof zone === "number" ? zone * 60_000 : zoneOffset(at, zone);
  const d = new Date(at + off);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay() };
}

// ---------- parsing ----------

const TIME = String.raw`(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?`;
const MON = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?`;
const DOW = String.raw`(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s+)`;
const DAY = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;

type Found = {
  at: number; // index in the name
  len: number;
  y?: number; mo?: number; d?: number; dow?: number;
  h: number; mi: number; ap?: string;
};

// Most specific first. Each returns the date parts and the time.
const PATTERNS: { re: RegExp; read: (m: RegExpExecArray, monthFirst: boolean) => Omit<Found, "at" | "len"> }[] = [
  // 2026-11-29 15:55:00 · 2026-11-30 | 12:30
  {
    re: new RegExp(String.raw`(\d{4})-(\d{2})-(\d{2})(?:[ T]+|\s*\|\s*)${TIME}`, "i"),
    read: (m) => ({ y: +m[1], mo: +m[2] - 1, d: +m[3], h: +m[4], mi: +m[5], ap: m[6] }),
  },
  // 30-11-2026 | 22:00
  {
    re: new RegExp(String.raw`(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:\s+|\s*\|\s*)${TIME}`, "i"),
    read: (m) => ({ y: +m[3], mo: +m[2] - 1, d: +m[1], h: +m[4], mi: +m[5], ap: m[6] }),
  },
  // Mon 30 Nov 13:00 · Sun 9 Feb 3:00pm · 29 Nov 2026 20:00
  {
    re: new RegExp(String.raw`${DOW}?${DAY}\s+${MON}(?:\s+(\d{4}))?,?\s+(?:at\s+)?${TIME}`, "i"),
    read: (m) => ({ dow: m[1] ? DAYS[m[1].toLowerCase()] : undefined, d: +m[2], mo: MONTHS[m[3].toLowerCase()], y: m[4] ? +m[4] : undefined, h: +m[5], mi: +m[6], ap: m[7] }),
  },
  // Nov 29 8:30 PM · Tue Apr 15th 9:00PM · Nov 28, 2026 7:00 PM
  {
    re: new RegExp(String.raw`${DOW}?${MON}\s+${DAY}(?:,?\s+(\d{4}))?,?\s+(?:at\s+)?${TIME}`, "i"),
    read: (m) => ({ dow: m[1] ? DAYS[m[1].toLowerCase()] : undefined, mo: MONTHS[m[2].toLowerCase()], d: +m[3], y: m[4] ? +m[4] : undefined, h: +m[5], mi: +m[6], ap: m[7] }),
  },
  // 29/11 09:30 · (11.29 9:00 PM ET): day first, except in US/Canadian channels or when it can only be month first
  {
    re: new RegExp(String.raw`(?<![\d.:/-])(\d{1,2})[/.](\d{1,2})\s+${TIME}`, "i"),
    read: (m, monthFirst) => {
      let d = +m[1], mo = +m[2];
      if (mo > 12 || (monthFirst && d <= 12)) [d, mo] = [mo, d];
      return { d, mo: mo - 1, h: +m[3], mi: +m[4], ap: m[5] };
    },
  },
  // 4:45am Sun
  {
    re: new RegExp(String.raw`${TIME}\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b`, "i"),
    read: (m) => ({ h: +m[1], mi: +m[2], ap: m[3], dow: DAYS[m[4].toLowerCase()] }),
  },
  // Sun 15:00
  {
    re: new RegExp(String.raw`\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?\s+${TIME}`, "i"),
    read: (m) => ({ dow: DAYS[m[1].toLowerCase()], h: +m[2], mi: +m[3], ap: m[4] }),
  },
  // 17:45pm · 15.00 · 8:20pm (a dot only between an hour and two digits, not "4.5" or "2026.11")
  {
    re: new RegExp(String.raw`(?<![\d.:/-])(\d{1,2})(?::(\d{2})(?::\d{2})?|\.(\d{2})(?![\d.]))\s*([ap]\.?m\.?)?(?![\d:])`, "i"),
    read: (m) => ({ h: +m[1], mi: +(m[2] ?? m[3]), ap: m[4] }),
  },
];

function findTime(s: string, monthFirst = false): Found | null {
  for (const p of PATTERNS) {
    const m = p.re.exec(s);
    if (!m) continue;
    const f = p.read(m, monthFirst);
    if (f.h > 23 || f.mi > 59) continue;
    if (f.mo !== undefined && (f.mo < 0 || f.mo > 11 || !f.d || f.d > 31)) continue;
    return { ...f, at: m.index, len: m[0].length };
  }
  return null;
}

function hour24(h: number, ap?: string) {
  if (!ap || h > 12) return h; // "13:32 PM" happens
  const pm = /^p/i.test(ap);
  return h === 12 ? (pm ? 12 : 0) : pm ? h + 12 : h;
}

/** Zone written next to the time: "13:00 UTC", "18:00 -02", "UK Sat 3 Feb 9:00pm", "(GMT)". */
function findZone(s: string, f: Found): string | number | null {
  const after = s.slice(f.at + f.len, f.at + f.len + 12);
  const before = s.slice(Math.max(0, f.at - 6), f.at);
  const off = /^\s*\(?([+-])(\d{1,2})(?::?(\d{2}))?\)?(?![\d:])/.exec(after);
  if (off) {
    const mins = (+off[2] * 60 + +(off[3] ?? 0)) * (off[1] === "-" ? -1 : 1);
    if (Math.abs(mins) <= 14 * 60) return mins;
  }
  const z = new RegExp(String.raw`^\s*\(?(${ZONE_WORD})\b`, "i").exec(after) ?? new RegExp(String.raw`\b(${ZONE_WORD})\s*$`, "i").exec(before);
  return z ? ZONES[z[1].toLowerCase()] : null;
}

/** The name without a found time, its zone word and brackets around it; a "|" marks where it was. */
function cut(s: string, f: Found): string {
  let a = f.at;
  let b = f.at + f.len;
  const z = new RegExp(String.raw`^\s*(?:(?:${ZONE_WORD})\b|[+-]\d{1,2}(?::?\d{2})?(?![\d:]))`, "i").exec(s.slice(b));
  if (z) b += z[0].length;
  const zb = new RegExp(String.raw`\b(?:${ZONE_WORD})\s*$`, "i").exec(s.slice(Math.max(0, a - 6), a));
  if (zb) a -= zb[0].length;
  const open = /\(\s*$/.exec(s.slice(0, a));
  const close = /^\s*\)/.exec(s.slice(b));
  if (open && close) {
    a -= open[0].length;
    b += close[0].length;
  }
  return s.slice(0, a) + " | " + s.slice(b);
}

/** start:2026-11-28 21:25:00 stop:2026-11-29 02:30:00 */
const START_STOP = /start:\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?\s*stop:\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?/i;

/** The year (or day) that puts a date nearest to now. */
function nearest(candidates: number[], now: number) {
  return candidates.reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a));
}

function resolveStart(f: Found, zone: string | number, now: number): number {
  const h = hour24(f.h, f.ap);
  if (f.mo !== undefined && f.d !== undefined) {
    if (f.y) return wallToUtc(f.y, f.mo, f.d, h, f.mi, zone);
    const y = wallDate(now, zone).y;
    return nearest([y - 1, y, y + 1].map((yy) => wallToUtc(yy, f.mo!, f.d!, h, f.mi, zone)), now);
  }
  const today = wallDate(now, zone);
  const days = f.dow !== undefined ? [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6] : [-1, 0, 1];
  const options = days
    .map((k) => {
      const t = wallToUtc(today.y, today.mo, today.d + k, h, f.mi, zone);
      return { t, dow: wallDate(t, zone).dow };
    })
    .filter((o) => f.dow === undefined || o.dow === f.dow)
    .map((o) => o.t);
  // A bare time is today's, unless it ended long ago (then it's tomorrow's).
  if (f.dow === undefined) return nearest(options, now + EVENT_LENGTH / 2);
  return nearest(options, now);
}

// ---------- title ----------

const STATUS = /^(?:next|live|ended|end|upcoming|coming up|soon|today|tonight|replay|pr[oó]ximo|en vivo|directo|en direct)$/i;
const JUNK_SEGMENT = new RegExp(
  String.raw`^(?:\d{1,2}?k exclusive|all|\(?(?:${ZONE_WORD})\)?|\(?[a-z]{2}\)?|no event.*|no stream.*|off ?air|tba|tbd|-+)$`,
  "i",
);
/** "UK: MAX PPV 36", "US (Peacock 055)", "(FLSP 188)": numbered slot labels, never the event. */
const SLOT_NUMBERED = /^(?:[A-Z]{2,3}\s*[:|]\s*.*\d{1,4}|[A-Z]{2,3}\s*\([^)]*\d{1,4}\)|(?:\([^)]*\)\s*)+\d{0,4})$/;
/** "UEFA", "NFL", "USA": short labels, dropped when something else is left ("MULTIVIEW" alone stays). */
const SLOT_WORD = /^[A-Z0-9+ ]{2,14}$/;

function cleanTitle(raw: string): { title: string; description: string | null } | null {
  const segs = raw
    .split(/\s+(?:\||\/\/)\s+|\s*\|\s*/)
    .map((x) =>
      x
        // Slot numbers have 1-3 digits; "… T20 2026 - 13th Match" is a year, part of the title.
        .replace(/^\s*(?:[A-Z][\w+&'. ]{0,30}?\s)?\d{1,3}\s*[-:]\s*$/, "") // "Scottish Cup 7:" left alone by the time
        .replace(/^\s*(?:[A-Z][\w+&'. ]{0,30}?\s)?\d{1,3}\s*[-:]\s+/, "") // "Scottish Cup 3: …", "24 - …", "Boxing  05  :  …"
        .replace(/(?:^|\s+):\s?[^:]{1,30}?\s+\d{1,4}\s*$/, "") // "… :MLS  07"
        .replace(/\s+@\s*$/, "") // "… @" left before the date
        .replace(/\(\s*\)/g, "")
        .replace(/^[\s:;,.\-–—•·]+|[\s:;,.\-–—•·@(]+$/g, "")
        .replace(/\s{2,}/g, " "),
    )
    .filter((x) => x && !STATUS.test(x) && !JUNK_SEGMENT.test(x) && !SLOT_NUMBERED.test(x));
  const real = segs.filter((x) => !SLOT_WORD.test(x));
  const kept = real.length ? real : segs;
  // "Boxing 4 | Canelo vs Mbilli": a "Label N" slot before the match itself.
  if (kept.length > 1 && /^[A-Za-z][\w+&'. ]{0,25}\s\d{1,3}$/.test(kept[0]) && kept.slice(1).some((x) => /\b(?:vs?\.?|at)\b|\s@\s/i.test(x)))
    kept.shift();
  if (!kept.length) return null;
  // "Hockey: Sharks vs. Devils (Sharks vs. Devils)": drop a bracketed repeat.
  let title = kept[0].replace(/\s*\(([^()]+)\)\s*$/, (all, inner: string) =>
    kept[0].slice(0, kept[0].length - all.length).toLowerCase().includes(inner.trim().toLowerCase()) ? "" : all,
  );
  title = title.replace(/\s{2,}/g, " ").trim();
  if (title.length < 3 || /^\d+$/.test(title)) return null;
  // "PSF01 | 12:00 Liverpool vs Como // 18:00 Liverpool vs Como": no description that repeats the title.
  const more = kept.slice(1).filter((x) => x.toLowerCase() !== title.toLowerCase());
  return { title, description: more.length ? more.join(" · ") : null };
}

/**
 * The event in a channel name, or null. `country` (e.g. "uk", from the channel's prefix or
 * category) sets the time zone when the name gives none.
 */
export function parseEvent(name: string, country: string | null, now: Date): ParsedEvent | null {
  const t0 = now.getTime();
  const fallbackZone = (country && COUNTRY_ZONE[country]) || "UTC";
  let start: number;
  let stop: number | null = null;
  let rest: string;

  const ss = START_STOP.exec(name);
  if (ss) {
    start = wallToUtc(+ss[1], +ss[2] - 1, +ss[3], +ss[4], +ss[5], fallbackZone);
    stop = wallToUtc(+ss[6], +ss[7] - 1, +ss[8], +ss[9], +ss[10], fallbackZone);
    rest = name.slice(0, ss.index) + " " + name.slice(ss.index + ss[0].length);
  } else {
    // A far-future placeholder date ("(2098-12-31 08:01:01)") marks an empty slot.
    if (/\b(?:209\d|2[1-9]\d\d)-\d{2}-\d{2}/.test(name)) return null;
    const f = findTime(name, country === "us" || country === "ca");
    if (!f) return null;
    const zone = findZone(name, f) ?? fallbackZone;
    start = resolveStart(f, zone, t0);
    rest = cut(name, f);
    // Further copies of the time ("Nov 29 10:40AM ET (2026-11-29 10:40:00)", "18:30et-23:30uk").
    for (let i = 0; i < 3; i++) {
      const g = findTime(rest);
      if (!g) break;
      rest = cut(rest, g);
    }
  }
  if (!Number.isFinite(start)) return null;
  if (!stop || stop <= start || stop - start > 24 * HOUR) stop = start + EVENT_LENGTH;
  if (stop < t0 - STALE || start > t0 + 30 * 24 * HOUR) return null;

  // Remove zone words and leftover date bits around where the time was; ":Label NN" slot suffixes.
  rest = rest
    .replace(/\s+:(?![^:|]*\b(?:vs?|at)\b)[^:|\s][^:|]{0,29}?\s+\d{1,4}\s*(?=\||$)/gi, " ")
    .replace(new RegExp(String.raw`(?:^|\s|-)\d{1,2}:\d{2}\s*(?:[ap]m)?\s*(?:${ZONE_WORD})?(?=\s|\||$)`, "gi"), " ")
    .replace(new RegExp(String.raw`\(\s*(?:${ZONE_WORD}|[+-]\d{1,2}(?::?\d{2})?)\s*\)`, "gi"), " ")
    .replace(new RegExp(String.raw`(?<=\|)\s*(?:${ZONE_WORD})\b(?=\s*(?:\(|\||$))`, "gi"), " ")
    .replace(/\(\s*(?:[A-Z]{2})\s*\)/g, " ")
    .replace(/(?<=\|)\s*[+-]\d{1,2}\b/g, " ")
    .replace(/\b(?:start|stop):\s*/gi, "")
    .replace(/\d{4}-\d{2}-\d{2}|\b\d{1,2}-\d{1,2}-\d{4}\b/g, " ")
    // "// ET Sat 9 Feb 10:00am": a second copy of the time for another zone
    .replace(new RegExp(String.raw`(?:^|\|)\s*(?:${ZONE_WORD})\s+${DOW}?${DAY}\s+${MON}\s+${TIME}`, "gi"), "|")
    .replace(new RegExp(String.raw`(?:^|\|)\s*(?:${ZONE_WORD})\s+${DOW}?\s*(?=\||$)`, "gi"), "|");
  const cleaned = cleanTitle(rest);
  if (!cleaned) return null;
  return { ...cleaned, start: new Date(start), stop: new Date(stop) };
}

/** A channel name shown as a placeholder title: without trailing separators. */
function plainTitle(name: string) {
  return name.replace(/[\s|:\-–—]+$/g, "").replace(/\s{2,}/g, " ") || name;
}

/** Splits [from, to) into blocks that end on 12-hour boundaries (UTC). */
function fill(out: GuideEntry[], from: number, to: number, title: string, description: string | null) {
  let t = from;
  while (t < to) {
    const next = Math.min(to, Math.floor(t / BLOCK) * BLOCK + BLOCK);
    out.push({ start: new Date(t), stop: new Date(next), title, description });
    t = next;
  }
}

/** Replaces a parsed event with better data (the real game from the sports schedule), or null to keep it. */
export type EventFix = (ev: ParsedEvent) => ParsedEvent | null;

/** Guide entries for an event channel over the window around `now`. */
export function eventGuide(name: string, country: string | null, now: Date, fix?: EventFix): GuideEntry[] {
  const from = Math.floor((now.getTime() - EVENT_PAST) / HOUR) * HOUR;
  const to = from + EVENT_PAST + EVENT_AHEAD;
  const out: GuideEntry[] = [];
  const parsed = parseEvent(name, country, now);
  if (!parsed) {
    fill(out, from, to, plainTitle(name), null);
    return out;
  }
  const ev = fix?.(parsed) ?? parsed;
  const s = Math.max(from, Math.min(to, ev.start.getTime()));
  const e = Math.max(from, Math.min(to, ev.stop.getTime()));
  fill(out, from, s, `Upcoming: ${ev.title}`, ev.description);
  if (e > s) out.push({ start: new Date(s), stop: new Date(e), title: ev.title, description: ev.description });
  fill(out, e, to, `Ended: ${ev.title}`, ev.description);
  return out;
}

/** True when a channel without a real guide should get an event guide. */
export function isEventChannel(name: string, categoryName: string | null, country: string | null, now: Date) {
  if (isEventCategory(categoryName) || isEventCategory(name)) return true;
  // Outside event categories, only names that clearly carry a scheduled event.
  const ev = parseEvent(name, country, now);
  return !!ev && /\b(?:vs?\.?|at)\b|\s@\s|\s-\s/i.test(ev.title + " " + (ev.description ?? ""));
}
