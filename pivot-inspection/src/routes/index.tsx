import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Check, CircleDot, ClipboardCheck, FileSpreadsheet, GitCompareArrows, History, Lock, Ruler, ScanText } from "lucide-react";

import { BrandMark } from "@/components/BrandMark";
import { DrawingDemo } from "@/components/DrawingDemo";
import { SiteHeader } from "@/components/SiteHeader";
import { useSavedTheme } from "@/hooks/use-saved-theme";

const TITLE = "PIVOT – Engineering Drawing Inspection & Automated Ballooning";
const DESCRIPTION =
  "PIVOT reads a 2D engineering drawing, balloons every dimension, works out tolerance limits, compares revisions and exports an AS9102 Form 3 inspection layout.";

export const Route = createFileRoute("/")({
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
  component: Landing,
});

const STEPS = [
  { title: "Upload the drawing", text: "Drop in a JPG, PNG, TIFF, BMP or PDF of the 2D drawing. It opens on a zoomable sheet with zone references." },
  { title: "Read and auto-balloon", text: "AI reads each dimension callout. PIVOT numbers it with a balloon placed clear of the linework and fills in the inspection table." },
  { title: "Verify every characteristic", text: "Compare each reading with the drawing, enter measured values and see pass or fail against the limits. Edit, add, move or renumber balloons as needed." },
  { title: "Release and export", text: "Release once everything is verified and an inspector is named. Export the AS9102 Form 3 workbook, a ballooned PDF or JSON." },
];

const CAPABILITIES = [
  { icon: ScanText, title: "Dimension extraction", text: "Linear, diameter, radius, angle, chamfer, thread, surface finish and GD&T callouts, including counts such as 2X and depths." },
  { icon: Ruler, title: "Tolerance verification", text: "Limits come from the tolerance on the drawing, or from ISO 2768-m when none is given. Measured values are judged pass or fail against them." },
  { icon: CircleDot, title: "Automated ballooning", text: "Balloons are placed beside each callout and coloured by state: pending, critical or verified. Drag to move, add by hand, renumber in one click." },
  { icon: GitCompareArrows, title: "Revision comparison", text: "Compare a new drawing with a saved layout. Unchanged and modified features keep their balloon number; added and removed ones are listed." },
  { icon: ClipboardCheck, title: "Pre-release checks", text: "Drawing quality and manufacturability indicators, open reading issues and a suggested measuring tool for each characteristic." },
  { icon: FileSpreadsheet, title: "Inspection reports", text: "Excel in AS9102 Form 3 layout, a PDF with the ballooned drawing and characteristic table, and a JSON record of the layout." },
  { icon: Lock, title: "Release gate", text: "A layout cannot be released until every characteristic is verified. Released layouts are locked; changes start a new layout revision." },
  { icon: History, title: "Inspection history", text: "Saved and released layouts, their balloon records and your revision comparisons stay in your account under My History." },
];

const TECHNICAL = [
  { title: "Drawing input", items: ["JPG, PNG, TIFF, BMP and PDF", "Zoomable drawing with zone references", "Balloon positions stored with each layout"] },
  { title: "Inspection intelligence", items: ["AI-assisted callout reading", "ISO 2768-m default tolerances", "Critical characteristics and measuring-tool guidance"] },
  { title: "Controlled output", items: ["AS9102 Form 3 Excel workbook", "Ballooned PDF and JSON layout record", "Release approval and locked released layouts"] },
];

const PRINCIPLES = [
  { title: "AI readings are checked by a person", text: "Every value read by AI is marked for review until an inspector compares it with the drawing and verifies it." },
  { title: "Scores are indicators", text: "Drawing quality and manufacturability scores are rule-based. They do not certify compliance with ISO or ASME standards." },
  { title: "Released means locked", text: "Release records the inspector and the time. A released layout can no longer be edited by anyone." },
  { title: "Your layouts are private", text: "Saved layouts and comparisons are visible only to the account that created them." },
];

