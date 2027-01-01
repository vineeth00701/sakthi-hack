import { useEffect, useState } from "react";

import { SegBar, SegLegend, type Seg } from "@/components/SegBar";

interface Counts {
  total: number;
  verified: number;
  review: number;
  failed: number;
}
const NONE: Counts = { total: 0, verified: 0, review: 0, failed: 0 };

/**
 * Inspection status for the open drawing. The workspace owns the numbers, so
 * this only reads the counts it already prints (the stats and the filter
 * chips) and redraws when they change.
 */
export function InspectionStatus() {
  const [counts, setCounts] = useState<Counts>(NONE);

  useEffect(() => {
    const stat = (id: string) => parseInt(document.getElementById(id)?.textContent ?? "", 10) || 0;
    const chip = (key: string) => {
      const text = document.querySelector(`#chips [data-f="${key}"]`)?.textContent ?? "";
      return parseInt(/(\d+)\s*$/.exec(text)?.[1] ?? "", 10) || 0;
    };
    const read = () => {
      const next = { total: stat("statTotalChars"), verified: stat("statVerifiedChars"), review: chip("review"), failed: chip("fail") };
      setCounts((prev) => (prev.total === next.total && prev.verified === next.verified && prev.review === next.review && prev.failed === next.failed ? prev : next));
    };
    const observer = new MutationObserver(read);
    for (const id of ["chips", "statTotalChars", "statVerifiedChars"]) {
      const el = document.getElementById(id);
      if (el) observer.observe(el, { childList: true, subtree: true, characterData: true });
    }
    read();
    return () => observer.disconnect();
  }, []);

  if (!counts.total) return null;
  const open = Math.max(0, counts.total - counts.verified - counts.review);
  const segs: Seg[] = [
    { label: "Verified", value: counts.verified, tone: "ok" },
    { label: "Needs review", value: counts.review, tone: "warn" },
    { label: "Awaiting verification", value: open, tone: "open" },
  ];
  return (
    <section className="ws-status" aria-label="Inspection status">
      <div className="ws-status-head">
        <span>Inspection status</span>
        <b>{Math.round((counts.verified / counts.total) * 100)}% verified</b>
        {counts.failed ? <span className="ws-fail">{counts.failed} out of tolerance</span> : null}
      </div>
      <SegBar segs={segs} label="Inspection status" />
      <SegLegend segs={segs} />
    </section>
  );
}
