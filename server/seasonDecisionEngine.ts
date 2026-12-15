// FPL EDGE — Evidence-Based Season-Level Decision Optimization Engine
// Preserves existing predictionEngine, Dixon-Coles, TMBP, and Opta Tactical untouched.
// All functions are pure, deterministic (seeded PRNG), strictly leak-free (< targetGw),
// and free of double-counting.

export type PosCode = 'GKP' | 'DEF' | 'MID' | 'FWD';

export interface HistoricalGwRow {
  season: string;
  gw: number;
  element: number;
  name: string;
  team: string;
  teamId: number;
  pos: PosCode;
  value: number; // £m (e.g. 12.5)
  selected: number; // ownership count (normalized to % per GW)
  ownershipPct: number; // 0..100 estimated from sum(selected)/15
  opponentTeamId: number;
  wasHome: boolean;
  kickoffTime: string | null;
  minutes: number;
  starts: number | null; // null if season < 2022-23
  totalPoints: number;
  goalsScored: number;
  assists: number;
  cleanSheets: number;
  goalsConceded: number;
  saves: number;
  bonus: number;
  bps: number;
  yellowCards: number;
  redCards: number;
  xg: number | null;
  xa: number | null;
  xgi: number | null;
  xgc: number | null;
  ictIndex: number;
  influence: number;
  creativity: number;
  threat: number;
  defCon: number | null; // available in 2025-26+
  officialXp: number; // vaastav pre-GW xP (ep_this)
  teamHScore: number | null;
  teamAScore: number | null;
}

export interface HistoricalFixtureRow {
  season: string;
  id: number;
  gw: number | null;
  teamH: number;
  teamA: number;
  teamHScore: number | null;
  teamAScore: number | null;
  difficultyH: number;
  difficultyA: number;
  finished: boolean;
  kickoffTime: string | null;
}

export interface HistoricalTeamRow {
  id: number;
  name: string;
  shortName: string;
  strength: number;
  strengthAttackHome: number;
  strengthAttackAway: number;
  strengthDefenceHome: number;
  strengthDefenceAway: number;
}

export interface BootstrapCI {
  mean: number;
  ciLow: number;
  ciHigh: number;
  stdErr: number;
  n: number;
  significantPositive: boolean;
  significantNegative: boolean;
}

export interface PhaseVerdict {
  phase: string;
  title: string;
  accepted: boolean;
  reason: string;
  primaryMetricName: string;
  baselineValue: number;
  candidateValue: number;
  delta: number;
  ci95: BootstrapCI;
}

export interface SeasonSquadState {
  ids: number[]; // 15 unique player element ids
  captainId: number;
  viceCaptainId: number;
  bank: number; // £m
  freeTransfers: number;
  purchasePrices: Map<number, number>;
  usedChips: Set<'WC1' | 'WC2' | 'FH' | 'BB' | 'TC'>;
}

export interface MinutesPredictionResult {
  expectedMinutes: number;
  pStart: number;
  p60Plus: number;
  pNoPlay: number;
  rotationRisk: 'low' | 'medium' | 'high';
}

export interface PlayerProjection {
  element: number;
  name: string;
  pos: PosCode;
  teamId: number;
  price: number;
  ownershipPct: number;
  matchesInGw: number;
  // Phase 1
  minutesPred: MinutesPredictionResult;
  naiveMinutesPred: number;
  // Points projections (single GW)
  baseXp: number; // Existing simple baseline / Dixon-Coles proxy
  tacticalXp: number; // With Phase 3 tactical matchup layer
  officialXp: number;
  formScore: number;
  // Phase 4 distribution proxies
  stdDev: number;
  p5Plus: number;
  p10Plus: number;
  q10: number;
  q90: number;
  ceiling: number;
  expectedRankGainCap: number;
  // Horizon projections (pre-GW strictly)
  horizonXp: {
    h1: number;
    h2: number;
    h3: number;
    h5: number;
  };
}

// ============================================================================
// Seeded PRNG (xorshift32) — 100% deterministic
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

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

// ============================================================================
// Anti-leakage assertion helper (used in runtime & unit tests)
// ============================================================================
export function assertStrictPreDeadline(maxUsedGw: number, targetGw: number, label: string): void {
  if (maxUsedGw >= targetGw) {
    throw new Error(`TEMPORAL_LEAKAGE_DETECTED in ${label}: used GW ${maxUsedGw} >= target GW ${targetGw}`);
  }
}

// ============================================================================
// Bootstrap 95% Confidence Intervals
// ============================================================================
export function bootstrapMeanCI(
  values: number[],
  iterations = 2000,
  seed = 20261215
): BootstrapCI {
  const n = values.length;
  if (n === 0) {
    return {
      mean: 0,
      ciLow: 0,
      ciHigh: 0,
      stdErr: 0,
      n: 0,
      significantPositive: false,
      significantNegative: false,
    };
  }
  const mean = values.reduce((s, v) => s + v, 0) / n;
  if (n === 1) {
    return {
      mean: round3(mean),
      ciLow: round3(mean),
      ciHigh: round3(mean),
      stdErr: 0,
      n: 1,
      significantPositive: false,
      significantNegative: false,
    };
  }
  const variance = values.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (n - 1);
  const stdErr = Math.sqrt(variance / n);
  const rand = createSeededRng(seed);
  const bootMeans = new Float64Array(iterations);
  for (let b = 0; b < iterations; b++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += values[Math.floor(rand() * n)];
    }
    bootMeans[b] = sum / n;
  }
  bootMeans.sort();
  const loIdx = Math.floor(0.025 * iterations);
  const hiIdx = Math.min(iterations - 1, Math.floor(0.975 * iterations));
  const ciLow = bootMeans[loIdx];
  const ciHigh = bootMeans[hiIdx];
  return {
    mean: round3(mean),
    ciLow: round3(ciLow),
    ciHigh: round3(ciHigh),
    stdErr: round3(stdErr),
    n,
    significantPositive: ciLow > 0,
    significantNegative: ciHigh < 0,
  };
}

