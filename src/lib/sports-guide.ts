// Admin → Sports → "Event guide from the schedule": an event channel whose name matches a scheduled
// game gets the game's real start time, full team names and TV networks in the TV guide.
import { db } from "./db";
import type { EventFix } from "./epg/events";
import { GAME_HOURS, LEAGUE_NAME, gameForEvent, peekSchedule } from "./sports-schedule";

const HOUR = 3_600_000;

export async function sportsSettings() {
  return (
    (await db.sportsSettings.findUnique({ where: { id: 1 }, select: { eventGuide: true, favoriteTeams: true } })) ?? {
      eventGuide: false,
      favoriteTeams: [] as string[],
    }
  );
}

/**
 * The fix for event guides, or undefined when the setting is off or no schedule has been read yet.
 * Never waits on ESPN: the first guide request after a quiet spell starts the read and later ones use it.
 */
export async function eventGuideFix(now: Date): Promise<EventFix | undefined> {
  if (!(await sportsSettings()).eventGuide) return undefined;
  const games = peekSchedule(new Date(now.getTime() - 6 * HOUR), new Date(now.getTime() + 48 * HOUR));
  if (!games.length) return undefined;
  return (ev) => {
    const g = gameForEvent(ev, games);
    if (!g) return null;
    const tv = g.tv.length ? ` TV: ${g.tv.join(", ")}.` : "";
    return {
      title: g.name,
      description: `${LEAGUE_NAME[g.league]}.${tv}`,
      start: g.start,
      stop: new Date(g.start.getTime() + GAME_HOURS[g.league] * HOUR),
    };
  };
}
