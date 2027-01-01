import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, ChevronRight } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { z } from "zod";

import { HistoryFilters, type HistoryFilterValues } from "@/components/HistoryFilters";
import { SegBar, SegLegend, type Seg } from "@/components/SegBar";
import { SiteHeader } from "@/components/SiteHeader";
import { useAuth } from "@/hooks/use-auth";
import { useSavedTheme } from "@/hooks/use-saved-theme";
import { fmt, limitsOf, TYPE_LABELS, when } from "@/lib/pivot/format";
import { exportSavedLayout, loadHistory, type History, type HistoryComparison, type HistoryLayout, type ReportKind } from "@/lib/pivot/history";
import { addStats, EMPTY_STATS, groupByDrawing, percent, type DiffCounts } from "@/lib/pivot/history-stats";

const TITLE = "My History – PIVOT";
const DESCRIPTION = "Your inspected drawings, saved and released layouts, balloon records, inspection results and revision comparisons in PIVOT.";

const historySearchSchema = z.object({
  q: z.string().default("").catch(""),
  status: z.string().default("all").catch("all"),
  result: z.string().default("all").catch("all"),
  from: z.string().default("").catch(""),
  to: z.string().default("").catch(""),
});

export const Route = createFileRoute("/history")({
  validateSearch: historySearchSchema,
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: HistoryPage,
});

function HistoryPage() {
  useSavedTheme();
  const { email } = useAuth();
  const history = useQuery({ queryKey: ["history", email], queryFn: loadHistory, enabled: !!email });

  return (
    <div className="site">
      <SiteHeader />
      <main className="hs-main">
        <div className="hs-title">
          <div>
            <p className="lp-eyebrow">My History</p>
            <h1>Inspected drawings and results</h1>
            <p>Every layout you saved or released, with its balloon records, inspection results and revision comparisons.</p>
          </div>
          <Link to="/workspace" className="lp-btn dark">New inspection<ArrowRight size={16} aria-hidden="true" /></Link>
        </div>

        {email === undefined ? (
          <p className="hs-wait" role="status">Loading your history…</p>
        ) : email === null ? (
          <div className="hs-empty">
            <h2>Sign in to see your history</h2>
            <p>Saved layouts, released layouts and revision comparisons are kept privately in your account.</p>
            <Link to="/auth" className="lp-btn dark">Sign in</Link>
          </div>
        ) : history.isPending ? (
          <p className="hs-wait" role="status">Loading your history…</p>
        ) : history.isError ? (
          <div className="hs-empty" role="alert">
            <h2>Your history could not be loaded</h2>
            <p>{history.error instanceof Error ? history.error.message : "Please try again."}</p>
            <button type="button" className="lp-btn dark" onClick={() => void history.refetch()}>Try again</button>
          </div>
        ) : (
          <HistoryView data={history.data} />
        )}
      </main>
    </div>
  );
}

const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";