// ============================================================================
// Exact Official FPL Scoring (ZERO Double-Counting)
// ============================================================================
export const SQUAD_QUOTAS: Record<PosCode, number> = {
  GKP: 2,
  DEF: 5,
  MID: 5,
  FWD: 3,
};

export const XI_MIN: Record<PosCode, number> = { GKP: 1, DEF: 3, MID: 2, FWD: 1 };
export const XI_MAX: Record<PosCode, number> = { GKP: 1, DEF: 5, MID: 5, FWD: 3 };

export function pickOptimalLegalXI(
  squadIds: number[],
  projById: Map<number, { pos: PosCode; score: number }>
): { starters: number[]; bench: number[]; captainId: number; viceCaptainId: number } {
  const uniqueIds = Array.from(new Set(squadIds));
  if (uniqueIds.length !== 15) {
    throw new Error(`INVALID_SQUAD_SIZE: expected 15 unique players, got ${uniqueIds.length}`);
  }
  const ranked = uniqueIds
    .map((id) => ({ id, pos: projById.get(id)?.pos || 'MID', score: projById.get(id)?.score ?? 0 }))
    .sort((a, b) => b.score - a.score);

  const starters: typeof ranked = [];
  const used = new Set<number>();
  const counts: Record<PosCode, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };

  // Minimum legal formation requirements
  for (const pos of ['GKP', 'DEF', 'MID', 'FWD'] as PosCode[]) {
    for (const p of ranked) {
      if (counts[pos] >= XI_MIN[pos]) break;
      if (p.pos !== pos || used.has(p.id)) continue;
      starters.push(p);
      used.add(p.id);
      counts[pos]++;
    }
  }
  // Fill remaining to 11 respecting max
  for (const p of ranked) {
    if (starters.length >= 11) break;
    if (used.has(p.id)) continue;
    if (counts[p.pos] >= XI_MAX[p.pos]) continue;
    starters.push(p);
    used.add(p.id);
    counts[p.pos]++;
  }

  // Bench: GKP backup first, then outfield by descending score
  const benchRaw = ranked.filter((p) => !used.has(p.id));
  const benchGkp = benchRaw.filter((p) => p.pos === 'GKP');
  const benchOut = benchRaw.filter((p) => p.pos !== 'GKP').sort((a, b) => b.score - a.score);
  const bench = [...benchGkp, ...benchOut].map((p) => p.id);

  const starterIds = starters.map((p) => p.id);
  const captainId = starters[0].id;
  const viceCaptainId = starters[1]?.id ?? starters[0].id;

  // Hard invariant: zero overlap between starters and bench
  for (const id of starterIds) {
    if (bench.includes(id)) {
      throw new Error(`DOUBLE_COUNT_ERROR: player ${id} appears in both starters and bench`);
    }
  }

  return { starters: starterIds, bench, captainId, viceCaptainId };
}

