// Drawing quality and manufacturability indicators, ported from
// drawing_quality_engine.py and manufacturability_checker.py.
export interface DetectionResults {
  /** null = no view detection ran */
  views: { type: string }[] | null;
  symbols: { type: string }[];
  dimensions: string[];
  annotation_text: string;
}

const WEIGHTS = { dimension_density: 0.25, symbol_diversity: 0.2, annotation_presence: 0.25, view_completeness: 0.3 };
const uniqueTypes = (items: { type: string }[]) => new Set(items.map((i) => i.type)).size;

function dimensionDensityScore(dims: number, symbols: number) {
  if (symbols === 0) return 50;
  const d = dims / symbols;
  if (d >= 0.8 && d <= 1.2) return 100;
  if (d >= 0.6 && d <= 1.4) return 85;
  if (d >= 0.4 && d <= 1.6) return 70;
  if (d >= 0.2 && d <= 1.8) return 50;
  return 25;
}
function symbolDiversityScore(symbols: { type: string }[]) {
  if (!symbols.length) return 50;
  const ratio = uniqueTypes(symbols) / symbols.length;
  const score = ratio > 0.6 ? 95 : ratio > 0.4 ? 80 : ratio > 0.2 ? 60 : 35;
  return symbols.length > 10 ? Math.min(100, score + 10) : score;
}
function annotationScore(text: string) {
  if (!text) return 30;
  const n = text.length;
  return n > 1000 ? 100 : n > 500 ? 85 : n > 200 ? 70 : n > 50 ? 50 : 35;
}
function viewScore(views: { type: string }[]) {
  if (!views.length) return 40;
  const unique = uniqueTypes(views);
  const base = views.length >= 3 && unique >= 2 ? 95 : views.length >= 2 ? 80 : 60;
  return unique / views.length > 0.7 ? Math.min(100, base + 10) : base;
}

export interface QualityResult {
  quality_score: number;
  dimension_density: number;
  symbol_diversity: number;
  annotation_coverage: number;
  view_completeness: number | null;
  improvements: string[];
  metrics: Record<string, number>;
}

export function qualityScore(r: DetectionResults): QualityResult {
  const viewsKnown = r.views !== null;
  const views = r.views ?? [];
  const density = dimensionDensityScore(r.dimensions.length, r.symbols.length);
  const diversity = symbolDiversityScore(r.symbols);
  const annotation = annotationScore(r.annotation_text);
  const view = viewScore(views);
  let overall =
    density * WEIGHTS.dimension_density +
    diversity * WEIGHTS.symbol_diversity +
    annotation * WEIGHTS.annotation_presence +
    view * WEIGHTS.view_completeness;
  // Without view detection, score only what was measured
  if (!viewsKnown) overall = (overall - view * WEIGHTS.view_completeness) / (1 - WEIGHTS.view_completeness);
  const metrics = {
    total_dimensions: r.dimensions.length,
    total_symbols: r.symbols.length,
    total_views: views.length,
    annotation_length: r.annotation_text.length,
    unique_symbol_types: uniqueTypes(r.symbols),
    unique_view_types: uniqueTypes(views),
  };
  const improvements: string[] = [];
  if (density < 60) {
    improvements.push(
      `Add more dimensions - Currently ${metrics.total_dimensions} dimensions for ${metrics.total_symbols} symbols (recommend ${metrics.total_symbols})`,
    );
  }
  if (diversity < 60) {
    improvements.push(
      `Increase symbol variety - Currently using ${metrics.unique_symbol_types} unique symbol types out of ${metrics.total_symbols} total symbols`,
    );
  }
  if (annotation < 60) improvements.push("Add more detailed annotations - Expand text descriptions and material notes");
  if (viewsKnown && view < 60) {
    improvements.push(
      `Include more complete views - Currently ${metrics.total_views} views (consider adding front, top, and side views for 3D clarity)`,
    );
  }
  return {
    quality_score: Math.round(overall),
    dimension_density: density,
    symbol_diversity: diversity,
    annotation_coverage: annotation,
    view_completeness: viewsKnown ? view : null,
    improvements: improvements.length ? improvements : ["No major improvements needed"],
    metrics,
  };
}

const THRESHOLDS = { min_radius: 0.5, min_tolerance: 0.01 };
export interface MfgWarning {
  severity: "critical" | "high" | "medium" | "low";
  issue: string;
  description: string;
  impact: string;
}
export interface MfgRecommendation {
  priority: "high" | "medium";
  suggestion: string;
  description: string;
  action: string;
}
export interface MfgResult {
  manufacturing_score: number;
  warnings: MfgWarning[];
  recommendations: MfgRecommendation[];
  summary: string;
}

const hasAny = (text: string, words: string[]) => words.some((w) => text.includes(w));

