// FPL EDGE — Monte Carlo & Dixon-Coles Prediction Engine
import type {
  BonusDistribution,
  ComponentContributions,
  DixonColesTeamRating,
  FixtureItem,
  FixtureMatchForecast,
  FixtureStrengthEstimate,
  LearnedEnsembleWeights,
  MinutesDistribution,
  MonteCarloSummary,
  Player,
  PlayerPrediction,
  PositionCode,
  TacticalMatchupAdjustment,
  TeamInfo,
} from '../src/types/fpl.ts';
import {
  applyIsotonicCalibrator,
  buildLeakFreeTeamTacticalMap,
  buildOptaByPlayerGw,
  computePlayerTacticalMatchup,
  type IsotonicCalibrator,
  type PlayerMatchOptaRow,
  type TeamTacticalSummary,
} from './tacticalEngine.ts';
import { buildMarketGoals, type MarketQuote } from './marketOdds.ts';

export interface HistoricalMatchRecord {
  gw: number;
  homeTeamId: number;
  awayTeamId: number;
  homeGoals: number;
  awayGoals: number;
  homeXg?: number | null;
  awayXg?: number | null;
}

export interface PlayerGwSnapshotFeature {
  gw: number;
  minutes: number;
  starts: number;
  goalsScored: number;
  assists: number;
  cleanSheets: number;
  goalsConceded: number;
  saves: number;
  bonus: number;
  bps: number;
  yellowCards: number;
  redCards: number;
  xg: number;
  xa: number;
  xgc: number;
  totalPoints: number;
  defCon: number | null;
  shots: number | null;
  shotsOnTarget: number | null;
  xgot: number | null;
  touchesInBox: number | null;
  chancesCreated: number | null;
  finalThirdPasses: number | null;
  dribbles: number | null;
  aerialWon: number | null;
  goalsPrevented: number | null;
}

export interface ProbabilityCalibrators {
  p2?: IsotonicCalibrator | null;
  p5?: IsotonicCalibrator | null;
  p10?: IsotonicCalibrator | null;
}

export interface CumulativeSeasonPrior {
  minutes: number;
  starts: number;
  xg: number;
  xa: number;
  saves: number;
  bps: number;
  yellowCards: number;
  redCards: number;
}

/**
 * Extracts strictly pre-GW (< maxGwExclusive) per-GW player features directly from
 * Core Insights `player_gameweek_stats.csv` rows (which ALREADY store per-GW values, NOT cumulative!).
 * Also fuses strictly < maxGwExclusive granular Opta metrics from `playermatchstats.csv`.
 */
export function buildPerGwHistoryFeatures(params: {
  playerId: number;
  statRows: Array<Record<string, string>>;
  maxGwExclusive: number;
  optaByPlayerGw?: Map<string, PlayerMatchOptaRow>;
  defConByPlayerGw?: Map<string, number>;
}): {
  history: PlayerGwSnapshotFeature[];
  cumulative: CumulativeSeasonPrior;
  maxHistoryGwUsed: number;
} {
  const { playerId, statRows, maxGwExclusive, optaByPlayerGw, defConByPlayerGw } = params;
  const sorted = [...statRows]
    .filter((r) => Number(r.gw || 0) > 0 && Number(r.gw || 0) < maxGwExclusive)
    .sort((a, b) => Number(a.gw || 0) - Number(b.gw || 0));

  const history: PlayerGwSnapshotFeature[] = [];
  const cumulative: CumulativeSeasonPrior = {
    minutes: 0,
    starts: 0,
    xg: 0,
    xa: 0,
    saves: 0,
    bps: 0,
    yellowCards: 0,
    redCards: 0,
  };
  let maxHistoryGwUsed = 0;

  for (const cur of sorted) {
    const gw = Math.round(Number(cur.gw || 0));
    if (gw <= 0 || gw >= maxGwExclusive) continue;
    if (gw > maxHistoryGwUsed) maxHistoryGwUsed = gw;

    const min = Math.max(0, Number(cur.minutes || 0));
    const starts = Math.max(0, Number(cur.starts || 0));
    const goalsScored = Math.max(0, Number(cur.goals_scored || 0));
    const assists = Math.max(0, Number(cur.assists || 0));
    const cleanSheets = Math.max(0, Number(cur.clean_sheets || 0));
    const goalsConceded = Math.max(0, Number(cur.goals_conceded || 0));
    const saves = Math.max(0, Number(cur.saves || 0));
    const bonus = Math.max(0, Number(cur.bonus || 0));
    const bps = Math.max(0, Number(cur.bps || 0));
    const yellowCards = Math.max(0, Number(cur.yellow_cards || 0));
    const redCards = Math.max(0, Number(cur.red_cards || 0));
    const xg = Math.max(0, Number(cur.expected_goals || 0));
    const xa = Math.max(0, Number(cur.expected_assists || 0));
    const xgc = Math.max(0, Number(cur.expected_goals_conceded || 0));
    const pts =
      cur.event_points !== '' && cur.event_points !== undefined
        ? Number(cur.event_points)
        : Number(cur.total_points || 0);

    const opta = optaByPlayerGw?.get(`${playerId}_${gw}`);
    const rowDefCon =
      cur.defensive_contribution !== '' && cur.defensive_contribution !== undefined
        ? Number(cur.defensive_contribution)
        : null;
    const defCon = opta?.defCon ?? rowDefCon ?? defConByPlayerGw?.get(`${playerId}_${gw}`) ?? null;

    cumulative.minutes += min;
    cumulative.starts += starts;
    cumulative.xg += xg;
    cumulative.xa += xa;
    cumulative.saves += saves;
    cumulative.bps += bps;
    cumulative.yellowCards += yellowCards;
    cumulative.redCards += redCards;

    history.push({
      gw,
      minutes: min,
      starts,
      goalsScored,
      assists,
      cleanSheets,
      goalsConceded,
      saves,
      bonus,
      bps,
      yellowCards,
      redCards,
      xg,
      xa,
      xgc,
      totalPoints: pts,
      defCon,
      shots: opta ? opta.shots : null,
      shotsOnTarget: opta ? opta.shotsOnTarget : null,
      xgot: opta ? opta.xgot : null,
      touchesInBox: opta ? opta.touchesInBox : null,
      chancesCreated: opta ? opta.chancesCreated : null,
      finalThirdPasses: opta ? opta.finalThirdPasses : null,
      dribbles: opta ? opta.successfulDribbles : null,
      aerialWon: opta ? opta.aerialWon : null,
      goalsPrevented: opta ? opta.goalsPrevented : null,
    });
  }

  return { history, cumulative, maxHistoryGwUsed };
}

export interface DixonColesFit {
  /** أهداف السوق للجولة القادمة، مفتاحها `${teamH}:${teamA}` */
  market?: Map<string, { home: number; away: number; over25: number | null }>;
  mu: number;
  homeAdv: number;
  rho: number;
  leagueAvgGoalsPerTeam: number;
  attack: Map<number, number>;
  defense: Map<number, number>;
  matchesUsedByTeam: Map<number, number>;
}

const GOAL_POINTS: Record<PositionCode, number> = {
  GKP: 6,
  DEF: 6,
  MID: 5,
  FWD: 4,
};

const CS_POINTS: Record<PositionCode, number> = {
  GKP: 4,
  DEF: 4,
  MID: 1,
  FWD: 0,
};

const POS_NPXG_PRIOR: Record<PositionCode, number> = {
  GKP: 0.001,
  DEF: 0.052,
  MID: 0.185,
  FWD: 0.355,
};

const POS_XA_PRIOR: Record<PositionCode, number> = {
  GKP: 0.002,
  DEF: 0.068,
  MID: 0.16,
  FWD: 0.115,
};

const POS_DEFCON_PRIOR_90: Record<PositionCode, number> = {
  GKP: 0.6,
  DEF: 6.4,
  MID: 5.5,
  FWD: 2.9,
};

const POS_BASE_BPS_90: Record<PositionCode, number> = {
  GKP: 10.5,
  DEF: 11.2,
  MID: 11.8,
  FWD: 8.6,
};

/**
 * Tunable constants of the existing indicators. Values are checked by
 * scripts/accuracy-backtest.ts; change them only together with a new run.
 */
/** [معامل حصة اللعب، معامل النقاط] لكل مركز. */
const POS_CALIBRATION: Record<PositionCode, [number, number]> = {
  GKP: [0.0035, 1.0188],
  DEF: [-0.2999, 0.9756],
  MID: [-0.2908, 1.1072],
  FWD: [0.2275, 0.9848],
};

export const TUNING = {
  marketWeight: 0.85, // وزن أهداف السوق مقابل نموذج الفريق (أثبته اختبار 991 مباراة و13,148 سجل لاعب)
  // playing time
  recencyDecay: 0.7,
  seasonRateWeight: 1.15,
  nailedBoost: 0.1,
  benchedStartMult: 0.62,
  benchedAppMult: 0.78,
  cameoMult: 1.0,
  earlyOffMult: 0.8,
  zeroDecay: 0.7,
  startCap: 0.968,
  nailedCap: 0.94,
  startPriorRate: 0.68,
  smallSample: 1.0,
  // team goals
  matchDecay: 0.01,
  teamPriorWeight: 4.6,
  xgBlend: 0.9,
  // points components
  assistScale: 1.3,
  defConScale: 1.12,
  defBonusCutShift: 4,
  attBonusCutShift: 1,
  // future gameweeks: null = derived from the ensemble weights
  futureSlope: null as number | null,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function factorial(n: number): number {
  let f = 1;
  for (let i = 2; i <= n; i++) f *= i;
  return f;
}

function poissonPmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return (Math.exp(-lambda) * Math.pow(lambda, k)) / factorial(k);
}

/**
 * Fits a regularized, recency-weighted Dixon-Coles Poisson model on finished season matches.
 * Uses FPL team strength ratings as weak Bayesian priors when a club has <10 completed matches.
 */