export function scoreSquadGameweek(params: {
  starters: number[];
  bench: number[];
  captainId: number;
  viceCaptainId: number;
  actualPtsById: Map<number, number>;
  actualMinById: Map<number, number>;
  posById: Map<number, PosCode>;
  chip?: 'BB' | 'TC' | null;
}): {
  totalPoints: number;
  captainUsedId: number;
  captainPointsBonus: number;
  benchPointsCounted: number;
  autoSubsCount: number;
} {
  const {
    starters,
    bench,
    captainId,
    viceCaptainId,
    actualPtsById,
    actualMinById,
    posById,
    chip = null,
  } = params;

  const starterSet = new Set(starters);
  if (starterSet.size !== starters.length) {
    throw new Error('DOUBLE_COUNT_ERROR: duplicate player in starters');
  }
  const benchSet = new Set(bench);
  if (benchSet.size !== bench.length) {
    throw new Error('DOUBLE_COUNT_ERROR: duplicate player in bench');
  }
  for (const s of starters) {
    if (benchSet.has(s)) {
      throw new Error(`DOUBLE_COUNT_ERROR: player ${s} in both starters and bench`);
    }
  }

  const activeIds = new Set(starters);
  let autoSubsCount = 0;

  if (chip !== 'BB') {
    // Auto-subs respecting legal formation
    const counts: Record<PosCode, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
    for (const id of starters) {
      const p = posById.get(id) || 'MID';
      counts[p]++;
    }
    const benchOut = bench.filter((id) => (posById.get(id) || 'MID') !== 'GKP');
    const benchGkp = bench.filter((id) => (posById.get(id) || 'MID') === 'GKP');

    for (const sId of starters) {
      if ((actualMinById.get(sId) ?? 0) > 0) continue;
      const sPos = posById.get(sId) || 'MID';
      if (sPos === 'GKP') {
        const sub = benchGkp.find((bId) => !activeIds.has(bId) && (actualMinById.get(bId) ?? 0) > 0);
        if (sub !== undefined) {
          activeIds.delete(sId);
          activeIds.add(sub);
          autoSubsCount++;
        }
      } else {
        for (const bId of benchOut) {
          if (activeIds.has(bId)) continue;
          if ((actualMinById.get(bId) ?? 0) <= 0) continue;
          const bPos = posById.get(bId) || 'MID';
          const newCounts = { ...counts };
          newCounts[sPos]--;
          newCounts[bPos]++;
          if (
            newCounts.DEF >= XI_MIN.DEF &&
            newCounts.MID >= XI_MIN.MID &&
            newCounts.FWD >= XI_MIN.FWD &&
            newCounts.DEF <= XI_MAX.DEF &&
            newCounts.MID <= XI_MAX.MID &&
            newCounts.FWD <= XI_MAX.FWD
          ) {
            activeIds.delete(sId);
            activeIds.add(bId);
            counts[sPos]--;
            counts[bPos]++;
            autoSubsCount++;
            break;
          }
        }
      }
    }
  } else {
    // Bench Boost: every player counted strictly ONCE
    for (const bId of bench) activeIds.add(bId);
  }

  let baseSum = 0;
  for (const id of activeIds) {
    baseSum += actualPtsById.get(id) ?? 0;
  }

  // Captain bonus (EXACTLY +1x for regular captain, +2x for TC — never double-counted with baseSum)
  const capMin = actualMinById.get(captainId) ?? 0;
  const viceMin = actualMinById.get(viceCaptainId) ?? 0;
  let captainUsedId = captainId;
  let captainPointsBonus = 0;
  const extraMult = chip === 'TC' ? 2 : 1;

  if (capMin > 0 && activeIds.has(captainId)) {
    captainUsedId = captainId;
    captainPointsBonus = (actualPtsById.get(captainId) ?? 0) * extraMult;
  } else if (viceMin > 0 && activeIds.has(viceCaptainId)) {
    captainUsedId = viceCaptainId;
    captainPointsBonus = (actualPtsById.get(viceCaptainId) ?? 0) * extraMult;
  }

  const benchPointsCounted =
    chip === 'BB' ? bench.reduce((s, id) => s + (actualPtsById.get(id) ?? 0), 0) : 0;

  return {
    totalPoints: baseSum + captainPointsBonus,
    captainUsedId,
    captainPointsBonus,
    benchPointsCounted,
    autoSubsCount,
  };
}

// ============================================================================
// Phase 1: Minutes & Availability Predictor (Strictly Pre-GW)
// ============================================================================
export function predictMinutesV2(params: {
  history: HistoricalGwRow[]; // strictly gw < targetGw
  pos: PosCode;
  matchesInGw: number;
  chanceOfPlaying?: number | null;
  status?: string;
}): MinutesPredictionResult {
  const { history, pos, matchesInGw, chanceOfPlaying = null, status = 'a' } = params;

  // Hard rule: unavailable player gets 0 minutes & 0 xP
  if (
    matchesInGw === 0 ||
    status === 'i' ||
    status === 's' ||
    status === 'u' ||
    (chanceOfPlaying !== null && chanceOfPlaying <= 0)
  ) {
    return {
      expectedMinutes: 0,
      pStart: 0,
      p60Plus: 0,
      pNoPlay: 1,
      rotationRisk: 'high',
    };
  }

  const avail = chanceOfPlaying !== null ? clamp(chanceOfPlaying / 100, 0, 1) : 1;
  const n = history.length;
  if (n === 0) {
    const prior = pos === 'GKP' ? 28 : 22;
    return {
      expectedMinutes: round2(prior * avail * matchesInGw),
      pStart: round3(0.25 * avail),
      p60Plus: round3(0.2 * avail),
      pNoPlay: round3(1 - 0.32 * avail),
      rotationRisk: 'high',
    };
  }

  const recent = history.slice(-8);
  let wSum = 0;
  let wStart = 0;
  let wApp = 0;
  let wMinWhenStart = 0;
  let wStartDen = 0;
  let w60GivenStart = 0;
  let wSubMin = 0;
  let wSubDen = 0;

  for (let i = 0; i < recent.length; i++) {
    const r = recent[i];
    const age = recent.length - 1 - i;
    const w = Math.exp(-0.38 * age);
    const started = (r.starts !== null ? r.starts > 0 : r.minutes >= 55);
    const played = r.minutes > 0;
    wSum += w;
    wStart += w * (started ? 1 : 0);
    wApp += w * (played ? 1 : 0);
    if (started) {
      wStartDen += w;
      wMinWhenStart += w * clamp(r.minutes, 45, 90);
      w60GivenStart += w * (r.minutes >= 60 ? 1 : 0);
    } else if (played) {
      wSubDen += w;
      wSubMin += w * clamp(r.minutes, 1, 44);
    }
  }

  // Consecutive DNPs & starts
  let consecZero = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].minutes === 0) consecZero++;
    else break;
  }
  let consecStarts = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const r = history[i];
    if (r.starts !== null ? r.starts > 0 : r.minutes >= 55) consecStarts++;
    else break;
  }

  const last = history[history.length - 1];
  const seasonPriorStart = pos === 'GKP' ? 0.55 : 0.45;
  let pStart = (wStart + 0.9 * seasonPriorStart) / (wSum + 0.9);
  let pApp = (wApp + 0.9 * (seasonPriorStart + 0.1)) / (wSum + 0.9);

  if (consecStarts >= 3) {
    const boost = pos === 'GKP' ? 0.97 : 0.92;
    pStart = pStart * 0.6 + boost * 0.4;
    pApp = Math.max(pApp, pStart + 0.02);
  }
  if (last.minutes === 0) {
    pStart *= 0.52;
    pApp *= 0.68;
  } else if (last.minutes < 45) {
    pStart *= 0.7;
  }
  if (consecZero >= 2) {
    pStart *= Math.pow(0.45, Math.min(4, consecZero - 1));
    pApp *= Math.pow(0.55, Math.min(4, consecZero - 1));
  }

  pStart = clamp(pStart * avail, 0, pos === 'GKP' ? 0.99 : 0.97);
  pApp = clamp(Math.max(pStart, pApp * avail), pStart, pos === 'GKP' ? 0.99 : 0.98);

  const avgStartMin =
    wStartDen > 0 ? clamp(wMinWhenStart / wStartDen, 60, 90) : pos === 'GKP' ? 89 : 80;
  const p60GivenStart =
    wStartDen > 0 ? clamp((w60GivenStart + 1.5 * 0.85) / (wStartDen + 1.5), 0.45, 0.98) : 0.85;
  const avgSubMin = wSubDen > 0 ? clamp(wSubMin / wSubDen, 8, 30) : 17;

  const pSub = Math.max(0, pApp - pStart);
  const expMinSingle = clamp(pStart * avgStartMin + pSub * avgSubMin, 0, 90);
  const p60Plus = clamp(pStart * p60GivenStart, 0, 1);
  const pNoPlay = clamp(1 - pApp, 0, 1);
  const rotationRisk: 'low' | 'medium' | 'high' =
    pStart >= 0.8 && p60Plus >= 0.72 ? 'low' : pStart >= 0.5 ? 'medium' : 'high';

  const dgwMult = matchesInGw > 1 ? (pos === 'GKP' ? 1.95 : 1.84) : 1;
  return {
    expectedMinutes: round2(expMinSingle * dgwMult),
    pStart: round3(pStart),
    p60Plus: round3(p60Plus),
    pNoPlay: round3(pNoPlay),
    rotationRisk,
  };
}

