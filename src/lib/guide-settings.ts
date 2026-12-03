// Guide settings on Admin → Settings: the matcher's ignore words, days of guide kept, and fallback
// logos from the tv-logos library. A value saved there wins; until then the server's env file
// (GUIDE_DAYS, LOGO_LIBRARY) decides. loadGuideSettings() hands the values to the code that uses them.
import { db } from "./db";
import { setIgnoreWords } from "./epg/match";
import { setLibraryOverride } from "./logos";

export const MAX_IGNORE_WORDS = 100;
export const GUIDE_DAYS_RANGE = [1, 14] as const;

const clampDays = (n: number) => Math.min(Math.max(Math.round(n), GUIDE_DAYS_RANGE[0]), GUIDE_DAYS_RANGE[1]);
export const envGuideDays = () => clampDays(Number(process.env.GUIDE_DAYS) || 3);
export const envLogoLibrary = () => process.env.LOGO_LIBRARY !== "off";

let daysOverride: number | null = null;
let namedForAll = false;
/** Settings → Guide: every channel without a guide gets one made from its name (used by the matcher). */
export const namedGuidesForAll = () => namedForAll;
/** Days of guide kept ahead (used by the guide refresh). */
export const guideDays = () => daysOverride ?? envGuideDays();

export async function guideSettings() {
  const row = await db.guideSettings.findUnique({ where: { id: 1 } });
  return {
    ignoreWords: row?.ignoreWords ?? [],
    guideDays: row?.guideDays != null ? clampDays(row.guideDays) : envGuideDays(),
    guideDaysFromEnv: row?.guideDays == null,
    logoLibrary: row?.logoLibrary ?? envLogoLibrary(),
    logoLibraryFromEnv: row?.logoLibrary == null,
    namedGuides: row?.namedGuides ?? false,
  };
}

/** Reads the saved settings and applies them (matcher, guide refresh, logos). Returns them too. */
export async function loadGuideSettings() {
  const s = await guideSettings();
  setIgnoreWords(s.ignoreWords);
  daysOverride = s.guideDaysFromEnv ? null : s.guideDays;
  namedForAll = s.namedGuides;
  setLibraryOverride(s.logoLibraryFromEnv ? null : s.logoLibrary);
  return s;
}

/** One entry per line or comma; trimmed, de-duplicated (ignoring case), at most 100 of 40 characters. */
export function parseIgnoreWords(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\n,]/)) {
    const w = raw.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!w || seen.has(w.toLowerCase())) continue;
    seen.add(w.toLowerCase());
    out.push(w);
  }
  return out.slice(0, MAX_IGNORE_WORDS);
}
export { clampDays };
