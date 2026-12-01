import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Status } from "@/components/Status";
import { MessageBar } from "@/components/MessageBar";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { categoryGroup, summarizeGroups } from "@/lib/categories";
import { db } from "@/lib/db";
import { applyCategoryGroups, bulkCategories, setHideNewCategories, toggleCategory } from "../../player-actions";
import { GroupPicker } from "./GroupPicker";

export default async function CategoriesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; ok?: string; group?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { q = "", ok, group } = await searchParams;
  const source = await db.source.findUnique({ where: { id }, select: { id: true, name: true, hideNewCategories: true } });
  if (!source) notFound();

  const all = await db.category.findMany({
    where: { sourceId: id },
    orderBy: { sortOrder: "asc" },
    select: { id: true, name: true, hidden: true, _count: { select: { channels: true } } },
  });
  const groups = summarizeGroups(all);
  const visible = all.filter((c) => !c.hidden);
  const visibleChannels = visible.reduce((n, c) => n + c._count.channels, 0);

  const terms = q.toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
  const list = all
    .filter((c) => !group || categoryGroup(c.name) === group)
    .filter((c) => terms.length === 0 || terms.some((t) => c.name.toLowerCase().includes(t)));
  const listChannels = list.reduce((n, c) => n + c._count.channels, 0);
  const showList = !!group || terms.length > 0;

  return (
    <>
      <Link href={group ? `/admin/sources/${id}/categories` : `/admin/sources/${id}`} className="back-link">
        <ArrowLeft size={14} aria-hidden="true" /> {group ? "All groups" : source.name}
      </Link>
      <div className="page-head">
        <h1>{group ? `Categories · ${group}` : "Categories"}</h1>
        <span className="meta">
          Players see <strong>{visible.length}</strong> of {all.length} categories · <strong>{visibleChannels.toLocaleString()}</strong> channels
        </span>
        <span className="spacer" />
        <span className="meta" title={!source.hideNewCategories && visible.length < all.length ? "Since you've curated the list, you probably want new ones hidden." : undefined}>
          New categories start {source.hideNewCategories ? "hidden" : "visible"} ·
        </span>
        <form action={setHideNewCategories}>
          <input type="hidden" name="sourceId" value={id} />
          <input type="hidden" name="value" value={String(!source.hideNewCategories)} />
          <button type="submit" className="link" style={{ fontSize: 13 }}>
            {source.hideNewCategories ? "Make them visible" : "Hide them"}
          </button>
        </form>
      </div>
      {ok && <MessageBar tone="success">Updated {ok} categories.</MessageBar>}

      {!group && (
        <>
          <h2>Countries / groups</h2>
          <div className="card">
            <GroupPicker sourceId={id} groups={groups} action={applyCategoryGroups} />
          </div>
        </>
      )}

      <h2>{group ? "Fine-tune" : "Fine-tune by keyword (optional)"}</h2>
      <div className="card">
        <div className="toolbar">
          <form method="get" style={{ flex: 1, minWidth: 260 }}>
            {group && <input type="hidden" name="group" value={group} />}
            <input
              name="q"
              defaultValue={q}
              placeholder={group ? `Search within ${group}, e.g. 24/7, PPV` : "Keywords, comma-separated, e.g. ADULT, XXX"}
              aria-label="Keywords, comma-separated"
              style={{ flex: 1, minWidth: 200 }}
            />
            <button type="submit" className="secondary">Search</button>
          </form>
          {terms.length > 0 ? (
            <>
              <Bulk sourceId={id} group={group} q={q} mode="hide" scope="matching" label="Hide matching" danger />
              <Bulk sourceId={id} group={group} q={q} mode="show" scope="matching" label="Show matching" />
              <Bulk sourceId={id} group={group} q={q} mode="hide" scope="others" label={group ? `Hide the rest of ${group}` : "Hide everything else"} danger />
            </>
          ) : group ? (
            <>
              <Bulk sourceId={id} group={group} q="" mode="show" scope="all" label={`Show all ${group}`} />
              <Bulk sourceId={id} group={group} q="" mode="hide" scope="all" label={`Hide all ${group}`} danger />
            </>
          ) : null}
        </div>
        {!showList && (
          <p className="hint">
            Search across all groups, then <em>Hide matching</em>; or click <em>fine-tune</em> on a group above.
          </p>
        )}

        {showList && (
          <>
            <div className="toolbar meta">
              {list.length} categor{list.length === 1 ? "y" : "ies"} · {listChannels.toLocaleString()} channels
            </div>
            <div className="table-wrap">
              <table className="dense">
                <thead>
                  <tr><th>Category</th><th>Channels</th><th>Players see it</th><th></th></tr>
                </thead>
                <tbody>
                  {list.map((c) => (
                    <tr key={c.id} className={c.hidden ? "off" : undefined}>
                      <td>{c.name}</td>
                      <td>{c._count.channels.toLocaleString()}</td>
                      <td>{c.hidden ? <Status tone="neutral" label="Hidden" /> : <Status tone="success" label="Visible" />}</td>
                      <td style={{ textAlign: "right" }}>
                        <form action={toggleCategory}>
                          <input type="hidden" name="id" value={c.id} />
                          <button type="submit" className="secondary sm">{c.hidden ? "Show" : "Hide"}</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.length === 0 && <p className="empty" style={{ marginTop: 8 }}>No categories match.</p>}
          </>
        )}
      </div>
    </>
  );
}

function Bulk(props: {
  sourceId: string;
  group?: string;
  q: string;
  mode: "show" | "hide";
  scope: string;
  label: string;
  danger?: boolean;
}) {
  return (
    <form action={bulkCategories}>
      <input type="hidden" name="sourceId" value={props.sourceId} />
      {props.group && <input type="hidden" name="group" value={props.group} />}
      <input type="hidden" name="q" value={props.q} />
      <input type="hidden" name="mode" value={props.mode} />
      <input type="hidden" name="scope" value={props.scope} />
      <button type="submit" className={props.danger ? "danger" : "secondary"}>{props.label}</button>
    </form>
  );
}