export function predictMinutesNaive(history: HistoricalGwRow[], matchesInGw: number): number {
  if (matchesInGw === 0 || history.length === 0) return 0;
  const recent = history.slice(-5);
  const avg = recent.reduce((s, r) => s + r.minutes, 0) / recent.length;
  return round2(avg * matchesInGw);
}

// ============================================================================
// Phase 3: Team Strength & Tactical Matchup Layer (Strictly Pre-GW)
// ============================================================================
export interface PreGwTeamProfile {
  teamId: number;
  attackStrength: number; // relative to league avg (1.0 = avg)
  defenseWeakness: number; // relative goals conceded (1.0 = avg, >1 = leaky)
  homeAttackBoost: number;
  awayDefenseWeakness: number;
  cleanSheetRate: number;
  matches: number;
}

export function buildPreGwTeamProfiles(
  priorRows: HistoricalGwRow[],
  targetGw: number
): Map<number, PreGwTeamProfile> {
  // Compute unique team-match scores from strictly < targetGw rows
  const matchMap = new Map<string, { gw: number; teamId: number; isHome: boolean; gf: number; ga: number }>();
  for (const r of priorRows) {
    assertStrictPreDeadline(r.gw, targetGw, 'buildPreGwTeamProfiles');
    if (r.teamHScore === null || r.teamAScore === null) continue;
    const key = `${r.gw}:${r.teamId}:${r.opponentTeamId}:${r.wasHome ? 1 : 0}`;
    if (matchMap.has(key)) continue;
    matchMap.set(key, {
      gw: r.gw,
      teamId: r.teamId,
      isHome: r.wasHome,
      gf: r.wasHome ? r.teamHScore : r.teamAScore,
      ga: r.wasHome ? r.teamAScore : r.teamHScore,
    });
  }

  let totalGoals = 0;
  let totalMatches = 0;
  const byTeam = new Map<
    number,
    { w: number; gf: number; ga: number; hGf: number; hW: number; aGa: number; aW: number; cs: number; m: number }
  >();
  for (const m of matchMap.values()) {
    const age = Math.max(0, targetGw - 1 - m.gw);
    const w = Math.exp(-0.06 * age);
    totalGoals += m.gf;
    totalMatches++;
    const cur = byTeam.get(m.teamId) || { w: 0, gf: 0, ga: 0, hGf: 0, hW: 0, aGa: 0, aW: 0, cs: 0, m: 0 };
    cur.w += w;
    cur.gf += w * m.gf;
    cur.ga += w * m.ga;
    cur.cs += w * (m.ga === 0 ? 1 : 0);
    cur.m++;
    if (m.isHome) {
      cur.hGf += w * m.gf;
      cur.hW += w;
    } else {
      cur.aGa += w * m.ga;
      cur.aW += w;
    }
    byTeam.set(m.teamId, cur);
  }

  const leagueAvg = totalMatches > 0 ? clamp(totalGoals / totalMatches, 0.9, 1.9) : 1.38;
  const out = new Map<number, PreGwTeamProfile>();
  const priorM = 4.5;

  for (const [teamId, t] of byTeam.entries()) {
    const atk = ((t.gf + priorM * leagueAvg) / (t.w + priorM)) / leagueAvg;
    const defWeak = ((t.ga + priorM * leagueAvg) / (t.w + priorM)) / leagueAvg;
    const hAtk = ((t.hGf + 2.5 * (leagueAvg * 1.12)) / (t.hW + 2.5)) / (leagueAvg * 1.12);
    const aDef = ((t.aGa + 2.5 * (leagueAvg * 1.12)) / (t.aW + 2.5)) / (leagueAvg * 1.12);
    out.set(teamId, {
      teamId,
      attackStrength: round3(clamp(atk, 0.55, 1.75)),
      defenseWeakness: round3(clamp(defWeak, 0.55, 1.75)),
      homeAttackBoost: round3(clamp(hAtk, 0.65, 1.65)),
      awayDefenseWeakness: round3(clamp(aDef, 0.65, 1.65)),
      cleanSheetRate: round3(clamp((t.cs + 2 * 0.28) / (t.w + 2), 0.08, 0.62)),
      matches: t.m,
    });
  }
  return out;
}

