// Match Oracle — Phase 1 Core Evaluation Library
// Strict principles:
// 1. Hard SEALED_GUARD blocking access to 2024-25, 2025-26, and 2026-27 unless explicitly authorized.
// 2. Strict temporal boundary assertion (`match.matchDateIso < asOfIso`).
// 3. Exact unit-tested probabilistic metrics: RPS, Log-Loss, Brier, ECE, MAE(GD).
// 4. Deterministic seeded bootstrap CIs & statistical power analysis.

export type SplitType = 'warmup' | 'dev' | 'sealed' | 'live';
export type Outcome1X2 = 'H' | 'D' | 'A';

export interface Probs1X2 {
  h: number;
  d: number;
  a: number;
}

export interface EvalMatch {
  season: string;
  split: SplitType;
  matchDateIso: string;
  asOfIso: string;
  gwApprox: number;
  homeTeamId: string;
  awayTeamId: string;
  homeGoals: number;
  awayGoals: number;
  result: Outcome1X2;
  closingOddsH: number | null;
  closingOddsD: number | null;
  closingOddsA: number | null;
}

// ============================================================================
// Deterministic Seeded PRNG (xorshift32)
// ============================================================================
export function createSeededRng(seed: number): () => number {
  let state = (seed | 0) || 20261215;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

// ============================================================================
// SEALED SET GUARD — prevents touching 2024-25 / 2025-26 / 2026-27 by accident
// ============================================================================
export const SEALED_SEASONS = new Set(['2024-25', '2025-26', '2026-27']);

export function filterAllowedMatches(
  matches: EvalMatch[],
  options?: { allowSealedForFinalAudit?: boolean; includeWarmup?: boolean }
): EvalMatch[] {
  const allowSealed = options?.allowSealedForFinalAudit === true;
  const includeWarmup = options?.includeWarmup === true;
  const out: EvalMatch[] = [];
  for (const m of matches) {
    if ((m.split === 'sealed' || m.split === 'live' || SEALED_SEASONS.has(m.season)) && !allowSealed) {
      throw new Error(
        `SEALED_GUARD_VIOLATION: Attempted to read sealed/live season "${m.season}" (${m.split}) without explicit authorization flag.`
      );
    }
    if (m.split === 'warmup' && !includeWarmup) continue;
    out.push(m);
  }
  return out;
}

export function assertNoTemporalLeakage(
  trainingMatches: Array<{ matchDateIso: string }>,
  targetAsOfIso: string,
  context: string
): void {
  const cutoff = Date.parse(targetAsOfIso);
  for (const tm of trainingMatches) {
    const t = Date.parse(tm.matchDateIso);
    if (t >= cutoff) {
      throw new Error(
        `TEMPORAL_LEAKAGE_DETECTED in ${context}: training match (${tm.matchDateIso}) >= target as_of (${targetAsOfIso})`
      );
    }
  }
}

// ============================================================================
// Probability helpers & Market De-vigging (proportional / multiplicative)
// ============================================================================
export function normalizeProbs(p: Probs1X2): Probs1X2 {
  const h = Math.max(1e-6, p.h);
  const d = Math.max(1e-6, p.d);
  const a = Math.max(1e-6, p.a);
  const s = h + d + a;
  return { h: h / s, d: d / s, a: a / s };
}

export function devigClosingOdds(
  oddsH: number | null,
  oddsD: number | null,
  oddsA: number | null
): Probs1X2 | null {
  if (!oddsH || !oddsD || !oddsA || oddsH <= 1 || oddsD <= 1 || oddsA <= 1) return null;
  const ih = 1 / oddsH;
  const id = 1 / oddsD;
  const ia = 1 / oddsA;
  return normalizeProbs({ h: ih, d: id, a: ia });
}

// ============================================================================
// Unit-Tested Scoring Metrics (Strictly Proper)
// ============================================================================
/** Ranked Probability Score (RPS) for ordered 3-outcome 1X2 (lower is better; 0 = perfect). */
export function rps(probs: Probs1X2, actual: Outcome1X2): number {
  const p = normalizeProbs(probs);
  // Ordered classes: H (0), D (1), A (2)
  const oH = actual === 'H' ? 1 : 0;
  const oD = actual === 'D' ? 1 : 0;
  const cP1 = p.h;
  const cP2 = p.h + p.d;
  const cO1 = oH;
  const cO2 = oH + oD;
  return 0.5 * ((cP1 - cO1) ** 2 + (cP2 - cO2) ** 2);
}

/** Multiclass Log-Loss (lower is better). */
export function logLoss(probs: Probs1X2, actual: Outcome1X2): number {
  const p = normalizeProbs(probs);
  const prob = actual === 'H' ? p.h : actual === 'D' ? p.d : p.a;
  return -Math.log(Math.max(1e-9, Math.min(1, prob)));
}

/** Multiclass Brier Score (lower is better; 0 = perfect). */
export function brierScore(probs: Probs1X2, actual: Outcome1X2): number {
  const p = normalizeProbs(probs);
  const oH = actual === 'H' ? 1 : 0;
  const oD = actual === 'D' ? 1 : 0;
  const oA = actual === 'A' ? 1 : 0;
  return (p.h - oH) ** 2 + (p.d - oD) ** 2 + (p.a - oA) ** 2;
}

/** Expected Calibration Error (ECE) across 10 bins on max-confidence outcome or per-class average. */
export function computeEceAndCurve(
  preds: Array<{ probs: Probs1X2; actual: Outcome1X2 }>,
  bins = 10
): {
  ece: number;
  curve: Array<{ bin: string; avgProb: number; avgActual: number; count: number }>;
} {
  if (preds.length === 0) return { ece: 0, curve: [] };
  // Use standard 1X2 top-probability calibration (plus all 3 class pairs pooled gives identical scale)
  const buckets = Array.from({ length: bins }, () => ({ sumP: 0, sumY: 0, n: 0 }));
  for (const item of preds) {
    const p = normalizeProbs(item.probs);
    const pairs: Array<[number, number]> = [
      [p.h, item.actual === 'H' ? 1 : 0],
      [p.d, item.actual === 'D' ? 1 : 0],
      [p.a, item.actual === 'A' ? 1 : 0],
    ];
    for (const [prob, y] of pairs) {
      const idx = Math.min(bins - 1, Math.floor(prob * bins));
      buckets[idx].sumP += prob;
      buckets[idx].sumY += y;
      buckets[idx].n += 1;
    }
  }
  const totalN = preds.length * 3;
  let ece = 0;
  const curve: Array<{ bin: string; avgProb: number; avgActual: number; count: number }> = [];
  for (let i = 0; i < bins; i++) {
    const b = buckets[i];
    if (b.n === 0) continue;
    const avgP = b.sumP / b.n;
    const avgY = b.sumY / b.n;
    ece += (b.n / totalN) * Math.abs(avgP - avgY);
    curve.push({
      bin: `${i * 10}-${(i + 1) * 10}%`,
      avgProb: Number(avgP.toFixed(4)),
      avgActual: Number(avgY.toFixed(4)),
      count: b.n,
    });
  }
  return { ece: Number(ece.toFixed(5)), curve };
}

export function maeGoalDiff(expectedDiffs: number[], actualDiffs: number[]): number {
  const n = Math.min(expectedDiffs.length, actualDiffs.length);
  if (n === 0) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) s += Math.abs(expectedDiffs[i] - actualDiffs[i]);
  return Number((s / n).toFixed(4));
}

