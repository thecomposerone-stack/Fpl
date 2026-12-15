// Match Oracle — Phase 1 Independent Baselines (Fresh, minimal, zero leakage)
// 1. HomeBaseRate: rolling historical H/D/A rates
// 2. EloBaseline: Elo with home advantage, inter-season regression, and goal-diff scaling
// 3. SimpleDixonColes: fresh lightweight Dixon-Coles with exponential time decay (NOT copied from FPL EDGE)
// 4. DeviggedClosingOdds: post-match reference benchmark ONLY (never used as a feature)
import {
  devigClosingOdds,
  normalizeProbs,
  type EvalMatch,
  type Probs1X2,
} from './core.ts';

export interface BaselinePrediction {
  probs: Probs1X2;
  expectedGoalDiff: number;
}

// ============================================================================
// 1. Home Constant / Rolling Historical H/D/A Base Rate
// ============================================================================
export class HomeBaseRateModel {
  private h = 0;
  private d = 0;
  private a = 0;
  private gdSum = 0;

  update(m: EvalMatch): void {
    if (m.result === 'H') this.h++;
    else if (m.result === 'D') this.d++;
    else this.a++;
    this.gdSum += m.homeGoals - m.awayGoals;
  }

  predict(): BaselinePrediction {
    const tot = this.h + this.d + this.a;
    if (tot < 20) {
      return { probs: { h: 0.45, d: 0.27, a: 0.28 }, expectedGoalDiff: 0.3 };
    }
    return {
      probs: normalizeProbs({ h: this.h / tot, d: this.d / tot, a: this.a / tot }),
      expectedGoalDiff: this.gdSum / tot,
    };
  }
}

// ============================================================================
// 2. Elo Baseline (Home Advantage + Inter-Season Mean Reversion + Goal-Diff K)
// ============================================================================
export class EloBaselineModel {
  private ratings = new Map<string, number>();
  private lastSeason = '';
  private readonly k = 22;
  private readonly homeAdv = 65;

  private getRating(id: string): number {
    return this.ratings.get(id) ?? 1450; // promoted/new team initial prior
  }

  startNewSeason(season: string): void {
    if (this.lastSeason && this.lastSeason !== season) {
      // Regress ratings 30% toward 1500 between seasons
      for (const [id, r] of this.ratings.entries()) {
        this.ratings.set(id, 1500 + 0.7 * (r - 1500));
      }
    }
    this.lastSeason = season;
  }

  predict(m: EvalMatch): BaselinePrediction {
    this.startNewSeason(m.season);
    const rH = this.getRating(m.homeTeamId) + this.homeAdv;
    const rA = this.getRating(m.awayTeamId);
    const dr = rH - rA;
    const winExp = 1 / (1 + Math.pow(10, -dr / 400));
    // Logistic draw probability calibrated near 0.27 at equal strength, declining with mismatch
    const pD = Math.max(0.12, Math.min(0.32, 0.285 * Math.exp(-((dr / 360) ** 2))));
    const pH = Math.max(0.02, winExp - 0.5 * pD);
    const pA = Math.max(0.02, 1 - pH - pD);
    return {
      probs: normalizeProbs({ h: pH, d: pD, a: pA }),
      expectedGoalDiff: dr / 230,
    };
  }