export function computeTacticalLayerMultiplier(params: {
  pos: PosCode;
  isHome: boolean;
  myTeam: PreGwTeamProfile | undefined;
  oppTeam: PreGwTeamProfile | undefined;
}): { atkMult: number; csMult: number } {
  const { pos, isHome, myTeam, oppTeam } = params;
  if (!myTeam || !oppTeam || oppTeam.matches < 2) {
    return { atkMult: isHome ? 1.07 : 0.94, csMult: isHome ? 1.1 : 0.9 };
  }
  const venueAtk = isHome ? 1.08 : 0.93;
  const venueDef = isHome ? 1.12 : 0.89;
  const oppWeak = isHome
    ? oppTeam.defenseWeakness * 0.6 + oppTeam.awayDefenseWeakness * 0.4
    : oppTeam.defenseWeakness;
  const myAtk = isHome
    ? myTeam.attackStrength * 0.6 + myTeam.homeAttackBoost * 0.4
    : myTeam.attackStrength;

  if (pos === 'GKP' || pos === 'DEF') {
    const csMult = clamp(venueDef * (1 / Math.max(0.6, oppTeam.attackStrength)) * (myTeam.cleanSheetRate / 0.28) ** 0.35, 0.58, 1.62);
    const atkMult = clamp(venueAtk * oppWeak ** 0.45, 0.72, 1.4);
    return { atkMult: round3(atkMult), csMult: round3(csMult) };
  }
  const atkMult = clamp(venueAtk * (oppWeak ** 0.62) * (myAtk ** 0.28), 0.62, 1.65);
  return { atkMult: round3(atkMult), csMult: 1 };
}

// ============================================================================
// Phase 4: Captain Expected Rank Gain (ERG)
// ============================================================================
export function computeCaptainExpectedRankGain(params: {
  xp: number;
  stdDev: number;
  p5Plus: number;
  p10Plus: number;
  q90: number;
  ownershipPct: number;
  fieldTopXp: number;
}): number {
  const { xp, stdDev, p5Plus, p10Plus, q90, ownershipPct, fieldTopXp } = params;
  // Estimate Effective Ownership of captaincy candidate (~ ownership + captaincy share)
  const capShareEst = xp >= fieldTopXp - 0.8 ? 0.38 : xp >= fieldTopXp - 2.0 ? 0.14 : 0.03;
  const eoEst = clamp(ownershipPct / 100 + capShareEst, 0.02, 1.85);
  // Distribution-aware utility combining mean, haul probability, and tail upside
  const distUtility = xp * 0.66 + q90 * 0.16 + p10Plus * 4.0 + p5Plus * 1.4 - stdDev * 0.04;
  // Expected rank gain against field captain EO (2x multiplier for captain vs EO)
  const erg = (2 - eoEst) * (distUtility - fieldTopXp * 0.82);
  return round3(erg);
}

// ============================================================================
// Phase 2: Multi-Horizon Transfer Optimizer (Transfer vs Hold vs Delayed)
// ============================================================================
export interface TransferCandidateAction {
  outId: number;
  inId: number;
  netGain: number;
  grossGain: number;
  hitCost: number;
  priceDiff: number;
}

