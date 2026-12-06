// Playlist → Films & series: which film and series categories the TVs see. New categories start hidden, so
// nothing shows until an admin picks it. The titles themselves are never stored (see src/lib/vod.ts).
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { MessageBar } from "@/components/MessageBar";
import { SubmitButton } from "@/components/SubmitButton";
import { SourceHeader } from "../SourceHeader";
import { setVodCategoriesHidden, toggleVodCategory } from "../../vod-actions";

export default async function VodPicker({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kind?: string; q?: string; n?: string; done?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { kind: kindParam, q = "", n, done } = await searchParams;

  const source = await db.source.findUnique({ where: { id }, select: { id: true, type: true, vodEnabled: true } });
  if (!source || source.type !== "XTREAM") notFound();
  const series = kindParam === "series";
  const kind = series ? "SERIES" : "FILM";

  const [rows, counts] = await Promise.all([
    db.vodCategory.findMany({
      where: { sourceId: id, kind },
      orderBy: { sortOrder: "asc" },
      select: { id: true, name: true, hidden: true },
    }),
    db.vodCategory.groupBy({ by: ["kind", "hidden"], where: { sourceId: id }, _count: { _all: true } }),
  ]);
  const tally = (k: "FILM" | "SERIES") => {
    const of = (hidden: boolean) => counts.find((c) => c.kind === k && c.hidden === hidden)?._count._all ?? 0;
    return { shown: of(false), total: of(false) + of(true) };
  };
  const films = tally("FILM");
  const shows = tally("SERIES");
  const current = series ? shows : films;

  const terms = q.toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
  const list = terms.length ? rows.filter((r) => terms.some((t) => r.name.toLowerCase().includes(t))) : rows;
  const listShown = list.filter((r) => !r.hidden).length;
  const kindParamFor = series ? "series" : "films";

  return (
    <>
      <SourceHeader id={id} tab="overview" />
      <Link href={`/admin/sources/${id}#films`} className="back-link">
        <ArrowLeft size={14} aria-hidden="true" /> Back to the playlist
      </Link>
      <h2 style={{ marginTop: 0 }}>Films &amp; series</h2>
      {n != null && (
        <MessageBar tone="success" title={`${Number(n).toLocaleString()} ${series ? "series" : "film"} ${Number(n) === 1 ? "category" : "categories"} ${done === "hidden" ? "hidden" : "shown"}.`} />
      )}
      {!source.vodEnabled && (
        <MessageBar tone="warning" title="Films & series are off for this playlist.">
          Nothing here reaches a TV until you turn them on for the playlist on its page, and for each player.
        </MessageBar>
      )}
      <p className="muted" style={{ marginTop: 0, fontSize: "13px" }}>
        Only the categories you show are offered to TVs. Titles stay with the provider and play straight from it. New
        categories start hidden.
      </p>

      <nav className="page-tabs" aria-label="Films and series">
        <Link href={`/admin/sources/${id}/vod?kind=films`} className={!series ? "active" : undefined} aria-current={!series ? "page" : undefined}>
          Films <span className="muted">{films.shown} of {films.total} shown</span>
        </Link>
        <Link href={`/admin/sources/${id}/vod?kind=series`} className={series ? "active" : undefined} aria-current={series ? "page" : undefined}>
          Series <span className="muted">{shows.shown} of {shows.total} shown</span>
        </Link>
      </nav>

      <div className="page-head">
        <form method="get" className="inline-form" role="search">
          <input type="hidden" name="kind" value={kindParamFor} />
          <input name="q" defaultValue={q} placeholder="Search categories (comma separates several)" aria-label="Search categories" />
          <SubmitButton className="secondary" pendingText="">Search</SubmitButton>
        </form>
        <span className="spacer" />
        {rows.length > 0 && (
          <span className="meta">
            {terms.length ? `${listShown} of ${list.length} matching shown` : `${current.shown} of ${current.total} shown`}
          </span>
        )}
      </div>

      {list.length > 0 && (
        <div className="inline-form" style={{ margin: "8px 0" }}>
          {(["shown", "hidden"] as const).map((which) => (
            <form key={which} action={setVodCategoriesHidden}>
              <input type="hidden" name="sourceId" value={id} />
              <input type="hidden" name="kind" value={kindParamFor} />
              <input type="hidden" name="q" value={q} />
              <input type="hidden" name="hidden" value={which === "shown" ? "0" : "1"} />
              <SubmitButton className="secondary" pendingText="Saving…">
                {which === "shown" ? `Show ${terms.length ? "matching" : "all"}` : `Hide ${terms.length ? "matching" : "all"}`}
              </SubmitButton>
            </form>
          ))}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="empty">
          No {series ? "series" : "film"} categories yet. They appear after the playlist&apos;s next sync, or when you sync it now.
        </p>
      ) : list.length === 0 ? (
        <p className="empty">No categories match that search.</p>
      ) : (
        <div className="table-wrap">
          <table className="dense">
            <thead>
              <tr>
                <th>Category</th>
                <th style={{ width: 120 }}>TVs see it</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <td style={{ wordBreak: "break-word" }}>{r.name}</td>
                  <td>
                    <form action={toggleVodCategory}>
                      <input type="hidden" name="id" value={r.id} />
                      <SubmitButton className={r.hidden ? "secondary" : undefined} pendingText="">
                        {r.hidden ? "Show" : "Hide"}
                      </SubmitButton>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
