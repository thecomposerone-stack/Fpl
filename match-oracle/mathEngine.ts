// Module 3: Mathematical Prediction Engine
// Layers:
// 1. Dynamic Poisson State-Space + Kalman Filtering + Bayesian Shrinkage + Time Decay + Dynamic Home Advantage
// 2. Predictive Uncertainty Integration (Gauss-Hermite Quadrature over state covariance)
// 3. Dixon-Coles Low-Score Correction & Full Scoreline Probability Matrix (0..7 x 0..7)
// 4. Independent Comparison Models: Dixon-Coles Rolling MLE, Elo-Poisson, Bivariate Poisson
// 5. Validation-Gated Ensemble Blending (strictly verified before adoption)
import type {
  CanonicalMatch,
  IndividualModelOutput,
  KalmanHyperparams,
  MathPredictionOutput,
  Outcome1X2,
  Probs1X2,
  ScorelineCell,
} from './contracts.ts';

const MAX_GOALS = 7;

// Precomputed factorials 0..10
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800];

// 3-point Gauss-Hermite quadrature nodes & weights for standard normal N(0,1)
const GH_NODES = [-1.7320508076, 0, 1.7320508076];
const GH_WEIGHTS = [1 / 6, 4 / 6, 1 / 6];

export function poissonPmf(k: number, lambda: number): number {
  const lam = Math.max(1e-5, lambda);
  return (Math.exp(-lam) * Math.pow(lam, k)) / FACT[k];
}

export function normalizeProbs1X2(p: Probs1X2): Probs1X2 {
  const h = Math.max(1e-6, p.h);
  const d = Math.max(1e-6, p.d);
  const a = Math.max(1e-6, p.a);
  const s = h + d + a;
  return { h: h / s, d: d / s, a: a / s };
}

export function normalizeMatrix(matrix: number[][]): number[][] {
  let sum = 0;
  for (let i = 0; i < matrix.length; i++) {
    for (let j = 0; j < matrix[i].length; j++) {
      const v = Math.max(0, matrix[i][j]);
      matrix[i][j] = v;
      sum += v;
    }
  }
  const denom = sum > 0 ? sum : 1;
  return matrix.map((row) => row.map((v) => v / denom));
}

export function extractMatrixOutputs(matrix: number[][]): {
  mostLikelyScore: { homeGoals: number; awayGoals: number };
  exactScoreProb: number;
  probs1X2: Probs1X2;
  mostLikelyOutcome: Outcome1X2;
  topScorelines: ScorelineCell[];
} {
  let bestI = 1;
  let bestJ = 1;
  let bestP = -1;
  let pH = 0;
  let pD = 0;
  let pA = 0;
  const cells: ScorelineCell[] = [];

  for (let i = 0; i < matrix.length; i++) {
    for (let j = 0; j < matrix[i].length; j++) {
      const p = matrix[i][j];
      cells.push({ homeGoals: i, awayGoals: j, prob: p });
      if (p > bestP) {
        bestP = p;
        bestI = i;
        bestJ = j;
      }
      if (i > j) pH += p;
      else if (i === j) pD += p;
      else pA += p;
    }
  }

  cells.sort((x, y) => y.prob - x.prob);
  const probs1X2 = normalizeProbs1X2({ h: pH, d: pD, a: pA });
  const mostLikelyOutcome: Outcome1X2 =
    probs1X2.h >= probs1X2.d && probs1X2.h >= probs1X2.a
      ? 'H'
      : probs1X2.d >= probs1X2.a
      ? 'D'
      : 'A';

  return {
    mostLikelyScore: { homeGoals: bestI, awayGoals: bestJ },
    exactScoreProb: Number(bestP.toFixed(6)),
    probs1X2,
    mostLikelyOutcome,
    topScorelines: cells.slice(0, 5).map((c) => ({
      homeGoals: c.homeGoals,
      awayGoals: c.awayGoals,
      prob: Number(c.prob.toFixed(5)),
    })),
  };
}

/**
 * Builds (0..7)x(0..7) Scoreline Probability Matrix from log-rates (etaH, etaA),
 * predictive log-rate variances (varEtaH, varEtaA), and Dixon-Coles correlation rho.
 */