export function selectBestSingleTransfer(params: {
  squad: SeasonSquadState;
  projections: Map<number, PlayerProjection>;
  horizon: 'h1' | 'h2' | 'h3' | 'h5';
  hitPenalty: number; // 0 if FT available, 4 otherwise
  minGainThreshold: number;
  allowHits: boolean;
}): TransferCandidateAction | null {
  const { squad, projections, horizon, hitPenalty, minGainThreshold, allowHits } = params;
  if (hitPenalty > 0 && !allowHits) return null;

  const squadSet = new Set(squad.ids);
  const clubCounts = new Map<number, number>();
  for (const id of squad.ids) {
    const p = projections.get(id);
    if (p) clubCounts.set(p.teamId, (clubCounts.get(p.teamId) || 0) + 1);
  }

  // Group top candidate replacements by position (keep top 18 per position for speed & stability)
  const topByPos: Record<PosCode, PlayerProjection[]> = { GKP: [], DEF: [], MID: [], FWD: [] };
  for (const p of projections.values()) {
    if (squadSet.has(p.element)) continue;
    if (p.matchesInGw === 0 && horizon === 'h1') continue;
    topByPos[p.pos].push(p);
  }
  for (const pos of ['GKP', 'DEF', 'MID', 'FWD'] as PosCode[]) {
    topByPos[pos].sort((a, b) => b.horizonXp[horizon] - a.horizonXp[horizon]);
    topByPos[pos] = topByPos[pos].slice(0, 18);
  }

  let best: TransferCandidateAction | null = null;
  for (const outId of squad.ids) {
    const outP = projections.get(outId);
    if (!outP) continue;
    const outVal = outP.horizonXp[horizon];
    const purchase = squad.purchasePrices.get(outId) ?? outP.price;
    const sellPrice =
      outP.price > purchase
        ? round2(purchase + Math.floor((outP.price - purchase) * 5) / 10)
        : outP.price;
    const maxBudget = sellPrice + squad.bank + 1e-6;

    for (const inP of topByPos[outP.pos]) {
      if (inP.price > maxBudget) continue;
      const currentClubCnt = (clubCounts.get(inP.teamId) || 0) - (outP.teamId === inP.teamId ? 1 : 0);
      if (currentClubCnt >= 3) continue;
      const grossGain = inP.horizonXp[horizon] - outVal;
      const netGain = grossGain - hitPenalty;
      if (netGain < minGainThreshold) continue;
      if (!best || netGain > best.netGain) {
        best = {
          outId,
          inId: inP.element,
          netGain: round3(netGain),
          grossGain: round3(grossGain),
          hitCost: hitPenalty,
          priceDiff: round2(inP.price - sellPrice),
        };
      }
    }
  }
  return best;
}

// ============================================================================
// Phase 5: Fixture-Only Season Chip Scheduler (Zero Future-Outcome Leakage)
// ============================================================================
export interface ChipSchedulePlan {
  strategy: 'simple_reference' | 'optimized_fixture';
  tcGw: number | null;
  bbGw: number | null;
  fhGw: number | null;
  wc1Gw: number | null;
  wc2Gw: number | null;
  rationale: string[];
}

export function planChipsFromFixturesOnly(
  fixtures: HistoricalFixtureRow[],
  strategy: 'simple_reference' | 'optimized_fixture'
): ChipSchedulePlan {
  // Strictly uses fixture schedule counts (team match counts per GW) — NEVER match results!
  const gwStats = new Map<number, { dgwTeams: number; bgwTeams: number; totalMatches: number }>();
  for (let gw = 1; gw <= 38; gw++) {
    gwStats.set(gw, { dgwTeams: 0, bgwTeams: 0, totalMatches: 0 });
  }
  const teamMatchCountsByGw = new Map<number, Map<number, number>>();
  for (const f of fixtures) {
    if (!f.gw || f.gw < 1 || f.gw > 38) continue;
    const m = teamMatchCountsByGw.get(f.gw) || new Map<number, number>();
    m.set(f.teamH, (m.get(f.teamH) || 0) + 1);
    m.set(f.teamA, (m.get(f.teamA) || 0) + 1);
    teamMatchCountsByGw.set(f.gw, m);
    const st = gwStats.get(f.gw)!;
    st.totalMatches++;
  }
  for (const [gw, m] of teamMatchCountsByGw.entries()) {
    let dgw = 0;
    let playing = 0;
    for (const c of m.values()) {
      if (c >= 1) playing++;
      if (c >= 2) dgw++;
    }
    const st = gwStats.get(gw)!;
    st.dgwTeams = dgw;
    st.bgwTeams = Math.max(0, 20 - playing);
  }

  const dgwGws = Array.from(gwStats.entries())
    .filter(([gw, st]) => gw >= 12 && st.dgwTeams >= 2)
    .sort((a, b) => a[0] - b[0]);

  const bgwGws = Array.from(gwStats.entries())
    .filter(([gw, st]) => gw >= 18 && st.bgwTeams >= 4)
    .sort((a, b) => b[1].bgwTeams - a[1].bgwTeams || a[0] - b[0]);

  if (strategy === 'simple_reference') {
    const firstDgw = dgwGws[0]?.[0] ?? 26;
    const secondDgw = dgwGws.find(([gw]) => gw > firstDgw)?.[0] ?? Math.min(37, firstDgw + 6);
    const fhGw = bgwGws[0]?.[0] ?? 29;
    return {
      strategy,
      tcGw: firstDgw,
      bbGw: secondDgw,
      fhGw: fhGw === firstDgw || fhGw === secondDgw ? null : fhGw,
      wc1Gw: 10,
      wc2Gw: Math.max(20, secondDgw - 1),
      rationale: [
        `مرجعي بسيط: TC في أول جولة مزدوجة GW${firstDgw}`,
        `BB في ثاني جولة مزدوجة GW${secondDgw}`,
        `FH في أكبر جولة ناقصة GW${fhGw}`,
      ],
    };
  }

  // Optimized fixture schedule: BB in LARGEST DGW, TC in second-largest DGW, FH in largest BGW, WC2 right before BB
  const byDgwSize = [...dgwGws].sort((a, b) => b[1].dgwTeams - a[1].dgwTeams || b[0] - a[0]);
  const bbGw = byDgwSize[0]?.[0] ?? 34;
  const tcGw = byDgwSize.find(([gw]) => gw !== bbGw)?.[0] ?? byDgwSize[0]?.[0] ?? 26;
  const fhGw = bgwGws.find(([gw]) => gw !== bbGw && gw !== tcGw)?.[0] ?? null;
  const wc2Gw = Math.max(20, bbGw - 1);
  return {
    strategy,
    tcGw,
    bbGw,
    fhGw,
    wc1Gw: 8,
    wc2Gw: wc2Gw === tcGw || wc2Gw === fhGw ? Math.max(20, bbGw - 2) : wc2Gw,
    rationale: [
      `محسّن: BB في أكبر جولة مزدوجة GW${bbGw} (${gwStats.get(bbGw)?.dgwTeams ?? 0} فرق)`,
      `TC في ثاني أفضل جولة مزدوجة GW${tcGw} (${gwStats.get(tcGw)?.dgwTeams ?? 0} فرق)`,
      fhGw ? `FH في أكبر جولة ناقصة GW${fhGw} (${gwStats.get(fhGw)?.bgwTeams ?? 0} فرق غائبة)` : 'لا توجد جولة BGW كبرى كافية لـ FH',
      `WC2 قبل GW${bbGw} لتجهيز دكة كاملة`,
    ],
  };
}