function HistoryView({ data }: { data: History }) {
  const { layouts, comparisons } = data;
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/history" });
  const query = search.q.trim().toLowerCase();
  const status = ["all", "draft", "released"].includes(search.status) ? search.status : "all";
  const result = ["all", "pass", "fail", "pending", "review"].includes(search.result) ? search.result : "all";
  const from = validDate(search.from);
  const to = validDate(search.to);
  const hasFilters = Boolean(query || status !== "all" || result !== "all" || from || to);
  const comparisonFiltered = Boolean(query || from || to);

  const updateFilters = (next: Partial<HistoryFilterValues>) => {
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true });
  };
  const clearFilters = () => {
    void navigate({ search: { q: "", status: "all", result: "all", from: "", to: "" }, replace: true });
  };

  const filteredLayouts = useMemo(() => layouts.filter((layout) => {
    const s = layout.stats;
    const text = [
      layout.drawing_name,
      layout.drawing_revision,
      layout.layout_revision,
      layout.approved_by ?? "",
      ...layout.characteristics.flatMap((c) => [c.specification, c.notes, c.zone, c.suggested_tool]),
    ].join(" ").toLowerCase();
    const day = layout.updated_at.slice(0, 10);
    const resultMatch = result === "all"
      || (result === "pass" && s.total > 0 && s.pass === s.total)
      || (result === "fail" && s.fail > 0)
      || (result === "pending" && s.pending > 0)
      || (result === "review" && s.review > 0);
    return (!query || text.includes(query))
      && (status === "all" || layout.status.toLowerCase() === status)
      && resultMatch
      && (!from || day >= from)
      && (!to || day <= to);
  }), [layouts, query, status, result, from, to]);

  const filteredComparisons = useMemo(() => comparisons.filter((comparison) => {
    const text = `${comparison.drawing_name} ${comparison.from_rev} ${comparison.to_rev}`.toLowerCase();
    const day = comparison.created_at.slice(0, 10);
    return (!query || text.includes(query)) && (!from || day >= from) && (!to || day <= to);
  }), [comparisons, query, from, to]);

  const groups = useMemo(() => groupByDrawing(filteredLayouts), [filteredLayouts]);
  const comparisonTotal = comparisonFiltered ? filteredComparisons.length : data.comparisonTotal;

  if (!layouts.length && !comparisons.length) {
    return (
      <>
        <div className="hs-empty">
          <h2>Nothing inspected yet</h2>
          <p>Open a drawing in the workspace and choose Save draft or Release. It will appear here with its balloons, results and revisions.</p>
          <Link to="/workspace" className="lp-btn dark">Open the workspace</Link>
        </div>
        <ReportsNote />
      </>
    );
  }

  return (
    <>
      <HistoryDashboard layouts={filteredLayouts} comparisons={filteredComparisons} comparisonTotal={comparisonTotal} />
      {data.layoutsCapped ? <p className="hs-wait">Showing your {layouts.length} most recent layouts. Totals cover these layouts only.</p> : null}

      <section className="hs-section" aria-labelledby="hs-drawings">
        <div className="hs-section-head">
          <div><h2 id="hs-drawings">Inspected drawings</h2><p>Search and filter the saved layouts, then open a record to see its activity, balloons and reports.</p></div>
        </div>
        <HistoryFilters
          values={{ q: search.q, status, result, from, to }}
          hasFilters={hasFilters}
          resultCount={filteredLayouts.length}
          onChange={updateFilters}
          onClear={clearFilters}
        />
        {groups.length ? groups.map((g) => (
          <DrawingGroup key={g.drawing_name} name={g.drawing_name} layouts={g.layouts} />
        )) : (
          <div className="hs-empty hs-filter-empty">
            <h2>No layouts match these filters</h2>
            <p>Try a different drawing name, status, result or date range.</p>
            <button type="button" className="lp-btn dark" onClick={clearFilters}>Clear filters</button>
          </div>
        )}
      </section>

      <section className="hs-section" aria-labelledby="hs-comparisons">
        <h2 id="hs-comparisons">Revision comparisons</h2>
        {filteredComparisons.length ? <ComparisonTable comparisons={filteredComparisons} total={comparisonTotal} /> : <p className="hs-none hs-card">No revision comparisons match this view.</p>}
      </section>

      <ReportsNote />
    </>
  );
}