export function fitDixonColesModel(
  teams: TeamInfo[],
  finishedMatches: HistoricalMatchRecord[],
  referenceGw: number
): DixonColesFit {
  const attack = new Map<number, number>();
  const defense = new Map<number, number>();
  const matchesUsedByTeam = new Map<number, number>();

  for (const t of teams) {
    // Weak Bayesian prior from FPL team strength ratings centered around 1150
    const atkPrior = clamp(((t.strengthAttackHome + t.strengthAttackAway) / 2 - 1150) / 700, -0.35, 0.35);
    const defPrior = clamp((1150 - (t.strengthDefenceHome + t.strengthDefenceAway) / 2) / 700, -0.35, 0.35);
    attack.set(t.id, atkPrior);
    defense.set(t.id, defPrior);
    matchesUsedByTeam.set(t.id, 0);
  }

  if (finishedMatches.length === 0) {
    return {
      mu: Math.log(1.32),
      homeAdv: 0.2,
      rho: -0.07,
      leagueAvgGoalsPerTeam: 1.42,
      attack,
      defense,
      matchesUsedByTeam,
    };
  }

  let totalGoals = 0;
  let totalWeight = 0;
  let homeGoalsW = 0;
  let awayGoalsW = 0;

  const weighted = finishedMatches.map((m) => {
    const age = Math.max(0, referenceGw - m.gw);
    const w = Math.exp(-TUNING.matchDecay * age);
    // Blend 72% actual goals + 28% match xG (when available) to dampen early-season finish variance
    const effHome =
      m.homeXg !== null && m.homeXg !== undefined && Number.isFinite(m.homeXg)
        ? m.homeGoals * (1 - TUNING.xgBlend) + clamp(m.homeXg, 0, 5.5) * TUNING.xgBlend
        : m.homeGoals;
    const effAway =
      m.awayXg !== null && m.awayXg !== undefined && Number.isFinite(m.awayXg)
        ? m.awayGoals * (1 - TUNING.xgBlend) + clamp(m.awayXg, 0, 5.5) * TUNING.xgBlend
        : m.awayGoals;
    totalGoals += (effHome + effAway) * w;
    homeGoalsW += effHome * w;
    awayGoalsW += effAway * w;
    totalWeight += w;
    matchesUsedByTeam.set(m.homeTeamId, (matchesUsedByTeam.get(m.homeTeamId) || 0) + 1);
    matchesUsedByTeam.set(m.awayTeamId, (matchesUsedByTeam.get(m.awayTeamId) || 0) + 1);
    return { ...m, effHome, effAway, w };
  });

  const avgTeamGoals = clamp(totalGoals / Math.max(1e-6, 2 * totalWeight), 1.05, 1.75);
  let mu = Math.log(Math.max(0.8, awayGoalsW / Math.max(1e-6, totalWeight)));
  let homeAdv = clamp(
    Math.log(Math.max(0.5, homeGoalsW / Math.max(1e-6, awayGoalsW))),
    0.05,
    0.34
  );

  // Regularized Multiplicative Poisson / Log-Linear Iterative Fitting
  const priorWeight = TUNING.teamPriorWeight; // Shrinkage strength toward prior (prevents 1-match spikes pushing lambda > 3.2)
  const priorAtk = new Map(attack);
  const priorDef = new Map(defense);

  for (let iter = 0; iter < 18; iter++) {
    // Update attack_i
    for (const t of teams) {
      let obsGoals = priorWeight * Math.exp((priorAtk.get(t.id) || 0) + mu);
      let expDenom = priorWeight * Math.exp(mu);

      for (const m of weighted) {
        if (m.homeTeamId === t.id) {
          const defAway = defense.get(m.awayTeamId) || 0;
          obsGoals += m.w * m.effHome;
          expDenom += m.w * Math.exp(mu + homeAdv + defAway);
        } else if (m.awayTeamId === t.id) {
          const defHome = defense.get(m.homeTeamId) || 0;
          obsGoals += m.w * m.effAway;
          expDenom += m.w * Math.exp(mu + defHome);
        }
      }
      const nextAtk = clamp(Math.log(Math.max(0.25, obsGoals / Math.max(1e-6, expDenom))), -0.58, 0.58);
      attack.set(t.id, nextAtk);
    }

    // Center attack parameters (zero-sum identifiability)
    const meanAtk =
      Array.from(attack.values()).reduce((s, v) => s + v, 0) / Math.max(1, attack.size);
    for (const [id, v] of attack.entries()) {
      attack.set(id, v - meanAtk);
    }

    // Update defense_i (positive = concedes MORE goals, negative = tighter defense)
    for (const t of teams) {
      let obsConceded = priorWeight * Math.exp((priorDef.get(t.id) || 0) + mu);
      let expDenom = priorWeight * Math.exp(mu);

      for (const m of weighted) {
        if (m.homeTeamId === t.id) {
          const atkAway = attack.get(m.awayTeamId) || 0;
          obsConceded += m.w * m.effAway;
          expDenom += m.w * Math.exp(mu + atkAway);
        } else if (m.awayTeamId === t.id) {
          const atkHome = attack.get(m.homeTeamId) || 0;
          obsConceded += m.w * m.effHome;
          expDenom += m.w * Math.exp(mu + homeAdv + atkHome);
        }
      }
      const nextDef = clamp(
        Math.log(Math.max(0.25, obsConceded / Math.max(1e-6, expDenom))),
        -0.58,
        0.58
      );
      defense.set(t.id, nextDef);
    }

    const meanDef =
      Array.from(defense.values()).reduce((s, v) => s + v, 0) / Math.max(1, defense.size);
    for (const [id, v] of defense.entries()) {
      defense.set(id, v - meanDef);
    }

    // Refine mu and homeAdv
    let hObs = 0;
    let hPred = 0;
    let aObs = 0;
    let aPred = 0;
    for (const m of weighted) {
      const atkH = attack.get(m.homeTeamId) || 0;
      const defA = defense.get(m.awayTeamId) || 0;
      const atkA = attack.get(m.awayTeamId) || 0;
      const defH = defense.get(m.homeTeamId) || 0;
      hObs += m.w * m.effHome;
      hPred += m.w * Math.exp(atkH + defA);
      aObs += m.w * m.effAway;
      aPred += m.w * Math.exp(atkA + defH);
    }
    const baseAwayRate = clamp(aObs / Math.max(1e-6, aPred), 0.7, 1.9);
    mu = Math.log(baseAwayRate);
    homeAdv = clamp(
      Math.log(Math.max(0.5, (hObs / Math.max(1e-6, hPred)) / baseAwayRate)),
      0.06,
      0.32
    );
  }

  // Fit Dixon-Coles low-score dependence parameter rho via grid search maximizing log-likelihood
  let bestRho = -0.07;
  let bestLl = -Infinity;
  for (let rho = -0.16; rho <= 0.04; rho += 0.02) {
    let ll = 0;
    for (const m of weighted) {
      const lamH = Math.exp(
        mu + homeAdv + (attack.get(m.homeTeamId) || 0) + (defense.get(m.awayTeamId) || 0)
      );
      const lamA = Math.exp(
        mu + (attack.get(m.awayTeamId) || 0) + (defense.get(m.homeTeamId) || 0)
      );
      let tau = 1;
      if (m.homeGoals === 0 && m.awayGoals === 0) tau = 1 - lamH * lamA * rho;
      else if (m.homeGoals === 0 && m.awayGoals === 1) tau = 1 + lamH * rho;
      else if (m.homeGoals === 1 && m.awayGoals === 0) tau = 1 + lamA * rho;
      else if (m.homeGoals === 1 && m.awayGoals === 1) tau = 1 - rho;
      if (tau <= 0.05) {
        ll = -Infinity;
        break;
      }
      ll += m.w * Math.log(tau);
    }
    if (ll > bestLl) {
      bestLl = ll;
      bestRho = Number(rho.toFixed(2));
    }
  }

  return {
    mu,
    homeAdv,
    rho: bestRho,
    leagueAvgGoalsPerTeam: avgTeamGoals,
    attack,
    defense,
    matchesUsedByTeam,
  };
}

export function buildDixonColesRatingsList(
  teams: TeamInfo[],
  fit: DixonColesFit
): DixonColesTeamRating[] {
  return teams
    .map((t) => {
      const atk = fit.attack.get(t.id) || 0;
      const def = fit.defense.get(t.id) || 0;
      const homeXgEst = round2(Math.exp(fit.mu + fit.homeAdv + atk));
      const awayXgEst = round2(Math.exp(fit.mu + atk));
      const homeXgcEst = round2(Math.exp(fit.mu + def));
      const awayXgcEst = round2(Math.exp(fit.mu + fit.homeAdv + def));
      return {
        teamId: t.id,
        shortName: t.shortName,
        attack: round3(atk),
        defense: round3(def),
        homeXgEst,
        awayXgEst,
        homeXgcEst,
        awayXgcEst,
        matchesUsed: fit.matchesUsedByTeam.get(t.id) || 0,
      };
    })
    .sort((a, b) => (b.attack - b.defense) - (a.attack - a.defense));
}

function buildDixonColesJointTable(
  lambdaTeam: number,
  lambdaOpp: number,
  rho: number
): {
  cdf: Float64Array; // 7x7 = 49 cells
  teamCsProb: number;
  over25Prob: number;
} {
  const MAX_G = 6;
  const probs = new Float64Array(49);
  let sum = 0;
  let teamCsProb = 0;
  let under25 = 0;

  for (let gt = 0; gt <= MAX_G; gt++) {
    const pt = poissonPmf(gt, lambdaTeam);
    for (let go = 0; go <= MAX_G; go++) {
      const po = poissonPmf(go, lambdaOpp);
      let tau = 1;
      if (gt === 0 && go === 0) tau = Math.max(0.05, 1 - lambdaTeam * lambdaOpp * rho);
      else if (gt === 0 && go === 1) tau = Math.max(0.05, 1 + lambdaTeam * rho);
      else if (gt === 1 && go === 0) tau = Math.max(0.05, 1 + lambdaOpp * rho);
      else if (gt === 1 && go === 1) tau = Math.max(0.05, 1 - rho);
      const cell = pt * po * tau;
      probs[gt * 7 + go] = cell;
      sum += cell;
      if (go === 0) teamCsProb += cell;
      if (gt + go <= 2) under25 += cell;
    }
  }

  const cdf = new Float64Array(49);
  let acc = 0;
  for (let i = 0; i < 49; i++) {
    acc += probs[i] / Math.max(1e-9, sum);
    cdf[i] = acc;
  }
  cdf[48] = 1.0;

  return {
    cdf,
    teamCsProb: clamp(teamCsProb / Math.max(1e-9, sum), 0.04, 0.72),
    over25Prob: clamp(1 - under25 / Math.max(1e-9, sum), 0.15, 0.88),
  };
}

export function estimateFixtureStrength(
  fit: DixonColesFit,
  teamId: number,
  opponentId: number,
  opponentShort: string,
  gw: number,
  isHome: boolean,
  postponedOrCancelled = false
): FixtureStrengthEstimate {
  const atkT = fit.attack.get(teamId) || 0;
  const defT = fit.defense.get(teamId) || 0;
  const atkO = fit.attack.get(opponentId) || 0;
  const defO = fit.defense.get(opponentId) || 0;

  let lambdaTeam = clamp(
    Math.exp(fit.mu + (isHome ? fit.homeAdv : 0) + atkT + defO),
    0.35,
    3.6
  );
  let lambdaOpp = clamp(
    Math.exp(fit.mu + (isHome ? 0 : fit.homeAdv) + atkO + defT),
    0.35,
    3.6
  );

  const mk = fit.market?.get(isHome ? `${teamId}:${opponentId}` : `${opponentId}:${teamId}`);
  if (mk) {
    const w = TUNING.marketWeight;
    lambdaTeam = clamp(lambdaTeam ** (1 - w) * (isHome ? mk.home : mk.away) ** w, 0.35, 3.6);
    lambdaOpp = clamp(lambdaOpp ** (1 - w) * (isHome ? mk.away : mk.home) ** w, 0.35, 3.6);
  }

  const joint = buildDixonColesJointTable(lambdaTeam, lambdaOpp, fit.rho);

  return {
    gw,
    opponentId,
    opponentShort,
    isHome,
    lambdaTeam: round2(lambdaTeam),
    lambdaOpp: round2(lambdaOpp),
    teamCsProb: round3(joint.teamCsProb),
    over25Prob: round3(joint.over25Prob),
    homeAdv: round2(isHome ? Math.exp(fit.homeAdv) : 1 / Math.exp(fit.homeAdv)),
    postponedOrCancelled,
  };
}

/**
 * Priority #1: Calibrated Playing-Time & Starting Probability Engine
 */