export function buildDixonColesUncertainMatrix(
  etaH: number,
  etaA: number,
  varEtaH: number,
  varEtaA: number,
  rho: number
): number[][] {
  const stdH = Math.sqrt(Math.max(0, Math.min(0.45, varEtaH)));
  const stdA = Math.sqrt(Math.max(0, Math.min(0.45, varEtaA)));

  const mat: number[][] = Array.from({ length: MAX_GOALS + 1 }, () =>
    new Array(MAX_GOALS + 1).fill(0)
  );

  for (let nH = 0; nH < GH_NODES.length; nH++) {
    const wH = GH_WEIGHTS[nH];
    const lamH = Math.max(
      0.22,
      Math.min(4.6, Math.exp(etaH - 0.5 * varEtaH + GH_NODES[nH] * stdH))
    );
    for (let nA = 0; nA < GH_NODES.length; nA++) {
      const wA = GH_WEIGHTS[nA];
      const lamA = Math.max(
        0.22,
        Math.min(4.6, Math.exp(etaA - 0.5 * varEtaA + GH_NODES[nA] * stdA))
      );
      const mixW = wH * wA;

      for (let gH = 0; gH <= MAX_GOALS; gH++) {
        const pG_H = poissonPmf(gH, lamH);
        for (let gA = 0; gA <= MAX_GOALS; gA++) {
          const pG_A = poissonPmf(gA, lamA);
          let tau = 1;
          if (gH === 0 && gA === 0) tau = Math.max(0.05, 1 - lamH * lamA * rho);
          else if (gH === 0 && gA === 1) tau = Math.max(0.05, 1 + lamH * rho);
          else if (gH === 1 && gA === 0) tau = Math.max(0.05, 1 + lamA * rho);
          else if (gH === 1 && gA === 1) tau = Math.max(0.05, 1 - rho);
          mat[gH][gA] += mixW * pG_H * pG_A * tau;
        }
      }
    }
  }

  return normalizeMatrix(mat);
}

/**
 * Bivariate Poisson joint PMF (Karlis & Ntzoufras) modeling shared match tempo lambda3:
 * X = Z1 + Z3, Y = Z2 + Z3 with Z1 ~ Pois(lam1), Z2 ~ Pois(lam2), Z3 ~ Pois(lam3)
 */
export function buildBivariatePoissonMatrix(
  lambdaHome: number,
  lambdaAway: number,
  lambdaShared: number
): number[][] {
  const l3 = Math.max(0, Math.min(0.45, Math.min(lambdaHome, lambdaAway) * 0.4, lambdaShared));
  const l1 = Math.max(0.15, lambdaHome - l3);
  const l2 = Math.max(0.15, lambdaAway - l3);
  const expTerm = Math.exp(-(l1 + l2 + l3));

  const mat: number[][] = Array.from({ length: MAX_GOALS + 1 }, () =>
    new Array(MAX_GOALS + 1).fill(0)
  );

  for (let x = 0; x <= MAX_GOALS; x++) {
    for (let y = 0; y <= MAX_GOALS; y++) {
      const m = Math.min(x, y);
      let s = 0;
      for (let k = 0; k <= m; k++) {
        s +=
          (Math.pow(l1, x - k) * Math.pow(l2, y - k) * Math.pow(l3, k)) /
          (FACT[x - k] * FACT[y - k] * FACT[k]);
      }
      mat[x][y] = expTerm * s;
    }
  }
  return normalizeMatrix(mat);
}

export const DEFAULT_KALMAN_HYPERPARAMS: KalmanHyperparams = {
  processNoisePerMatch: 0.0048,
  processNoisePerDay: 0.00045,
  measurementNoiseScale: 1.0,
  homeAdvProcessNoise: 0.0003,
  promotedPriorAttack: -0.17,
  promotedPriorDefense: 0.17,
  promotedInitialVar: 0.20,
  establishedInitialVar: 0.08,
  interSeasonVarBoost: 0.055,
  interSeasonMeanShrink: 0.26,
  shotBlendWeight: 0.20,
  dixonColesRho: -0.085,
  initialHomeAdv: 0.22,
  initialMu: 0.21,
};

interface TeamKalmanState {
  attack: number;
  defense: number;
  varAttack: number;
  varDefense: number;
  lastMatchMs: number | null;
  lastSeason: string;
  matchesPlayed: number;
}

// ============================================================================
// 1. Dynamic Poisson State-Space + Kalman Filter Model
// ============================================================================
export class DynamicPoissonKalmanModel {
  private readonly hp: KalmanHyperparams;
  private states = new Map<string, TeamKalmanState>();
  private mu: number;
  private homeAdv: number;
  private varHomeAdv = 0.012;
  private currentSeason = '';

