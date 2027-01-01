export interface Seg {
  label: string;
  value: number;
  tone: "ok" | "warn" | "bad" | "ink" | "open";
}

/** A proportional bar: each segment's width is its share of the total. */
export function SegBar({ segs, label }: { segs: Seg[]; label: string }) {
  return (
    <div className="segbar" role="img" aria-label={`${label}: ${segs.map((s) => `${s.label} ${s.value}`).join(", ")}`}>
      {segs
        .filter((s) => s.value > 0)
        .map((s) => (
          <i key={s.label} className={`seg ${s.tone}`} style={{ flexGrow: s.value }} />
        ))}
    </div>
  );
}

export function SegLegend({ segs }: { segs: Seg[] }) {
  return (
    <ul className="seglegend">
      {segs.map((s) => (
        <li key={s.label}>
          <i className={`dot ${s.tone}`} />
          {s.label}
          <b>{s.value}</b>
        </li>
      ))}
    </ul>
  );
}