function HistoryDashboard({ layouts, comparisons, comparisonTotal }: { layouts: HistoryLayout[]; comparisons: HistoryComparison[]; comparisonTotal: number }) {
  const groups = useMemo(() => groupByDrawing(layouts), [layouts]);
  const totals = useMemo(() => layouts.reduce((sum, l) => addStats(sum, l.stats), EMPTY_STATS), [layouts]);
  const released = layouts.filter((l) => l.status === "Released").length;
  const pendingReview = totals.total - totals.verified;
  const statusSegs: Seg[] = [
    { label: "Released", value: released, tone: "ok" },
    { label: "Draft", value: layouts.length - released, tone: "warn" },
  ];
  const verifySegs: Seg[] = [
    { label: "Verified", value: totals.verified, tone: "ok" },
    { label: "Needs review", value: totals.review, tone: "warn" },
    { label: "Awaiting verification", value: totals.total - totals.verified - totals.review, tone: "open" },
  ];
  const resultSegs: Seg[] = [
    { label: "Pass", value: totals.pass, tone: "ok" },
    { label: "Fail", value: totals.fail, tone: "bad" },
    { label: "Not measured", value: totals.pending, tone: "open" },
  ];

  return (
    <section className="hs-dashboard" aria-labelledby="hs-dashboard-title">
      <div className="hs-dashboard-head">
        <div><p className="lp-eyebrow">Dashboard</p><h2 id="hs-dashboard-title">Inspection overview</h2></div>
        <span>{layouts.length} {layouts.length === 1 ? "layout" : "layouts"} in this view</span>
      </div>
      <ul className="hs-tiles" aria-label="Inspection summary">
        <li><b>{groups.length}</b><span>Drawings inspected</span></li>
        <li><b>{totals.total}</b><span>Total characteristics</span></li>
        <li><b>{totals.verified}</b><span>Verified characteristics</span></li>
        <li className={totals.fail ? "has-fail" : ""}><b>{totals.fail}</b><span>Failed characteristics</span></li>
        <li><b>{pendingReview}</b><span>Pending review</span></li>
        <li><b>{comparisonTotal}</b><span>Revision comparisons</span></li>
      </ul>
      <div className="hs-viz">
        <section className="hs-card" aria-labelledby="viz-status">
          <h2 id="viz-status">Inspection status</h2>
          <p className="hs-hint">Saved layouts by release state</p>
          <div className="hs-donut">
            <Donut value={released} total={layouts.length} />
            <SegLegend segs={statusSegs} />
          </div>
          <h3>Inspection completion <b>{percent(totals.verified, totals.total)}%</b></h3>
          <SegBar segs={verifySegs} label="Inspection completion" />
        </section>

        <section className="hs-card" aria-labelledby="viz-verify">
          <h2 id="viz-verify">Dimensional verification</h2>
          <p className="hs-hint">{totals.total ? `All ${totals.total} characteristics in this view` : "No characteristics in this view"}</p>
          <h3>Verified by an inspector <b>{percent(totals.verified, totals.total)}%</b></h3>
          <SegBar segs={verifySegs} label="Verification" />
          <SegLegend segs={verifySegs} />
          <h3>Measured against limits</h3>
          <SegBar segs={resultSegs} label="Measured results" />
          <SegLegend segs={resultSegs} />
        </section>

        <section className="hs-card" aria-labelledby="viz-rev">
          <h2 id="viz-rev">Revision activity</h2>
          <p className="hs-hint">Feature changes found in your latest comparisons</p>
          {comparisons.length ? (
            <ul className="hs-revs">
              {comparisons.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <div><span className="hs-name" title={c.drawing_name}>{c.drawing_name}</span><span className="mono">Rev {c.from_rev} → {c.to_rev}</span></div>
                  <SegBar segs={diffSegs(c.counts)} label={`Rev ${c.from_rev} to ${c.to_rev}`} />
                </li>
              ))}
              <li><SegLegend segs={diffSegs({ unchanged: 0, added: 0, modified: 0, removed: 0 }).map((s) => ({ ...s, value: comparisons.slice(0, 5).reduce((n, c) => n + countOf(c.counts, s.label), 0) }))} /></li>
            </ul>
          ) : (
            <p className="hs-none">No comparisons in this view. Use Compare revisions in the workspace to compare a new drawing with a saved layout.</p>
          )}
        </section>
      </div>
    </section>
  );
}

const countOf = (c: DiffCounts, label: string) =>
  label === "Unchanged" ? c.unchanged : label === "Added" ? c.added : label === "Modified" ? c.modified : c.removed;
const diffSegs = (c: DiffCounts): Seg[] => [
  { label: "Unchanged", value: c.unchanged, tone: "open" },
  { label: "Added", value: c.added, tone: "ink" },
  { label: "Modified", value: c.modified, tone: "warn" },
  { label: "Removed", value: c.removed, tone: "bad" },
];

