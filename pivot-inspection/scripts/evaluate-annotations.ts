// Evaluates predictions against verified annotations, split by drawing.
// Usage: npx tsx scripts/evaluate-annotations.ts [--final]
//   --final  scores the locked test split. Run it once, for the final report.
// Reads:  ml/dataset/manifest.json, ml/labels/annotations.json, ml/eval/predictions.json (optional)
// Writes: ml/eval/report.json and ml/eval/report.csv
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseAnnotations, type ManifestImage } from "../src/lib/pivot/annotations";
import { evaluateSplits, reportToCsv, type Prediction } from "../src/lib/pivot/split-eval";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const final = process.argv.includes("--final");

const manifest = JSON.parse(readFileSync(resolve(root, "ml/dataset/manifest.json"), "utf8")).images as ManifestImage[];
const annotationsPath = resolve(root, "ml/labels/annotations.json");
const predictionsPath = resolve(root, "ml/eval/predictions.json");

const annotations = existsSync(annotationsPath) ? parseAnnotations(JSON.parse(readFileSync(annotationsPath, "utf8"))) : [];
const predictions: Prediction[] = existsSync(predictionsPath) ? JSON.parse(readFileSync(predictionsPath, "utf8")) : [];

const report = evaluateSplits({ annotations, predictions, manifest, final });

const outDir = resolve(root, "ml/eval");
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
writeFileSync(resolve(outDir, "report.csv"), reportToCsv(report));

console.log(`Verified annotations: ${report.verified_annotations}`);
for (const s of report.splits) {
  if (!s.scored) console.log(`${s.split}: not scored (locked)`);
  else console.log(`${s.split}: truth ${s.overall?.truth ?? 0}, predictions ${s.overall?.predictions ?? 0}, precision ${s.overall?.precision ?? "n/a"}, recall ${s.overall?.recall ?? "n/a"}`);
}
console.log("Blockers:");
for (const b of report.blockers) console.log(`  - ${b}`);
console.log(`Wrote ${resolve(outDir, "report.json")} and report.csv`);