  constructor(hp: KalmanHyperparams = DEFAULT_KALMAN_HYPERPARAMS) {
    this.hp = { ...hp };
    this.mu = hp.initialMu;
    this.homeAdv = hp.initialHomeAdv;
  }

  private getOrCreateState(teamId: string, season: string): TeamKalmanState {
    const existing = this.states.get(teamId);
    if (existing) return existing;
    const isWarmupStart = this.states.size < 20;
    const created: TeamKalmanState = {
      attack: isWarmupStart ? 0 : this.hp.promotedPriorAttack,
      defense: isWarmupStart ? 0 : this.hp.promotedPriorDefense,
      varAttack: isWarmupStart
        ? this.hp.establishedInitialVar
        : this.hp.promotedInitialVar,
      varDefense: isWarmupStart
        ? this.hp.establishedInitialVar
        : this.hp.promotedInitialVar,
      lastMatchMs: null,
      lastSeason: season,
      matchesPlayed: 0,
    };
    this.states.set(teamId, created);
    return created;
  }

  private advanceSeasonIfNeeded(season: string): void {
    if (this.currentSeason && this.currentSeason !== season) {
      // Inter-season Bayesian Shrinkage + variance inflation
      const keep = 1 - this.hp.interSeasonMeanShrink;
      for (const st of this.states.values()) {
        st.attack *= keep;
        st.defense *= keep;
        st.varAttack = Math.min(
          this.hp.promotedInitialVar,
          st.varAttack + this.hp.interSeasonVarBoost
        );
        st.varDefense = Math.min(
          this.hp.promotedInitialVar,
          st.varDefense + this.hp.interSeasonVarBoost
        );
      }
      this.homeAdv = 0.72 * this.homeAdv + 0.28 * this.hp.initialHomeAdv;
      this.varHomeAdv = Math.min(0.03, this.varHomeAdv + 0.004);
    }
    this.currentSeason = season;
  }

  private projectVarianceAtMatch(
    st: TeamKalmanState,
    matchMs: number
  ): { varA: number; varD: number } {
    if (st.lastMatchMs === null) {
      return { varA: st.varAttack, varD: st.varDefense };
    }
    const days = Math.max(0, Math.min(140, (matchMs - st.lastMatchMs) / 86400000));
    const q = this.hp.processNoisePerMatch + days * this.hp.processNoisePerDay;
    return {
      varA: Math.min(this.hp.promotedInitialVar, st.varAttack + q),
      varD: Math.min(this.hp.promotedInitialVar, st.varDefense + q),
    };
  }

  predict(m: CanonicalMatch): {
    matrix: number[][];
    output: IndividualModelOutput;
    etaH: number;
    etaA: number;
    predictiveVariance: number;
  } {
    this.advanceSeasonIfNeeded(m.season);
    const matchMs = Date.parse(m.matchDateIso);
    const stH = this.getOrCreateState(m.homeTeamId, m.season);
    const stA = this.getOrCreateState(m.awayTeamId, m.season);
    const pH = this.projectVarianceAtMatch(stH, matchMs);
    const pA = this.projectVarianceAtMatch(stA, matchMs);

    const etaH = this.mu + this.homeAdv + stH.attack + stA.defense;
    const etaA = this.mu + stA.attack + stH.defense;

    const varEtaH = pH.varA + pA.varD + this.varHomeAdv;
    const varEtaA = pA.varA + pH.varD;
    const predictiveVariance = Number(((varEtaH + varEtaA) * 0.5).toFixed(5));

    const matrix = buildDixonColesUncertainMatrix(
      etaH,
      etaA,
      varEtaH,
      varEtaA,
      this.hp.dixonColesRho
    );
    const ext = extractMatrixOutputs(matrix);

    const lamH = Math.exp(etaH + 0.5 * varEtaH);
    const lamA = Math.exp(etaA + 0.5 * varEtaA);

    return {
      matrix,
      etaH,
      etaA,
      predictiveVariance,
      output: {
        modelId: 'kalman_poisson',
        probs1X2: ext.probs1X2,
        lambdaHome: Number(lamH.toFixed(4)),
        lambdaAway: Number(lamA.toFixed(4)),
        mostLikelyScore: ext.mostLikelyScore,
        exactScoreProb: ext.exactScoreProb,
        uncertainty: predictiveVariance,
      },
    };
  }