export function manufacturability(r: DetectionResults): MfgResult {
  const warnings: MfgWarning[] = [];
  const recommendations: MfgRecommendation[] = [];
  let score = 100;
  const viewsKnown = r.views !== null;
  const views = r.views ?? [];
  const text = r.annotation_text.toLowerCase();

  const holes = r.symbols.filter((s) => /diameter|hole/i.test(s.type));
  if (holes.length && !r.dimensions.length) {
    warnings.push({
      severity: "critical",
      issue: "Missing Hole Dimensions",
      description: `Detected ${holes.length} hole(s) but no dimensions found.`,
      impact: "Holes cannot be manufactured without dimension specifications.",
    });
    score -= 25;
  }
  const smallRadii = r.dimensions.filter((d) => {
    const m = /R(\d+\.?\d*)/.exec(d.toUpperCase());
    return m !== null && parseFloat(m[1] ?? "") < THRESHOLDS.min_radius;
  });
  if (smallRadii.length) {
    warnings.push({
      severity: "high",
      issue: "Very Small Radii Detected",
      description: `Found ${smallRadii.length} radius value(s) < ${THRESHOLDS.min_radius}mm.`,
      impact: "May be difficult or impossible to machine with standard tools.",
    });
    score -= 15;
  }
  const tight = r.dimensions.filter((d) => {
    const m = /(?:±|\+\/-)\s*(\d*\.?\d+)/.exec(d);
    const v = m ? parseFloat(m[1] ?? "") : 0;
    return v > 0 && v < THRESHOLDS.min_tolerance;
  });
  if (tight.length) {
    warnings.push({
      severity: "high",
      issue: "Excessively Tight Tolerances",
      description: `Found ${tight.length} dimension(s) with very tight tolerances (< ${THRESHOLDS.min_tolerance}mm).`,
      impact: "May require additional operations, special tooling, or inspection costs.",
    });
    score -= 20;
  }
  // Dimension clutter is only meaningful when symbols were detected separately
  if (r.symbols.length && r.dimensions.length > r.symbols.length * 1.5) {
    warnings.push({
      severity: "medium",
      issue: "Excessive Dimensioning",
      description: `High dimension density: ${r.dimensions.length} dimensions for ${r.symbols.length} symbols.`,
      impact: "Over-constrained drawing may cause manufacturing conflicts.",
    });
    score -= 10;
  }
  if (viewsKnown && views.length < 2) {
    warnings.push({
      severity: "medium",
      issue: "Insufficient Views",
      description: `Drawing has only ${views.length} view(s). Recommend 2-4 orthogonal views.`,
      impact: "Manufacturer may misinterpret part geometry.",
    });
    score -= 10;
  }

  const materials = ["aluminum", "steel", "stainless", "brass", "copper", "plastic", "titanium", "composite", "iron", "bronze", "nylon", "6061", "7075", "a36", "316l", "ptfe", "abs", "pom"];
  // An empty "MATERIAL:" field in the title block does not count
  if (!materials.some((k) => new RegExp(`\\b${k}`).test(text))) {
    recommendations.push({
      priority: "high",
      suggestion: "Material Specification",
      description: "No material specification found in annotations.",
      action: 'Add material grade and specifications (e.g., "Aluminum 6061-T6", "Stainless 316L")',
    });
  }
  const finish = ["surface finish", "microinch", "µm", "roughness", "polish", "grind", "mill", "sand", "anodize", "nickel", "chrome", "paint", "powder coat", "coat"];
  if (!/\br[az]\s*\d/.test(text) && !hasAny(text, finish)) {
    recommendations.push({
      priority: "high",
      suggestion: "Surface Finish",
      description: "No surface finish specifications found.",
      action: 'Specify surface finish (e.g., "Ra 1.6 µm", "Ra 0.8 µm for mating surfaces")',
    });
  }
  if (!hasAny(text, ["±", "tolerance", "iso 2768", "general tolerance", "unless otherwise", "unless specified"])) {
    recommendations.push({
      priority: "high",
      suggestion: "Tolerance Specification",
      description: "No general tolerance note found.",
      action: 'Add general tolerance note (e.g., "±0.1 mm" or reference ISO 2768-m)',
    });
  }
  const gdt = ["gd&t", "geometric", "perpendicular", "parallel", "concentric", "runout", "profile", "flatness", "cylindricity", "control frame"];
  if (!hasAny(text, gdt) && holes.length > 2) {
    recommendations.push({
      priority: "medium",
      suggestion: "Geometric Tolerancing",
      description: "No geometric tolerance annotations detected.",
      action: "Consider adding GD&T (geometric dimensioning & tolerancing) for critical features",
    });
  }
  const assembly = ["assembly", "section", "detail", "mating", "interface", "fit", "clearance", "interference", "thread", "tap", "bore"];
  if (r.symbols.length > 5 && !hasAny(text, assembly)) {
    recommendations.push({
      priority: "medium",
      suggestion: "Assembly Notes",
      description: "No assembly/section notes found.",
      action: "Document mating surfaces, assembly constraints, and critical features",
    });
  }

  score = Math.max(0, Math.min(100, score));
  const summary =
    score >= 80
      ? "EXCELLENT - No blocking issues found by these checks"
      : score >= 70
        ? "GOOD - Minor issues to address before manufacturing"
        : score >= 60
          ? "FAIR - Address concerns before sending to manufacturing"
          : "POOR - Not ready for manufacturing; significant revisions needed";
  return { manufacturing_score: score, warnings, recommendations, summary };
}
