import { useState } from "react";

import { limitsOf } from "@/lib/pivot/format";
import { parseCallout } from "@/lib/pivot/parse";

// Callouts printed on the bundled sample drawing. Their limits are produced by
// PIVOT's existing parser and tolerance rules, not by presentation code.
const SAMPLE = [
  { no: 1, text: "140 ±0.05", at: [500, 172], to: [562, 188] },
  { no: 2, text: "Ø44 ±0.01", at: [1052, 262], to: [992, 302] },
  { no: 3, text: "80 +0.1/-0.05", at: [492, 882], to: [548, 838] },
  { no: 4, text: "2X Ø24", at: [392, 352], to: [446, 368] },
  { no: 5, text: "1 X 45°", at: [1296, 760], to: [1232, 762] },
  { no: 6, text: "4X R3", at: [104, 152], to: [146, 198] },
].map((s) => ({ ...s, spec: parseCallout(s.text) }));

type DemoMode = "drawing" | "read" | "ballooned";
const MODES: { id: DemoMode; label: string }[] = [
  { id: "drawing", label: "01 · Drawing" },
  { id: "read", label: "02 · Dimensions read" },
  { id: "ballooned", label: "03 · Ballooned" },
];

/** A presentation-only demonstration using the real bundled sample drawing. */
export function DrawingDemo() {
  const [mode, setMode] = useState<DemoMode>("ballooned");
  return (
    <figure className="lp-shot">
      <div className="lp-shot-bar">
        <span className="mono">sample-bracket · Rev A</span>
        <span className="lp-shot-tag">Interactive sample</span>
      </div>
      <div className="lp-demo-tabs" role="group" aria-label="Auto-ballooning demonstration">
        {MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            className={mode === item.id ? "on" : ""}
            aria-pressed={mode === item.id}
            onClick={() => setMode(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className={`lp-drawing ${mode}`}>
        <img
          src="/samples/sample-bracket.svg"
          alt="Sample bracket engineering drawing"
          fetchPriority="high"
          width={1600}
          height={1100}
        />
        <svg className="lp-drawing-overlay" viewBox="0 0 1600 1100" aria-hidden="true">
          {mode === "drawing"
            ? null
            : SAMPLE.map((s) => {
                const atX = s.at[0] ?? 0;
                const atY = s.at[1] ?? 0;
                const toX = s.to[0] ?? 0;
                const toY = s.to[1] ?? 0;
                return mode === "read" ? (
                  <g key={s.no} className="lp-read">
                    <circle cx={toX} cy={toY} r="17" />
                    <text x={toX} y={toY + 6} textAnchor="middle">{s.no}</text>
                  </g>
                ) : (
                  <g key={s.no} className={`lp-bal ${s.spec.is_critical ? "critical" : "pending"}`}>
                    <line x1={atX} y1={atY} x2={toX} y2={toY} />
                    <circle cx={atX} cy={atY} r="27" />
                    <text x={atX} y={atY + 9} textAnchor="middle">{s.no}</text>
                  </g>
                );
              })}
        </svg>
      </div>
      {mode === "drawing" ? (
        <p className="lp-demo-note">The original drawing before dimension extraction. Choose “Dimensions read” or “Ballooned” to inspect the sample callouts.</p>
      ) : (
        <div className="lp-shot-table">
          <table>
            <thead>
              <tr><th className="c">#</th><th>Specification</th><th className="r">Limits</th><th>Tolerance from</th></tr>
            </thead>
            <tbody>
              {SAMPLE.slice(0, 4).map((s) => (
                <tr key={s.no}>
                  <td className="c"><span className={`no ${mode === "ballooned" && s.spec.is_critical ? "critical" : ""}`}>{s.no}</span></td>
                  <td><span className="spec">{s.text}</span></td>
                  <td className="r lim">{limitsOf(s.spec)}</td>
                  <td className="lp-src">{s.spec.tolerance_source === "drawing" ? "Drawing" : s.spec.tolerance_source}{s.spec.is_critical ? " · critical" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <figcaption>
        {mode === "drawing"
          ? "A 2D drawing is the starting point for every inspection layout."
          : mode === "read"
            ? "Sample callouts are structured into characteristics with tolerance limits."
            : "Balloons are shown in their pending and critical states. Limits come from PIVOT's tolerance rules."}
      </figcaption>
    </figure>
  );
}