  /** Strict post-match Kalman filter state update (never called on unplayed/target match) */
  update(m: CanonicalMatch): void {
    if (!m.finished || m.homeGoals === null || m.awayGoals === null) return;
    this.advanceSeasonIfNeeded(m.season);
    const matchMs = Date.parse(m.matchDateIso);
    const stH = this.getOrCreateState(m.homeTeamId, m.season);
    const stA = this.getOrCreateState(m.awayTeamId, m.season);

    const pH = this.projectVarianceAtMatch(stH, matchMs);
    const pA = this.projectVarianceAtMatch(stA, matchMs);
    stH.varAttack = pH.varA;
    stH.varDefense = pH.varD;
    stA.varAttack = pA.varA;
    stA.varDefense = pA.varD;

    const etaH = this.mu + this.homeAdv + stH.attack + stA.defense;
    const etaA = this.mu + stA.attack + stH.defense;
    const lamH = Math.max(0.25, Math.min(4.5, Math.exp(etaH)));
    const lamA = Math.max(0.25, Math.min(4.5, Math.exp(etaA)));

    // Optional clean blend of observed shots-on-target/shots pseudo-xG (strictly historical, mean-aligned ~1.40 goals/team)
    let obsH = m.homeGoals;
    let obsA = m.awayGoals;
    if (
      this.hp.shotBlendWeight > 0 &&
      m.homeShots !== null &&
      m.awayShots !== null &&
      m.homeShotsOnTarget !== null &&
      m.awayShotsOnTarget !== null
    ) {
      const pseudoXgH =
        0.245 * m.homeShotsOnTarget + 0.042 * Math.max(0, m.homeShots - m.homeShotsOnTarget);
      const pseudoXgA =
        0.245 * m.awayShotsOnTarget + 0.042 * Math.max(0, m.awayShots - m.awayShotsOnTarget);
      const w = this.hp.shotBlendWeight;
      obsH = (1 - w) * m.homeGoals + w * pseudoXgH;
      obsA = (1 - w) * m.awayGoals + w * pseudoXgA;
    }

    // Home goals innovation updates (stH.attack, stA.defense)
    const errH = obsH - lamH;
    const rH = Math.max(0.35, lamH * this.hp.measurementNoiseScale);
    const sH = lamH * lamH * (stH.varAttack + stA.varDefense + this.varHomeAdv) + rH;
    const kHa = (stH.varAttack * lamH) / sH;
    const kAd = (stA.varDefense * lamH) / sH;
    const kHomeAdv = (this.varHomeAdv * lamH) / sH;

    // Ornstein-Uhlenbeck gentle shrinkage (0.992) prevents random-walk drift
    stH.attack = Math.max(-0.95, Math.min(0.95, 0.992 * stH.attack + kHa * errH));
    stA.defense = Math.max(-0.95, Math.min(0.95, 0.992 * stA.defense + kAd * errH));
    stH.varAttack = Math.max(0.025, stH.varAttack * (1 - kHa * lamH));
    stA.varDefense = Math.max(0.025, stA.varDefense * (1 - kAd * lamH));

    // Away goals innovation updates (stA.attack, stH.defense)
    const errA = obsA - lamA;
    const rA = Math.max(0.35, lamA * this.hp.measurementNoiseScale);
    const sA = lamA * lamA * (stA.varAttack + stH.varDefense) + rA;
    const kAa = (stA.varAttack * lamA) / sA;
    const kHd = (stH.varDefense * lamA) / sA;

    stA.attack = Math.max(-0.95, Math.min(0.95, 0.992 * stA.attack + kAa * errA));
    stH.defense = Math.max(-0.95, Math.min(0.95, 0.992 * stH.defense + kHd * errA));
    stA.varAttack = Math.max(0.025, stA.varAttack * (1 - kAa * lamA));
    stH.varDefense = Math.max(0.025, stH.varDefense * (1 - kHd * lamA));

    // Dynamic Home Advantage + steady baseline mu tracking
    this.homeAdv = Math.max(
      0.06,
      Math.min(0.36, 0.996 * this.homeAdv + 0.004 * this.hp.initialHomeAdv + kHomeAdv * (errH - 0.5 * errA))
    );
    this.varHomeAdv = Math.max(
      0.002,
      Math.min(0.03, this.varHomeAdv * (1 - kHomeAdv * lamH) + this.hp.homeAdvProcessNoise)
    );
    this.mu = Math.max(0.08, Math.min(0.38, 0.997 * this.mu + 0.003 * this.hp.initialMu + 0.002 * (errH + errA)));

    stH.lastMatchMs = matchMs;
    stA.lastMatchMs = matchMs;
    stH.lastSeason = m.season;
    stA.lastSeason = m.season;
    stH.matchesPlayed++;
    stA.matchesPlayed++;
  }
}