export function predictPlayingTime(
  player: {
    pos: PositionCode;
    minutes: number;
    starts: number;
    chanceOfPlaying: number | null;
    status: string;
  },
  history: PlayerGwSnapshotFeature[],
  fixtureCount: number,
  fixtureIndexInGw: number,
  recoveryDaysGap: number | null
): MinutesDistribution {
  const availProb =
    player.status === 'i' || player.status === 's' || player.status === 'u'
      ? 0
      : player.chanceOfPlaying !== null
      ? clamp(player.chanceOfPlaying / 100, 0, 1)
      : player.status === 'a'
      ? 1
      : 0.55;

  if (availProb <= 0.01 || fixtureCount === 0) {
    return {
      pNoPlay: 1,
      pSub: 0,
      pStart: 0,
      p60Plus: 0,
      pEarlySub: 0,
      pLateSub: 0,
      expectedMinutes: 0,
      buckets: { m0: 1, m1_29: 0, m30_59: 0, m60_79: 0, m80_90: 0 },
    };
  }

  // Evaluate over last 8 GWs + conditional active window since first appearance
  const recent8 = history.slice(-8);
  let wStartSum = 0;
  let wAppSum = 0;
  let wTotal = 0;
  let w60GivenStartNum = 0;
  let w60GivenStartDen = 0;
  let wMinWhenStartNum = 0;
  let wMinWhenStartDen = 0;
  let wSubMinNum = 0;
  let wSubCount = 0;

  for (let i = 0; i < recent8.length; i++) {
    const r = recent8[i];
    const age = recent8.length - 1 - i;
    const w = Math.exp(-TUNING.recencyDecay * age); // Emphasize last 3–5 GWs strongly while preserving 8-GW memory
    const started = r.starts > 0 || r.minutes >= 55;
    const played = r.minutes > 0;
    wStartSum += w * (started ? 1 : 0);
    wAppSum += w * (played ? 1 : 0);
    wTotal += w;

    if (started) {
      w60GivenStartNum += w * (r.minutes >= 60 ? 1 : 0);
      w60GivenStartDen += w;
      wMinWhenStartNum += w * clamp(r.minutes, 46, 90);
      wMinWhenStartDen += w;
    } else if (played) {
      wSubMinNum += w * clamp(r.minutes, 1, 44);
      wSubCount += w;
    }
  }

  // Season active rate (from first GW with minutes so newly transferred/returning players aren't dragged down)
  const firstActiveIdx = history.findIndex((h) => h.minutes > 0);
  const activeSpan =
    firstActiveIdx >= 0 ? Math.max(1, history.length - firstActiveIdx) : Math.max(1, history.length);
  const seasonStartRate = clamp(player.starts / activeSpan, 0, 1);
  const seasonAppRate = clamp(
    history.filter((h) => h.minutes > 0).length / activeSpan,
    seasonStartRate,
    1
  );

  // Recent starts streak & consecutive 0-min DNP detector
  let consecutiveZero = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].minutes === 0) consecutiveZero++;
    else break;
  }
  let consecutiveStarts = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].starts > 0 || history[i].minutes >= 55) consecutiveStarts++;
    else break;
  }

  const sampleRegress = history.length <= 2 ? 0.58 : TUNING.smallSample;
  let baseStartProb =
    wTotal > 0
      ? (wStartSum + TUNING.seasonRateWeight * seasonStartRate + sampleRegress * TUNING.startPriorRate) /
        (wTotal + TUNING.seasonRateWeight + sampleRegress)
      : player.starts > 0
      ? clamp(player.minutes / Math.max(90, activeSpan * 78), 0.15, 0.94)
      : player.minutes >= 30
      ? 0.25
      : 0.05;

  let baseAppProb =
    wTotal > 0
      ? (wAppSum + 1.1 * seasonAppRate + sampleRegress * 0.78) /
        (wTotal + 1.1 + sampleRegress)
      : player.minutes >= 90
      ? Math.max(baseStartProb + 0.08, 0.6)
      : 0.12;

  // Sharpen extremes: nailed consecutive starters vs immediate last-GW benchings & multi-week DNPs
  const lastRow = history.length > 0 ? history[history.length - 1] : null;
  if (consecutiveStarts >= 4) {
    baseStartProb = clamp(baseStartProb * (1 - TUNING.nailedBoost) + TUNING.nailedBoost * 0.975, baseStartProb, 0.985);
    baseAppProb = Math.max(baseAppProb, baseStartProb + 0.012);
  }
  if (lastRow && lastRow.minutes === 0) {
    baseStartProb *= TUNING.benchedStartMult;
    baseAppProb *= TUNING.benchedAppMult;
  } else if (lastRow && lastRow.minutes < 40 && lastRow.starts === 0) {
    baseStartProb *= TUNING.cameoMult;
  } else if (lastRow && lastRow.minutes < 65 && player.pos !== 'GKP') {
    baseStartProb *= TUNING.earlyOffMult;
  }
  if (consecutiveZero >= 2) {
    const zeroDecay = Math.pow(TUNING.zeroDecay, Math.min(4, consecutiveZero - 1));
    baseStartProb *= zeroDecay;
    baseAppProb *= Math.pow(0.62, Math.min(4, consecutiveZero - 1));
  }

  // Flagged doubt penalty (e.g., 75% players carry extra early-sub/miss risk outside nailed 60+' core)
  const doubtPenalty =
    player.chanceOfPlaying !== null && player.chanceOfPlaying < 95 ? 0.84 : 1.0;

  const maxStartCap = player.pos === 'GKP' ? 0.99 : consecutiveStarts >= 4 ? TUNING.nailedCap : TUNING.startCap;
  const maxAppCap = player.pos === 'GKP' ? 0.992 : consecutiveStarts >= 4 ? 0.988 : 0.978;
  baseStartProb = clamp(baseStartProb * availProb * doubtPenalty, 0, maxStartCap);
  baseAppProb = clamp(Math.max(baseStartProb, baseAppProb * availProb), baseStartProb, maxAppCap);

  let congestionFactor = 1.0;
  if (fixtureIndexInGw > 0) {
    congestionFactor = player.pos === 'GKP' ? 0.97 : 0.87;
  } else if (recoveryDaysGap !== null && recoveryDaysGap <= 3) {
    congestionFactor = player.pos === 'GKP' ? 0.98 : 0.92;
  }

  const pStart = clamp(baseStartProb * congestionFactor, 0, maxStartCap);
  const rawSubProb = Math.max(0, baseAppProb - pStart);
  const pSub = clamp(
    rawSubProb + (baseStartProb - pStart) * 0.55,
    0,
    Math.max(0, availProb - pStart)
  );
  const pNoPlay = clamp(1 - pStart - pSub, 0, 1);

  const posLatePrior =
    player.pos === 'GKP' ? 0.98 : player.pos === 'DEF' ? 0.90 : player.pos === 'MID' ? 0.81 : 0.78;
  const lateMaxCap = player.pos === 'GKP' ? 0.992 : 0.975;
  const pLateSubGivenStart = clamp(
    (w60GivenStartNum + 2.0 * posLatePrior) / (w60GivenStartDen + 2.0),
    0.45,
    lateMaxCap
  );
  const pEarlySubGivenStart = clamp(1 - pLateSubGivenStart, 0.008, 0.55);

  const avgStartMin =
    wMinWhenStartDen > 0
      ? clamp(wMinWhenStartNum / wMinWhenStartDen, 62, 90)
      : player.pos === 'GKP'
      ? 89.5
      : player.pos === 'DEF'
      ? 85.0
      : 79.0;

  const avgSubMin = wSubCount > 0 ? clamp(wSubMinNum / wSubCount, 8, 30) : 17;

  const m0 = pNoPlay;
  const m1_29 = pSub * 0.80;
  const m30_59 = pSub * 0.20 + pStart * pEarlySubGivenStart;
  const share80Plus = clamp((avgStartMin - 65) / 23.0, 0.24, 0.96);
  const m80_90 = pStart * pLateSubGivenStart * share80Plus;
  const m60_79 = pStart * pLateSubGivenStart * (1 - share80Plus);

  const p60Plus = clamp(m60_79 + m80_90, 0, 1);
  const pEarlySub = clamp(pStart * pEarlySubGivenStart, 0, 1);
  const pLateSub = clamp(pStart * pLateSubGivenStart, 0, 1);

  const m80_90_exp = clamp(Math.max(85.0, avgStartMin), 85, 89.2);
  const expectedMinutes = clamp(
    m1_29 * Math.min(24, avgSubMin) +
      m30_59 * 45 +
      m60_79 * 70 +
      m80_90 * m80_90_exp,
    0,
    90
  );

  return {
    pNoPlay: round3(m0),
    pSub: round3(pSub),
    pStart: round3(pStart),
    p60Plus: round3(p60Plus),
    pEarlySub: round3(pEarlySub),
    pLateSub: round3(pLateSub),
    expectedMinutes: round2(expectedMinutes),
    buckets: {
      m0: round3(m0),
      m1_29: round3(m1_29),
      m30_59: round3(m30_59),
      m60_79: round3(m60_79),
      m80_90: round3(m80_90),
    },
  };
}

/**
 * Bayesian-shrunk per-90 attacking, creation, defensive, Opta quality, and momentum rates.
 */
interface PlayerPosteriorRates {
  npxg90: number;
  penGoalsPerTeamGoal: number;
  xa90: number;
  defCon90: number;
  saves90: number;
  yc90: number;
  rc90: number;
  bpsBase90: number;
  momentumFactor: number;
  momentumIndex: number;
  roleAdjustedThreat: number;
  boxTouches90: number;
  chancesCreated90: number;
  dribbles90: number;
  aerialWon90: number;
}