// ============================================================================
// Seeded Bootstrap 95% Confidence Intervals
// ============================================================================
export interface BootstrapCI {
  mean: number;
  ciLow: number;
  ciHigh: number;
  n: number;
  iterations: number;
}

export function bootstrapCI(
  values: number[],
  iterations = 1500,
  seed = 20261215
): BootstrapCI {
  const n = values.length;
  if (n === 0) return { mean: 0, ciLow: 0, ciHigh: 0, n: 0, iterations };
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const rng = createSeededRng(seed);
  const samples = new Float64Array(iterations);
  for (let b = 0; b < iterations; b++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += values[Math.floor(rng() * n)];
    samples[b] = s / n;
  }
  samples.sort();
  return {
    mean: Number(mean.toFixed(5)),
    ciLow: Number(samples[Math.floor(0.025 * iterations)].toFixed(5)),
    ciHigh: Number(samples[Math.min(iterations - 1, Math.floor(0.975 * iterations))].toFixed(5)),
    n,
    iterations,
  };
}

// ============================================================================
// Statistical Power Analysis (Minimum Detectable Difference in RPS)
// 80% power (z_beta = 0.8416), 5% two-sided alpha (z_alpha/2 = 1.96)
// ============================================================================
export function minDetectableRpsDiff(params: {
  pairedDiffStdDev: number;
  sampleSize: number;
  alpha?: number;
  power?: number;
}): number {
  const { pairedDiffStdDev, sampleSize } = params;
  // Standard normal quantiles for alpha=0.05 (two-sided) & power=0.80
  const zAlpha = 1.95996;
  const zBeta = 0.84162;
  if (sampleSize <= 0) return 0;
  return Number((((zAlpha + zBeta) * pairedDiffStdDev) / Math.sqrt(sampleSize)).toFixed(5));
}
