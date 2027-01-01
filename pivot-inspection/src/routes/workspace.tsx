import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef } from "react";

import { AccountControl } from "@/components/AccountControl";
import { InspectionStatus } from "@/components/InspectionStatus";
import { WorkspaceLeaveGuard } from "@/components/WorkspaceLeaveGuard";
import { analyzeDrawing } from "@/lib/analyze.functions";
import { initWorkspace, type WorkspaceDeps } from "@/lib/pivot/workspace";

export const Route = createFileRoute("/workspace")({
  // ?open=<saved layout> is how My History opens a layout here
  validateSearch: (search: Record<string, unknown>): { open?: string } => {
    const open = search["open"];
    if (typeof open === "number") return { open: String(open) };
    return typeof open === "string" && open ? { open } : {};
  },
  head: () => ({
    meta: [
      { title: "Inspection workspace – PIVOT" },
      { name: "description", content: "Turn a 2D engineering drawing into a ballooned, verified inspection layout with AS9102 Form 3 export." },
      { property: "og:title", content: "Inspection workspace – PIVOT" },
      { property: "og:description", content: "Turn a 2D engineering drawing into a ballooned, verified inspection layout with AS9102 Form 3 export." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

const Icon = ({ id, small }: { id: string; small?: boolean }) => (
  <svg className={small ? "i s" : "i"} aria-hidden="true">
    <use href={`#${id}`} />
  </svg>
);

// The markup mirrors the original static/index.html (this page used to live at /). src/lib/pivot/workspace.ts
// drives it by element id, so this component holds no state and never re-renders.
function Index() {
  const analyze = useServerFn(analyzeDrawing);
  const navigate = useNavigate();
  const router = useRouter();
  const deps = useRef<WorkspaceDeps>({ analyze: async () => ({ ok: false, error: "" }), goSignIn: () => {} });
  deps.current = {
    analyze: async (image) => {
      try {
        return await analyze({ data: { image } });
      } catch {
        return { ok: false, error: "The drawing could not be read. Check that you are signed in, then try again." };
      }
    },
    goSignIn: () => void navigate({ to: "/auth" }),
  };

  useEffect(() => {
    const dispose = initWorkspace({
      analyze: (image) => deps.current.analyze(image),
      goSignIn: () => deps.current.goSignIn(),
    });
    // Opening a saved layout from My History goes through the workspace's own
    // "Saved layouts" open handler, so the workspace code stays untouched.
    const open = (router.state.location.search as { open?: unknown }).open;
    // Deferred, so a workspace that is set up and torn down at once never starts loading
    const opening = setTimeout(() => {
      if (typeof open !== "string" || !open) return;
      const trigger = document.createElement("button");
      trigger.hidden = true;
      trigger.dataset["open"] = open;
      document.getElementById("layoutsBody")?.append(trigger);
      trigger.click();
      trigger.remove();
    }, 0);
    return () => {
      clearTimeout(opening);
      dispose();
    };
  }, [router]);

  return (
    <div className="pivot">
      <header className="top">
        <Link to="/" className="brand" aria-label="PIVOT home">
          <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
            <circle cx="13" cy="13" r="10.5" className="b-ring" />
            <path d="M20.5 20.5 29 29" className="b-line" />
            <circle cx="29" cy="29" r="2" className="b-dot" />
            <text x="13" y="17.6" textAnchor="middle" className="b-num">1</text>
          </svg>
          <div>
            <h1>PIVOT</h1>
            <p>Inspection layouts from 2D drawings</p>
          </div>
        </Link>
        <div className="doc">
          <span id="drawingNameLabel" className="doc-name">No drawing loaded</span>
          <label>Rev <input id="drawingRev" defaultValue="A" maxLength={8} aria-label="Drawing revision" /></label>
          <label>Layout <input id="layoutRev" defaultValue="1.0" maxLength={8} aria-label="Layout revision" /></label>
          <span id="layoutStatusBadge" className="badge">Draft</span>
        </div>
        <nav className="actions">
          <label className="btn" id="uploadLabel">
            <Icon id="i-up" />Upload drawing
            <input type="file" id="fileInput" accept=".jpg,.jpeg,.png,.tif,.tiff,.bmp,.pdf" hidden />
          </label>
          <label className="page-pick" id="pageSelectWrap" hidden>
            PDF page
            <select id="pageSelect" aria-label="PDF page to inspect" />
          </label>
          <button className="btn" id="btnSamples">Samples</button>
          <button className="btn primary" id="btnAutoBalloon"><Icon id="i-balloon" />Auto-balloon</button>
          <span className="sep" />
          <button className="btn" id="btnChecks">Checks</button>
          <button className="btn" id="btnRevision">Compare revisions</button>
          <button className="btn" id="btnLayouts">Saved</button>
          <button className="btn" id="btnSave">Save draft</button>
          <button className="btn go" id="btnGate"><Icon id="i-check" />Release</button>
          <div className="menu">
            <button className="btn" id="btnExport" aria-haspopup="true" aria-expanded="false">Export<Icon id="i-down" small /></button>
            <div className="menu-list" id="exportDropdown" role="menu" hidden>
              <button role="menuitem" data-export="excel">Excel, AS9102 Form 3</button>
              <button role="menuitem" data-export="pdf">PDF inspection layout</button>
              <button role="menuitem" data-export="json">JSON digital twin</button>
            </div>
          </div>
          <button className="btn icon" id="btnTheme" title="Switch light or dark" aria-label="Switch light or dark"><Icon id="i-theme" /></button>
          <span className="sep" />
          <Link to="/history" className="btn">My History</Link>
          <AccountControl />
        </nav>
      </header>

      <main>
        <section className="stage" id="stage">
          <canvas id="cadCanvas" tabIndex={0} aria-label="Drawing with inspection balloons" />
          <div className="tools">
            <button id="zoomIn" title="Zoom in (+)" aria-label="Zoom in"><Icon id="i-plus" /></button>
            <button id="zoomOut" title="Zoom out (-)" aria-label="Zoom out"><Icon id="i-minus" /></button>
            <button id="zoomFit" title="Fit to screen (0)">Fit</button>
            <span className="sep" />
            <label><input type="checkbox" id="toggleBalloons" defaultChecked />Balloons</label>
            <label><input type="checkbox" id="toggleGrid" />Zones</label>
          </div>
          <div className="legend" id="legend" hidden>
            <span className="k pending" />Pending<span className="k critical" />Critical<span className="k verified" />Verified
          </div>
          <div className="hint" id="hint" hidden />
          <div className="empty" id="empty">
            <h2>Open a 2D drawing</h2>
            <p>Drop a JPG, PNG, TIFF or PDF here. PIVOT reads each dimension, numbers it with a balloon and fills in the inspection table.</p>
            <div>
              <button className="btn primary" id="emptyUpload">Upload drawing</button>
              <button className="btn" id="emptySample">Try a sample</button>
            </div>
          </div>
          <div className="busy" id="busy" hidden role="status">
            <div className="spin" />
            <strong>Reading the drawing</strong>
            <span id="busyTime" />
          </div>
          <div className="foot">
            <span id="footNote">Scroll to zoom, drag to pan. Drag a balloon to move it.</span>
            <span id="canvasCoords" className="mono" />
          </div>
        </section>

        <aside>
          <div className="stats">
            <div><b id="statTotalChars">0</b><span>Characteristics</span></div>
            <div className="crit"><b id="statCriticalChars">0</b><span>Critical</span></div>
            <div className="ver"><b id="statVerifiedChars">0</b><span>Verified</span></div>
            <div><b id="statQualityScore">–</b><span>Drawing quality</span></div>
          </div>
          <div className="progress" role="progressbar" aria-label="Verified" aria-valuemin={0} aria-valuemax={100} id="progress"><i /></div>
          <InspectionStatus />
          <div className="bar">
            <input type="search" id="tableSearch" placeholder="Search value, zone, tool ( / )" aria-label="Search characteristics" />
            <button className="btn sm" id="btnAdd"><Icon id="i-plus" small />Add</button>
            <button className="btn sm" id="btnRenumber" title="Number balloons 1, 2, 3… in table order">Renumber</button>
          </div>
          <div className="chips" id="chips" role="group" aria-label="Filter" />
          <div className="table" id="tableWrap">
            <table>
              <thead>
                <tr>
                  <th className="c">#</th><th>Zone</th><th>Specification</th><th className="r">Limits</th><th>Tool</th><th className="r">Measured</th><th className="c">Verified</th>
                </tr>
              </thead>
              <tbody id="characteristicsTableBody" />
            </table>
            <p className="none" id="tableEmpty">Characteristics appear here after a drawing is read.</p>
          </div>
          <form className="editor" id="inspectorDetailPanel" hidden onSubmit={(e) => e.preventDefault()}>
            <div className="ed-head">
              <strong id="selectedCharBadge" />
              <span id="edState" className="state" />
              <span className="grow" />
              <button type="button" className="btn sm" id="edPrev" title="Previous (K)">Previous</button>
              <button type="button" className="btn sm" id="edNext" title="Next (J)">Next</button>
            </div>
            <p id="edReason" className="reason" hidden />
            <div className="ed-body">
              <canvas id="edCrop" width={300} height={210} aria-label="Close-up of this dimension" />
              <div className="fields">
                <label className="w2">Specification<input id="editSpec" className="mono" autoComplete="off" /></label>
                <label className="w2">Type<select id="editType" /></label>
                <label>Nominal<input id="editNominal" type="number" step="any" /></label>
                <label>Upper tol.<input id="editUpper" type="number" step="any" /></label>
                <label>Lower tol.<input id="editLower" type="number" step="any" /></label>
                <label>Measured<input id="editActual" type="number" step="any" placeholder="Enter" /></label>
                <label className="w4">Measuring tool<input id="editTool" /></label>
                <label className="w4">Notes<input id="editNotes" placeholder="Optional" /></label>
              </div>
            </div>
            <div className="ed-foot">
              <button type="button" className="btn go" id="btnVerifyChar">Verify</button>
              <span id="edSource" className="muted" />
              <span className="grow" />
              <button type="button" className="btn sm danger" id="btnDelete">Delete</button>
            </div>
          </form>
        </aside>
      </main>

      <dialog id="samplesModal">
        <header><h2>Sample drawings</h2><button className="x" data-close aria-label="Close">×</button></header>
        <div className="d-body">
          <input type="search" id="sampleSearch" placeholder="Filter by name" aria-label="Filter samples" />
          <div id="sampleList" className="samples" />
        </div>
      </dialog>

      <dialog id="qualityModal">
        <header><h2>Pre-release checks</h2><button className="x" data-close aria-label="Close">×</button></header>
        <div className="d-body" id="qualityBody" />
      </dialog>

      <dialog id="revisionModal" className="wide">
        <header><h2>Compare revisions</h2><button className="x" data-close aria-label="Close">×</button></header>
        <div className="d-body">
          <p>Compare the open drawing with a saved layout. Unchanged and modified features keep their old balloon number, and new features continue after the last one.</p>
          <div className="row">
            <label className="grow">Earlier layout<select id="diffBase" /></label>
            <button className="btn primary" id="btnRunDiff">Compare</button>
          </div>
          <div className="diff-counts" id="diffCounts" hidden>
            <div><b id="diffUnchangedCount">0</b>Unchanged</div>
            <div className="add"><b id="diffAddedCount">0</b>Added</div>
            <div className="mod"><b id="diffModifiedCount">0</b>Modified</div>
            <div className="rem"><b id="diffRemovedCount">0</b>Removed</div>
          </div>
          <div id="diffDetailsContainer" className="diff-list" />
        </div>
        <footer><button className="btn primary" id="btnApplyDiff" hidden>Use these balloon numbers</button></footer>
      </dialog>

      <dialog id="layoutsModal" className="wide">
        <header><h2>Saved layouts</h2><button className="x" data-close aria-label="Close">×</button></header>
        <div className="d-body" id="layoutsBody" />
      </dialog>

      <dialog id="verificationModal">
        <header><h2>Release layout</h2><button className="x" data-close aria-label="Close">×</button></header>
        <div className="d-body">
          <p id="gateStatus" className="gate" />
          <label>Inspector name<input id="inspectorNameInput" autoComplete="name" /></label>
          <label>Inspection notes<textarea id="approvalNotesInput" rows={3} placeholder="Optional" /></label>
          <p className="muted">Releasing records your name and the time, and locks this layout. Later changes need a new layout revision.</p>
        </div>
        <footer>
          <button className="btn" id="gateNext">Go to next unverified</button>
          <button className="btn go" id="btnRelease">Release layout</button>
        </footer>
      </dialog>

      <WorkspaceLeaveGuard />
      <div id="toasts" aria-live="polite" />
      <svg style={{ display: "none" }} aria-hidden="true">
        <defs>
          <symbol id="i-up" viewBox="0 0 24 24"><path d="M12 16V4m-5 5 5-5 5 5M4 20h16" /></symbol>
          <symbol id="i-balloon" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></symbol>
          <symbol id="i-check" viewBox="0 0 24 24"><path d="m4 12 6 6L20 6" /></symbol>
          <symbol id="i-down" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></symbol>
          <symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></symbol>
          <symbol id="i-minus" viewBox="0 0 24 24"><path d="M5 12h14" /></symbol>
          <symbol id="i-theme" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" /></symbol>
        </defs>
      </svg>
    </div>
  );
}