function computePlayerPosteriorRates(
  player: {
    pos: PositionCode;
    minutes: number;
    xg: number;
    xa: number;
    saves: number;
    bps: number;
    yellowCards: number;
    redCards: number;
    penaltiesOrder: number | null;
    cornersOrder: number | null;
    freekicksOrder: number | null;
    creativity: number;
    threat: number;
  },
  history: PlayerGwSnapshotFeature[]
): PlayerPosteriorRates {
  const totalMin = Math.max(0, player.minutes);
  const n90 = totalMin / 90;

  // Aggregate recent 3 / 5 / 8 GW windows strictly from pre-GW history
  const calcWindowStats = (rows: PlayerGwSnapshotFeature[], decayRate: number) => {
    let wMin = 0;
    let wXg = 0;
    let wXa = 0;
    let wXgot = 0;
    let wXgotMin = 0;
    let wShots = 0;
    let wSot = 0;
    let wBoxT = 0;
    let wChances = 0;
    let wF3p = 0;
    let wDrib = 0;
    let wAer = 0;
    let wOptaMin = 0;
    let wDefCon = 0;
    let wDefConMin = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.minutes <= 0) continue;
      const w = Math.exp(-decayRate * (rows.length - 1 - i));
      wMin += r.minutes * w;
      wXg += r.xg * w;
      wXa += r.xa * w;
      if (r.defCon !== null) {
        wDefCon += r.defCon * w;
        wDefConMin += r.minutes * w;
      }
      if (r.shots !== null) {
        wShots += r.shots * w;
        wOptaMin += r.minutes * w;
      }
      if (r.shotsOnTarget !== null) wSot += r.shotsOnTarget * w;
      if (r.xgot !== null) {
        wXgot += r.xgot * w;
        wXgotMin += r.minutes * w;
      }
      if (r.touchesInBox !== null) wBoxT += r.touchesInBox * w;
      if (r.chancesCreated !== null) wChances += r.chancesCreated * w;
      if (r.finalThirdPasses !== null) wF3p += r.finalThirdPasses * w;
      if (r.dribbles !== null) wDrib += r.dribbles * w;
      if (r.aerialWon !== null) wAer += r.aerialWon * w;
    }
    return {
      n90: wMin / 90,
      xg: wXg,
      xa: wXa,
      xgot: wXgot,
      xgotN90: wXgotMin / 90,
      shots: wShots,
      sot: wSot,
      boxT: wBoxT,
      chances: wChances,
      f3p: wF3p,
      drib: wDrib,
      aer: wAer,
      optaN90: wOptaMin / 90,
      defCon: wDefCon,
      defConN90: wDefConMin / 90,
    };
  };

  const w3 = calcWindowStats(history.slice(-3), 0.15);
  const w5 = calcWindowStats(history.slice(-5), 0.18);
  const w8 = calcWindowStats(history.slice(-8), 0.14);
  const wAll = calcWindowStats(history, 0.03);

  const isPrimaryPen = player.penaltiesOrder === 1;
  const estSeasonPenXg = isPrimaryPen ? Math.min(player.xg * 0.42, n90 * 0.1) : 0;
  const seasonNpxg = Math.max(0, player.xg - estSeasonPenXg);

  // Empirical Bayes baseline npXG/90 (preserve genuine elite separation without over-compressing stars)
  const priorKGoals = player.pos === 'FWD' ? 5.2 : player.pos === 'MID' ? 6.2 : 9.0;
  const posPriorXg = POS_NPXG_PRIOR[player.pos];
  const seasonPostNpxg90 = (seasonNpxg + priorKGoals * posPriorXg) / (n90 + priorKGoals);

  // Recency-shrunk 5GW npXG/90
  const recPostNpxg90 =
    w5.n90 > 0.5
      ? (Math.max(0, w5.xg - (isPrimaryPen ? w5.n90 * 0.08 : 0)) + 2.8 * seasonPostNpxg90) /
        (w5.n90 + 2.8)
      : seasonPostNpxg90;

  // Granular Opta box & shot volume stabilization (calibrated without inflating totals)
  const optaDiv = Math.max(1, wAll.optaN90);
  const boxTouches90 = wAll.optaN90 >= 1 ? wAll.boxT / optaDiv : player.pos === 'FWD' ? 3.5 : 1.8;
  const sot90 = wAll.optaN90 >= 1 ? wAll.sot / optaDiv : 0.4;
  const chancesCreated90 = wAll.optaN90 >= 1 ? wAll.chances / optaDiv : 0.6;
  const dribbles90 = wAll.optaN90 >= 1 ? wAll.drib / optaDiv : 0.6;
  const aerialWon90 = wAll.optaN90 >= 1 ? wAll.aer / optaDiv : 0.9;
  const f3p90 = wAll.optaN90 >= 1 ? wAll.f3p / optaDiv : 6.0;

  // Subtle shrunk finishing-skill delta from xGOT - xG (bounded [0.95, 1.07] multiplier)
  const xgotSkillDelta90 =
    wAll.xgotN90 >= 2.5 ? clamp((wAll.xgot - wAll.xg) / (wAll.xgotN90 + 10), -0.05, 0.08) : 0;

  const optaAttackSignal =
    w5.optaN90 >= 1.2
      ? clamp((w5.sot / w5.optaN90) * 0.17 + (w5.boxT / w5.optaN90) * 0.034, 0.01, 0.72)
      : seasonPostNpxg90;

  const npxg90 = clamp(
    (seasonPostNpxg90 * 0.54 + recPostNpxg90 * 0.34 + optaAttackSignal * 0.12) *
      (1 + xgotSkillDelta90 * 0.5),
    0.001,
    1.08
  );

  const penGoalsPerTeamGoal =
    player.penaltiesOrder === 1 ? 0.058 : player.penaltiesOrder === 2 ? 0.008 : 0;

  // Bayesian-shrunk xA/90 + Opta chance-creation & final-third pass stabilization
  const priorKAssists = 6.8;
  const posPriorXa = POS_XA_PRIOR[player.pos];
  const seasonPostXa90 = (player.xa + priorKAssists * posPriorXa) / (n90 + priorKAssists);
  const recPostXa90 =
    w5.n90 > 0.5 ? (w5.xa + 2.8 * seasonPostXa90) / (w5.n90 + 2.8) : seasonPostXa90;

  const chancesSignal =
    w5.optaN90 >= 1.2
      ? clamp((w5.chances / w5.optaN90) * 0.095 + (w5.f3p / w5.optaN90) * 0.004, 0.01, 0.52)
      : seasonPostXa90;
  const setPieceAssistBoost =
    (player.cornersOrder === 1 ? 0.024 : 0) + (player.freekicksOrder === 1 ? 0.01 : 0);

  const xa90 = clamp(
    seasonPostXa90 * 0.56 + recPostXa90 * 0.29 + chancesSignal * 0.15 + setPieceAssistBoost,
    0.002,
    0.66
  );

  // Recent Momentum (3/5/8 GW composite vs season prior, centered so zero net inflation)
  const w3Xgi90 = w3.n90 >= 0.8 ? (w3.xg + w3.xa) / w3.n90 : seasonPostNpxg90 + seasonPostXa90;
  const w8Xgi90 = w8.n90 >= 1.5 ? (w8.xg + w8.xa) / w8.n90 : seasonPostNpxg90 + seasonPostXa90;
  const baseXgi90 = seasonPostNpxg90 + seasonPostXa90;
  const momentumDiff = (w3Xgi90 - baseXgi90) * 0.55 + (w8Xgi90 - baseXgi90) * 0.45;
  const momentumFactor = clamp(1 + momentumDiff * 0.18, 0.93, 1.09);
  const momentumIndex = Math.round(clamp(50 + momentumDiff * 140, 8, 96));

  // Role-Adjusted Threat (0..100 scale normalizing by position)
  const posScale = player.pos === 'GKP' ? 22 : player.pos === 'DEF' ? 95 : player.pos === 'MID' ? 58 : 48;
  const roleAdjustedThreat = round2(
    clamp(
      (npxg90 * 1.15 + xa90 * 0.9) * posScale +
        (player.penaltiesOrder === 1 ? 14 : 0) +
        (player.cornersOrder === 1 ? 5 : 0) +
        boxTouches90 * 1.8 +
        chancesCreated90 * 3.5 +
        sot90 * 5.0 +
        f3p90 * 0.15,
      5,
      99
    )
  );

  // Defensive Contributions (2025/26+ Official FPL Rules: DEF>=10 => +2, MID/FWD>=12 => +2)
  const posDefPrior = POS_DEFCON_PRIOR_90[player.pos];
  const defN90 = wAll.defConN90;
  const defRecN90 = w5.defConN90;
  const seasonDefPost =
    defN90 > 0.5 ? (wAll.defCon + 3.2 * posDefPrior) / (defN90 + 3.2) : posDefPrior;
  const defCon90 =
    defRecN90 > 0.5
      ? clamp((w5.defCon + 2.8 * seasonDefPost) / (defRecN90 + 2.8), 0.3, 15.0)
      : clamp(seasonDefPost, 0.3, 15.0);

  // Goalkeeper Saves / 90
  const gpAdjust =
    player.pos === 'GKP' && wAll.optaN90 >= 2
      ? clamp(wAll.xgot / Math.max(1, wAll.optaN90) - 0.1, -0.4, 0.8) * 0.15
      : 0;
  const saves90 =
    player.pos === 'GKP'
      ? clamp((player.saves + 3.5 * 3.15) / (n90 + 3.5) + gpAdjust, 1.6, 5.4)
      : 0;

  // Yellow & Red card rates / 90
  const yc90 = clamp((player.yellowCards + 6 * 0.14) / (n90 + 6), 0.03, 0.38);
  const rc90 = clamp((player.redCards + 15 * 0.008) / (n90 + 15), 0.002, 0.03);

  // Non-event baseline BPS per 90 (strip Goals/Assists/CS/Saves/Appearance/Cards BPS to prevent double-counting)
  const goalBpsVal = player.pos === 'GKP' || player.pos === 'DEF' ? 12 : player.pos === 'MID' ? 18 : 24;
  const csBpsVal = player.pos === 'GKP' || player.pos === 'DEF' ? 12 : 0;
  let nonEventBpsSum = 0;
  let nonEventMinSum = 0;
  for (const h of history) {
    if (h.minutes <= 0) continue;
    const eventBps =
      (h.minutes >= 60 ? 6 : 3) +
      h.goalsScored * goalBpsVal +
      h.assists * 9 +
      h.cleanSheets * csBpsVal +
      h.saves * 2 -
      h.yellowCards * 3 -
      h.redCards * 9;
    nonEventBpsSum += Math.max(0, h.bps - eventBps);
    nonEventMinSum += h.minutes;
  }
  const nonEventN90 = nonEventMinSum / 90;
  const bpsBase90 = clamp(
    (nonEventBpsSum + 4.5 * POS_BASE_BPS_90[player.pos]) / (nonEventN90 + 4.5),
    4,
    18.5
  );

  return {
    npxg90,
    penGoalsPerTeamGoal,
    xa90,
    defCon90,
    saves90,
    yc90,
    rc90,
    bpsBase90,
    momentumFactor,
    momentumIndex,
    roleAdjustedThreat,
    boxTouches90,
    chancesCreated90,
    dribbles90,
    aerialWon90,
  };
}

/**
 * Fast xorshift32 deterministic PRNG for reproducible 10,000-trial Monte Carlo simulation.
 */
function createRng(seed: number): () => number {
  let state = seed | 0 || 1337;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function samplePoisson(lambda: number, rand: () => number): number {
  if (lambda <= 0.0001) return 0;
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rand();
  } while (p > L && k < 25);
  return k - 1;
}

