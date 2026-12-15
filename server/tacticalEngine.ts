// FPL EDGE — Leak-Free Tactical Matchup Intelligence, Opta Feature Aggregation & Isotonic Calibration
import type { PositionCode, TeamInfo } from '../src/types/fpl.ts';

function toNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toOptNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export interface PlayerMatchOptaRow {
  xgot: number;
  shots: number;
  shotsOnTarget: number;
  touchesInBox: number;
  chancesCreated: number;
  finalThirdPasses: number;
  successfulDribbles: number;
  bigChancesMissed: number;
  aerialWon: number;
  aerialTotal: number;
  tacklesWon: number;
  interceptions: number;
  recoveries: number;
  clearances: number;
  defCon: number | null;
  xgotFaced: number;
  goalsPrevented: number;
}

export function buildOptaByPlayerGw(
  pmsByGw: Map<number, Array<Record<string, string>>> | undefined,
  maxGwExclusive: number
): { map: Map<string, PlayerMatchOptaRow>; maxGwSeen: number } {
  const map = new Map<string, PlayerMatchOptaRow>();
  let maxGwSeen = 0;
  if (!pmsByGw) return { map, maxGwSeen };

  for (const [gw, rows] of pmsByGw.entries()) {
    if (gw >= maxGwExclusive) continue; // Strict temporal boundary
    if (gw > maxGwSeen) maxGwSeen = gw;
    for (const pm of rows) {
      const pid = Math.round(toNum(pm.player_id));
      if (pid <= 0) continue;
      const key = `${pid}_${gw}`;
      const cur = map.get(key) || {
        xgot: 0,
        shots: 0,
        shotsOnTarget: 0,
        touchesInBox: 0,
        chancesCreated: 0,
        finalThirdPasses: 0,
        successfulDribbles: 0,
        bigChancesMissed: 0,
        aerialWon: 0,
        aerialTotal: 0,
        tacklesWon: 0,
        interceptions: 0,
        recoveries: 0,
        clearances: 0,
        defCon: null,
        xgotFaced: 0,
        goalsPrevented: 0,
      };
      cur.xgot += toNum(pm.xgot);
      cur.shots += toNum(pm.total_shots);
      cur.shotsOnTarget += toNum(pm.shots_on_target);
      cur.touchesInBox += toNum(pm.touches_opposition_box);
      cur.chancesCreated += toNum(pm.chances_created);
      cur.finalThirdPasses += toNum(pm.final_third_passes);
      cur.successfulDribbles += toNum(pm.successful_dribbles);
      cur.bigChancesMissed += toNum(pm.big_chances_missed);

      const aerW = toNum(pm.aerial_duels_won);
      const aerPct = toOptNum(pm.aerial_duels_won_percent);
      cur.aerialWon += aerW;
      if (aerW > 0 && aerPct !== null && aerPct > 0) {
        cur.aerialTotal += Math.max(aerW, Math.round(aerW / (aerPct / 100)));
      } else if (aerW > 0) {
        cur.aerialTotal += aerW * 2;
      }

      cur.tacklesWon += toNum(pm.tackles_won);
      cur.interceptions += toNum(pm.interceptions);
      cur.recoveries += toNum(pm.recoveries);
      cur.clearances += toNum(pm.clearances);

      const dc = toOptNum(pm.defensive_contributions);
      if (dc !== null) {
        cur.defCon = (cur.defCon ?? 0) + dc;
      }
      cur.xgotFaced += toNum(pm.xgot_faced);
      cur.goalsPrevented += toNum(pm.goals_prevented);
      map.set(key, cur);
    }
  }

  return { map, maxGwSeen };
}

export interface TeamTacticalSummary {
  teamId: number;
  shortName: string;
  matchesAnalyzed: number;
  possessionAvg: number;
  openPlayXgPer90: number;
  setPlayXgPer90: number;
  xgcPer90: number;
  openPlayXgcPer90: number;
  setPlayXgcPer90: number;
  shotsInBoxConcededPer90: number;
  attackSpeedTransition: number;
  boxControlIndex: number;
  setPieceThreatIndex: number;
  aerialDominanceIndex: number;
  defVulnerabilityOverall: number;
  defVulnerabilityTransition: number;
  defVulnerabilityAerial: number;
  defVulnerabilitySetPiece: number;
  defVulnerabilityBox: number;
}