  update(m: EvalMatch): void {
    this.startNewSeason(m.season);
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
// 3. Fresh Simple Time-Decayed Dixon-Coles (Standalone Phase 1 Baseline)
// ============================================================================
function fact(n: number): number {
  let f = 1;
  for (let i = 2; i <= n; i++) f *= i;
  return f;
}

function pois(k: number, lam: number): number {
  return (Math.exp(-lam) * Math.pow(lam, k)) / fact(k);
}

export class SimpleDixonColesModel {
  private attack = new Map<string, number>();
  private defense = new Map<string, number>();
  private mu = 0.25;
  private homeAdv = 0.22;
  private readonly rho = -0.08;
  private readonly xi = 0.0022; // exponential time decay per day

  fit(history: EvalMatch[], asOfMs: number): void {
    if (history.length < 30) return;
    const recent = history.slice(-1140); // last ~3 seasons rolling window for fast stable MLE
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
    const prior = 3.5;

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
            obs += w * m.homeGoals;
            den += w * Math.exp(mu + hAdv + (def.get(m.awayTeamId) || 0));
          } else if (m.awayTeamId === t) {
            obs += w * m.awayGoals;
            den += w * Math.exp(mu + (def.get(m.homeTeamId) || 0));
          }
        }
        atk.set(t, Math.max(-0.7, Math.min(0.7, Math.log(Math.max(0.1, obs / Math.max(1e-6, den))))));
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
            obs += w * m.awayGoals;
            den += w * Math.exp(mu + (atk.get(m.awayTeamId) || 0));
          } else if (m.awayTeamId === t) {
            obs += w * m.homeGoals;
            den += w * Math.exp(mu + hAdv + (atk.get(m.homeTeamId) || 0));
          }
        }
        def.set(t, Math.max(-0.7, Math.min(0.7, Math.log(Math.max(0.1, obs / Math.max(1e-6, den))))));
      }
      const mD = Array.from(def.values()).reduce((s, v) => s + v, 0) / Math.max(1, def.size);
      for (const [t, v] of def.entries()) def.set(t, v - mD);

      let hO = 0, hP = 0, aO = 0, aP = 0;
      for (let i = 0; i < recent.length; i++) {
        const m = recent[i];
        const w = weights[i];
        hO += w * m.homeGoals;
        hP += w * Math.exp((atk.get(m.homeTeamId) || 0) + (def.get(m.awayTeamId) || 0));
        aO += w * m.awayGoals;
        aP += w * Math.exp((atk.get(m.awayTeamId) || 0) + (def.get(m.homeTeamId) || 0));
      }
      const baseA = Math.max(0.7, Math.min(2.0, aO / Math.max(1e-6, aP)));
      mu = Math.log(baseA);
      hAdv = Math.max(0.05, Math.min(0.4, Math.log(Math.max(0.5, (hO / Math.max(1e-6, hP)) / baseA))));
    }
    this.attack = atk;
    this.defense = def;
    this.mu = mu;
    this.homeAdv = hAdv;
  }

  predict(m: EvalMatch): BaselinePrediction {
    const aH = this.attack.get(m.homeTeamId) ?? -0.15; // slight promoted-team caution
    const dH = this.defense.get(m.homeTeamId) ?? 0.15;
    const aA = this.attack.get(m.awayTeamId) ?? -0.15;
    const dA = this.defense.get(m.awayTeamId) ?? 0.15;
    const lamH = Math.max(0.25, Math.min(4.2, Math.exp(this.mu + this.homeAdv + aH + dA)));
    const lamA = Math.max(0.25, Math.min(4.2, Math.exp(this.mu + aA + dH)));

    let pH = 0, pD = 0, pA = 0;
    for (let gH = 0; gH <= 7; gH++) {
      const ph = pois(gH, lamH);
      for (let gA = 0; gA <= 7; gA++) {
        const pa = pois(gA, lamA);
        let tau = 1;
        if (gH === 0 && gA === 0) tau = Math.max(0.05, 1 - lamH * lamA * this.rho);
        else if (gH === 0 && gA === 1) tau = Math.max(0.05, 1 + lamH * this.rho);
        else if (gH === 1 && gA === 0) tau = Math.max(0.05, 1 + lamA * this.rho);
        else if (gH === 1 && gA === 1) tau = Math.max(0.05, 1 - this.rho);
        const p = ph * pa * tau;
        if (gH > gA) pH += p;
        else if (gH === gA) pD += p;
        else pA += p;
      }
    }
    return {
      probs: normalizeProbs({ h: pH, d: pD, a: pA }),
      expectedGoalDiff: lamH - lamA,
    };
  }
}

// ============================================================================
// 4. De-vigged Closing Market Odds (POST-MATCH REFERENCE BENCHMARK ONLY)
// ============================================================================
export function predictClosingOddsBenchmark(m: EvalMatch): BaselinePrediction | null {
  const p = devigClosingOdds(m.closingOddsH, m.closingOddsD, m.closingOddsA);
  if (!p) return null;
  return {
    probs: p,
    expectedGoalDiff: (p.h - p.a) * 2.2,
  };
}