// ============================================================================
// 2. Time-Decayed Dixon-Coles Rolling MLE (Independent Comparison Model)
// ============================================================================
export class DixonColesRollingModel {
  private attack = new Map<string, number>();
  private defense = new Map<string, number>();
  private mu = 0.22;
  private homeAdv = 0.22;
  private readonly rho = -0.09;
  private readonly xi = 0.0022;

  fit(historyBeforeAsOf: CanonicalMatch[], asOfMs: number): void {
    const finished = historyBeforeAsOf.filter(
      (m) => m.finished && m.homeGoals !== null && m.awayGoals !== null
    );
    if (finished.length < 30) return;
    const recent = finished.slice(-1140);
    const teams = new Set<string>();
    for (const m of recent) {
      teams.add(m.homeTeamId);
      teams.add(m.awayTeamId);
    }

    const atk = new Map<string, number>();
    const def = new Map<string, number>();
    for (const t of teams) {
      atk.set(t, 0);
      def.set(t, 0);
    }
    let mu = 0.2;
    let hAdv = 0.22;
    const prior = 3.8;

    const weights = recent.map((m) => {
      const days = Math.max(0, (asOfMs - Date.parse(m.matchDateIso)) / 86400000);
      return Math.exp(-this.xi * days);
    });

    for (let iter = 0; iter < 12; iter++) {
      for (const t of teams) {
        let obs = prior * Math.exp(mu);
        let den = prior * Math.exp(mu);
        for (let i = 0; i < recent.length; i++) {
          const m = recent[i];
          const w = weights[i];
          if (m.homeTeamId === t) {
            obs += w * m.homeGoals!;
            den += w * Math.exp(mu + hAdv + (def.get(m.awayTeamId) || 0));
          } else if (m.awayTeamId === t) {
            obs += w * m.awayGoals!;
            den += w * Math.exp(mu + (def.get(m.homeTeamId) || 0));
          }
        }
        atk.set(
          t,
          Math.max(-0.75, Math.min(0.75, Math.log(Math.max(0.1, obs / Math.max(1e-6, den)))))
        );
      }
      const mA = Array.from(atk.values()).reduce((s, v) => s + v, 0) / Math.max(1, atk.size);
      for (const [t, v] of atk.entries()) atk.set(t, v - mA);

      for (const t of teams) {
        let obs = prior * Math.exp(mu);
        let den = prior * Math.exp(mu);
        for (let i = 0; i < recent.length; i++) {
          const m = recent[i];
          const w = weights[i];
          if (m.homeTeamId === t) {
            obs += w * m.awayGoals!;
            den += w * Math.exp(mu + (atk.get(m.awayTeamId) || 0));
          } else if (m.awayTeamId === t) {
            obs += w * m.homeGoals!;
            den += w * Math.exp(mu + hAdv + (atk.get(m.homeTeamId) || 0));
          }
        }
        def.set(
          t,
          Math.max(-0.75, Math.min(0.75, Math.log(Math.max(0.1, obs / Math.max(1e-6, den)))))
        );
      }
      const mD = Array.from(def.values()).reduce((s, v) => s + v, 0) / Math.max(1, def.size);
      for (const [t, v] of def.entries()) def.set(t, v - mD);

      let hO = 0,
        hP = 0,
        aO = 0,
        aP = 0;
      for (let i = 0; i < recent.length; i++) {
        const m = recent[i];
        const w = weights[i];
        hO += w * m.homeGoals!;
        hP += w * Math.exp((atk.get(m.homeTeamId) || 0) + (def.get(m.awayTeamId) || 0));
        aO += w * m.awayGoals!;
        aP += w * Math.exp((atk.get(m.awayTeamId) || 0) + (def.get(m.homeTeamId) || 0));
      }
      const baseA = Math.max(0.7, Math.min(2.0, aO / Math.max(1e-6, aP)));
      mu = Math.log(baseA);
      hAdv = Math.max(0.05, Math.min(0.38, Math.log(Math.max(0.5, hO / Math.max(1e-6, hP) / baseA))));
    }

    this.attack = atk;
    this.defense = def;
    this.mu = mu;
    this.homeAdv = hAdv;
  }

