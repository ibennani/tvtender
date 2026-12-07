// Category (live group) visibility shared by the admin pages and the MCP tools. See player-actions for
// the web side; "Don't import" removes the channels now, "show" starts a sync to bring them back.
import { audit } from "../audit";
import { categoryGroup } from "../categories";
import { db } from "../db";
import { requestGuideRefresh } from "../epg/refresh";
import { isSyncRunning, startChannelSync } from "../sync";
import type { Via } from "./players";

const meta = (v?: Via) => (v?.via ? { via: v.via, tokenId: v.tokenId ?? null } : {});

/**
 * "Don't import": the categories stay listed (hidden) but their channels are deleted now and skipped by
 * every sync. Own-list entries for those channels show as missing until the category is imported again.
 */
export async function skipCategories(sourceId: string, ids: string[]) {
  if (!ids.length) return 0;
  const [res] = await db.$transaction([
    db.category.updateMany({ where: { sourceId, id: { in: ids } }, data: { hidden: true, skipped: true } }),
    db.channel.deleteMany({ where: { sourceId, categoryId: { in: ids } } }),
  ]);
  // A sync already under way read the old choices and may write these channels back: run it again.
  if (isSyncRunning(sourceId)) startChannelSync(sourceId, true);
  return res.count;
}

/** Shows categories, importing the ones that weren't (their channels arrive with a sync started now). */
export async function showCategories(sourceId: string, ids: string[]) {
  if (!ids.length) return 0;
  const imported = await db.category.count({ where: { sourceId, id: { in: ids }, skipped: true } });
  const res = await db.category.updateMany({ where: { sourceId, id: { in: ids } }, data: { hidden: false, skipped: false } });
  if (imported) startChannelSync(sourceId, true);
  return res.count;
}

export type BulkMode = "show" | "hide" | "skip";

/**
 * Bulk show / hide / don't import. Optional `group` limits it to one group code (e.g. US); `q` is a
 * comma-separated keyword filter; `ids` limits it to those categories. scope: "matching" (group + q),
 * "others" (in the group/source but NOT matching q), "all".
 */
export async function applyBulkCategories(
  actorId: string,
  input: { sourceId: string; q?: string; group?: string; mode: BulkMode; scope?: string; ids?: string[] },
  via?: Via,
) {
  const q = (input.q ?? "").trim();
  const group = (input.group ?? "").trim();
  const mode = input.mode;
  const hidden = mode !== "show";
  const scope = input.scope ?? "matching";
  const terms = q.toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
  const matches = (name: string) => terms.length === 0 || terms.some((t) => name.toLowerCase().includes(t));
  const only = input.ids ? new Set(input.ids) : null;

  const cats = await db.category.findMany({ where: { sourceId: input.sourceId }, select: { id: true, name: true } });
  const ids = cats
    .filter((c) => !only || only.has(c.id))
    .filter((c) => !group || categoryGroup(c.name) === group)
    .filter((c) => (scope === "others" ? terms.length > 0 && !matches(c.name) : scope === "all" || matches(c.name)))
    .map((c) => c.id);
  const count =
    mode === "skip"
      ? await skipCategories(input.sourceId, ids)
      : mode === "show"
        ? await showCategories(input.sourceId, ids)
        : (await db.category.updateMany({ where: { sourceId: input.sourceId, id: { in: ids } }, data: { hidden: true } })).count;
  await audit(actorId, "categories.bulk", input.sourceId, { q, group, hidden, mode, scope, count, ...meta(via) });
  await requestGuideRefresh(input.sourceId);
  return { count, hidden };
}
