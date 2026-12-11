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
  TeamInfo,
} from '../src/types/fpl.ts';

export interface HistoricalMatchRecord {
  gw: number;
  homeTeamId: number;
  awayTeamId: number;
  homeGoals: number;
  awayGoals: number;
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
  chancesCreated: number | null;
}

export interface DixonColesFit {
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
    const w = Math.exp(-0.045 * age);
    totalGoals += (m.homeGoals + m.awayGoals) * w;
    homeGoalsW += m.homeGoals * w;
    awayGoalsW += m.awayGoals * w;
    totalWeight += w;
    matchesUsedByTeam.set(m.homeTeamId, (matchesUsedByTeam.get(m.homeTeamId) || 0) + 1);
    matchesUsedByTeam.set(m.awayTeamId, (matchesUsedByTeam.get(m.awayTeamId) || 0) + 1);
    return { ...m, w };
  });

  const avgTeamGoals = clamp(totalGoals / Math.max(1e-6, 2 * totalWeight), 1.05, 1.75);
  let mu = Math.log(Math.max(0.8, awayGoalsW / Math.max(1e-6, totalWeight)));
  let homeAdv = clamp(
    Math.log(Math.max(0.5, homeGoalsW / Math.max(1e-6, awayGoalsW))),
    0.05,
    0.34
  );

  // Regularized Multiplicative Poisson / Log-Linear Iterative Fitting
  const priorWeight = 3.2; // Shrinkage strength toward prior (Bayesian regularization)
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
          obsGoals += m.w * m.homeGoals;
          expDenom += m.w * Math.exp(mu + homeAdv + defAway);
        } else if (m.awayTeamId === t.id) {
          const defHome = defense.get(m.homeTeamId) || 0;
          obsGoals += m.w * m.awayGoals;
          expDenom += m.w * Math.exp(mu + defHome);
        }
      }
      const nextAtk = clamp(Math.log(Math.max(0.25, obsGoals / Math.max(1e-6, expDenom))), -0.75, 0.75);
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
          obsConceded += m.w * m.awayGoals;
          expDenom += m.w * Math.exp(mu + atkAway);
        } else if (m.awayTeamId === t.id) {
          const atkHome = attack.get(m.homeTeamId) || 0;
          obsConceded += m.w * m.homeGoals;
          expDenom += m.w * Math.exp(mu + homeAdv + atkHome);
        }
      }
      const nextDef = clamp(
        Math.log(Math.max(0.25, obsConceded / Math.max(1e-6, expDenom))),
        -0.75,
        0.75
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
      hObs += m.w * m.homeGoals;
      hPred += m.w * Math.exp(atkH + defA);
      aObs += m.w * m.awayGoals;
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

  const lambdaTeam = clamp(
    Math.exp(fit.mu + (isHome ? fit.homeAdv : 0) + atkT + defO),
    0.35,
    3.6
  );
  const lambdaOpp = clamp(
    Math.exp(fit.mu + (isHome ? 0 : fit.homeAdv) + atkO + defT),
    0.35,
    3.6
  );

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
 * Priority #1: Independent Probabilistic Playing-Time Model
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

  // Chronological recent GW features
  const recent = history.slice(-6);
  let wStartSum = 0;
  let wAppSum = 0;
  let wTotal = 0;
  let w60GivenStartNum = 0;
  let w60GivenStartDen = 0;
  let wMinWhenStartNum = 0;
  let wSubMinNum = 0;
  let wSubCount = 0;

  for (let i = 0; i < recent.length; i++) {
    const r = recent[i];
    const age = recent.length - 1 - i;
    const w = Math.exp(-0.28 * age);
    const started = r.starts > 0 || r.minutes >= 58;
    const played = r.minutes > 0;
    wStartSum += w * (started ? 1 : 0);
    wAppSum += w * (played ? 1 : 0);
    wTotal += w;

    if (started) {
      w60GivenStartNum += w * (r.minutes >= 60 ? 1 : 0);
      w60GivenStartDen += w;
      wMinWhenStartNum += w * clamp(r.minutes, 45, 90);
    } else if (played) {
      wSubMinNum += w * clamp(r.minutes, 1, 45);
      wSubCount += w;
    }
  }

  // Season baseline with Empirical Bayes prior
  const totalGwsPlayed = Math.max(1, history.length);
  const seasonStartRate = clamp(player.starts / totalGwsPlayed, 0, 1);
  const seasonAppRate = clamp(
    history.filter((h) => h.minutes > 0).length / totalGwsPlayed,
    seasonStartRate,
    1
  );

  // If no history rows (fallback on official bootstrap), derive from minutes & starts
  let baseStartProb =
    wTotal > 0
      ? (wStartSum + 2.2 * seasonStartRate) / (wTotal + 2.2)
      : player.starts > 0
      ? clamp(player.minutes / Math.max(90, totalGwsPlayed * 78), 0.15, 0.94)
      : player.minutes >= 30
      ? 0.25
      : 0.08;

  let baseAppProb =
    wTotal > 0
      ? (wAppSum + 2.0 * seasonAppRate) / (wTotal + 2.0)
      : player.minutes >= 90
      ? Math.max(baseStartProb + 0.08, 0.6)
      : 0.2;

  // Apply injury/doubt availability + realistic PL surprise rotation / illness ceiling
  const maxStartCap = player.pos === 'GKP' ? 0.975 : 0.94;
  const maxAppCap = player.pos === 'GKP' ? 0.985 : 0.965;
  baseStartProb = clamp(baseStartProb * availProb, 0, maxStartCap);
  baseAppProb = clamp(Math.max(baseStartProb, baseAppProb * availProb), baseStartProb, maxAppCap);

  // Fixture congestion / 2nd DGW fixture rotation adjustment
  let congestionFactor = 1.0;
  if (fixtureIndexInGw > 0) {
    // Second match in DGW carries real rotation risk for outfield players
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

  // Conditional >=60 completion probability given a start
  const posLatePrior =
    player.pos === 'GKP' ? 0.975 : player.pos === 'DEF' ? 0.875 : player.pos === 'MID' ? 0.785 : 0.75;
  const lateMaxCap = player.pos === 'GKP' ? 0.985 : 0.945;
  const pLateSubGivenStart = clamp(
    (w60GivenStartNum + 3.0 * posLatePrior) / (w60GivenStartDen + 3.0),
    0.45,
    lateMaxCap
  );
  const pEarlySubGivenStart = clamp(1 - pLateSubGivenStart, 0.015, 0.55);

  const avgStartMin =
    w60GivenStartDen > 0
      ? clamp(wMinWhenStartNum / w60GivenStartDen, 60, 88.5)
      : player.pos === 'GKP'
      ? 89.0
      : player.pos === 'DEF'
      ? 83.5
      : 77.5;

  const avgSubMin = wSubCount > 0 ? clamp(wSubMinNum / wSubCount, 10, 32) : 19;

  // Split into discrete time buckets summing to 1.0
  const m0 = pNoPlay;
  const m1_29 = pSub * 0.78;
  const m30_59 = pSub * 0.22 + pStart * pEarlySubGivenStart;
  const share80Plus = clamp((avgStartMin - 68) / 21, 0.2, 0.9);
  const m80_90 = pStart * pLateSubGivenStart * share80Plus;
  const m60_79 = pStart * pLateSubGivenStart * (1 - share80Plus);

  const p60Plus = clamp(m60_79 + m80_90, 0, 1);
  const pEarlySub = clamp(pStart * pEarlySubGivenStart, 0, 1);
  const pLateSub = clamp(pStart * pLateSubGivenStart, 0, 1);

  const expectedMinutes = clamp(
    m1_29 * Math.min(26, avgSubMin) +
      m30_59 * 44 +
      m60_79 * 69 +
      m80_90 * 87,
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
 * Computes Bayesian-shrunk per-90 attacking/defensive rates for a player from historical stats.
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

  // Recent 5-GW recency-weighted xG & xA per 90
  const recent = history.slice(-5);
  let recMin = 0;
  let recXg = 0;
  let recXa = 0;
  let recDefCon = 0;
  let recDefConMin = 0;
  let recShots = 0;
  let recChances = 0;

  for (let i = 0; i < recent.length; i++) {
    const r = recent[i];
    if (r.minutes <= 0) continue;
    const w = Math.exp(-0.2 * (recent.length - 1 - i));
    recMin += r.minutes * w;
    recXg += r.xg * w;
    recXa += r.xa * w;
    if (r.defCon !== null) {
      recDefCon += r.defCon * w;
      recDefConMin += r.minutes * w;
    }
    if (r.shots !== null) recShots += r.shots * w;
    if (r.chancesCreated !== null) recChances += r.chancesCreated * w;
  }

  // Separate estimated historical penalty xG from non-penalty xG (~0.78 per penalty taken)
  const isPrimaryPen = player.penaltiesOrder === 1;
  const estSeasonPenXg = isPrimaryPen ? Math.min(player.xg * 0.45, n90 * 0.1) : 0;
  const seasonNpxg = Math.max(0, player.xg - estSeasonPenXg);

  // Shrinkage prior weight in 90-minute equivalents: requires substantial sample before trusting raw rate
  const priorKGoals = player.pos === 'FWD' ? 8.5 : player.pos === 'MID' ? 9.5 : 12.0;
  const posPriorXg = POS_NPXG_PRIOR[player.pos];
  const seasonPostNpxg90 = (seasonNpxg + priorKGoals * posPriorXg) / (n90 + priorKGoals);

  const recN90 = recMin / 90;
  const recPostNpxg90 =
    recN90 > 0.5
      ? (Math.max(0, recXg - (isPrimaryPen ? recN90 * 0.08 : 0)) + 4.5 * seasonPostNpxg90) /
        (recN90 + 4.5)
      : seasonPostNpxg90;

  // Subtle shot-volume stabilization if granular shot data is available
  const shotRate90 = recN90 >= 1 ? recShots / recN90 : 0;
  const shotSignal = shotRate90 > 0 ? clamp(shotRate90 * 0.095, 0.02, 0.55) : seasonPostNpxg90;

  const npxg90 = clamp(
    seasonPostNpxg90 * 0.62 + recPostNpxg90 * 0.28 + shotSignal * 0.1,
    0.001,
    0.82
  );

  // Penalty contribution per team expected goal (~7.5% of a club's expected goals come from penalties)
  const penGoalsPerTeamGoal =
    player.penaltiesOrder === 1 ? 0.085 : player.penaltiesOrder === 2 ? 0.012 : 0;

  // Bayesian-shrunk xA/90
  const priorKAssists = 10.5;
  const posPriorXa = POS_XA_PRIOR[player.pos];
  const seasonPostXa90 = (player.xa + priorKAssists * posPriorXa) / (n90 + priorKAssists);
  const recPostXa90 =
    recN90 > 0.5 ? (recXa + 4.5 * seasonPostXa90) / (recN90 + 4.5) : seasonPostXa90;

  const chancesSignal =
    recN90 >= 1 && recChances > 0 ? clamp((recChances / recN90) * 0.11, 0.02, 0.45) : seasonPostXa90;
  const setPieceAssistBoost =
    (player.cornersOrder === 1 ? 0.032 : 0) + (player.freekicksOrder === 1 ? 0.014 : 0);

  const xa90 = clamp(
    seasonPostXa90 * 0.62 + recPostXa90 * 0.25 + chancesSignal * 0.13 + setPieceAssistBoost,
    0.002,
    0.58
  );

  // Defensive Contributions (2025/26+ Official FPL Rules: DEF>=10 => +2, MID/FWD>=12 => +2)
  const posDefPrior = POS_DEFCON_PRIOR_90[player.pos];
  const defN90 = recDefConMin / 90;
  const defCon90 =
    defN90 > 0.5
      ? clamp((recDefCon + 3.5 * posDefPrior) / (defN90 + 3.5), 0.3, 14.5)
      : posDefPrior;

  // Goalkeeper Saves / 90
  const saves90 =
    player.pos === 'GKP'
      ? clamp((player.saves + 4.0 * 3.1) / (n90 + 4.0), 1.6, 5.2)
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
    (nonEventBpsSum + 5.0 * POS_BASE_BPS_90[player.pos]) / (nonEventN90 + 5.0),
    4,
    18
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
  trials = 10000
): PlayerPrediction {
  const rates = computePlayerPosteriorRates(player, history);
  const gwFixtures = player.upcomingFixtures.filter(
    (f) => f.gw === targetGw && !f.postponedOrCancelled
  );

  // Estimate future 3GW / 5GW projections analytically from fixture estimates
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
    savesRateFull90: number;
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
    if (fix.postponedOrCancelled || minDist.expectedMinutes <= 0.01) {
      return {
        fStr,
        minDist,
        xp: 0,
        npxgRateFull90: 0,
        penGoalsExpFull90: 0,
        xaRateFull90: 0,
        savesRateFull90: 0,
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
    const minShare = minDist.expectedMinutes / 90;
    const teamAttackRatio = clamp(fStr.lambdaTeam / fit.leagueAvgGoalsPerTeam, 0.45, 2.2);
    const oppAttackRatio = clamp(fStr.lambdaOpp / fit.leagueAvgGoalsPerTeam, 0.45, 2.2);

    const npxgRateFull90 = rates.npxg90 * Math.pow(teamAttackRatio, 0.85);
    const penGoalsExpFull90 = rates.penGoalsPerTeamGoal * fStr.lambdaTeam;
    const xaRateFull90 = rates.xa90 * Math.pow(teamAttackRatio, 0.82) * 0.92;
    const savesRateFull90 =
      player.pos === 'GKP' ? rates.saves90 * Math.pow(oppAttackRatio, 0.55) : 0;

    const expG = (npxgRateFull90 + penGoalsExpFull90) * minShare;
    const expA = xaRateFull90 * minShare;
    const appPts = minDist.p60Plus * 2 + (1 - minDist.pNoPlay - minDist.p60Plus) * 1;
    const gPts = expG * GOAL_POINTS[player.pos];
    const aPts = expA * 3;
    const csPts = minDist.p60Plus * fStr.teamCsProb * CS_POINTS[player.pos];
    const expSaves = player.pos === 'GKP' ? savesRateFull90 * minShare : 0;
    const savePts = player.pos === 'GKP' ? expSaves / 3.15 : 0;

    // DefCon threshold probability (+2 if >= 10 DEF, >= 12 MID/FWD)
    const expDc = rates.defCon90 * minShare;
    const dcThresh = player.pos === 'DEF' ? 10 : 12;
    let dcProb = 0;
    if (player.pos !== 'GKP' && expDc > 0.5) {
      let cdfUnder = 0;
      for (let k = 0; k < dcThresh; k++) cdfUnder += poissonPmf(k, expDc);
      dcProb = clamp(1 - cdfUnder, 0, 0.85);
    }
    const defConPts = 2 * dcProb;

    // Expected GC deduction (GKP/DEF)
    let gcDeduct = 0;
    if (player.pos === 'GKP' || player.pos === 'DEF') {
      const lamGc = fStr.lambdaOpp * minShare;
      for (let k = 2; k <= 7; k++) {
        gcDeduct += poissonPmf(k, lamGc) * Math.floor(k / 2);
      }
    }
    const cardDeduct = (rates.yc90 * 1 + rates.rc90 * 3) * minShare;
    const bpsBonusEst = clamp(
      (expG * 0.72 +
        expA * 0.42 +
        minDist.p60Plus * fStr.teamCsProb * (player.pos === 'DEF' || player.pos === 'GKP' ? 0.48 : 0.1) +
        savePts * 0.25 +
        (rates.bpsBase90 - 9) * 0.03) *
        (1 - minDist.pNoPlay),
      0,
      1.95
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
      savesRateFull90,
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
    const h3Raw = h3Fixtures.reduce(
      (s, fx) => s + calcAnalyticalFixture(fx, 0, 1, null).xp,
      0
    );
    const h5Raw = h5Fixtures.reduce(
      (s, fx) => s + calcAnalyticalFixture(fx, 0, 1, null).xp,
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
    };
  }

  // Build per-fixture simulation precomputations for target GW
  const precomps: FixtureSimPrecomp[] = [];
  const fixtureEstimates: FixtureStrengthEstimate[] = [];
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
    const joint = buildDixonColesJointTable(fStr.lambdaTeam, fStr.lambdaOpp, fit.rho);

    const teamAttackRatio = clamp(fStr.lambdaTeam / fit.leagueAvgGoalsPerTeam, 0.45, 2.2);
    const oppAttackRatio = clamp(fStr.lambdaOpp / fit.leagueAvgGoalsPerTeam, 0.45, 2.2);

    precomps.push({
      minutesDist: minDist,
      jointCdf: joint.cdf,
      lambdaTeam: fStr.lambdaTeam,
      lambdaOpp: fStr.lambdaOpp,
      teamCsProb: fStr.teamCsProb,
      npxgRateFull90: rates.npxg90 * Math.pow(teamAttackRatio, 0.85),
      penGoalsExpFull90: rates.penGoalsPerTeamGoal * fStr.lambdaTeam,
      xaRateFull90: rates.xa90 * Math.pow(teamAttackRatio, 0.82) * 0.92,
      defConRateFull90: rates.defCon90,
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

      // 3. Conditional Goals & Assists coupled positively with gTeam
      const teamGoalFactor = clamp((0.35 + gTeam) / (0.35 + fx.lambdaTeam), 0.25, 2.8);
      const gLambda = (fx.npxgRateFull90 * teamGoalFactor + fx.penGoalsExpFull90 * teamGoalFactor) * minRatio;
      let pGoals = samplePoisson(gLambda, rand);
      if (pGoals > gTeam) pGoals = gTeam;

      const remainingTeamGoals = Math.max(0, gTeam - pGoals);
      const assistFactor = clamp((0.35 + remainingTeamGoals) / (0.35 + fx.lambdaTeam), 0.2, 2.7);
      let pAssists = samplePoisson(fx.xaRateFull90 * assistFactor * minRatio, rand);
      if (pAssists > remainingTeamGoals) pAssists = remainingTeamGoals;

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

      let bonusPts = 0;
      if (trialBps >= bonus3Cut) bonusPts = 3;
      else if (trialBps >= bonus2Cut) bonusPts = 2;
      else if (trialBps >= bonus1Cut) bonusPts = 1;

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
  const calibratedXp =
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
      : rawModelXp;

  // Horizon 3 & 5 GW calibrated projections (next GW uses MC mean + stacking, future GWs use analytical fixture model)
  const future3 = player.upcomingFixtures.filter(
    (f) => f.gw > targetGw && f.gw <= targetGw + 2 && !f.postponedOrCancelled
  );
  const future5 = player.upcomingFixtures.filter(
    (f) => f.gw > targetGw && f.gw <= targetGw + 4 && !f.postponedOrCancelled
  );
  const future3Xp = future3.reduce((s, fx) => s + calcAnalyticalFixture(fx, 0, 1, null).xp, 0);
  const future5Xp = future5.reduce((s, fx) => s + calcAnalyticalFixture(fx, 0, 1, null).xp, 0);

  const monteCarlo: MonteCarloSummary = {
    trials,
    mean: rawModelXp,
    median: quantile(0.5),
    stdDev: round2(stdDev),
    p0: round3(c0 / trials),
    p2Plus: round3(c2 / trials),
    p5Plus: round3(c5 / trials),
    p10Plus: round3(c10 / trials),
    p15Plus: round3(c15 / trials),
    q10: quantile(0.1),
    q25: quantile(0.25),
    q75: quantile(0.75),
    q90: quantile(0.9),
    histogram: Array.from(histCounts).map((cnt) => round3(cnt / trials)),
  };

  // Three Non-Distorting Ranking Utility Scores (do NOT alter calibratedXp!)
  const safeScore = round2(
    calibratedXp * 0.72 +
      primaryMin.p60Plus * 2.4 +
      monteCarlo.q10 * 0.45 -
      monteCarlo.p0 * 2.2
  );
  const balancedScore = round2(
    calibratedXp - 0.1 * stdDev + 0.08 * monteCarlo.median + primaryMin.pStart * 0.4
  );
  const upsideScore = round2(
    calibratedXp * 0.55 +
      monteCarlo.q90 * 0.32 +
      monteCarlo.p10Plus * 7.5 +
      monteCarlo.p15Plus * 8.0 +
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
            const tGF = clamp((0.35 + gT) / (0.35 + fStr.lambdaTeam), 0.25, 2.8);
            const pG = Math.min(gT, samplePoisson((ana.npxgRateFull90 + ana.penGoalsExpFull90) * tGF * mRatio, fRng));
            const remG = Math.max(0, gT - pG);
            const aGF = clamp((0.35 + remG) / (0.35 + fStr.lambdaTeam), 0.2, 2.7);
            const pA = Math.min(remG, samplePoisson(ana.xaRateFull90 * aGF * mRatio, fRng));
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
          : round2(ana.xp);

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
  };
}

/**
 * Fits constrained Ridge / non-negative stacking weights [wRawModel, wOfficialEp, bias]
 * on out-of-sample (rawModelXp, officialEpNext) -> actualPoints pairs.
 */
export function fitStackingWeights(
  samples: Array<{ rawXp: number; epNext: number; actual: number }>,
  gwsUsed: number
): LearnedEnsembleWeights {
  const valid = samples.filter((s) => s.epNext > 0 && Number.isFinite(s.rawXp) && Number.isFinite(s.actual));
  if (valid.length < 30) {
    return {
      wRawModel: 0.65,
      wOfficialEp: 0.35,
      bias: 0,
      trainedSamples: valid.length,
      trainedGws: gwsUsed,
      outOfSampleMae: 0,
      method: 'Cold-Start Ridge Prior (Insufficient OOS rows)',
    };
  }

  // Simplex-near-convex Ridge stacking: keeps w1 + w2 in [0.85, 1.04] and |bias| <= 0.12
  // so elite ceilings aren't squashed toward a flat intercept
  let bestW1 = 0.72;
  let bestW2 = 0.25;
  let bestBias = 0;
  let bestLoss = Infinity;
  const ridge = 0.03;

  for (let w1 = 0.35; w1 <= 1.02; w1 += 0.05) {
    for (let w2 = 0.0; w2 <= 1.04 - w1; w2 += 0.05) {
      if (w1 + w2 < 0.85) continue;
      let meanErr = 0;
      for (const s of valid) {
        meanErr += s.actual - (w1 * s.rawXp + w2 * s.epNext);
      }
      const bias = clamp(meanErr / valid.length, -0.12, 0.12);
      let mse = 0;
      for (const s of valid) {
        const pred = Math.max(0, bias + w1 * s.rawXp + w2 * s.epNext);
        const e = pred - s.actual;
        mse += e * e;
      }
      const loss = mse / valid.length + ridge * (Math.pow(w1 - 0.72, 2) + Math.pow(w2 - 0.25, 2));
      if (loss < bestLoss) {
        bestLoss = loss;
        bestW1 = round3(w1);
        bestW2 = round3(w2);
        bestBias = round3(bias);
      }
    }
  }

  // Fine-tune +/- 0.04 at 0.01 step
  const c1 = bestW1;
  const c2 = bestW2;
  for (let w1 = Math.max(0.35, c1 - 0.04); w1 <= Math.min(1.02, c1 + 0.04); w1 += 0.01) {
    for (let w2 = Math.max(0, c2 - 0.04); w2 <= Math.min(1.04 - w1, c2 + 0.04); w2 += 0.01) {
      if (w1 + w2 < 0.85) continue;
      let meanErr = 0;
      for (const s of valid) {
        meanErr += s.actual - (w1 * s.rawXp + w2 * s.epNext);
      }
      const bias = clamp(meanErr / valid.length, -0.12, 0.12);
      let mse = 0;
      for (const s of valid) {
        const pred = Math.max(0, bias + w1 * s.rawXp + w2 * s.epNext);
        const e = pred - s.actual;
        mse += e * e;
      }
      const loss = mse / valid.length + ridge * (Math.pow(w1 - 0.72, 2) + Math.pow(w2 - 0.25, 2));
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
    method: 'Walk-Forward Non-Negative Ridge Stacking',
  };
}

/**
 * Attaches complete probabilistic 10,000-MC predictions and Dixon-Coles ratings to BootstrapPayload players.
 */
export function attachPredictionsToBootstrap(params: {
  teams: TeamInfo[];
  players: Player[];
  fixtures: FixtureItem[];
  nextGw: number;
  espnPostponedPairKeys?: Set<string>;
  playerStatHistoryById: Map<number, Array<Record<string, string>>>;
  defConByPlayerGw?: Map<string, number>;
  learnedWeights: LearnedEnsembleWeights;
  trials?: number;
}): {
  playersWithPredictions: Player[];
  dixonColesRatings: DixonColesTeamRating[];
} {
  const {
    teams,
    players,
    fixtures,
    nextGw,
    espnPostponedPairKeys,
    playerStatHistoryById,
    defConByPlayerGw,
    learnedWeights,
    trials = 10000,
  } = params;

  const finishedMatches: HistoricalMatchRecord[] = [];
  for (const f of fixtures) {
    if (f.finished && f.event !== null && f.teamHScore !== null && f.teamAScore !== null) {
      finishedMatches.push({
        gw: f.event,
        homeTeamId: f.teamH,
        awayTeamId: f.teamA,
        homeGoals: f.teamHScore,
        awayGoals: f.teamAScore,
      });
    }
  }

  const fit = fitDixonColesModel(teams, finishedMatches, nextGw);
  const dixonColesRatings = buildDixonColesRatingsList(teams, fit);
  const teamById = new Map(teams.map((t) => [t.id, t]));

  const playersWithPredictions = players.map((p) => {
    const rawRows = playerStatHistoryById.get(p.id) || [];
    const history: PlayerGwSnapshotFeature[] = [];
    for (let i = 0; i < rawRows.length; i++) {
      const cur = rawRows[i];
      const prev = i > 0 ? rawRows[i - 1] : null;
      const gw = Number(cur.gw || 0);
      if (gw >= nextGw) continue; // Strictly before target GW
      const dMin = Math.max(0, Number(cur.minutes || 0) - (prev ? Number(prev.minutes || 0) : 0));
      const dStarts = Math.max(0, Number(cur.starts || 0) - (prev ? Number(prev.starts || 0) : 0));
      const dXg = Math.max(
        0,
        Number(cur.expected_goals || 0) - (prev ? Number(prev.expected_goals || 0) : 0)
      );
      const dXa = Math.max(
        0,
        Number(cur.expected_assists || 0) - (prev ? Number(prev.expected_assists || 0) : 0)
      );
      const pts =
        cur.event_points !== '' && cur.event_points !== undefined
          ? Number(cur.event_points)
          : Math.max(0, Number(cur.total_points || 0) - (prev ? Number(prev.total_points || 0) : 0));
      history.push({
        gw,
        minutes: dMin,
        starts: dStarts,
        goalsScored: Math.max(0, Number(cur.goals_scored || 0) - (prev ? Number(prev.goals_scored || 0) : 0)),
        assists: Math.max(0, Number(cur.assists || 0) - (prev ? Number(prev.assists || 0) : 0)),
        cleanSheets: Math.max(0, Number(cur.clean_sheets || 0) - (prev ? Number(prev.clean_sheets || 0) : 0)),
        goalsConceded: Math.max(0, Number(cur.goals_conceded || 0) - (prev ? Number(prev.goals_conceded || 0) : 0)),
        saves: Math.max(0, Number(cur.saves || 0) - (prev ? Number(prev.saves || 0) : 0)),
        bonus: Math.max(0, Number(cur.bonus || 0) - (prev ? Number(prev.bonus || 0) : 0)),
        bps: Math.max(0, Number(cur.bps || 0) - (prev ? Number(prev.bps || 0) : 0)),
        yellowCards: Math.max(0, Number(cur.yellow_cards || 0) - (prev ? Number(prev.yellow_cards || 0) : 0)),
        redCards: Math.max(0, Number(cur.red_cards || 0) - (prev ? Number(prev.red_cards || 0) : 0)),
        xg: dXg,
        xa: dXa,
        xgc: Math.max(
          0,
          Number(cur.expected_goals_conceded || 0) - (prev ? Number(prev.expected_goals_conceded || 0) : 0)
        ),
        totalPoints: pts,
        defCon: defConByPlayerGw?.get(`${p.id}_${gw}`) ?? null,
        shots: null,
        chancesCreated: null,
      });
    }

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
      trials
    );

    return {
      ...p,
      prediction,
    };
  });

  return { playersWithPredictions, dixonColesRatings };
}