function computeMeanStd(values: number[]): { mean: number; std: number } {
  if (values.length === 0) return { mean: 0, std: 1 };
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance =
    values.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(1, values.length);
  return { mean, std: Math.max(1e-4, Math.sqrt(variance)) };
}

function zToIndex(val: number, stats: { mean: number; std: number }, invert = false): number {
  const z = ((val - stats.mean) / stats.std) * (invert ? -1 : 1);
  return Math.round(clamp(100 / (1 + Math.exp(-0.85 * z)), 8, 96));
}

export function buildLeakFreeTeamTacticalMap(params: {
  teams: TeamInfo[];
  teamByCode: Map<number, TeamInfo>;
  matchesByGw?: Map<number, Array<Record<string, string>>>;
  maxGwExclusive: number;
}): { map: Map<number, TeamTacticalSummary>; maxGwUsed: number; matchCount: number } {
  const { teams, teamByCode, matchesByGw, maxGwExclusive } = params;
  const map = new Map<number, TeamTacticalSummary>();
  if (!matchesByGw || matchesByGw.size === 0) {
    for (const t of teams) {
      map.set(t.id, {
        teamId: t.id,
        shortName: t.shortName,
        matchesAnalyzed: 0,
        possessionAvg: 50,
        openPlayXgPer90: 1.05,
        setPlayXgPer90: 0.3,
        xgcPer90: 1.35,
        openPlayXgcPer90: 1.05,
        setPlayXgcPer90: 0.3,
        shotsInBoxConcededPer90: 6.0,
        attackSpeedTransition: 50,
        boxControlIndex: 50,
        setPieceThreatIndex: 50,
        aerialDominanceIndex: 50,
        defVulnerabilityOverall: 50,
        defVulnerabilityTransition: 50,
        defVulnerabilityAerial: 50,
        defVulnerabilitySetPiece: 50,
        defVulnerabilityBox: 50,
      });
    }
    return { map, maxGwUsed: 0, matchCount: 0 };
  }

  interface Accum {
    wSum: number;
    matches: number;
    poss: number;
    opXg: number;
    spXg: number;
    shotsBox: number;
    boxTouches: number;
    crosses: number;
    longBalls: number;
    passes: number;
    oppHalfPasses: number;
    dribbles: number;
    xgc: number;
    opXgc: number;
    spXgc: number;
    bigChancesConc: number;
    shotsBoxConc: number;
    boxTouchesConc: number;
    crossesConc: number;
    aerPctSum: number;
    aerPctW: number;
  }

  const accByTeam = new Map<number, Accum>();
  for (const t of teams) {
    accByTeam.set(t.id, {
      wSum: 0,
      matches: 0,
      poss: 0,
      opXg: 0,
      spXg: 0,
      shotsBox: 0,
      boxTouches: 0,
      crosses: 0,
      longBalls: 0,
      passes: 0,
      oppHalfPasses: 0,
      dribbles: 0,
      xgc: 0,
      opXgc: 0,
      spXgc: 0,
      bigChancesConc: 0,
      shotsBoxConc: 0,
      boxTouchesConc: 0,
      crossesConc: 0,
      aerPctSum: 0,
      aerPctW: 0,
    });
  }

  const refGw = Math.max(1, maxGwExclusive - 1);
  let maxGwUsed = 0;
  let matchCount = 0;

  for (const [gw, rows] of matchesByGw.entries()) {
    if (gw >= maxGwExclusive) continue; // Strict zero-leakage boundary
    if (gw > maxGwUsed) maxGwUsed = gw;
    const w = Math.exp(-0.08 * Math.max(0, refGw - gw));

    for (const m of rows) {
      if (m.finished !== 'True' && m.finished !== 'true') continue;
      const ht = teamByCode.get(toNum(m.home_team));
      const at = teamByCode.get(toNum(m.away_team));
      if (!ht || !at) continue;
      matchCount++;

      const add = (acc: Accum | undefined, my: 'home' | 'away', opp: 'home' | 'away') => {
        if (!acc) return;
        const poss = toOptNum(m[`${my}_possession`]);
        const myXg = toOptNum(m[`${my}_expected_goals_xg`]);
        const oppXg = toOptNum(m[`${opp}_expected_goals_xg`]);
        if (poss === null && myXg === null) return;

        const opXg = toOptNum(m[`${my}_xg_open_play`]);
        const spXg = toOptNum(m[`${my}_xg_set_play`]);
        const opXgc = toOptNum(m[`${opp}_xg_open_play`]);
        const spXgc = toOptNum(m[`${opp}_xg_set_play`]);

        acc.wSum += w;
        acc.matches += 1;
        acc.poss += w * (poss ?? 50);
        acc.opXg += w * (opXg ?? (myXg ?? 1.2) * 0.78);
        acc.spXg += w * (spXg ?? (myXg ?? 1.2) * 0.22);
        acc.shotsBox += w * toNum(m[`${my}_shots_inside_box`], 6);
        acc.boxTouches += w * toNum(m[`${my}_touches_in_opposition_box`], 20);
        acc.crosses += w * toNum(m[`${my}_accurate_crosses`], 3.5);
        acc.longBalls += w * toNum(m[`${my}_accurate_long_balls`], 22);
        acc.passes += w * Math.max(100, toNum(m[`${my}_passes`], 380));
        acc.oppHalfPasses += w * toNum(m[`${my}_opposition_half`], 170);
        acc.dribbles += w * toNum(m[`${my}_successful_dribbles`], 7);

        acc.xgc += w * (oppXg ?? (opXgc ?? 1.0) + (spXgc ?? 0.25));
        acc.opXgc += w * (opXgc ?? (oppXg ?? 1.2) * 0.78);
        acc.spXgc += w * (spXgc ?? (oppXg ?? 1.2) * 0.22);
        acc.bigChancesConc += w * toNum(m[`${opp}_big_chances`], 1.8);
        acc.shotsBoxConc += w * toNum(m[`${opp}_shots_inside_box`], 6);
        acc.boxTouchesConc += w * toNum(m[`${opp}_touches_in_opposition_box`], 20);
        acc.crossesConc += w * toNum(m[`${opp}_accurate_crosses`], 3.5);

        const aer = toOptNum(m[`${my}_aerial_duels_won_pct`]);
        if (aer !== null && aer > 0) {
          acc.aerPctSum += w * aer;
          acc.aerPctW += w;
        }
      };

      add(accByTeam.get(ht.id), 'home', 'away');
      add(accByTeam.get(at.id), 'away', 'home');
    }
  }

  const rawList = teams.map((t) => {
    const a = accByTeam.get(t.id)!;
    const d = Math.max(1e-4, a.wSum);
    const matches = a.matches;
    const possessionAvg = matches > 0 ? a.poss / d : 50;
    const openPlayXgPer90 = matches > 0 ? a.opXg / d : 1.05;
    const setPlayXgPer90 = matches > 0 ? a.spXg / d : 0.3;
    const shotsInBoxPer90 = matches > 0 ? a.shotsBox / d : 6.0;
    const boxTouchesPer90 = matches > 0 ? a.boxTouches / d : 20.0;
    const crossesPer90 = matches > 0 ? a.crosses / d : 3.5;
    const passesAvg = matches > 0 ? a.passes / d : 380;
    const longBallsShare = matches > 0 ? a.longBalls / d / Math.max(1, passesAvg) : 0.06;
    const highPressRatio = matches > 0 ? a.oppHalfPasses / d / Math.max(1, passesAvg) : 0.48;
    const dribblesPer90 = matches > 0 ? a.dribbles / d : 7.0;

    const xgcPer90 = matches > 0 ? a.xgc / d : 1.3;
    const openPlayXgcPer90 = matches > 0 ? a.opXgc / d : 1.0;
    const setPlayXgcPer90 = matches > 0 ? a.spXgc / d : 0.3;
    const bigChancesConcPer90 = matches > 0 ? a.bigChancesConc / d : 1.8;
    const shotsInBoxConcededPer90 = matches > 0 ? a.shotsBoxConc / d : 6.0;
    const boxTouchesConcededPer90 = matches > 0 ? a.boxTouchesConc / d : 20.0;
    const crossesConcededPer90 = matches > 0 ? a.crossesConc / d : 3.5;
    const aerialWonPct = a.aerPctW > 0 ? a.aerPctSum / a.aerPctW : 50;
    const aerialLostPct = 100 - aerialWonPct;

    const transRaw = dribblesPer90 * 0.45 + longBallsShare * 180 + 3.8;
    const defTransRaw =
      openPlayXgcPer90 * 1.15 +
      bigChancesConcPer90 * 0.35 +
      Math.max(0, highPressRatio - 0.45) * 2.2;

    return {
      t,
      matches,
      possessionAvg,
      openPlayXgPer90,
      setPlayXgPer90,
      xgcPer90,
      openPlayXgcPer90,
      setPlayXgcPer90,
      shotsInBoxConcededPer90,
      boxTouchesConcededPer90,
      crossesConcededPer90,
      bigChancesConcPer90,
      boxTouchesPer90,
      shotsInBoxPer90,
      crossesPer90,
      aerialWonPct,
      aerialLostPct,
      transRaw,
      defTransRaw,
    };
  });

  const sTrans = computeMeanStd(rawList.map((r) => r.transRaw));
  const sBoxCtrl = computeMeanStd(rawList.map((r) => r.boxTouchesPer90 * 0.55 + r.shotsInBoxPer90 * 1.6));
  const sSetAtk = computeMeanStd(rawList.map((r) => r.setPlayXgPer90 * 3 + r.crossesPer90 * 0.14));
  const sAerDom = computeMeanStd(rawList.map((r) => r.aerialWonPct));
  const sDefOv = computeMeanStd(rawList.map((r) => r.xgcPer90 + r.bigChancesConcPer90 * 0.25));
  const sDefTrans = computeMeanStd(rawList.map((r) => r.defTransRaw));
  const sDefAer = computeMeanStd(rawList.map((r) => r.aerialLostPct + r.crossesConcededPer90 * 1.4));
  const sDefSp = computeMeanStd(rawList.map((r) => r.setPlayXgcPer90));
  const sDefBox = computeMeanStd(
    rawList.map((r) => r.shotsInBoxConcededPer90 * 1.4 + r.boxTouchesConcededPer90 * 0.35)
  );

  for (const r of rawList) {
    map.set(r.t.id, {
      teamId: r.t.id,
      shortName: r.t.shortName,
      matchesAnalyzed: r.matches,
      possessionAvg: round1(r.possessionAvg),
      openPlayXgPer90: round2(r.openPlayXgPer90),
      setPlayXgPer90: round2(r.setPlayXgPer90),
      xgcPer90: round2(r.xgcPer90),
      openPlayXgcPer90: round2(r.openPlayXgcPer90),
      setPlayXgcPer90: round2(r.setPlayXgcPer90),
      shotsInBoxConcededPer90: round1(r.shotsInBoxConcededPer90),
      attackSpeedTransition: zToIndex(r.transRaw, sTrans),
      boxControlIndex: zToIndex(r.boxTouchesPer90 * 0.55 + r.shotsInBoxPer90 * 1.6, sBoxCtrl),
      setPieceThreatIndex: zToIndex(r.setPlayXgPer90 * 3 + r.crossesPer90 * 0.14, sSetAtk),
      aerialDominanceIndex: zToIndex(r.aerialWonPct, sAerDom),
      defVulnerabilityOverall: zToIndex(r.xgcPer90 + r.bigChancesConcPer90 * 0.25, sDefOv),
      defVulnerabilityTransition: zToIndex(r.defTransRaw, sDefTrans),
      defVulnerabilityAerial: zToIndex(r.aerialLostPct + r.crossesConcededPer90 * 1.4, sDefAer),
      defVulnerabilitySetPiece: zToIndex(r.setPlayXgcPer90, sDefSp),
      defVulnerabilityBox: zToIndex(
        r.shotsInBoxConcededPer90 * 1.4 + r.boxTouchesConcededPer90 * 0.35,
        sDefBox
      ),
    });
  }

  return { map, maxGwUsed, matchCount };
}