function sampleStandardNormal(rand: () => number): number {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

interface FixtureSimPrecomp {
  minutesDist: MinutesDistribution;
  jointCdf: Float64Array;
  lambdaTeam: number;
  lambdaOpp: number;
  teamCsProb: number;
  npxgRateFull90: number;
  penGoalsExpFull90: number;
  xaRateFull90: number;
  defConRateFull90: number;
  savesRateFull90: number;
  ycRateFull90: number;
  rcRateFull90: number;
  bpsBase90: number;
}

export interface SimulationTacticalOptions {
  teamProfiles?: Map<number, TeamTacticalSummary>;
  calibrators?: ProbabilityCalibrators;
}

export function simulatePlayerGameweek(
  player: {
    id: number;
    pos: PositionCode;
    selectedByPercent: number;
    epNext: number;
    minutes: number;
    starts: number;
    xg: number;
    xa: number;
    saves: number;
    bps: number;
    yellowCards: number;
    redCards: number;
    penaltiesOrder: number | null;
    cornersOrder: number | null;
    freekicksOrder: number | null;
    creativity: number;
    threat: number;
    chanceOfPlaying: number | null;
    status: string;
    upcomingFixtures: Array<{
      gw: number;
      opponentId: number;
      opponentShort: string;
      isHome: boolean;
      kickoffTime: string | null;
      postponedOrCancelled?: boolean;
    }>;
  },
  history: PlayerGwSnapshotFeature[],
  fit: DixonColesFit,
  teamId: number,
  targetGw: number,
  ensembleWeights: LearnedEnsembleWeights,
  trials = 10000,
  tacticalOpts?: SimulationTacticalOptions
): PlayerPrediction {
  const rates = computePlayerPosteriorRates(player, history);
  const gwFixtures = player.upcomingFixtures.filter(
    (f) => f.gw === targetGw && !f.postponedOrCancelled
  );
  const myTeamProf = tacticalOpts?.teamProfiles?.get(teamId);

  // Estimate future 3GW / 5GW projections analytically from fixture + tactical estimates
  const calcAnalyticalFixture = (
    fix: {
      gw: number;
      opponentId: number;
      opponentShort: string;
      isHome: boolean;
      fdr?: number;
      kickoffTime: string | null;
      postponedOrCancelled?: boolean;
    },
    fixIdxInGw: number,
    totalInGw: number,
    gapDays: number | null
  ): {
    fStr: FixtureStrengthEstimate;
    minDist: MinutesDistribution;
    xp: number;
    components: ComponentContributions;
    npxgRateFull90: number;
    penGoalsExpFull90: number;
    xaRateFull90: number;
    defConRateFull90: number;
    savesRateFull90: number;
    matchupAdj: TacticalMatchupAdjustment;
  } => {
    const fStr = estimateFixtureStrength(
      fit,
      teamId,
      fix.opponentId,
      fix.opponentShort,
      fix.gw,
      fix.isHome,
      fix.postponedOrCancelled
    );
    const minDist = predictPlayingTime(player, history, totalInGw, fixIdxInGw, gapDays);
    const matchup = computePlayerTacticalMatchup({
      pos: player.pos,
      penaltiesOrder: player.penaltiesOrder,
      cornersOrder: player.cornersOrder,
      freekicksOrder: player.freekicksOrder,
      boxTouches90: rates.boxTouches90,
      chancesCreated90: rates.chancesCreated90,
      dribbles90: rates.dribbles90,
      aerialWon90: rates.aerialWon90,
      myTeam: myTeamProf,
      oppTeam: tacticalOpts?.teamProfiles?.get(fix.opponentId),
      oppShort: fix.opponentShort,
    });
    const matchupAdj: TacticalMatchupAdjustment = {
      matchupFactor: matchup.matchupFactor,
      csMatchupFactor: matchup.csMatchupFactor,
      oppVulnerabilityScore: matchup.oppVulnerabilityScore,
      styleSummary: matchup.styleSummary,
    };

    if (fix.postponedOrCancelled || minDist.expectedMinutes <= 0.01) {
      return {
        fStr,
        minDist,
        xp: 0,
        npxgRateFull90: 0,
        penGoalsExpFull90: 0,
        xaRateFull90: 0,
        defConRateFull90: 0,
        savesRateFull90: 0,
        matchupAdj,
        components: {
          appearance: 0,
          goals: 0,
          assists: 0,
          cleanSheet: 0,
          bonus: 0,
          defensiveContribution: 0,
          saves: 0,
          deductions: 0,
          expectedGoals: 0,
          expectedAssists: 0,
          expectedGoalsConceded: 0,
          expectedSaves: 0,
          defConProb: 0,
        },
      };
    }

    const horizonDecay = Math.pow(0.985, Math.max(0, fix.gw - targetGw));
    const minShare = (minDist.expectedMinutes / 90) * horizonDecay;
    // Implicit own-club baseline prevents double-counting team attack strength (pure fixture + H/A adjustment)
    const atkT = fit.attack.get(teamId) || 0;
    const ownAvgLam = Math.exp(fit.mu + fit.homeAdv * 0.5 + atkT);
    const clubN90 = Math.max(0, player.minutes) / 90;
    const clubShare = clamp(clubN90 / (clubN90 + 6.5), 0.15, 0.92);
    const implicitBaseLam = ownAvgLam * clubShare + fit.leagueAvgGoalsPerTeam * (1 - clubShare);
    const teamAttackRatio = clamp(fStr.lambdaTeam / Math.max(0.7, implicitBaseLam), 0.58, 1.72);
    const oppAttackRatio = clamp(fStr.lambdaOpp / fit.leagueAvgGoalsPerTeam, 0.48, 2.15);
    const momMult = 1 + (rates.momentumFactor - 1) * Math.pow(0.7, Math.max(0, fix.gw - targetGw));

    const npxgRateFull90 =
      rates.npxg90 * Math.pow(teamAttackRatio, 0.72) * matchup.matchupFactor * momMult;
    const penGoalsExpFull90 = rates.penGoalsPerTeamGoal * fStr.lambdaTeam;
    const xaRateFull90 =
      rates.xa90 * Math.pow(teamAttackRatio, 0.70) * TUNING.assistScale * matchup.matchupFactor * momMult;
    const defConRateFull90 = rates.defCon90 * matchup.defConMatchupFactor * TUNING.defConScale;
    const savesRateFull90 =
      player.pos === 'GKP' ? rates.saves90 * Math.pow(oppAttackRatio, 0.55) : 0;

    const expG = (npxgRateFull90 + penGoalsExpFull90) * minShare;
    const expA = xaRateFull90 * minShare;
    const appPts = minDist.p60Plus * 2 + (1 - minDist.pNoPlay - minDist.p60Plus) * 1;
    const gPts = expG * GOAL_POINTS[player.pos];
    const aPts = expA * 3;
    const adjCsProb = clamp(fStr.teamCsProb * matchup.csMatchupFactor, 0.04, 0.72);
    const csPts = minDist.p60Plus * adjCsProb * CS_POINTS[player.pos];
    const expSaves = player.pos === 'GKP' ? savesRateFull90 * minShare : 0;
    const savePts = player.pos === 'GKP' ? expSaves / 3.1 : 0;

    const expDc = defConRateFull90 * minShare;
    const dcThresh = player.pos === 'DEF' ? 10 : 12;
    let dcProb = 0;
    if (player.pos !== 'GKP' && expDc > 0.5) {
      let cdfUnder = 0;
      for (let k = 0; k < dcThresh; k++) cdfUnder += poissonPmf(k, expDc);
      dcProb = clamp(1 - cdfUnder, 0, 0.88);
    }
    const defConPts = 2 * dcProb;

    let gcDeduct = 0;
    if (player.pos === 'GKP' || player.pos === 'DEF') {
      const lamGc = fStr.lambdaOpp * minShare;
      for (let k = 2; k <= 7; k++) {
        gcDeduct += poissonPmf(k, lamGc) * Math.floor(k / 2);
      }
    }
    const cardDeduct = (rates.yc90 * 1 + rates.rc90 * 3) * minShare;
    const bpsBonusEst = clamp(
      (expG * 0.75 +
        expA * 0.44 +
        minDist.p60Plus * adjCsProb * (player.pos === 'DEF' || player.pos === 'GKP' ? 0.5 : 0.1) +
        savePts * 0.25 +
        (rates.bpsBase90 - 9) * 0.035) *
        (1 - minDist.pNoPlay),
      0,
      2.1
    );

    const rawXp = Math.max(
      0,
      appPts + gPts + aPts + csPts + savePts + defConPts + bpsBonusEst - gcDeduct - cardDeduct
    );
    return {
      fStr,
      minDist,
      xp: rawXp,
      npxgRateFull90,
      penGoalsExpFull90,
      xaRateFull90,
      defConRateFull90,
      savesRateFull90,
      matchupAdj,
      components: {
        appearance: round2(appPts),
        goals: round2(gPts),
        assists: round2(aPts),
        cleanSheet: round2(csPts),
        bonus: round2(bpsBonusEst),
        defensiveContribution: round2(defConPts),
        saves: round2(savePts),
        deductions: round2(gcDeduct + cardDeduct),
        expectedGoals: round3(expG),
        expectedAssists: round3(expA),
        expectedGoalsConceded: round2(fStr.lambdaOpp * minShare),
        expectedSaves: round2(expSaves),
        defConProb: round3(dcProb),
      },
    };
  };

  // Handle BGW strictly = 0
  if (gwFixtures.length === 0) {
    const emptyHist = new Array<number>(21).fill(0);
    emptyHist[0] = 1;

    // Still compute horizon3 / horizon5 across future GWs in case next GW is BGW but GW+1/GW+2 have games
    const h3Fixtures = player.upcomingFixtures.filter(
      (f) => f.gw >= targetGw && f.gw <= targetGw + 2 && !f.postponedOrCancelled
    );
    const h5Fixtures = player.upcomingFixtures.filter(
      (f) => f.gw >= targetGw && f.gw <= targetGw + 4 && !f.postponedOrCancelled
    );
    const futureSlope = TUNING.futureSlope ?? clamp(ensembleWeights.wRawModel + ensembleWeights.wOfficialEp * 0.5, 0.75, 1.05);
    const h3Raw = h3Fixtures.reduce(
      (s, fx) =>
        s + Math.max(0, ensembleWeights.bias + futureSlope * calcAnalyticalFixture(fx, 0, 1, null).xp),
      0
    );
    const h5Raw = h5Fixtures.reduce(
      (s, fx) =>
        s + Math.max(0, ensembleWeights.bias + futureSlope * calcAnalyticalFixture(fx, 0, 1, null).xp),
      0
    );

    return {
      nextGw: targetGw,
      matchesCount: 0,
      isBlank: true,
      isDouble: false,
      rawModelXp: 0,
      officialEpNext: round2(player.epNext),
      calibratedXp: 0,
      horizon3Xp: round2(h3Raw),
      horizon5Xp: round2(h5Raw),
      minutes: {
        pNoPlay: 1,
        pSub: 0,
        pStart: 0,
        p60Plus: 0,
        pEarlySub: 0,
        pLateSub: 0,
        expectedMinutes: 0,
        buckets: { m0: 1, m1_29: 0, m30_59: 0, m60_79: 0, m80_90: 0 },
      },
      components: {
        appearance: 0,
        goals: 0,
        assists: 0,
        cleanSheet: 0,
        bonus: 0,
        defensiveContribution: 0,
        saves: 0,
        deductions: 0,
        expectedGoals: 0,
        expectedAssists: 0,
        expectedGoalsConceded: 0,
        expectedSaves: 0,
        defConProb: 0,
      },
      bonus: { p0: 1, p1: 0, p2: 0, p3: 0, expectedBps: 0, expectedBonus: 0 },
      monteCarlo: {
        trials,
        mean: 0,
        median: 0,
        stdDev: 0,
        p0: 1,
        p2Plus: 0,
        p5Plus: 0,
        p10Plus: 0,
        p15Plus: 0,
        q10: 0,
        q25: 0,
        q75: 0,
        q90: 0,
        histogram: emptyHist,
      },
      fixtureEstimates: [],
      safeScore: 0,
      balancedScore: 0,
      upsideScore: 0,
      ceilingScore: 0,
      ceilingPts: 0,
      reliabilityScore: 0,
      roleAdjustedThreat: rates.roleAdjustedThreat,
      momentumIndex: rates.momentumIndex,
      captainScore: 0,
    };
  }

  // Build per-fixture simulation precomputations for target GW (incorporating Opta Tactical Matchups)
  const precomps: FixtureSimPrecomp[] = [];
  const fixtureEstimates: FixtureStrengthEstimate[] = [];
  let primaryMatchup: TacticalMatchupAdjustment | undefined = undefined;
  let prevKickoffMs: number | null = null;

  for (let idx = 0; idx < gwFixtures.length; idx++) {
    const fx = gwFixtures[idx];
    let gapDays: number | null = null;
    if (fx.kickoffTime) {
      const ms = Date.parse(fx.kickoffTime);
      if (Number.isFinite(ms)) {
        if (prevKickoffMs !== null) {
          gapDays = Math.max(1, (ms - prevKickoffMs) / 86_400_000);
        }
        prevKickoffMs = ms;
      }
    }

    const fStr = estimateFixtureStrength(
      fit,
      teamId,
      fx.opponentId,
      fx.opponentShort,
      fx.gw,
      fx.isHome,
      fx.postponedOrCancelled
    );
    fixtureEstimates.push(fStr);

    const minDist = predictPlayingTime(player, history, gwFixtures.length, idx, gapDays);
    const matchup = computePlayerTacticalMatchup({
      pos: player.pos,
      penaltiesOrder: player.penaltiesOrder,
      cornersOrder: player.cornersOrder,
      freekicksOrder: player.freekicksOrder,
      boxTouches90: rates.boxTouches90,
      chancesCreated90: rates.chancesCreated90,
      dribbles90: rates.dribbles90,
      aerialWon90: rates.aerialWon90,
      myTeam: myTeamProf,
      oppTeam: tacticalOpts?.teamProfiles?.get(fx.opponentId),
      oppShort: fx.opponentShort,
    });
    if (idx === 0) {
      primaryMatchup = {
        matchupFactor: matchup.matchupFactor,
        csMatchupFactor: matchup.csMatchupFactor,
        oppVulnerabilityScore: matchup.oppVulnerabilityScore,
        styleSummary: matchup.styleSummary,
      };
    }

    const adjTeamLambda = clamp(
      fStr.lambdaTeam * (player.pos === 'MID' || player.pos === 'FWD' ? 1 : 1),
      0.35,
      3.8
    );
    const adjOppLambda = clamp(
      fStr.lambdaOpp * (2 - matchup.csMatchupFactor) * 0.5 + fStr.lambdaOpp * 0.5,
      0.32,
      3.8
    );
    const joint = buildDixonColesJointTable(adjTeamLambda, adjOppLambda, fit.rho);

    const atkT = fit.attack.get(teamId) || 0;
    const ownAvgLam = Math.exp(fit.mu + fit.homeAdv * 0.5 + atkT);
    const clubN90 = Math.max(0, player.minutes) / 90;
    const clubShare = clamp(clubN90 / (clubN90 + 6.5), 0.15, 0.92);
    const implicitBaseLam = ownAvgLam * clubShare + fit.leagueAvgGoalsPerTeam * (1 - clubShare);
    const teamAttackRatio = clamp(fStr.lambdaTeam / Math.max(0.7, implicitBaseLam), 0.58, 1.72);
    const oppAttackRatio = clamp(fStr.lambdaOpp / fit.leagueAvgGoalsPerTeam, 0.48, 2.15);

    precomps.push({
      minutesDist: minDist,
      jointCdf: joint.cdf,
      lambdaTeam: adjTeamLambda,
      lambdaOpp: adjOppLambda,
      teamCsProb: joint.teamCsProb,
      npxgRateFull90:
        rates.npxg90 *
        Math.pow(teamAttackRatio, 0.72) *
        matchup.matchupFactor *
        rates.momentumFactor,
      penGoalsExpFull90: rates.penGoalsPerTeamGoal * fStr.lambdaTeam,
      xaRateFull90:
        rates.xa90 *
        Math.pow(teamAttackRatio, 0.70) *
        TUNING.assistScale *
        matchup.matchupFactor *
        rates.momentumFactor,
      defConRateFull90: rates.defCon90 * matchup.defConMatchupFactor * TUNING.defConScale,
      savesRateFull90: player.pos === 'GKP' ? rates.saves90 * Math.pow(oppAttackRatio, 0.55) : 0,
      ycRateFull90: rates.yc90,
      rcRateFull90: rates.rc90,
      bpsBase90: rates.bpsBase90,
    });
  }

  // Run 10,000-trial Correlated Monte Carlo Simulation
  const rand = createRng((player.id * 2654435761) ^ (targetGw * 1013904223));
  const scores = new Int16Array(trials);
  const histCounts = new Int32Array(21);

  let sumPts = 0;
  let sumAppPts = 0;
  let sumGoalPts = 0;
  let sumAssistPts = 0;
  let sumCsPts = 0;
  let sumBonusPts = 0;
  let sumDefConPts = 0;
  let sumSavePts = 0;
  let sumDeductions = 0;
  let sumExpG = 0;
  let sumExpA = 0;
  let sumExpGc = 0;
  let sumExpSaves = 0;
  let sumDefConHits = 0;
  let sumBps = 0;
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;

  const gPtsVal = GOAL_POINTS[player.pos];
  const csPtsVal = CS_POINTS[player.pos];
  const isKeeperOrDef = player.pos === 'GKP' || player.pos === 'DEF';
  const defConThreshold = player.pos === 'DEF' ? 10 : 12;

  for (let t = 0; t < trials; t++) {
    let gwPts = 0;
    let gwBonusAccum = 0;

    for (let f = 0; f < precomps.length; f++) {
      const fx = precomps[f];
      const md = fx.minutesDist;

      // 1. Draw minutes bucket
      const uMin = rand();
      let mins = 0;
      const c0 = md.buckets.m0;
      const c1 = c0 + md.buckets.m1_29;
      const c2 = c1 + md.buckets.m30_59;
      const c3 = c2 + md.buckets.m60_79;
      if (uMin < c0) mins = 0;
      else if (uMin < c1) mins = 10 + Math.floor(rand() * 19);
      else if (uMin < c2) mins = 31 + Math.floor(rand() * 27);
      else if (uMin < c3) mins = 60 + Math.floor(rand() * 19);
      else mins = 82 + Math.floor(rand() * 9);

      if (mins === 0) {
        if (f === 0) b0++;
        continue;
      }

      // 2. Draw correlated match score (G_team, G_opp) from Dixon-Coles joint CDF
      const uMatch = rand();
      let cellIdx = 48;
      for (let idx = 0; idx < 49; idx++) {
        if (uMatch <= fx.jointCdf[idx]) {
          cellIdx = idx;
          break;
        }
      }
      const gTeam = Math.floor(cellIdx / 7);
      const gOpp = cellIdx % 7;

      const minRatio = mins / 90;
      const appPts = mins >= 60 ? 2 : 1;

      // 3. Exact Poisson thinning for Goals & Assists conditional on team goals gTeam (zero truncation bias)
      let pGoals = 0;
      let pAssists = 0;
      if (gTeam > 0) {
        const expMatchG = (fx.npxgRateFull90 + fx.penGoalsExpFull90) * minRatio;
        const goalShare = clamp(expMatchG / Math.max(0.32, fx.lambdaTeam), 0, 0.78);
        for (let g = 0; g < gTeam; g++) {
          if (rand() < goalShare) pGoals++;
        }
        const remainingTeamGoals = gTeam - pGoals;
        if (remainingTeamGoals > 0) {
          const expMatchA = fx.xaRateFull90 * minRatio;
          const assistShare = clamp(
            expMatchA / Math.max(0.32, fx.lambdaTeam - expMatchG),
            0,
            0.68
          );
          for (let g = 0; g < remainingTeamGoals; g++) {
            if (rand() < assistShare) pAssists++;
          }
        }
      }

      // 4. Clean sheet & Goals conceded while on pitch
      // If subbed/played <90, goals conceded while on pitch is proportional binomial thin of gOpp
      let gcOnPitch = 0;
      if (gOpp > 0) {
        if (mins >= 86) {
          gcOnPitch = gOpp;
        } else {
          for (let g = 0; g < gOpp; g++) {
            if (rand() < minRatio) gcOnPitch++;
          }
        }
      }
      const gotCs = mins >= 60 && gcOnPitch === 0 ? 1 : 0;
      const csPts = gotCs * csPtsVal;
      const gcDeduct = isKeeperOrDef ? Math.floor(gcOnPitch / 2) : 0;

      // 5. GK Saves
      let saves = 0;
      if (player.pos === 'GKP') {
        const oppShotFactor = clamp((0.7 + gOpp * 0.45) / (0.7 + fx.lambdaOpp * 0.45), 0.55, 1.9);
        saves = samplePoisson(fx.savesRateFull90 * oppShotFactor * minRatio, rand);
      }
      const savePts = Math.floor(saves / 3);

      // 6. Defensive Contributions (Official 2025/26+ FPL Rules)
      let defCon = 0;
      let defConPts = 0;
      if (player.pos !== 'GKP') {
        defCon = samplePoisson(fx.defConRateFull90 * minRatio, rand);
        if (defCon >= defConThreshold) {
          defConPts = 2;
          sumDefConHits++;
        }
      }

      // 7. Cards
      const yc = rand() < fx.ycRateFull90 * minRatio ? 1 : 0;
      const rc = rand() < fx.rcRateFull90 * minRatio ? 1 : 0;
      const cardDeduct = yc * 1 + rc * 3;

      // 8. BPS & Bonus rank simulation
      const goalBps =
        player.pos === 'GKP' || player.pos === 'DEF'
          ? 12
          : player.pos === 'MID'
          ? 18
          : 24;
      const csBps = isKeeperOrDef ? 12 : 0;
      const trialBps =
        (mins >= 60 ? 6 : 3) +
        fx.bpsBase90 * minRatio +
        pGoals * goalBps +
        pAssists * 9 +
        gotCs * csBps +
        saves * 2 +
        defCon * 0.45 -
        gcOnPitch * (isKeeperOrDef ? 4 : 0) -
        yc * 3 -
        rc * 9 +
        sampleStandardNormal(rand) * 5.8;

      const matchGoalScale = (gTeam + gOpp) * 2.5;
      const bonus3Cut = 32.5 + matchGoalScale + sampleStandardNormal(rand) * 4.5;
      const bonus2Cut = 26.5 + matchGoalScale * 0.8 + sampleStandardNormal(rand) * 4.0;
      const bonus1Cut = 21.5 + matchGoalScale * 0.65 + sampleStandardNormal(rand) * 3.6;

      const cutShift = isKeeperOrDef ? TUNING.defBonusCutShift : TUNING.attBonusCutShift;
      let bonusPts = 0;
      if (trialBps >= bonus3Cut + cutShift) bonusPts = 3;
      else if (trialBps >= bonus2Cut + cutShift) bonusPts = 2;
      else if (trialBps >= bonus1Cut + cutShift) bonusPts = 1;

      if (f === 0) {
        if (bonusPts === 3) b3++;
        else if (bonusPts === 2) b2++;
        else if (bonusPts === 1) b1++;
        else b0++;
      }

      const gPts = pGoals * gPtsVal;
      const aPts = pAssists * 3;
      const totalFixPts = appPts + gPts + aPts + csPts + bonusPts + defConPts + savePts - gcDeduct - cardDeduct;

      gwPts += totalFixPts;
      gwBonusAccum += bonusPts;

      sumAppPts += appPts;
      sumGoalPts += gPts;
      sumAssistPts += aPts;
      sumCsPts += csPts;
      sumBonusPts += bonusPts;
      sumDefConPts += defConPts;
      sumSavePts += savePts;
      sumDeductions += gcDeduct + cardDeduct;
      sumExpG += pGoals;
      sumExpA += pAssists;
      sumExpGc += gcOnPitch;
      sumExpSaves += saves;
      sumBps += Math.max(0, trialBps);
    }

    const clampedPts = Math.max(0, gwPts);
    scores[t] = clampedPts;
    sumPts += clampedPts;
    const bin = Math.min(20, clampedPts);
    histCounts[bin]++;
  }

  // Sort scores for exact quantiles & median
  scores.sort();
  const mean = sumPts / trials;
  let sqDiff = 0;
  let c0 = 0;
  let c2 = 0;
  let c5 = 0;
  let c10 = 0;
  let c15 = 0;
  for (let i = 0; i < trials; i++) {
    const s = scores[i];
    const d = s - mean;
    sqDiff += d * d;
    if (s === 0) c0++;
    if (s >= 2) c2++;
    if (s >= 5) c5++;
    if (s >= 10) c10++;
    if (s >= 15) c15++;
  }
  const stdDev = Math.sqrt(sqDiff / trials);
  const quantile = (p: number) => scores[Math.min(trials - 1, Math.floor(p * trials))];

  // Aggregate minutes summary across GW fixtures (expected minutes sum, primary fixture probs)
  const primaryMin = precomps[0].minutesDist;
  const totalExpMinutes = precomps.reduce((s, p) => s + p.minutesDist.expectedMinutes, 0);
  const aggregatedMinutes: MinutesDistribution = {
    ...primaryMin,
    expectedMinutes: round2(totalExpMinutes),
  };

  const rawModelXp = round2(mean);
  const officialEpNext = round2(Math.max(0, player.epNext));

  // Learned stacking ensemble (falls back to rawModelXp if official ep_next is unavailable/0)
  const stackedXp =
    officialEpNext > 0
      ? round2(
          clamp(
            ensembleWeights.bias +
              ensembleWeights.wRawModel * rawModelXp +
              ensembleWeights.wOfficialEp * officialEpNext,
            0,
            24
          )
        )
      : round2(clamp(rawModelXp + ensembleWeights.bias * 0.35, 0, 24));
  // تصحيح تقدمي لكل مركز، تعلّم من 2023-25 واختُبر على 2025-26 (docs/accuracy.md)
  const [calMin, calSlope] = POS_CALIBRATION[player.pos];
  const playShare = clamp(totalExpMinutes / 70, 0, 1);
  const calibratedXp =
    stackedXp > 0
      ? round2((stackedXp + Math.max(0, calMin * playShare + calSlope * stackedXp)) / 2)
      : stackedXp;

  // Horizon 3 & 5 GW calibrated projections (next GW uses MC mean + stacking, future GWs use fixture+tactical decay)
  const future3 = player.upcomingFixtures.filter(
    (f) => f.gw > targetGw && f.gw <= targetGw + 2 && !f.postponedOrCancelled
  );
  const future5 = player.upcomingFixtures.filter(
    (f) => f.gw > targetGw && f.gw <= targetGw + 4 && !f.postponedOrCancelled
  );
  const futureScale =
    rawModelXp > 0.4
      ? clamp(1 + ((calibratedXp - rawModelXp) / Math.max(2.6, rawModelXp)) * 0.45, 0.88, 1.12)
      : 1.0;
  const futureSlope = TUNING.futureSlope ?? clamp(ensembleWeights.wRawModel + ensembleWeights.wOfficialEp * 0.5, 0.75, 1.05);
  const future3Xp = future3.reduce(
    (s, fx) =>
      s +
      Math.max(
        0,
        ensembleWeights.bias + futureSlope * calcAnalyticalFixture(fx, 0, 1, null).xp * futureScale
      ),
    0
  );
  const future5Xp = future5.reduce(
    (s, fx) =>
      s +
      Math.max(
        0,
        ensembleWeights.bias + futureSlope * calcAnalyticalFixture(fx, 0, 1, null).xp * futureScale
      ),
    0
  );

  const rawP2 = round3(c2 / trials);
  const rawP5 = round3(c5 / trials);
  const rawP10 = round3(c10 / trials);
  const calP2 = tacticalOpts?.calibrators?.p2
    ? applyIsotonicCalibrator(tacticalOpts.calibrators.p2, rawP2)
    : rawP2;
  const calP5 = tacticalOpts?.calibrators?.p5
    ? applyIsotonicCalibrator(tacticalOpts.calibrators.p5, rawP5)
    : rawP5;
  const calP10 = tacticalOpts?.calibrators?.p10
    ? applyIsotonicCalibrator(tacticalOpts.calibrators.p10, rawP10)
    : rawP10;

  const q10 = quantile(0.1);
  const q25 = quantile(0.25);
  const median = quantile(0.5);
  const q75 = quantile(0.75);
  const q90 = quantile(0.9);
  const q95 = quantile(0.95);

  const monteCarlo: MonteCarloSummary = {
    trials,
    mean: rawModelXp,
    median,
    stdDev: round2(stdDev),
    p0: round3(c0 / trials),
    p2Plus: calP2,
    p5Plus: calP5,
    p10Plus: calP10,
    p15Plus: round3(c15 / trials),
    rawP2Plus: rawP2,
    rawP5Plus: rawP5,
    rawP10Plus: rawP10,
    q10,
    q25,
    q75,
    q90,
    q95,
    histogram: Array.from(histCounts).map((cnt) => round3(cnt / trials)),
  };

  // Keep quantiles & ceiling aligned with calibratedXp scale (avoiding calibrated/uncalibrated mixing)
  const calRatio = rawModelXp > 0.25 ? clamp(calibratedXp / rawModelXp, 0.78, 1.25) : 1.0;
  const calQ10 = round2(q10 * calRatio);
  const calMedian = round2(median * calRatio);
  const calQ90 = round2(q90 * calRatio);
  const calQ95 = round2(q95 * calRatio);
  const calStdDev = round2(stdDev * calRatio);

  // Decoupled Sub-Engine Outputs (Priority Phase 2)
  const reliabilityScore = round2(
    clamp(
      primaryMin.pStart * 44 +
        primaryMin.p60Plus * 36 +
        Math.min(18, calQ10 * 5.2) -
        primaryMin.pNoPlay * 25,
      2,
      99
    )
  );
  const ceilingPts = round2(calQ90 * 0.52 + calQ95 * 0.48 + monteCarlo.p15Plus * 6.5);
  const ceilingScore = round2(
    clamp(
      (calQ90 / 16) * 44 +
        (calQ95 / 20) * 24 +
        monteCarlo.p10Plus * 70 +
        monteCarlo.p15Plus * 120 +
        (player.penaltiesOrder === 1 ? 5 : 0),
      4,
      99
    )
  );

  // الكابتن = أعلى نقاط متوقعة: تفوق على الصيغة المركّبة السابقة في الاختبار التاريخي
  const captainScore = calibratedXp;

  // Three Non-Distorting Ranking Utility Scores (consistent calibrated scale!)
  const safeScore = round2(
    calibratedXp * 0.72 +
      primaryMin.p60Plus * 2.4 +
      calQ10 * 0.45 -
      monteCarlo.p0 * 2.2
  );
  const balancedScore = round2(
    calibratedXp - 0.08 * calStdDev + 0.08 * calMedian + primaryMin.pStart * 0.4
  );
  const upsideScore = round2(
    calibratedXp * 0.5 +
      ceilingPts * 0.32 +
      monteCarlo.p10Plus * 7.5 +
      monteCarlo.p15Plus * 10.0 +
      (player.selectedByPercent < 15 ? 0.45 : 0)
  );

  const bonus: BonusDistribution = {
    p0: round3(b0 / trials),
    p1: round3(b1 / trials),
    p2: round3(b2 / trials),
    p3: round3(b3 / trials),
    expectedBps: round2(sumBps / trials),
    expectedBonus: round2(sumBonusPts / trials),
  };

  // Build per-fixture forecasts for GW+1..GW+5 when running full production simulation (trials >= 5000)
  let upcomingForecasts: FixtureMatchForecast[] | undefined = undefined;
  if (trials >= 5000 && player.upcomingFixtures.length > 0) {
    const fdrEstimateFromLambda = (lt: number, lo: number) => {
      const diff = lt - lo;
      if (diff >= 0.75) return 2;
      if (diff >= 0.15) return 3;
      if (diff <= -0.55) return 4;
      return 3;
    };
    const isKeeperOrDefPos = player.pos === 'GKP' || player.pos === 'DEF';
    const gPtsValLoc = GOAL_POINTS[player.pos];
    const csPtsValLoc = CS_POINTS[player.pos];
    const dcThreshLoc = player.pos === 'DEF' ? 10 : 12;

    upcomingForecasts = player.upcomingFixtures
      .filter((fx) => fx.gw >= targetGw && fx.gw <= targetGw + 4)
      .slice(0, 6)
      .map((fx, fxGlobalIdx) => {
        const isPostponed = Boolean(fx.postponedOrCancelled);
        const ana = calcAnalyticalFixture(fx, 0, gwFixtures.length > 1 && fx.gw === targetGw ? gwFixtures.length : 1, null);
        const fStr = ana.fStr;
        const md = ana.minDist;

        // Lightweight deterministic 250-trial fixture probability summary
        const miniTrials = 250;
        const miniScores = new Int16Array(miniTrials);
        if (!isPostponed && md.expectedMinutes > 0.05) {
          const joint = buildDixonColesJointTable(fStr.lambdaTeam, fStr.lambdaOpp, fit.rho);
          const fRng = createRng((player.id * 977) ^ (fx.gw * 131071) ^ (fxGlobalIdx + 17));
          for (let mt = 0; mt < miniTrials; mt++) {
            const uM = fRng();
            let mins = 0;
            const c0 = md.buckets.m0;
            const c1 = c0 + md.buckets.m1_29;
            const c2 = c1 + md.buckets.m30_59;
            const c3 = c2 + md.buckets.m60_79;
            if (uM < c0) mins = 0;
            else if (uM < c1) mins = 12 + Math.floor(fRng() * 17);
            else if (uM < c2) mins = 32 + Math.floor(fRng() * 26);
            else if (uM < c3) mins = 60 + Math.floor(fRng() * 19);
            else mins = 82 + Math.floor(fRng() * 9);
            if (mins === 0) continue;

            const uJ = fRng();
            let cIdx = 48;
            for (let ii = 0; ii < 49; ii++) {
              if (uJ <= joint.cdf[ii]) {
                cIdx = ii;
                break;
              }
            }
            const gT = Math.floor(cIdx / 7);
            const gO = cIdx % 7;
            const mRatio = mins / 90;
            let pG = 0;
            let pA = 0;
            if (gT > 0) {
              const expMG = (ana.npxgRateFull90 + ana.penGoalsExpFull90) * mRatio;
              const gSh = clamp(expMG / Math.max(0.32, fStr.lambdaTeam), 0, 0.78);
              for (let gg = 0; gg < gT; gg++) if (fRng() < gSh) pG++;
              const remG = gT - pG;
              if (remG > 0) {
                const aSh = clamp((ana.xaRateFull90 * mRatio) / Math.max(0.32, fStr.lambdaTeam - expMG), 0, 0.68);
                for (let gg = 0; gg < remG; gg++) if (fRng() < aSh) pA++;
              }
            }
            let gcP = 0;
            if (gO > 0) {
              if (mins >= 86) gcP = gO;
              else for (let gg = 0; gg < gO; gg++) if (fRng() < mRatio) gcP++;
            }
            const cs = mins >= 60 && gcP === 0 ? 1 : 0;
            const sv = player.pos === 'GKP' ? samplePoisson(ana.savesRateFull90 * mRatio, fRng) : 0;
            const dc = player.pos !== 'GKP' ? samplePoisson(rates.defCon90 * mRatio, fRng) : 0;
            const dcPts = dc >= dcThreshLoc ? 2 : 0;
            const yc = fRng() < rates.yc90 * mRatio ? 1 : 0;
            const estBonus = pG >= 2 ? 3 : pG === 1 && pA >= 1 ? 2 : cs && isKeeperOrDefPos ? (fRng() < 0.35 ? 2 : 0) : 0;
            miniScores[mt] = Math.max(
              0,
              (mins >= 60 ? 2 : 1) +
                pG * gPtsValLoc +
                pA * 3 +
                cs * csPtsValLoc +
                Math.floor(sv / 3) +
                dcPts +
                estBonus -
                (isKeeperOrDefPos ? Math.floor(gcP / 2) : 0) -
                yc
            );
          }
        }
        miniScores.sort();
        let m0 = 0, m2 = 0, m5 = 0, m10 = 0, m15 = 0;
        for (let i = 0; i < miniTrials; i++) {
          const s = miniScores[i];
          if (s === 0) m0++;
          if (s >= 2) m2++;
          if (s >= 5) m5++;
          if (s >= 10) m10++;
          if (s >= 15) m15++;
        }

        const isNextTargetSingle = fx.gw === targetGw && gwFixtures.length === 1;
        const fixRaw = isNextTargetSingle ? rawModelXp : round2(ana.xp);
        const fixCalibrated = isNextTargetSingle
          ? calibratedXp
          : fx.gw === targetGw && gwFixtures.length > 1
          ? round2((calibratedXp / Math.max(0.1, rawModelXp)) * ana.xp)
          : round2(
              Math.max(
                0,
                ensembleWeights.bias + futureSlope * ana.xp * futureScale
              )
            );

        const rotationRisk: 'low' | 'medium' | 'high' =
          md.pStart >= 0.82 && md.pEarlySub <= 0.16 ? 'low' : md.pStart >= 0.6 ? 'medium' : 'high';
        const cop = player.chanceOfPlaying;
        const injuryRisk: 'low' | 'medium' | 'high' =
          player.status === 'i' || player.status === 's' || (cop !== null && cop < 75)
            ? 'high'
            : cop !== null && cop < 100
            ? 'medium'
            : 'low';
        const minutesUncertainty: 'low' | 'medium' | 'high' =
          md.p60Plus >= 0.78 ? 'low' : md.p60Plus >= 0.5 ? 'medium' : 'high';

        const positiveDrivers: string[] = [];
        const negativeDrivers: string[] = [];
        if (isPostponed) {
          negativeDrivers.push('المباراة مؤجلة أو ملغاة حالياً (توقّع = 0.0)');
        } else {
          if (fx.isHome) positiveDrivers.push('مباراة على الأرض (ميزة الملعب Dixon-Coles)');
          if (fStr.lambdaTeam >= 1.65) positiveDrivers.push(`معدل تهديف مرتفع متوقع للفريق (${fStr.lambdaTeam} xG)`);
          if (fStr.teamCsProb >= 0.36 && (player.pos === 'GKP' || player.pos === 'DEF')) {
            positiveDrivers.push(`احتمال شباك نظيفة قوي (${Math.round(fStr.teamCsProb * 100)}%)`);
          }
          if (player.penaltiesOrder === 1) positiveDrivers.push('منفذ ركلات الجزاء الأساسي (+xG)');
          if (ana.components.defConProb >= 0.25) {
            positiveDrivers.push(`احتمال +2 DefCon (${Math.round(ana.components.defConProb * 100)}%)`);
          }
          if (fStr.lambdaOpp >= 1.75) {
            negativeDrivers.push(`خصم قوي هجومياً (${fStr.lambdaOpp} xG متوقع ضد فريقك)`);
          }
          if (rotationRisk !== 'low') {
            negativeDrivers.push(`احتمال عدم البدء أو استبدال مبكر (P60+ = ${Math.round(md.p60Plus * 100)}%)`);
          }
          if (injuryRisk !== 'low') {
            negativeDrivers.push(`تنبيه جاهزية بدنية (${cop ?? 50}%)`);
          }
        }

        return {
          gw: fx.gw,
          opponentId: fx.opponentId,
          opponentShort: fx.opponentShort,
          isHome: fx.isHome,
          fdr: (fx as { fdr?: number }).fdr ?? fdrEstimateFromLambda(fStr.lambdaTeam, fStr.lambdaOpp),
          kickoffTime: fx.kickoffTime,
          status: isPostponed ? 'postponed' : 'scheduled',
          lambdaTeam: fStr.lambdaTeam,
          lambdaOpp: fStr.lambdaOpp,
          teamCsProb: fStr.teamCsProb,
          over25Prob: fStr.over25Prob,
          expectedXp: fixCalibrated,
          rawModelXp: fixRaw,
          officialEpNext: fx.gw === targetGw ? officialEpNext : null,
          calibratedXp: fixCalibrated,
          isForecast: true as const,
          minutes: md,
          components: isNextTargetSingle
            ? {
                appearance: round2(sumAppPts / trials),
                goals: round2(sumGoalPts / trials),
                assists: round2(sumAssistPts / trials),
                cleanSheet: round2(sumCsPts / trials),
                bonus: round2(sumBonusPts / trials),
                defensiveContribution: round2(sumDefConPts / trials),
                saves: round2(sumSavePts / trials),
                deductions: round2(sumDeductions / trials),
                expectedGoals: round3(sumExpG / trials),
                expectedAssists: round3(sumExpA / trials),
                expectedGoalsConceded: round2(sumExpGc / trials),
                expectedSaves: round2(sumExpSaves / trials),
                defConProb: round3(sumDefConHits / (trials * precomps.length)),
              }
            : ana.components,
          probs: isNextTargetSingle
            ? {
                p0: monteCarlo.p0,
                p2Plus: monteCarlo.p2Plus,
                p5Plus: monteCarlo.p5Plus,
                p10Plus: monteCarlo.p10Plus,
                p15Plus: monteCarlo.p15Plus,
                q10: monteCarlo.q10,
                median: monteCarlo.median,
                q90: monteCarlo.q90,
              }
            : {
                p0: round3(m0 / miniTrials),
                p2Plus: round3(m2 / miniTrials),
                p5Plus: round3(m5 / miniTrials),
                p10Plus: round3(m10 / miniTrials),
                p15Plus: round3(m15 / miniTrials),
                q10: miniScores[Math.floor(0.1 * miniTrials)],
                median: miniScores[Math.floor(0.5 * miniTrials)],
                q90: miniScores[Math.floor(0.9 * miniTrials)],
              },
          riskFactors: {
            rotationRisk,
            injuryRisk,
            minutesUncertainty,
            positiveDrivers,
            negativeDrivers,
          },
        };
      });
  }

  return {
    nextGw: targetGw,
    matchesCount: gwFixtures.length,
    isBlank: false,
    isDouble: gwFixtures.length > 1,
    rawModelXp,
    officialEpNext,
    calibratedXp,
    horizon3Xp: round2(calibratedXp + future3Xp),
    horizon5Xp: round2(calibratedXp + future5Xp),
    minutes: aggregatedMinutes,
    components: {
      appearance: round2(sumAppPts / trials),
      goals: round2(sumGoalPts / trials),
      assists: round2(sumAssistPts / trials),
      cleanSheet: round2(sumCsPts / trials),
      bonus: round2(sumBonusPts / trials),
      defensiveContribution: round2(sumDefConPts / trials),
      saves: round2(sumSavePts / trials),
      deductions: round2(sumDeductions / trials),
      expectedGoals: round3(sumExpG / trials),
      expectedAssists: round3(sumExpA / trials),
      expectedGoalsConceded: round2(sumExpGc / trials),
      expectedSaves: round2(sumExpSaves / trials),
      defConProb: round3(sumDefConHits / (trials * precomps.length)),
    },
    bonus,
    monteCarlo,
    fixtureEstimates,
    upcomingForecasts,
    safeScore,
    balancedScore,
    upsideScore,
    ceilingScore,
    ceilingPts,
    reliabilityScore,
    roleAdjustedThreat: rates.roleAdjustedThreat,
    momentumIndex: rates.momentumIndex,
    captainScore,
    tacticalMatchup: primaryMatchup,
  };
}

/**
 * Fits constrained Ridge stacking weights [wRawModel, wOfficialEp, bias]
 * strictly on out-of-sample (rawModelXp, officialEpNext) -> actualPoints pairs,
 * prioritizing independent modeling (capping official ep_next weight <= 0.32).
 */
export function fitStackingWeights(
  samples: Array<{ rawXp: number; epNext: number; actual: number }>,
  gwsUsed: number
): LearnedEnsembleWeights {
  const valid = samples.filter((s) => s.epNext > 0 && Number.isFinite(s.rawXp) && Number.isFinite(s.actual));
  if (valid.length < 30) {
    return {
      wRawModel: 0.85,
      wOfficialEp: 0.15,
      bias: 0,
      trainedSamples: valid.length,
      trainedGws: gwsUsed,
      outOfSampleMae: 0,
      method: 'Cold-Start Independent Prior (Insufficient OOS rows)',
    };
  }

  let bestW1 = 0.85;
  let bestW2 = 0.15;
  let bestBias = 0;
  let bestLoss = Infinity;
  const ridge = 0.035;

  for (let w1 = 0.60; w1 <= 1.06; w1 += 0.04) {
    for (let w2 = 0.0; w2 <= Math.min(0.32, 1.06 - w1); w2 += 0.04) {
      if (w1 + w2 < 0.86) continue;
      let meanErr = 0;
      for (const s of valid) {
        meanErr += s.actual - (w1 * s.rawXp + w2 * s.epNext);
      }
      const bias = clamp(meanErr / valid.length, -0.22, 0.22);
      let mse = 0;
      for (const s of valid) {
        const pred = Math.max(0, bias + w1 * s.rawXp + w2 * s.epNext);
        const e = pred - s.actual;
        mse += e * e;
      }
      const loss = mse / valid.length + ridge * (Math.pow(w1 - 0.86, 2) + Math.pow(w2 - 0.14, 2));
      if (loss < bestLoss) {
        bestLoss = loss;
        bestW1 = round3(w1);
        bestW2 = round3(w2);
        bestBias = round3(bias);
      }
    }
  }

  const c1 = bestW1;
  const c2 = bestW2;
  for (let w1 = Math.max(0.60, c1 - 0.03); w1 <= Math.min(1.06, c1 + 0.03); w1 += 0.01) {
    for (let w2 = Math.max(0, c2 - 0.03); w2 <= Math.min(0.32, Math.min(1.06 - w1, c2 + 0.03)); w2 += 0.01) {
      if (w1 + w2 < 0.86) continue;
      let meanErr = 0;
      for (const s of valid) {
        meanErr += s.actual - (w1 * s.rawXp + w2 * s.epNext);
      }
      const bias = clamp(meanErr / valid.length, -0.22, 0.22);
      let mse = 0;
      for (const s of valid) {
        const pred = Math.max(0, bias + w1 * s.rawXp + w2 * s.epNext);
        const e = pred - s.actual;
        mse += e * e;
      }
      const loss = mse / valid.length + ridge * (Math.pow(w1 - 0.86, 2) + Math.pow(w2 - 0.14, 2));
      if (loss < bestLoss) {
        bestLoss = loss;
        bestW1 = round3(w1);
        bestW2 = round3(w2);
        bestBias = round3(bias);
      }
    }
  }

  let maeSum = 0;
  for (const s of valid) {
    const pred = Math.max(0, bestBias + bestW1 * s.rawXp + bestW2 * s.epNext);
    maeSum += Math.abs(pred - s.actual);
  }

  return {
    wRawModel: bestW1,
    wOfficialEp: bestW2,
    bias: bestBias,
    trainedSamples: valid.length,
    trainedGws: gwsUsed,
    outOfSampleMae: round3(maeSum / valid.length),
    method: 'Walk-Forward Independent Ridge Stacking (EP Capped <= 32%)',
  };
}

/**
 * Attaches complete probabilistic 10,000-MC predictions, tactical matchups,
 * isotonic probability calibration, and Dixon-Coles ratings to BootstrapPayload players.
 */
export function attachPredictionsToBootstrap(params: {
  teams: TeamInfo[];
  teamByCode?: Map<number, TeamInfo>;
  players: Player[];
  fixtures: FixtureItem[];
  nextGw: number;
  espnPostponedPairKeys?: Set<string>;
  playerStatHistoryById: Map<number, Array<Record<string, string>>>;
  matchesByGw?: Map<number, Array<Record<string, string>>>;
  pmsByGw?: Map<number, Array<Record<string, string>>>;
  defConByPlayerGw?: Map<string, number>;
  learnedWeights: LearnedEnsembleWeights;
  calibrators?: ProbabilityCalibrators;
  trials?: number;
  /** أسعار ما قبل المباراة للجولة القادمة (اختياري) */
  marketQuotes?: MarketQuote[];
}): {
  playersWithPredictions: Player[];
  dixonColesRatings: DixonColesTeamRating[];
} {
  const {
    teams,
    teamByCode,
    players,
    fixtures,
    nextGw,
    espnPostponedPairKeys,
    playerStatHistoryById,
    matchesByGw,
    pmsByGw,
    defConByPlayerGw,
    learnedWeights,
    calibrators,
    trials = 10000,
  } = params;

  const resolvedTeamByCode = teamByCode || new Map(teams.map((t) => [t.code, t]));

  // Map (gw:homeId:awayId) -> match xG strictly before nextGw
  const matchXgLookup = new Map<string, { homeXg: number | null; awayXg: number | null }>();
  if (matchesByGw) {
    for (const [gw, mRows] of matchesByGw.entries()) {
      if (gw >= nextGw) continue;
      for (const m of mRows) {
        const ht = resolvedTeamByCode.get(Number(m.home_team || 0));
        const at = resolvedTeamByCode.get(Number(m.away_team || 0));
        if (!ht || !at) continue;
        const hxg = m.home_expected_goals_xg !== '' && m.home_expected_goals_xg !== undefined ? Number(m.home_expected_goals_xg) : null;
        const axg = m.away_expected_goals_xg !== '' && m.away_expected_goals_xg !== undefined ? Number(m.away_expected_goals_xg) : null;
        matchXgLookup.set(`${gw}:${ht.id}:${at.id}`, {
          homeXg: hxg !== null && Number.isFinite(hxg) ? hxg : null,
          awayXg: axg !== null && Number.isFinite(axg) ? axg : null,
        });
      }
    }
  }

  const finishedMatches: HistoricalMatchRecord[] = [];
  for (const f of fixtures) {
    if (f.finished && f.event !== null && f.event < nextGw && f.teamHScore !== null && f.teamAScore !== null) {
      const mxg = matchXgLookup.get(`${f.event}:${f.teamH}:${f.teamA}`);
      finishedMatches.push({
        gw: f.event,
        homeTeamId: f.teamH,
        awayTeamId: f.teamA,
        homeGoals: f.teamHScore,
        awayGoals: f.teamAScore,
        homeXg: mxg?.homeXg ?? null,
        awayXg: mxg?.awayXg ?? null,
      });
    }
  }

  const fit = fitDixonColesModel(teams, finishedMatches, nextGw);
  if (params.marketQuotes?.length) {
    fit.market = buildMarketGoals(params.marketQuotes, teams, fixtures.filter((f) => f.event === nextGw));
  }
  const dixonColesRatings = buildDixonColesRatingsList(teams, fit);
  const teamById = new Map(teams.map((t) => [t.id, t]));

  const { map: teamProfiles } = buildLeakFreeTeamTacticalMap({
    teams,
    teamByCode: resolvedTeamByCode,
    matchesByGw,
    maxGwExclusive: nextGw,
  });
  const { map: optaByPlayerGw } = buildOptaByPlayerGw(pmsByGw, nextGw);

  const playersWithPredictions = players.map((p) => {
    const rawRows = playerStatHistoryById.get(p.id) || [];
    const { history } = buildPerGwHistoryFeatures({
      playerId: p.id,
      statRows: rawRows,
      maxGwExclusive: nextGw,
      optaByPlayerGw,
      defConByPlayerGw,
    });

    const enrichedUpcoming = p.upcomingFixtures.map((uf) => {
      const homeId = uf.isHome ? p.teamId : uf.opponentId;
      const awayId = uf.isHome ? uf.opponentId : p.teamId;
      const homeShort = teamById.get(homeId)?.shortName || '';
      const awayShort = teamById.get(awayId)?.shortName || '';
      const postponedOrCancelled = espnPostponedPairKeys?.has(`${homeShort}_${awayShort}`) ?? false;
      return { ...uf, postponedOrCancelled };
    });

    const prediction = simulatePlayerGameweek(
      { ...p, upcomingFixtures: enrichedUpcoming },
      history,
      fit,
      p.teamId,
      nextGw,
      learnedWeights,
      trials,
      { teamProfiles, calibrators }
    );

    return {
      ...p,
      prediction,
    };
  });

  return { playersWithPredictions, dixonColesRatings };
}