// ============================================================================
// Initial Legal Squad Builder (Deterministic, strictly <= £100m, max 3/club)
// ============================================================================
export function buildInitialLegalSquad(
  projections: PlayerProjection[],
  rankFn: (p: PlayerProjection) => number,
  budget = 100.0
): SeasonSquadState {
  const sorted = [...projections].sort((a, b) => rankFn(b) - rankFn(a));
  const picked: PlayerProjection[] = [];
  const used = new Set<number>();
  const posCounts: Record<PosCode, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  const clubCounts = new Map<number, number>();
  let spent = 0;

  const canAdd = (p: PlayerProjection, reservePerSlot: number) => {
    if (used.has(p.element)) return false;
    if (posCounts[p.pos] >= SQUAD_QUOTAS[p.pos]) return false;
    if ((clubCounts.get(p.teamId) || 0) >= 3) return false;
    const remSlots = Math.max(0, 14 - picked.length);
    return spent + p.price + remSlots * reservePerSlot <= budget + 1e-6;
  };

  // Pass 1: greedy with £4.5m reserve per remaining slot so budget fits cleanly
  for (const p of sorted) {
    if (picked.length >= 15) break;
    if (!canAdd(p, 4.5)) continue;
    picked.push(p);
    used.add(p.element);
    posCounts[p.pos]++;
    clubCounts.set(p.teamId, (clubCounts.get(p.teamId) || 0) + 1);
    spent += p.price;
  }

  // Pass 2: fill any missing slots with cheapest legal players
  if (picked.length < 15) {
    const cheap = [...projections].sort((a, b) => a.price - b.price || rankFn(b) - rankFn(a));
    for (const p of cheap) {
      if (picked.length >= 15) break;
      if (!canAdd(p, 0)) continue;
      picked.push(p);
      used.add(p.element);
      posCounts[p.pos]++;
      clubCounts.set(p.teamId, (clubCounts.get(p.teamId) || 0) + 1);
      spent += p.price;
    }
  }

  // Fallback hard-guarantee 15 legal slots
  if (picked.length < 15) {
    const cheapAll = [...projections].sort((a, b) => a.price - b.price);
    for (const p of cheapAll) {
      if (picked.length >= 15) break;
      if (used.has(p.element) || posCounts[p.pos] >= SQUAD_QUOTAS[p.pos]) continue;
      picked.push(p);
      used.add(p.element);
      posCounts[p.pos]++;
      clubCounts.set(p.teamId, (clubCounts.get(p.teamId) || 0) + 1);
      spent += p.price;
    }
  }

  const purchasePrices = new Map<number, number>();
  for (const p of picked) purchasePrices.set(p.element, p.price);

  const byScore = [...picked].sort((a, b) => rankFn(b) - rankFn(a));
  return {
    ids: picked.map((p) => p.element),
    captainId: byScore[0]?.element ?? picked[0]?.element ?? 0,
    viceCaptainId: byScore[1]?.element ?? picked[1]?.element ?? 0,
    bank: round2(Math.max(0, budget - spent)),
    freeTransfers: 1,
    purchasePrices,
    usedChips: new Set(),
  };
}

// ============================================================================
// Phase 6: Season-Level Monte Carlo Simulation (10,000 Trials + Sensitivity)
// ============================================================================
export interface SeasonMcAssumptionSet {
  label: string;
  injuryProbPerGw: number; // per starter per GW
  rotationProbPerGw: number; // unexpected benching / cameo
  recoveryProbPerGw: number; // injured player returning per GW
  gwVarianceScale: number; // scales per-player score std dev
  transferDriftGainPerGw: number; // expected weekly gain from active management
}

export interface SeasonMcDistribution {
  label: string;
  trials: number;
  seed: number;
  currentPoints: number;
  remainingGws: number;
  mean: number;
  median: number;
  stdDev: number;
  q05: number;
  q25: number;
  q50: number;
  q75: number;
  q95: number;
  avgMaxDrawdown: number;
  assumptions: SeasonMcAssumptionSet;
  histogram: Array<{ bucket: string; prob: number }>;
  rankProbabilitiesAvailable: false;
  rankUnavailableReason: string;
}