export interface PlayerTacticalMatchupSignals {
  matchupFactor: number;
  csMatchupFactor: number;
  defConMatchupFactor: number;
  oppVulnerabilityScore: number;
  styleSummary: string;
}

export function computePlayerTacticalMatchup(params: {
  pos: PositionCode;
  penaltiesOrder: number | null;
  cornersOrder: number | null;
  freekicksOrder: number | null;
  boxTouches90: number;
  chancesCreated90: number;
  dribbles90: number;
  aerialWon90: number;
  myTeam: TeamTacticalSummary | undefined;
  oppTeam: TeamTacticalSummary | undefined;
  oppShort: string;
}): PlayerTacticalMatchupSignals {
  const {
    pos,
    cornersOrder,
    freekicksOrder,
    boxTouches90,
    chancesCreated90,
    dribbles90,
    aerialWon90,
    myTeam,
    oppTeam,
    oppShort,
  } = params;

  if (!myTeam || !oppTeam || oppTeam.matchesAnalyzed === 0) {
    return {
      matchupFactor: 1.0,
      csMatchupFactor: 1.0,
      defConMatchupFactor: 1.0,
      oppVulnerabilityScore: 50,
      styleSummary: `مواجهة متوازنة ضد ${oppShort}`,
    };
  }

  // Player tactical affinity weights
  const setPieceRole = (cornersOrder === 1 ? 0.55 : 0) + (freekicksOrder === 1 ? 0.35 : 0) + (aerialWon90 >= 1.8 ? 0.45 : 0);
  const poacherWeight = clamp(boxTouches90 / 5.5, 0.15, 1.0);
  const transitionWeight = clamp(dribbles90 / 2.2, 0.1, 0.9);
  const creatorWeight = clamp(chancesCreated90 / 2.0, 0.1, 0.9);

  if (pos === 'GKP' || pos === 'DEF') {
    const oppAtkPressure =
      (oppTeam.boxControlIndex * 0.45 +
        oppTeam.attackSpeedTransition * 0.3 +
        oppTeam.setPieceThreatIndex * 0.25 -
        50) /
      50;
    const csMatchupFactor = clamp(1 - oppAtkPressure * 0.06, 0.91, 1.09);
    const defConMatchupFactor = clamp(
      1 + ((oppTeam.possessionAvg - 50) / 50) * 0.08 + oppAtkPressure * 0.05,
      0.92,
      1.12
    );

    const setPieceAtk =
      pos === 'DEF'
        ? (oppTeam.defVulnerabilitySetPiece * 0.55 + oppTeam.defVulnerabilityAerial * 0.45)
        : 50;
    const atkEdge = ((setPieceAtk - 50) / 50) * (0.04 + setPieceRole * 0.06);
    const matchupFactor = clamp(1 + atkEdge, 0.92, 1.12);

    const styleSummary =
      oppTeam.defVulnerabilitySetPiece >= 62 && pos === 'DEF'
        ? `تهديد كرات ثابتة مرتفع ضد ${oppShort} (${oppTeam.defVulnerabilitySetPiece}/100)`
        : oppTeam.possessionAvg >= 56
        ? `ضغط استحواذ متوقع من ${oppShort} يرفع فرص الـ DefCon`
        : `تطابق دفاعي متزن أمام ${oppShort}`;

    return {
      matchupFactor: round3(matchupFactor),
      csMatchupFactor: round3(csMatchupFactor),
      defConMatchupFactor: round3(defConMatchupFactor),
      oppVulnerabilityScore: Math.round(setPieceAtk),
      styleSummary,
    };
  }

  // Attacking matchup (MID / FWD)
  const vulnBlend =
    (oppTeam.defVulnerabilityBox * (0.35 + poacherWeight * 0.35) +
      oppTeam.defVulnerabilityTransition * (0.25 + transitionWeight * 0.35) +
      oppTeam.defVulnerabilitySetPiece * (0.12 + setPieceRole * 0.28) +
      oppTeam.defVulnerabilityOverall * (0.28 + creatorWeight * 0.15)) /
    (0.35 + poacherWeight * 0.35 + 0.25 + transitionWeight * 0.35 + 0.12 + setPieceRole * 0.28 + 0.28 + creatorWeight * 0.15);

  const synergyBonus =
    ((myTeam.attackSpeedTransition - 50) * (oppTeam.defVulnerabilityTransition - 50) +
      (myTeam.boxControlIndex - 50) * (oppTeam.defVulnerabilityBox - 50)) /
    4200;

  // Bounded [0.90, 1.14] zero-mean-centered multiplier so tactical matchup sharpens rankings without bias
  const matchupFactor = clamp(
    1 + ((vulnBlend - 50) / 50) * 0.085 + clamp(synergyBonus, -0.04, 0.05),
    0.9,
    1.14
  );

  const defConMatchupFactor = clamp(1 + ((oppTeam.possessionAvg - 50) / 50) * 0.06, 0.93, 1.09);

  let styleSummary = `تطابق هجومي متوازن أمام ${oppShort}`;
  if (oppTeam.defVulnerabilityTransition >= 62 && transitionWeight >= 0.35) {
    styleSummary = `انكشاف ${oppShort} في التحولات (${oppTeam.defVulnerabilityTransition}/100) يخدم الاختراق السريع`;
  } else if (oppTeam.defVulnerabilityBox >= 62 && poacherWeight >= 0.4) {
    styleSummary = `هشاشة ${oppShort} داخل الصندوق (${oppTeam.shotsInBoxConcededPer90} تسديدة/90)`;
  } else if (oppTeam.defVulnerabilitySetPiece >= 62 && setPieceRole >= 0.4) {
    styleSummary = `ثغرة كرات ثابتة لدى ${oppShort} (${oppTeam.setPlayXgcPer90} xGC)`;
  } else if (oppTeam.defVulnerabilityOverall <= 38) {
    styleSummary = `تنظيم دفاعي صلب من ${oppShort} (${oppTeam.xgcPer90} xGC/90)`;
  }

  return {
    matchupFactor: round3(matchupFactor),
    csMatchupFactor: 1.0,
    defConMatchupFactor: round3(defConMatchupFactor),
    oppVulnerabilityScore: Math.round(vulnBlend),
    styleSummary,
  };
}