function Landing() {
  useSavedTheme();
  return (
    <div className="site">
      <SiteHeader />
      <main>
        <section className="lp-hero">
          <div className="lp-hero-copy">
            <p className="lp-eyebrow">PIVOT 3.0 · Engineering drawing inspection</p>
            <h1>From Engineering Drawings to Intelligent Inspection.</h1>
            <p className="lp-lead">
              Transform complex engineering drawings into structured, verifiable inspection workflows with AI-powered dimension extraction,
              automated ballooning, tolerance verification, and revision intelligence.
            </p>
            <div className="lp-cta">
              <Link to="/workspace" className="lp-btn solid">Open inspection workspace<ArrowRight size={16} aria-hidden="true" /></Link>
              <a href="#how-it-works" className="lp-btn ghost">Explore the workflow</a>
            </div>
            <ul className="lp-facts">
              <li>JPG · PNG · TIFF · BMP · PDF</li>
              <li>ISO 2768-m default tolerances</li>
              <li>AS9102 Form 3 export</li>
            </ul>
          </div>
          <DrawingDemo />
        </section>

        <section className="lp-section" id="how-it-works" aria-labelledby="lp-how">
          <p className="lp-eyebrow">How it works</p>
          <h2 id="lp-how">A controlled path from drawing to released inspection.</h2>
          <ol className="lp-steps">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <span className="lp-step-no">{String(i + 1).padStart(2, "0")}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="lp-section lp-tight" id="capabilities" aria-labelledby="lp-caps">
          <p className="lp-eyebrow">Inspection intelligence</p>
          <h2 id="lp-caps">The drawing, the evidence and the release decision stay connected.</h2>
          <ul className="lp-grid">
            {CAPABILITIES.map((c) => (
              <li key={c.title} className="lp-cap">
                <c.icon size={20} strokeWidth={1.75} aria-hidden="true" />
                <h3>{c.title}</h3>
                <p>{c.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="lp-section lp-tight" aria-labelledby="lp-tech">
          <div className="lp-section-head">
            <div>
              <p className="lp-eyebrow">Technical capabilities</p>
              <h2 id="lp-tech">Built around the inspection record, not around a presentation.</h2>
            </div>
            <p>Every capability below is part of the current PIVOT workflow. No sample metrics or invented integrations.</p>
          </div>
          <div className="lp-tech">
            {TECHNICAL.map((group) => (
              <article key={group.title}>
                <h3>{group.title}</h3>
                <ul>
                  {group.items.map((item) => <li key={item}><Check size={15} aria-hidden="true" />{item}</li>)}
                </ul>
              </article>
            ))}
          </div>
        </section>

        <section className="lp-band" aria-labelledby="lp-trust">
          <div className="lp-band-in">
            <div>
              <p className="lp-eyebrow">Built for accountable inspection</p>
              <h2 id="lp-trust">The inspector stays in control of every value.</h2>
            </div>
            <dl>
              {PRINCIPLES.map((p) => (
                <div key={p.title}>
                  <dt>{p.title}</dt>
                  <dd>{p.text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="lp-final">
          <p className="lp-eyebrow">Start an inspection</p>
          <h2>Bring your next drawing into a verifiable workflow.</h2>
          <p>Balloons can be placed by hand without an account. Sign in to read dimensions automatically and to save, release and compare layouts.</p>
          <div className="lp-cta">
            <Link to="/workspace" className="lp-btn dark">Open the workspace<ArrowRight size={16} aria-hidden="true" /></Link>
            <Link to="/history" className="lp-btn line">My History</Link>
          </div>
        </section>
      </main>
      <footer className="site-foot">
        <div className="site-foot-top">
          <div className="site-foot-brand">
            <Link to="/" className="brand" aria-label="PIVOT home"><BrandMark /><strong>PIVOT</strong></Link>
            <p>Engineering drawing inspection and automated ballooning for structured, verifiable inspection layouts.</p>
          </div>
          <div className="site-foot-links">
            <div><span>Product</span><a href="#how-it-works">How it works</a><a href="#capabilities">Capabilities</a></div>
            <div><span>Application</span><Link to="/workspace">Workspace</Link><Link to="/history">My History</Link></div>
          </div>
        </div>
        <div className="site-foot-bottom"><span>PIVOT 3.0 · Engineering drawing inspection</span><span>AI readings require inspector verification.</span></div>
      </footer>
    </div>
  );
}