  predict(m: CanonicalMatch): { matrix: number[][]; output: IndividualModelOutput } {
    const knownH = this.attack.has(m.homeTeamId);
    const knownA = this.attack.has(m.awayTeamId);
    const aH = knownH ? this.attack.get(m.homeTeamId)! : -0.16;
    const dH = knownH ? this.defense.get(m.homeTeamId)! : 0.16;
    const aA = knownA ? this.attack.get(m.awayTeamId)! : -0.16;
    const dA = knownA ? this.defense.get(m.awayTeamId)! : 0.16;

    const etaH = this.mu + this.homeAdv + aH + dA;
    const etaA = this.mu + aA + dH;
    const varH = (knownH ? 0.012 : 0.14) + (knownA ? 0.012 : 0.14);
    const varA = varH;

    const matrix = buildDixonColesUncertainMatrix(etaH, etaA, varH, varA, this.rho);
    const ext = extractMatrixOutputs(matrix);
    return {
      matrix,
      output: {
        modelId: 'dixon_coles',
        probs1X2: ext.probs1X2,
        lambdaHome: Number(Math.exp(etaH).toFixed(4)),
        lambdaAway: Number(Math.exp(etaA).toFixed(4)),
        mostLikelyScore: ext.mostLikelyScore,
        exactScoreProb: ext.exactScoreProb,
        uncertainty: Number(((varH + varA) * 0.5).toFixed(5)),
      },
    };
  }
}

// ============================================================================
// 3. Elo-Poisson Independent Model
// ============================================================================
export class EloPoissonModel {
  private ratings = new Map<string, number>();
  private lastSeason = '';
  private readonly k = 22;
  private readonly homeAdv = 65;

  private getRating(id: string): number {
    return this.ratings.get(id) ?? 1445;
  }

  private checkSeason(season: string): void {
    if (this.lastSeason && this.lastSeason !== season) {
      for (const [id, r] of this.ratings.entries()) {
        this.ratings.set(id, 1500 + 0.72 * (r - 1500));
      }
    }
    this.lastSeason = season;
  }

  predict(m: CanonicalMatch): { matrix: number[][]; output: IndividualModelOutput } {
    this.checkSeason(m.season);
    const rH = this.getRating(m.homeTeamId) + this.homeAdv;
    const rA = this.getRating(m.awayTeamId);
    const dr = rH - rA;
    // Map Elo difference to balanced log expected goals around league average (~1.42 goals)
    const etaH = 0.30 + 0.00185 * dr;
    const etaA = 0.30 - 0.00185 * dr;
    const matrix = buildDixonColesUncertainMatrix(etaH, etaA, 0.025, 0.025, -0.085);
    const ext = extractMatrixOutputs(matrix);
    return {
      matrix,
      output: {
        modelId: 'elo_poisson',
        probs1X2: ext.probs1X2,
        lambdaHome: Number(Math.exp(etaH).toFixed(4)),
        lambdaAway: Number(Math.exp(etaA).toFixed(4)),
        mostLikelyScore: ext.mostLikelyScore,
        exactScoreProb: ext.exactScoreProb,
        uncertainty: 0.06,
      },
    };
  }

  update(m: CanonicalMatch): void {
    if (!m.finished || m.homeGoals === null || m.awayGoals === null || !m.result) return;
    this.checkSeason(m.season);
    const rH = this.getRating(m.homeTeamId);
    const rA = this.getRating(m.awayTeamId);
    const dr = rH + this.homeAdv - rA;
    const expH = 1 / (1 + Math.pow(10, -dr / 400));
    const actH = m.result === 'H' ? 1 : m.result === 'D' ? 0.5 : 0;
    const gd = Math.abs(m.homeGoals - m.awayGoals);
    const mult = gd <= 1 ? 1 : gd === 2 ? 1.5 : 1.75 + (gd - 3) / 8;
    const delta = this.k * mult * (actH - expH);
    this.ratings.set(m.homeTeamId, rH + delta);
    this.ratings.set(m.awayTeamId, rA - delta);
  }
}