/**
 * Walk-Forward Isotonic Regression Calibrator (Pool Adjacent Violators Algorithm — PAVA)
 * Maps uncalibrated probabilities onto empirical hit rates strictly out-of-sample.
 */
export interface IsotonicCalibrator {
  thresholds: number[]; // upper edge of each isotonic block
  values: number[]; // monotonic calibrated probability per block
  sampleCount: number;
}

export function fitIsotonicCalibrator(
  samples: Array<{ prob: number; outcome: number }>,
  minSamples = 80
): IsotonicCalibrator | null {
  const valid = samples.filter(
    (s) => Number.isFinite(s.prob) && (s.outcome === 0 || s.outcome === 1)
  );
  if (valid.length < minSamples) return null;

  const sorted = [...valid].sort((a, b) => a.prob - b.prob);

  // Bin into 40 disjoint fixed-width probability buckets [0..1] before PAVA
  // (avoids sliding-window chaining of sparse points into a single flat block)
  interface Block {
    maxProb: number;
    meanProb: number;
    sumY: number;
    weight: number;
  }

  const NUM_BINS = 20;
  const binMap = new Map<number, { maxProb: number; sumP: number; sumY: number; weight: number }>();
  for (const s of sorted) {
    const p = clamp(s.prob, 0.001, 0.999);
    const bIdx = Math.min(NUM_BINS - 1, Math.floor(p * NUM_BINS));
    const cur = binMap.get(bIdx);
    if (cur) {
      cur.maxProb = Math.max(cur.maxProb, p);
      cur.sumP += p;
      cur.sumY += s.outcome;
      cur.weight += 1;
    } else {
      binMap.set(bIdx, { maxProb: p, sumP: p, sumY: s.outcome, weight: 1 });
    }
  }

  const rawBlocks: Block[] = Array.from(binMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => ({
      maxProb: v.maxProb,
      meanProb: v.sumP / v.weight,
      sumY: v.sumY,
      weight: v.weight,
    }));

  // Merge ultra-sparse tail blocks (<35 observations) into adjacent block so PAVA never overfits noise
  const blocks: Block[] = [];
  for (const b of rawBlocks) {
    if (blocks.length > 0 && (b.weight < 35 || blocks[blocks.length - 1].weight < 35)) {
      const prev = blocks[blocks.length - 1];
      const w = prev.weight + b.weight;
      blocks[blocks.length - 1] = {
        maxProb: b.maxProb,
        meanProb: (prev.meanProb * prev.weight + b.meanProb * b.weight) / w,
        sumY: prev.sumY + b.sumY,
        weight: w,
      };
    } else {
      blocks.push(b);
    }
  }

  // Pool Adjacent Violators Algorithm (PAVA) forcing non-decreasing P_cal(p)
  const pooled: Block[] = [];
  for (const b of blocks) {
    pooled.push({ ...b });
    while (pooled.length >= 2) {
      const n = pooled.length;
      const prev = pooled[n - 2];
      const curr = pooled[n - 1];
      if (prev.sumY / prev.weight > curr.sumY / curr.weight) {
        const w = prev.weight + curr.weight;
        pooled[n - 2] = {
          maxProb: curr.maxProb,
          meanProb: (prev.meanProb * prev.weight + curr.meanProb * curr.weight) / w,
          sumY: prev.sumY + curr.sumY,
          weight: w,
        };
        pooled.pop();
      } else {
        break;
      }
    }
  }

  // Empirical Bayes pseudocount shrinkage preserving strict monotonicity
  const thresholds: number[] = [];
  const values: number[] = [];
  let runningMax = 0.005;
  const shrinkK = 26;

  for (const b of pooled) {
    const blended = (b.sumY + shrinkK * b.meanProb) / (b.weight + shrinkK);
    const cal = clamp(Math.max(runningMax, blended), 0.005, 0.985);
    runningMax = cal;
    thresholds.push(round3(b.maxProb));
    values.push(round3(cal));
  }

  return {
    thresholds,
    values,
    sampleCount: valid.length,
  };
}

export function applyIsotonicCalibrator(
  calibrator: IsotonicCalibrator | null | undefined,
  rawProb: number
): number {
  const p = clamp(rawProb, 0.001, 0.999);
  if (!calibrator || calibrator.thresholds.length === 0) {
    return round3(p);
  }
  const { thresholds, values } = calibrator;
  if (p <= thresholds[0]) return values[0];
  const lastIdx = thresholds.length - 1;
  if (p >= thresholds[lastIdx]) return values[lastIdx];

  // Binary search / linear scan (thresholds length typically 10..60)
  for (let i = 0; i < lastIdx; i++) {
    if (p <= thresholds[i + 1]) {
      const t0 = thresholds[i];
      const t1 = thresholds[i + 1];
      const span = Math.max(1e-5, t1 - t0);
      const frac = clamp((p - t0) / span, 0, 1);
      return round3(values[i] + frac * (values[i + 1] - values[i]));
    }
  }
  return values[lastIdx];
}
