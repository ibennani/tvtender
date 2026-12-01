// Moves on a player's channel list as the editor holds it: one flat array of category rows and
// channel rows, where a category owns the channels after it up to the next category. Channels before
// the first category are the uncategorised lead ("My channels" on the TV); a category can never move
// above them, or it would swallow them. Pure functions: each returns a new array (or the same one
// when nothing changes).

export type Row = { kind: "group" | "channel"; key: string };
export type Pos = "before" | "after";

const at = <T extends Row>(list: T[], key: string) => list.findIndex((r) => r.key === key);

/** End (exclusive) of the block starting at `start`: the next category row, or the end. */
function blockEnd<T extends Row>(list: T[], start: number) {
  let i = start + 1;
  while (i < list.length && list[i].kind !== "group") i++;
  return i;
}

/** Index of the first category row (= length of the uncategorised lead). */
const firstGroup = <T extends Row>(list: T[]) => {
  const i = list.findIndex((r) => r.kind === "group");
  return i < 0 ? list.length : i;
};

/** Start index of the block a row belongs to (its category row), or -1 for the lead. */
function blockStartOf<T extends Row>(list: T[], index: number) {
  for (let i = index; i >= 0; i--) if (list[i].kind === "group") return i;
  return -1;
}

function insert<T>(list: T[], index: number, rows: T[]) {
  const next = [...list];
  next.splice(index, 0, ...rows);
  return next;
}

/** Takes a row out: a category comes out with its channels. */
function take<T extends Row>(list: T[], key: string): { rest: T[]; rows: T[] } | null {
  const i = at(list, key);
  if (i < 0) return null;
  const end = list[i].kind === "group" ? blockEnd(list, i) : i + 1;
  return { rest: [...list.slice(0, i), ...list.slice(end)], rows: list.slice(i, end) };
}

/** One step up or down. Channels step over single rows (and so across categories); categories swap with the neighbouring category. */
export function step<T extends Row>(list: T[], key: string, delta: -1 | 1): T[] {
  const i = at(list, key);
  if (i < 0) return list;
  if (list[i].kind === "channel") {
    const j = i + delta;
    if (j < 0 || j >= list.length) return list;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  }
  const end = blockEnd(list, i);
  if (delta < 0) {
    const prev = blockStartOf(list, i - 1);
    if (prev < 0) return list; // already the first category
    return [...list.slice(0, prev), ...list.slice(i, end), ...list.slice(prev, i), ...list.slice(end)];
  }
  if (end >= list.length) return list;
  const nextEnd = blockEnd(list, end);
  return [...list.slice(0, i), ...list.slice(end, nextEnd), ...list.slice(i, end), ...list.slice(nextEnd)];
}

/**
 * Drag and drop: `key` dropped before/after `toKey`. A category moves with its channels and lands
 * between categories. A channel dropped on a collapsed category goes to the end of that category.
 */
export function dropOn<T extends Row>(list: T[], key: string, toKey: string, pos: Pos, collapsed: Set<string> = new Set()): T[] {
  if (key === toKey) return list;
  const moving = list[at(list, key)];
  if (!moving) return list;
  const t = take(list, key);
  if (!t) return list;
  const { rest, rows } = t;
  const ti = at(rest, toKey);
  if (ti < 0) return list; // dropped inside its own block
  if (moving.kind === "group") {
    const start = blockStartOf(rest, ti);
    if (start < 0) return insert(rest, firstGroup(rest), rows); // over the lead: becomes the first category
    return insert(rest, pos === "before" ? start : blockEnd(rest, start), rows);
  }
  if (rest[ti].kind === "group" && collapsed.has(toKey)) return insert(rest, blockEnd(rest, ti), rows);
  return insert(rest, pos === "before" ? ti : ti + 1, rows);
}

/** To the very top or bottom. A category goes to the first or last category place. */
export function toEnd<T extends Row>(list: T[], key: string, where: "top" | "bottom"): T[] {
  const t = take(list, key);
  if (!t) return list;
  if (where === "bottom") return [...t.rest, ...t.rows];
  return insert(t.rest, t.rows[0].kind === "group" ? firstGroup(t.rest) : 0, t.rows);
}

/** A channel to the end of a category (`groupKey`), or of the uncategorised lead (null). */
export function toGroup<T extends Row>(list: T[], key: string, groupKey: string | null): T[] {
  const i = at(list, key);
  if (i < 0 || list[i].kind !== "channel") return list;
  const t = take(list, key)!;
  if (groupKey === null) return insert(t.rest, firstGroup(t.rest), t.rows);
  const g = at(t.rest, groupKey);
  if (g < 0) return list;
  return insert(t.rest, blockEnd(t.rest, g), t.rows);
}

/** A channel to channel number `n` (1-based): it takes the place of the channel now at n, joining its category. */
export function toNumber<T extends Row>(list: T[], key: string, n: number): T[] {
  const i = at(list, key);
  if (i < 0 || list[i].kind !== "channel" || !Number.isInteger(n) || n < 1) return list;
  const t = take(list, key)!;
  let seen = 0;
  for (let j = 0; j < t.rest.length; j++) {
    if (t.rest[j].kind !== "channel") continue;
    if (++seen === n) return insert(t.rest, j, t.rows);
  }
  return [...t.rest, ...t.rows];
}

/** Channel numbers (1, 2, 3… in list order) and each category's channel count. */
export function numbering<T extends Row>(list: T[]) {
  const number = new Map<string, number>();
  const counts = new Map<string, number>();
  let n = 0;
  let group: string | null = null;
  for (const r of list) {
    if (r.kind === "group") group = r.key;
    else {
      number.set(r.key, ++n);
      if (group) counts.set(group, (counts.get(group) ?? 0) + 1);
    }
  }
  return { number, counts };
}

/** Several channels (in their list order) to the end of a category, or of the uncategorised lead (null). */
export function manyToGroup<T extends Row>(list: T[], keys: Set<string>, groupKey: string | null): T[] {
  const moving = list.filter((r) => r.kind === "channel" && keys.has(r.key));
  if (!moving.length) return list;
  const rest = list.filter((r) => !(r.kind === "channel" && keys.has(r.key)));
  if (groupKey === null) return insert(rest, firstGroup(rest), moving);
  const g = at(rest, groupKey);
  if (g < 0) return list;
  return insert(rest, blockEnd(rest, g), moving);
}

/** Keys of the channels in a category's block. */
export function channelsOf<T extends Row>(list: T[], groupKey: string): string[] {
  const g = at(list, groupKey);
  if (g < 0) return [];
  return list.slice(g + 1, blockEnd(list, g)).map((r) => r.key);
}