function Donut({ value, total }: { value: number; total: number }) {
  const r = 42;
  const around = 2 * Math.PI * r;
  const share = total ? value / total : 0;
  return (
    <svg className="hs-ring" viewBox="0 0 100 100" role="img" aria-label={`${value} of ${total} layouts released`}>
      <circle cx="50" cy="50" r={r} className="track" />
      <circle cx="50" cy="50" r={r} className="arc" strokeDasharray={`${share * around} ${around}`} transform="rotate(-90 50 50)" />
      <text x="50" y="49" textAnchor="middle" className="big">{percent(value, total)}%</text>
      <text x="50" y="63" textAnchor="middle" className="small">released</text>
    </svg>
  );
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${status === "Released" ? "released" : ""}`}>{status}</span>;
}

function DrawingGroup({ name, layouts }: { name: string; layouts: HistoryLayout[] }) {
  const [open, setOpen] = useState<string | null>(null);
  // Oldest first, so the trail reads as the drawing's revision history
  const trail = useMemo(() => [...layouts].sort((a, b) => a.created_at.localeCompare(b.created_at)), [layouts]);
  return (
    <article className="hs-group">
      <header className="hs-group-head">
        <div>
          <h3 title={name}>{name}</h3>
          <span>{layouts.length} saved {layouts.length === 1 ? "layout" : "layouts"}</span>
        </div>
        <ol className="hs-trail" aria-label="Revision trail">
          {trail.map((l) => (
            <li key={l.layout_id} className={l.status === "Released" ? "released" : ""} title={`${l.status}, saved ${when(l.created_at)}`}>
              Rev {l.drawing_revision} · {l.layout_revision}
            </li>
          ))}
        </ol>
      </header>
      <div className="hs-scroll">
        <table className="hs-table">
          <thead>
            <tr>
              <th>Revision</th><th>Layout</th><th>Status</th><th>Verification</th><th>Results</th><th className="r">Quality</th><th>Updated</th><th />
            </tr>
          </thead>
          <tbody>
            {layouts.map((l) => {
              const s = l.stats;
              const expanded = open === l.layout_id;
              return (
                <Fragment key={l.layout_id}>
                  <tr>
                    <td className="mono">Rev {l.drawing_revision}</td>
                    <td className="mono">{l.layout_revision}</td>
                    <td><StatusBadge status={l.status} />{l.approved_by ? <span className="sub">{l.approved_by}</span> : null}</td>
                    <td>
                      <div className="hs-mini">
                        <SegBar
                          label="Verification"
                          segs={[
                            { label: "Verified", value: s.verified, tone: "ok" },
                            { label: "Needs review", value: s.review, tone: "warn" },
                            { label: "Awaiting verification", value: s.total - s.verified - s.review, tone: "open" },
                          ]}
                        />
                        <span>{s.verified} of {s.total} verified</span>
                      </div>
                    </td>
                    <td className="hs-results">
                      <span className="pass">{s.pass} pass</span>
                      {s.fail ? <span className="fail">{s.fail} fail</span> : <span>0 fail</span>}
                      <span>{s.pending} not measured</span>
                    </td>
                    <td className="r mono">{l.quality_score == null ? "–" : fmt(l.quality_score)}</td>
                    <td>{when(l.updated_at)}</td>
                    <td className="r hs-actions">
                      <button type="button" className="btn sm" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : l.layout_id)}>
                        <ChevronRight size={13} aria-hidden="true" className={expanded ? "turn" : ""} />Records and reports
                      </button>
                      <Link to="/workspace" search={{ open: l.layout_id }} className="btn sm">Open</Link>
                    </td>
                  </tr>
                  {expanded ? (
                    <tr className="hs-detail">
                      <td colSpan={8}><LayoutDetail layout={l} /></td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </article>
  );
}


function LayoutActivity({ layout }: { layout: HistoryLayout }) {
  return (
    <dl className="hs-activity">
      <div><dt>Created</dt><dd>{when(layout.created_at)}</dd></div>
      <div><dt>Last updated</dt><dd>{when(layout.updated_at)}</dd></div>
      <div><dt>Released</dt><dd>{layout.approval_timestamp ? when(layout.approval_timestamp) : "Not released"}</dd></div>
      <div><dt>Inspector</dt><dd>{layout.approved_by ?? "–"}</dd></div>
      <div><dt>Drawing / layout</dt><dd>Rev {layout.drawing_revision} · {layout.layout_revision}</dd></div>
      <div><dt>Status</dt><dd>{layout.status}</dd></div>
      <div><dt>Characteristics</dt><dd>{layout.stats.total} total · {layout.stats.critical} critical</dd></div>
      <div><dt>Quality / manufacturability</dt><dd>{layout.quality_score == null ? "–" : fmt(layout.quality_score)} / {layout.mfg_score == null ? "–" : fmt(layout.mfg_score)}</dd></div>
    </dl>
  );
}

function LayoutDetail({ layout }: { layout: HistoryLayout }) {
  const [busy, setBusy] = useState<ReportKind | null>(null);
  const [error, setError] = useState("");
  const report = async (kind: ReportKind) => {
    setBusy(kind);
    setError("");
    try {
      await exportSavedLayout(layout.layout_id, kind);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The report could not be created.");
    } finally {
      setBusy(null);
    }
  };
  const chars = [...layout.characteristics].sort((a, b) => a.balloon_no - b.balloon_no);
  return (
    <div className="hs-detail-in">
      <LayoutActivity layout={layout} />
      <div className="hs-reports">
        <div>
          <strong>Reports</strong>
          <span>{layout.status === "Released" ? `Created from the released layout, approved by ${layout.approved_by ?? "–"}.` : "Created from the saved draft, so they are marked as not yet approved."}</span>
        </div>
        <button type="button" className="btn sm" disabled={busy !== null} onClick={() => void report("excel")}>{busy === "excel" ? "Creating…" : "Excel, AS9102 Form 3"}</button>
        <button type="button" className="btn sm" disabled={busy !== null} onClick={() => void report("pdf")}>{busy === "pdf" ? "Creating…" : "PDF inspection layout"}</button>
        <button type="button" className="btn sm" disabled={busy !== null} onClick={() => void report("json")}>{busy === "json" ? "Creating…" : "JSON"}</button>
      </div>
      {error ? <p className="hs-error" role="alert">{error}</p> : null}
      <strong>Balloon records</strong>
      {chars.length ? (
        <div className="hs-scroll">
          <table className="hs-table hs-records">
            <thead>
              <tr><th className="c">#</th><th>Zone</th><th>Specification</th><th className="r">Limits</th><th className="r">Measured</th><th>Result</th><th>Verified</th><th>Notes</th></tr>
            </thead>
            <tbody>
              {chars.map((c) => (
                <tr key={c.id}>
                  <td className="c"><span className={`no ${c.verified ? "verified" : c.is_critical ? "critical" : ""}`}>{c.balloon_no}</span></td>
                  <td>{c.zone}</td>
                  <td><span className="spec">{c.specification || "–"}</span><span className="sub">{TYPE_LABELS[c.type] ?? c.type}{c.is_critical ? ", critical" : ""}</span></td>
                  <td className="r lim">{limitsOf(c)}</td>
                  <td className="r mono">{fmt(c.actual_measurement)}</td>
                  <td>{c.pass_fail === "Pass" ? <span className="pass">Pass</span> : c.pass_fail === "Fail" ? <span className="fail">Fail</span> : <span className="hs-dim">Not measured</span>}</td>
                  <td>{c.verified ? <span className="pass">Verified</span> : <span className="hs-dim">{c.read_state === "ready" ? "Open" : c.read_state === "incomplete" ? "Incomplete" : "Needs review"}</span>}</td>
                  <td className="hs-notes">{c.notes || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="hs-none">This layout has no balloons.</p>
      )}
    </div>
  );
}

function ComparisonTable({ comparisons, total }: { comparisons: HistoryComparison[]; total: number }) {
  return (
    <article className="hs-group">
      <div className="hs-scroll">
        <table className="hs-table">
          <thead>
            <tr><th>Compared</th><th>Drawing</th><th>Revisions</th><th>Changes</th><th className="r">Unchanged</th><th className="r">Added</th><th className="r">Modified</th><th className="r">Removed</th></tr>
          </thead>
          <tbody>
            {comparisons.map((c) => (
              <tr key={c.id}>
                <td>{when(c.created_at)}</td>
                <td className="hs-name" title={c.drawing_name}>{c.drawing_name}</td>
                <td className="mono">Rev {c.from_rev} → {c.to_rev}</td>
                <td><div className="hs-mini wide"><SegBar segs={diffSegs(c.counts)} label="Changes" /></div></td>
                <td className="r mono">{c.counts.unchanged}</td>
                <td className="r mono">{c.counts.added}</td>
                <td className="r mono">{c.counts.modified}</td>
                <td className="r mono">{c.counts.removed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > comparisons.length ? <p className="hs-wait">Showing the latest {comparisons.length} of {total} comparisons.</p> : null}
    </article>
  );
}

/** What My History cannot show yet, said plainly instead of filled with placeholders. */
function ReportsNote() {
  return (
    <section className="hs-section" aria-labelledby="hs-limits">
      <h2 id="hs-limits">Not recorded yet</h2>
      <ul className="hs-notes-list">
        <li><span className="hs-tag">Needs backend support</span><div><strong>Export log</strong><p>PIVOT creates each Excel, PDF and JSON report at the moment you export and keeps no record of it. Reports above are re-created from the saved layout.</p></div></li>
        <li><span className="hs-tag">Needs backend support</span><div><strong>Comparison details</strong><p>A revision comparison stores only its four counts. The list of which balloons changed is shown in the workspace but is not kept.</p></div></li>
        <li><span className="hs-tag">Needs backend support</span><div><strong>Drawings that were never saved</strong><p>A drawing that was opened and read, but not saved as a draft or released, leaves no history.</p></div></li>
      </ul>
    </section>
  );
}