function sampleNormal(rand: () => number): number {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function runSeasonMonteCarlo(params: {
  squad: Array<{ xp: number; stdDev: number; pStart: number }>; // 11 starters + 4 bench
  currentPoints: number;
  remainingGws: number;
  trials?: number;
  seed?: number;
  assumptions: SeasonMcAssumptionSet;
}): SeasonMcDistribution {
  const {
    squad,
    currentPoints,
    remainingGws,
    trials = 10000,
    seed = 20261215,
    assumptions,
  } = params;
  const rand = createSeededRng(seed);
  const finals = new Float64Array(trials);
  let drawdownSum = 0;

  // Pre-sort starters by xp descending so captain is always highest healthy starter
  const baseSquad = [...squad].sort((a, b) => b.xp - a.xp);
  const nPlayers = Math.min(15, baseSquad.length);

  for (let t = 0; t < trials; t++) {
    const injured = new Uint8Array(nPlayers);
    let total = currentPoints;
    let peak = currentPoints;
    let maxDd = 0;

    for (let gw = 0; gw < remainingGws; gw++) {
      // Update injury state
      for (let i = 0; i < nPlayers; i++) {
        if (injured[i] === 1) {
          if (rand() < assumptions.recoveryProbPerGw) injured[i] = 0;
        } else if (rand() < assumptions.injuryProbPerGw) {
          injured[i] = 1;
        }
      }

      // Compute healthy players GW score (no double-counting)
      let gwPts = 0;
      let capIdx = -1;
      let capXp = -1;
      const gwScores = new Float64Array(nPlayers);
      let playedCount = 0;

      for (let i = 0; i < nPlayers; i++) {
        if (injured[i] === 1) {
          gwScores[i] = 0;
          continue;
        }
        const p = baseSquad[i];
        const rotated = rand() < assumptions.rotationProbPerGw * (1 - p.pStart + 0.15);
        const effXp = rotated ? p.xp * 0.28 : p.xp;
        const effSd = (rotated ? p.stdDev * 0.55 : p.stdDev) * assumptions.gwVarianceScale;
        const pts = Math.max(0, effXp + sampleNormal(rand) * effSd);
        gwScores[i] = pts;
        if (effXp > capXp) {
          capXp = effXp;
          capIdx = i;
        }
      }

      // Sum top 11 healthy scores once + captain bonus once
      for (let i = 0; i < Math.min(11, nPlayers); i++) {
        if (injured[i] === 0) {
          gwPts += gwScores[i];
          playedCount++;
        }
      }
      // Auto-sub from bench if starter injured
      for (let i = 11; i < nPlayers && playedCount < 11; i++) {
        if (injured[i] === 0) {
          gwPts += gwScores[i];
          playedCount++;
        }
      }
      if (capIdx >= 0) {
        gwPts += gwScores[capIdx]; // +1x captain bonus strictly once
      }
      gwPts += assumptions.transferDriftGainPerGw;

      total += gwPts;
      // Track rolling GW points drawdown vs peak expected pace
      const pace = currentPoints + (gw + 1) * 58;
      const deficit = pace - total;
      if (total > peak) peak = total;
      if (deficit > maxDd) maxDd = deficit;
    }

    finals[t] = total;
    drawdownSum += maxDd;
  }

  finals.sort();
  let sum = 0;
  for (let i = 0; i < trials; i++) sum += finals[i];
  const mean = sum / trials;
  let varSum = 0;
  for (let i = 0; i < trials; i++) varSum += (finals[i] - mean) ** 2;
  const stdDev = Math.sqrt(varSum / trials);

  const q = (p: number) => finals[Math.min(trials - 1, Math.floor(p * trials))];

  // Build 12-bin histogram
  const lo = Math.floor(finals[0] / 50) * 50;
  const hi = Math.ceil(finals[trials - 1] / 50) * 50;
  const span = Math.max(50, hi - lo);
  const bins = 12;
  const step = span / bins;
  const counts = new Array<number>(bins).fill(0);
  for (let i = 0; i < trials; i++) {
    const idx = Math.min(bins - 1, Math.floor((finals[i] - lo) / step));
    counts[idx]++;
  }
  const histogram = counts.map((c, idx) => ({
    bucket: `${Math.round(lo + idx * step)}–${Math.round(lo + (idx + 1) * step)}`,
    prob: round4(c / trials),
  }));

  return {
    label: assumptions.label,
    trials,
    seed,
    currentPoints: Math.round(currentPoints),
    remainingGws,
    mean: round2(mean),
    median: round2(q(0.5)),
    stdDev: round2(stdDev),
    q05: round2(q(0.05)),
    q25: round2(q(0.25)),
    q50: round2(q(0.5)),
    q75: round2(q(0.75)),
    q95: round2(q(0.95)),
    avgMaxDrawdown: round2(drawdownSum / trials),
    assumptions,
    histogram,
    rankProbabilitiesAvailable: false,
    rankUnavailableReason:
      'لا يتوفر توزيع تاريخي موثّق لنقاط جميع المديرين (11M+ overall-rank histogram) في بيانات vaastav/FPL-Core-Insights؛ لذا تُعرض توزيعات النقاط فقط بدون اختلاق احتمالات ترتيب.',
  };
}
