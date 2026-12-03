// A guide made from the channel name, for channels no feed has: always for 24/7 channels ("US: 24/7
// SEINFELD HD" → "SEINFELD", on all day), and for every other channel without a guide when the admin
// turns that on (Settings → Guide). TVs then show the name instead of "No information". Built when a
// player asks, like the event guide; nothing is stored.
import { EVENT_AHEAD, EVENT_PAST, type GuideEntry } from "./events";
import { splitPrefix } from "./match";

const HOUR = 3_600_000;
const BLOCK = 6 * HOUR;

/** Guide id players get for a channel with a guide made from its name. */
export const namedGuideId = (hubId: number) => `name-${hubId}`;

const ROUND_THE_CLOCK = /(?<![\d/])24\s*[/x-]\s*7(?![\d/])/i;

/** True for "24/7", "24-7" or "24x7" in the channel's name or category. */
export function is247(name: string, categoryName: string | null) {
  return ROUND_THE_CLOCK.test(name) || (!!categoryName && ROUND_THE_CLOCK.test(categoryName));
}

const TAGS = /\b(?:F?HD|UHD|SD|HQ|LQ|4K|8K|HEVC|H\.?26[45]|\d{3,4}P|RAW|VIP|\d{2,3}\s?FPS|MULTI)\b/gi;

/** "US: 24/7 SEINFELD ᴴᴰ ◉" → "SEINFELD". The provider's capitals are kept. Falls back to the name. */
export function namedTitle(name: string) {
  const t = splitPrefix(name)
    .rest.replace(new RegExp(String.raw`${ROUND_THE_CLOCK.source}\s*[:|\-–]?`, "gi"), " ")
    .replace(/[ʰ-˿ᴀ-ᶿ⁰-₟]+/g, " ") // superscript tags: ᴴᴰ ᴿᴬᵂ ⁴ᴷ
    .replace(/[\p{So}\p{Co}]/gu, " ") // ◉ ★ and private-use icons
    .replace(/[([]\s*[A-Za-z0-9]{1,3}\s*[)\]]/g, " ") // (D) [S]
    .replace(TAGS, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s|:\-–—]+|[\s|:\-–—]+$/g, "");
  return t || name.trim();
}

/** Guide entries over the same window as event guides, in 6-hour blocks (UTC). */
export function namedGuide(name: string, roundTheClock: boolean, now: Date): GuideEntry[] {
  const from = Math.floor((now.getTime() - EVENT_PAST) / HOUR) * HOUR;
  const to = from + EVENT_PAST + EVENT_AHEAD;
  const title = namedTitle(name);
  const description = roundTheClock ? `${title}, around the clock.` : null;
  const out: GuideEntry[] = [];
  for (let t = from; t < to; ) {
    const next = Math.min(to, Math.floor(t / BLOCK) * BLOCK + BLOCK);
    out.push({ start: new Date(t), stop: new Date(next), title, description });
    t = next;
  }
  return out;
}