// ============================================================================
// 4. Bivariate Poisson Shared-Tempo Model (Independent Comparison Candidate)
// ============================================================================
export function predictBivariateFromLambdas(
  lambdaHome: number,
  lambdaAway: number,
  lambdaShared = 0.14
): { matrix: number[][]; output: IndividualModelOutput } {
  const matrix = buildBivariatePoissonMatrix(lambdaHome, lambdaAway, lambdaShared);
  const ext = extractMatrixOutputs(matrix);
  return {
    matrix,
    output: {
      modelId: 'bivariate_poisson',
      probs1X2: ext.probs1X2,
      lambdaHome: Number(lambdaHome.toFixed(4)),
      lambdaAway: Number(lambdaAway.toFixed(4)),
      mostLikelyScore: ext.mostLikelyScore,
      exactScoreProb: ext.exactScoreProb,
      uncertainty: 0.08,
    },
  };
}

// ============================================================================
// Ensemble Matrix Combiner & Model Agreement Metric
// ============================================================================
export function blendScorelineMatrices(
  weightedMatrices: Array<{ matrix: number[][]; weight: number }>
): number[][] {
  const sumW = weightedMatrices.reduce((s, item) => s + Math.max(0, item.weight), 0);
  if (sumW <= 0) return weightedMatrices[0].matrix;

  const out: number[][] = Array.from({ length: MAX_GOALS + 1 }, () =>
    new Array(MAX_GOALS + 1).fill(0)
  );
  for (const item of weightedMatrices) {
    if (item.weight <= 0) continue;
    const w = item.weight / sumW;
    for (let i = 0; i <= MAX_GOALS; i++) {
      for (let j = 0; j <= MAX_GOALS; j++) {
        out[i][j] += w * item.matrix[i][j];
      }
    }
  }
  return normalizeMatrix(out);
}

/**
 * Computes inter-model agreement [0..1] across component 1X2 distributions using
 * mean total variation agreement (1 - 0.5 * L1 distance from centroid).
 */
export function computeModelAgreement(components: IndividualModelOutput[]): number {
  if (components.length <= 1) return 1;
  const meanP = {
    h: components.reduce((s, c) => s + c.probs1X2.h, 0) / components.length,
    d: components.reduce((s, c) => s + c.probs1X2.d, 0) / components.length,
    a: components.reduce((s, c) => s + c.probs1X2.a, 0) / components.length,
  };
  let avgTv = 0;
  for (const c of components) {
    const tv =
      0.5 *
      (Math.abs(c.probs1X2.h - meanP.h) +
        Math.abs(c.probs1X2.d - meanP.d) +
        Math.abs(c.probs1X2.a - meanP.a));
    avgTv += tv;
  }
  avgTv /= components.length;
  // Also check top outcome consensus
  const topOutcomes = components.map((c) =>
    c.probs1X2.h >= c.probs1X2.d && c.probs1X2.h >= c.probs1X2.a
      ? 'H'
      : c.probs1X2.d >= c.probs1X2.a
      ? 'D'
      : 'A'
  );
  const consensus =
    topOutcomes.filter((o) => o === topOutcomes[0]).length / topOutcomes.length;
  const agreement = Math.max(0, Math.min(1, 0.65 * (1 - avgTv * 3.5) + 0.35 * consensus));
  return Number(agreement.toFixed(4));
}

export function buildMathPredictionOutput(params: {
  match: CanonicalMatch;
  modelId: string;
  matrix: number[][];
  lambdaHome: number;
  lambdaAway: number;
  predictiveUncertainty: number;
  componentModels: IndividualModelOutput[];
}): MathPredictionOutput {
  const normalized = normalizeMatrix(params.matrix.map((row) => [...row]));
  const ext = extractMatrixOutputs(normalized);
  const modelAgreement = computeModelAgreement(params.componentModels);

  return {
    matchKey: params.match.matchKey,
    asOfIso: params.match.asOfIso,
    modelId: params.modelId,
    lambdaHome: Number(params.lambdaHome.toFixed(4)),
    lambdaAway: Number(params.lambdaAway.toFixed(4)),
    scorelineMatrix: normalized,
    mostLikelyScore: ext.mostLikelyScore,
    exactScoreProb: ext.exactScoreProb,
    rawProbs1X2: ext.probs1X2,
    rawMostLikelyOutcome: ext.mostLikelyOutcome,
    topScorelines: ext.topScorelines,
    predictiveUncertainty: Number(params.predictiveUncertainty.toFixed(5)),
    componentModels: params.componentModels,
    modelAgreement,
  };
}
