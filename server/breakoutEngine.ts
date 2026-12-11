// FPL EDGE — Tactical Matchup & Breakout Detection Engine
import type {
  BreakoutArchetype,
  BreakoutReport,
  FixtureItem,
  FixtureTacticalMatchup,
  Player,
  PlayerBreakoutCandidate,
  PositionCode,
  TeamInfo,
  TeamTacticalProfile,
} from '../src/types/fpl.ts';
import {
  estimateFixtureStrength,
  fitDixonColesModel,
  type HistoricalMatchRecord,
} from './predictionEngine.ts';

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

const ARCHETYPE_LABELS: Record<BreakoutArchetype, string> = {
  counter_speed: 'صياد التحولات والسرعة',
  box_poacher: 'قنّاص منطقة الجزاء',
  aerial_setpiece: 'تهديد هوائي وكرات ثابتة',
  halfspace_creator: 'صانع أنصاف المساحات',
  defcon_destroyer: 'وحش الـ DefCon والافتكاك',
};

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

interface TeamAccum {
  wSum: number;
  matches: number;
  possSum: number;
  opXgSum: number;
  spXgSum: number;
  shotsBoxSum: number;
  boxTouchesSum: number;
  crossesSum: number;
  longBallsSum: number;
  passesSum: number;
  oppHalfPassesSum: number;
  dribblesSum: number;
  sprintDistSum: number;
  sprintDistW: number;
  topSpeedMax: number | null;
  // Conceded
  xgcSum: number;
  opXgcSum: number;
  spXgcSum: number;
  bigChancesConcSum: number;
  shotsBoxConcSum: number;
  boxTouchesConcSum: number;
  crossesConcSum: number;
  aerialWonPctSum: number;
  aerialWonPctW: number;
  groundWonPctSum: number;
  groundWonPctW: number;
  keeperGoalsPrevSum: number;
  keeperGoalsPrevW: number;
}

function emptyTeamAccum(): TeamAccum {
  return {
    wSum: 0,
    matches: 0,
    possSum: 0,
    opXgSum: 0,
    spXgSum: 0,
    shotsBoxSum: 0,
    boxTouchesSum: 0,
    crossesSum: 0,
    longBallsSum: 0,
    passesSum: 0,
    oppHalfPassesSum: 0,
    dribblesSum: 0,
    sprintDistSum: 0,
    sprintDistW: 0,
    topSpeedMax: null,
    xgcSum: 0,
    opXgcSum: 0,
    spXgcSum: 0,
    bigChancesConcSum: 0,
    shotsBoxConcSum: 0,
    boxTouchesConcSum: 0,
    crossesConcSum: 0,
    aerialWonPctSum: 0,
    aerialWonPctW: 0,
    groundWonPctSum: 0,
    groundWonPctW: 0,
    keeperGoalsPrevSum: 0,
    keeperGoalsPrevW: 0,
  };
}

export function buildTeamTacticalProfiles(params: {
  teams: TeamInfo[];
  teamByCode: Map<number, TeamInfo>;
  matchesByGw: Map<number, Array<Record<string, string>>>;
  pmsByGw: Map<number, Array<Record<string, string>>>;
  maxGwExclusive: number;
}): Map<number, TeamTacticalProfile> {
  const { teams, teamByCode, matchesByGw, pmsByGw, maxGwExclusive } = params;
  const accByTeamId = new Map<number, TeamAccum>(teams.map((t) => [t.id, emptyTeamAccum()]));

  // Aggregate keeper goals prevented per match_id & side if available
  const gkPreventedByMatchAndClub = new Map<string, number>();
  for (const [gw, pmRows] of pmsByGw.entries()) {
    if (gw >= maxGwExclusive) continue;
    for (const pm of pmRows) {
      const gp = toOptNum(pm.goals_prevented);
      const mid = String(pm.match_id || '');
      if (gp !== null && mid) {
        gkPreventedByMatchAndClub.set(`${mid}_${pm.player_id}`, gp);
      }
    }
  }

  const refGw = Math.max(1, maxGwExclusive - 1);

  for (const [gw, rows] of matchesByGw.entries()) {
    if (gw >= maxGwExclusive) continue;
    const decay = Math.exp(-0.08 * Math.max(0, refGw - gw));

    for (const m of rows) {
      const fin = m.finished === 'True' || m.finished === 'true';
      if (!fin) continue;
      const hTeam = teamByCode.get(toNum(m.home_team));
      const aTeam = teamByCode.get(toNum(m.away_team));
      if (!hTeam || !aTeam) continue;

      const hAcc = accByTeamId.get(hTeam.id);
      const aAcc = accByTeamId.get(aTeam.id);
      if (!hAcc || !aAcc) continue;

      const addSide = (acc: TeamAccum, myPrefix: 'home' | 'away', oppPrefix: 'home' | 'away') => {
        const poss = toOptNum(m[`${myPrefix}_possession`]);
        const opXg = toOptNum(m[`${myPrefix}_xg_open_play`]);
        const spXg = toOptNum(m[`${myPrefix}_xg_set_play`]);
        const opXgc = toOptNum(m[`${oppPrefix}_xg_open_play`]);
        const spXgc = toOptNum(m[`${oppPrefix}_xg_set_play`]);
        const myExpG = toOptNum(m[`${myPrefix}_expected_goals_xg`]);
        const oppExpG = toOptNum(m[`${oppPrefix}_expected_goals_xg`]);
        if (poss === null && myExpG === null) return;

        const w = decay;
        acc.wSum += w;
        acc.matches += 1;
        acc.possSum += w * (poss ?? 50);
        acc.opXgSum += w * (opXg ?? (myExpG ?? 1.2) * 0.78);
        acc.spXgSum += w * (spXg ?? (myExpG ?? 1.2) * 0.22);
        acc.shotsBoxSum += w * toNum(m[`${myPrefix}_shots_inside_box`], 6);
        acc.boxTouchesSum += w * toNum(m[`${myPrefix}_touches_in_opposition_box`], 20);
        acc.crossesSum += w * toNum(m[`${myPrefix}_accurate_crosses`], 3.5);
        acc.longBallsSum += w * toNum(m[`${myPrefix}_accurate_long_balls`], 22);
        acc.passesSum += w * Math.max(100, toNum(m[`${myPrefix}_passes`], 380));
        acc.oppHalfPassesSum += w * toNum(m[`${myPrefix}_opposition_half`], 170);
        acc.dribblesSum += w * toNum(m[`${myPrefix}_successful_dribbles`], 7);

        const sprintDist = toOptNum(m[`${myPrefix}_sprinting_distance`]);
        if (sprintDist !== null && sprintDist > 0) {
          acc.sprintDistSum += w * sprintDist;
          acc.sprintDistW += w;
        }
        const topSp = toOptNum(m[`${myPrefix}_top_speed`]);
        if (topSp !== null && topSp > 20) {
          acc.topSpeedMax = acc.topSpeedMax !== null ? Math.max(acc.topSpeedMax, topSp) : topSp;
        }

        acc.xgcSum += w * (oppExpG ?? (opXgc ?? 1.0) + (spXgc ?? 0.25));
        acc.opXgcSum += w * (opXgc ?? (oppExpG ?? 1.2) * 0.78);
        acc.spXgcSum += w * (spXgc ?? (oppExpG ?? 1.2) * 0.22);
        acc.bigChancesConcSum += w * toNum(m[`${oppPrefix}_big_chances`], 1.8);
        acc.shotsBoxConcSum += w * toNum(m[`${oppPrefix}_shots_inside_box`], 6);
        acc.boxTouchesConcSum += w * toNum(m[`${oppPrefix}_touches_in_opposition_box`], 20);
        acc.crossesConcSum += w * toNum(m[`${oppPrefix}_accurate_crosses`], 3.5);

        const aerPct = toOptNum(m[`${myPrefix}_aerial_duels_won_pct`]);
        if (aerPct !== null && aerPct > 0) {
          acc.aerialWonPctSum += w * aerPct;
          acc.aerialWonPctW += w;
        }
        const grPct = toOptNum(m[`${myPrefix}_ground_duels_won_pct`]);
        if (grPct !== null && grPct > 0) {
          acc.groundWonPctSum += w * grPct;
          acc.groundWonPctW += w;
        }
      };

      addSide(hAcc, 'home', 'away');
      addSide(aAcc, 'away', 'home');
    }
  }

  // Raw per-90 metrics across all 20 teams
  const rawList = teams.map((t) => {
    const a = accByTeamId.get(t.id) || emptyTeamAccum();
    const d = Math.max(1e-4, a.wSum);
    const matches = a.matches;
    const possessionAvg = matches > 0 ? a.possSum / d : 50;
    const openPlayXgPer90 = matches > 0 ? a.opXgSum / d : 1.05;
    const setPlayXgPer90 = matches > 0 ? a.spXgSum / d : 0.3;
    const totXg = Math.max(0.2, openPlayXgPer90 + setPlayXgPer90);
    const shotsInBoxPer90 = matches > 0 ? a.shotsBoxSum / d : 6.0;
    const boxTouchesPer90 = matches > 0 ? a.boxTouchesSum / d : 20.0;
    const crossesPer90 = matches > 0 ? a.crossesSum / d : 3.5;
    const passesAvg = matches > 0 ? a.passesSum / d : 380;
    const longBallsShare = matches > 0 ? (a.longBallsSum / d) / Math.max(1, passesAvg) : 0.06;
    const highPressRatio = matches > 0 ? (a.oppHalfPassesSum / d) / Math.max(1, passesAvg) : 0.48;
    const sprintDistPer90 = a.sprintDistW > 0 ? Math.round(a.sprintDistSum / a.sprintDistW) : null;
    const dribblesPer90 = matches > 0 ? a.dribblesSum / d : 7.0;

    const xgcPer90 = matches > 0 ? a.xgcSum / d : 1.3;
    const openPlayXgcPer90 = matches > 0 ? a.opXgcSum / d : 1.0;
    const setPlayXgcPer90 = matches > 0 ? a.spXgcSum / d : 0.3;
    const bigChancesConcededPer90 = matches > 0 ? a.bigChancesConcSum / d : 1.8;
    const shotsInBoxConcededPer90 = matches > 0 ? a.shotsBoxConcSum / d : 6.0;
    const boxTouchesConcededPer90 = matches > 0 ? a.boxTouchesConcSum / d : 20.0;
    const crossesConcededPer90 = matches > 0 ? a.crossesConcSum / d : 3.5;
    const aerialWonPct = a.aerialWonPctW > 0 ? a.aerialWonPctSum / a.aerialWonPctW : 50;
    const groundWonPct = a.groundWonPctW > 0 ? a.groundWonPctSum / a.groundWonPctW : 50;

    // Transition speed composite (direct speed + dribbles + sprint dist when tracked)
    const transitionRaw =
      dribblesPer90 * 0.45 +
      longBallsShare * 180 +
      (sprintDistPer90 ? sprintDistPer90 / 450 : 3.8);

    // Defensive transition vulnerability (high possession + high-line conceded opXg + big chances conceded)
    const defTransRaw =
      openPlayXgcPer90 * 1.15 +
      bigChancesConcededPer90 * 0.35 +
      Math.max(0, highPressRatio - 0.45) * 2.2;

    return {
      team: t,
      matches,
      possessionAvg,
      openPlayXgPer90,
      setPlayXgPer90,
      setPlayXgShare: setPlayXgPer90 / totXg,
      shotsInBoxPer90,
      boxTouchesPer90,
      crossesPer90,
      longBallsShare,
      highPressRatio,
      sprintDistPer90,
      topSpeedMax: a.topSpeedMax,
      dribblesPer90,
      xgcPer90,
      openPlayXgcPer90,
      setPlayXgcPer90,
      bigChancesConcededPer90,
      shotsInBoxConcededPer90,
      boxTouchesConcededPer90,
      crossesConcededPer90,
      aerialWonPct,
      aerialDuelsLostPct: 100 - aerialWonPct,
      groundDuelsLostPct: 100 - groundWonPct,
      transitionRaw,
      defTransRaw,
    };
  });

  // Compute league-wide cohort mean & std for clean z-score -> 0..100 normalization
  const sTrans = computeMeanStd(rawList.map((r) => r.transitionRaw));
  const sBoxCtrl = computeMeanStd(rawList.map((r) => r.boxTouchesPer90 * 0.55 + r.shotsInBoxPer90 * 1.6));
  const sSetAtk = computeMeanStd(rawList.map((r) => r.setPlayXgPer90 * 3 + r.crossesPer90 * 0.14));
  const sAerDom = computeMeanStd(rawList.map((r) => r.aerialWonPct));
  const sPress = computeMeanStd(rawList.map((r) => r.highPressRatio * 100 + r.possessionAvg * 0.35));

  const sDefOv = computeMeanStd(rawList.map((r) => r.xgcPer90 + r.bigChancesConcededPer90 * 0.25));
  const sDefTrans = computeMeanStd(rawList.map((r) => r.defTransRaw));
  const sDefAer = computeMeanStd(rawList.map((r) => r.aerialDuelsLostPct + r.crossesConcededPer90 * 1.4));
  const sDefSp = computeMeanStd(rawList.map((r) => r.setPlayXgcPer90));
  const sDefBox = computeMeanStd(rawList.map((r) => r.shotsInBoxConcededPer90 * 1.4 + r.boxTouchesConcededPer90 * 0.35));

  const profileMap = new Map<number, TeamTacticalProfile>();
  for (const r of rawList) {
    const attackSpeedTransition = zToIndex(r.transitionRaw, sTrans);
    const boxControlIndex = zToIndex(r.boxTouchesPer90 * 0.55 + r.shotsInBoxPer90 * 1.6, sBoxCtrl);
    const setPieceThreatIndex = zToIndex(r.setPlayXgPer90 * 3 + r.crossesPer90 * 0.14, sSetAtk);
    const aerialDominanceIndex = zToIndex(r.aerialWonPct, sAerDom);
    const highPressIntensity = zToIndex(r.highPressRatio * 100 + r.possessionAvg * 0.35, sPress);

    const defVulnerabilityOverall = zToIndex(r.xgcPer90 + r.bigChancesConcededPer90 * 0.25, sDefOv);
    const defVulnerabilityTransition = zToIndex(r.defTransRaw, sDefTrans);
    const defVulnerabilityAerial = zToIndex(r.aerialDuelsLostPct + r.crossesConcededPer90 * 1.4, sDefAer);
    const defVulnerabilitySetPiece = zToIndex(r.setPlayXgcPer90, sDefSp);
    const defVulnerabilityBox = zToIndex(r.shotsInBoxConcededPer90 * 1.4 + r.boxTouchesConcededPer90 * 0.35, sDefBox);

    const styleAxes = [
      { key: 'ضغط عالٍ وهيمنة صندوق', v: (boxControlIndex + highPressIntensity) / 2 },
      { key: 'تحولات سريعة ومباشرة', v: attackSpeedTransition },
      { key: 'قوة كرات ثابتة وهوائية', v: (setPieceThreatIndex + aerialDominanceIndex) / 2 },
      { key: 'توازن دفاعي منظم', v: 100 - defVulnerabilityOverall },
    ].sort((a, b) => b.v - a.v);

    const strengths: string[] = [];
    if (boxControlIndex >= 65) strengths.push(`هيمنة داخل الصندوق (${round1(r.boxTouchesPer90)} لمسة/مباراة)`);
    if (setPieceThreatIndex >= 65) strengths.push(`خطورة كرات ثابتة (${round2(r.setPlayXgPer90)} xG/90)`);
    if (attackSpeedTransition >= 65) strengths.push(`سرعة اختراق ومراوغة (${round1(r.dribblesPer90)} مراوغة/مباراة)`);
    if (aerialDominanceIndex >= 65) strengths.push(`تفوق هوائي (${round1(r.aerialWonPct)}%)`);
    if (defVulnerabilityOverall <= 36) strengths.push(`صلابة دفاعية (${round2(r.xgcPer90)} xGC/90)`);
    if (strengths.length === 0) strengths.push(`أسلوب متوازن (${round1(r.possessionAvg)}% استحواذ)`);

    const weaknesses: string[] = [];
    if (defVulnerabilityBox >= 65) weaknesses.push(`ثغرة داخل الصندوق (${round1(r.shotsInBoxConcededPer90)} تسديدة مستقبلة)`);
    if (defVulnerabilitySetPiece >= 65) weaknesses.push(`هشاشة بالكرات الثابتة (${round2(r.setPlayXgcPer90)} xGC/90)`);
    if (defVulnerabilityAerial >= 65) weaknesses.push(`ضعف بالصراعات الهوائية (${round1(r.aerialDuelsLostPct)}% خسارة)`);
    if (defVulnerabilityTransition >= 65) weaknesses.push('انكشاف أمام التحولات والسرعة خلف الدفاع');
    if (weaknesses.length === 0 && defVulnerabilityOverall >= 55) {
      weaknesses.push(`سماح بفرص متوسطة (${round2(r.xgcPer90)} xGC/90)`);
    }
    if (weaknesses.length === 0) weaknesses.push('لا توجد ثغرة هيكلية صارخة');

    profileMap.set(r.team.id, {
      teamId: r.team.id,
      shortName: r.team.shortName,
      name: r.team.name,
      matchesAnalyzed: r.matches,
      possessionAvg: round1(r.possessionAvg),
      openPlayXgPer90: round2(r.openPlayXgPer90),
      setPlayXgPer90: round2(r.setPlayXgPer90),
      setPlayXgShare: round2(r.setPlayXgShare),
      shotsInBoxPer90: round1(r.shotsInBoxPer90),
      boxTouchesPer90: round1(r.boxTouchesPer90),
      crossesPer90: round1(r.crossesPer90),
      longBallsShare: round2(r.longBallsShare),
      highPressRatio: round2(r.highPressRatio),
      sprintDistPer90: r.sprintDistPer90,
      topSpeedMax: r.topSpeedMax !== null ? round1(r.topSpeedMax) : null,
      dribblesPer90: round1(r.dribblesPer90),
      xgcPer90: round2(r.xgcPer90),
      openPlayXgcPer90: round2(r.openPlayXgcPer90),
      setPlayXgcPer90: round2(r.setPlayXgcPer90),
      bigChancesConcededPer90: round1(r.bigChancesConcededPer90),
      shotsInBoxConcededPer90: round1(r.shotsInBoxConcededPer90),
      boxTouchesConcededPer90: round1(r.boxTouchesConcededPer90),
      crossesConcededPer90: round1(r.crossesConcededPer90),
      aerialDuelsLostPct: round1(r.aerialDuelsLostPct),
      groundDuelsLostPct: round1(r.groundDuelsLostPct),
      keeperGoalsPreventedPer90: null,
      attackSpeedTransition,
      boxControlIndex,
      setPieceThreatIndex,
      aerialDominanceIndex,
      highPressIntensity,
      defVulnerabilityOverall,
      defVulnerabilityTransition,
      defVulnerabilityAerial,
      defVulnerabilitySetPiece,
      defVulnerabilityBox,
      tacticalStyleLabel: styleAxes[0].key,
      strengths: strengths.slice(0, 3),
      weaknesses: weaknesses.slice(0, 3),
    });
  }

  return profileMap;
}

interface PlayerOptaAggregate {
  matchesTracked: number;
  minutesTracked: number;
  topSpeedKmh: number | null;
  sprintsTotal: number;
  sprintDistTotal: number;
  distanceTotal: number;
  speedTrackedMin: number;
  xgTotal: number;
  xgotTotal: number;
  shotsOnTargetTotal: number;
  boxTouchesTotal: number;
  chancesCreatedTotal: number;
  finalThirdPassesTotal: number;
  dribblesTotal: number;
  aerialWonTotal: number;
  aerialTotal: number;
  defConTotal: number;
  defConMin: number;
  recentPtsSum: number;
  recentW: number;
  recentStarts: number;
  recentApps: number;
}

function scorePlayersForTargetGw(params: {
  players: Player[];
  fixturesForGw: Array<{
    teamId: number;
    opponentId: number;
    opponentShort: string;
    isHome: boolean;
    fdr: number;
    kickoffTime: string | null;
  }>;
  targetGw: number;
  teamProfiles: Map<number, TeamTacticalProfile>;
  dixonFit: ReturnType<typeof fitDixonColesModel>;
  pmsByGw: Map<number, Array<Record<string, string>>>;
  gwPlayerStatsByGw: Map<number, Map<number, Record<string, string>>>;
  maxGwExclusive: number;
}): {
  candidates: PlayerBreakoutCandidate[];
  trackedRatioPct: number;
} {
  const {
    players,
    fixturesForGw,
    targetGw,
    teamProfiles,
    dixonFit,
    pmsByGw,
    gwPlayerStatsByGw,
    maxGwExclusive,
  } = params;

  const aggByPlayer = new Map<number, PlayerOptaAggregate>();
  const ensureAgg = (pid: number): PlayerOptaAggregate => {
    let a = aggByPlayer.get(pid);
    if (!a) {
      a = {
        matchesTracked: 0,
        minutesTracked: 0,
        topSpeedKmh: null,
        sprintsTotal: 0,
        sprintDistTotal: 0,
        distanceTotal: 0,
        speedTrackedMin: 0,
        xgTotal: 0,
        xgotTotal: 0,
        shotsOnTargetTotal: 0,
        boxTouchesTotal: 0,
        chancesCreatedTotal: 0,
        finalThirdPassesTotal: 0,
        dribblesTotal: 0,
        aerialWonTotal: 0,
        aerialTotal: 0,
        defConTotal: 0,
        defConMin: 0,
        recentPtsSum: 0,
        recentW: 0,
        recentStarts: 0,
        recentApps: 0,
      };
      aggByPlayer.set(pid, a);
    }
    return a;
  };

  const refGw = Math.max(1, maxGwExclusive - 1);

  for (const [gw, gwMap] of gwPlayerStatsByGw.entries()) {
    if (gw >= maxGwExclusive) continue;
    const isRecent = gw >= Math.max(1, refGw - 4);
    const decay = Math.exp(-0.22 * Math.max(0, refGw - gw));
    for (const [pid, row] of gwMap.entries()) {
      const a = ensureAgg(pid);
      const mins = toNum(row.minutes);
      const dc = toOptNum(row.defensive_contribution);
      if (dc !== null && mins > 0) {
        a.defConTotal += dc;
        a.defConMin += mins;
      }
      if (isRecent) {
        const pts = toNum(row.total_points);
        a.recentPtsSum += pts * decay;
        a.recentW += decay;
        if (toNum(row.starts) > 0 || mins >= 58) a.recentStarts++;
        if (mins > 0) a.recentApps++;
      }
    }
  }

  let totalPmRows = 0;
  let speedTrackedRows = 0;

  for (const [gw, pmRows] of pmsByGw.entries()) {
    if (gw >= maxGwExclusive) continue;
    const gwStatsMap = gwPlayerStatsByGw.get(gw);
    for (const pm of pmRows) {
      const pid = Math.round(toNum(pm.player_id));
      if (pid <= 0) continue;
      const a = ensureAgg(pid);
      const statsMins = gwStatsMap ? toNum(gwStatsMap.get(pid)?.minutes) : 0;
      const startM = toOptNum(pm.start_min);
      const finM = toOptNum(pm.finish_min);
      const inferredMin =
        startM !== null && finM !== null && finM >= startM
          ? Math.max(1, finM - startM)
          : statsMins > 0
          ? statsMins
          : toNum(pm.touches) > 0
          ? 65
          : 0;
      if (inferredMin <= 0) continue;

      totalPmRows++;
      a.matchesTracked += 1;
      a.minutesTracked += inferredMin;

      const sOt = toNum(pm.shots_on_target);
      const boxT = toNum(pm.touches_opposition_box);
      const chCr = toNum(pm.chances_created);
      const f3p = toNum(pm.final_third_passes);
      const drib = toNum(pm.successful_dribbles);
      const aerW = toNum(pm.aerial_duels_won);
      const aerPct = toOptNum(pm.aerial_duels_won_percent);
      const xgMatch = gwStatsMap ? toNum(gwStatsMap.get(pid)?.expected_goals) : 0;
      const xgotMatch = toNum(pm.xgot);

      a.shotsOnTargetTotal += sOt;
      a.boxTouchesTotal += boxT;
      a.chancesCreatedTotal += chCr;
      a.finalThirdPassesTotal += f3p;
      a.dribblesTotal += drib;
      a.aerialWonTotal += aerW;
      if (aerW > 0 && aerPct !== null && aerPct > 0) {
        a.aerialTotal += Math.max(aerW, Math.round(aerW / (aerPct / 100)));
      } else if (aerW > 0) {
        a.aerialTotal += aerW * 2;
      }
      a.xgotTotal += xgotMatch;
      a.xgTotal += xgMatch / Math.max(1, 1);

      const topSp = toOptNum(pm.top_speed);
      const dist = toOptNum(pm.distance_covered);
      const sprD = toOptNum(pm.sprinting_distance);
      const sprN = toOptNum(pm.number_of_sprints);
      if ((topSp !== null && topSp > 18) || (dist !== null && dist > 100)) {
        speedTrackedRows++;
        a.speedTrackedMin += inferredMin;
        if (topSp !== null && topSp > 18) {
          a.topSpeedKmh = a.topSpeedKmh !== null ? Math.max(a.topSpeedKmh, topSp) : topSp;
        }
        if (dist !== null && dist > 0) a.distanceTotal += dist;
        if (sprD !== null && sprD > 0) a.sprintDistTotal += sprD;
        if (sprN !== null && sprN > 0) a.sprintsTotal += sprN;
      }
    }
  }

  const fixByTeam = new Map<number, typeof fixturesForGw>();
  for (const f of fixturesForGw) {
    const arr = fixByTeam.get(f.teamId);
    if (arr) arr.push(f);
    else fixByTeam.set(f.teamId, [f]);
  }

  const candidates: PlayerBreakoutCandidate[] = [];

  for (const p of players) {
    if (p.status === 'u' || (p.chanceOfPlaying !== null && p.chanceOfPlaying < 25)) continue;
    const teamFixes = fixByTeam.get(p.teamId);
    if (!teamFixes || teamFixes.length === 0) continue;

    const a = aggByPlayer.get(p.id);
    if (!a || a.minutesTracked < 90) continue;

    const n90 = Math.max(1, a.minutesTracked / 90);
    const spN90 = a.speedTrackedMin >= 60 ? a.speedTrackedMin / 90 : 0;
    const dcN90 = a.defConMin >= 60 ? a.defConMin / 90 : 0;

    const topSpeedKmh = a.topSpeedKmh !== null ? round1(a.topSpeedKmh) : null;
    const sprintsPer90 = spN90 > 0 && a.sprintsTotal > 0 ? round1(a.sprintsTotal / spN90) : null;
    const sprintDistPer90 =
      spN90 > 0 && a.sprintDistTotal > 0 ? Math.round(a.sprintDistTotal / spN90) : null;
    const distanceKmPer90 =
      spN90 > 0 && a.distanceTotal > 0 ? round2(a.distanceTotal / 1000 / spN90) : null;

    const shotsOnTargetPer90 = round2(a.shotsOnTargetTotal / n90);
    const boxTouchesPer90 = round2(a.boxTouchesTotal / n90);
    const chancesCreatedPer90 = round2(a.chancesCreatedTotal / n90);
    const finalThirdPassesPer90 = round2(a.finalThirdPassesTotal / n90);
    const dribblesPer90 = round2(a.dribblesTotal / n90);
    const aerialWinPct =
      a.aerialTotal >= 4 ? round1((a.aerialWonTotal / a.aerialTotal) * 100) : null;
    const defConPer90 = dcN90 > 0 ? round1(a.defConTotal / dcN90) : null;
    const finishingQualityXgotDiff =
      a.xgotTotal > 0 || a.xgTotal > 0
        ? round2((a.xgotTotal - p.xg) / Math.max(1, p.minutes / 90))
        : null;

    // Evaluate archetype affinities (0..100 scale)
    const counterScoreRaw =
      (topSpeedKmh !== null ? clamp((topSpeedKmh - 29) * 11, 0, 50) : 22) +
      (sprintsPer90 !== null ? clamp((sprintsPer90 - 8) * 2.1, 0, 35) : 14) +
      clamp(dribblesPer90 * 14, 0, 35);
    const poacherScoreRaw =
      clamp(boxTouchesPer90 * 10.5, 0, 50) +
      clamp(shotsOnTargetPer90 * 24, 0, 35) +
      clamp((finishingQualityXgotDiff ?? 0) * 35 + 10, 0, 22);
    const aerialScoreRaw =
      clamp((aerialWinPct ?? 45) * 0.72, 0, 55) +
      clamp((a.aerialWonTotal / n90) * 14, 0, 35) +
      (p.pos === 'DEF' || p.pos === 'FWD' ? 12 : 0);
    const creatorScoreRaw =
      clamp(chancesCreatedPer90 * 22, 0, 48) +
      clamp(finalThirdPassesPer90 * 2.4, 0, 36) +
      (p.cornersOrder === 1 || p.freekicksOrder === 1 ? 14 : 0);
    const defConScoreRaw =
      p.pos === 'GKP'
        ? 10
        : clamp((defConPer90 ?? 4) * 7.2, 0, 75) +
          (p.pos === 'DEF' || p.pos === 'MID' ? 15 : 0);

    const archetypeList: Array<{ arch: BreakoutArchetype; val: number }> = [
      { arch: 'counter_speed', val: counterScoreRaw },
      { arch: 'box_poacher', val: poacherScoreRaw },
      { arch: 'aerial_setpiece', val: aerialScoreRaw },
      { arch: 'halfspace_creator', val: creatorScoreRaw },
      { arch: 'defcon_destroyer', val: defConScoreRaw },
    ];
    const archetypeScores = archetypeList.sort((x, y) => y.val - x.val);

    const archetype =
      p.pos === 'GKP'
        ? 'defcon_destroyer'
        : archetypeScores[0].arch;

    const myTeamProf = teamProfiles.get(p.teamId);

    // Evaluate each fixture in GW (usually 1, or 2 in DGW) and sum/max
    const primaryFx = teamFixes[0];
    const oppProf = teamProfiles.get(primaryFx.opponentId);
    const fStr = estimateFixtureStrength(
      dixonFit,
      p.teamId,
      primaryFx.opponentId,
      primaryFx.opponentShort,
      targetGw,
      primaryFx.isHome
    );

    // 1. Athletic Capability (0..100)
    const athleticCapability = clamp(
      Math.max(counterScoreRaw, poacherScoreRaw * 0.85, creatorScoreRaw * 0.85, defConScoreRaw * 0.85) *
        0.72 +
        (distanceKmPer90 !== null ? clamp((distanceKmPer90 - 8.5) * 7, 0, 22) : 11) +
        (topSpeedKmh !== null ? clamp((topSpeedKmh - 29.5) * 4, 0, 18) : 8),
      15,
      98
    );

    // 2. Opponent Vulnerability targeted by player's archetype (0..100)
    let targetedOppVuln = oppProf?.defVulnerabilityOverall ?? 50;
    let tacticalAlignment = 50;
    const matchupReasons: string[] = [];

    if (myTeamProf && oppProf) {
      if (archetype === 'counter_speed') {
        targetedOppVuln = oppProf.defVulnerabilityTransition * 0.65 + oppProf.defVulnerabilityOverall * 0.35;
        tacticalAlignment = (myTeamProf.attackSpeedTransition + oppProf.defVulnerabilityTransition) / 2;
        if (oppProf.defVulnerabilityTransition >= 58) {
          matchupReasons.push(
            `${primaryFx.opponentShort} ينكشف أمام التحولات السريعة (مؤشر هشاشة ${oppProf.defVulnerabilityTransition}/100)`
          );
        }
        if (topSpeedKmh && topSpeedKmh >= 33) {
          matchupReasons.push(`سرعة انفجارية مسجلة ${topSpeedKmh} كم/س مع ${sprintsPer90 ?? '—'} سبرينت/90`);
        }
      } else if (archetype === 'box_poacher') {
        targetedOppVuln = oppProf.defVulnerabilityBox * 0.65 + oppProf.defVulnerabilityOverall * 0.35;
        tacticalAlignment = (myTeamProf.boxControlIndex + oppProf.defVulnerabilityBox) / 2;
        if (oppProf.defVulnerabilityBox >= 58) {
          matchupReasons.push(
            `دفاع ${primaryFx.opponentShort} يستقبل ${oppProf.shotsInBoxConcededPer90} تسديدة/مباراة داخل الصندوق`
          );
        }
        if (boxTouchesPer90 >= 4.5) {
          matchupReasons.push(`حضور كثيف بالصندوق (${boxTouchesPer90} لمسة/90)`);
        }
      } else if (archetype === 'aerial_setpiece') {
        targetedOppVuln =
          oppProf.defVulnerabilitySetPiece * 0.55 + oppProf.defVulnerabilityAerial * 0.45;
        tacticalAlignment =
          (myTeamProf.setPieceThreatIndex + oppProf.defVulnerabilitySetPiece) / 2;
        if (oppProf.defVulnerabilitySetPiece >= 55 || oppProf.defVulnerabilityAerial >= 55) {
          matchupReasons.push(
            `نقطة ضعف واضحة لدى ${primaryFx.opponentShort} في الكرات الثابتة والصراعات الهوائية`
          );
        }
        if (aerialWinPct !== null && aerialWinPct >= 52) {
          matchupReasons.push(`نسبة كسب الصراعات الهوائية ${aerialWinPct}%`);
        }
      } else if (archetype === 'halfspace_creator') {
        targetedOppVuln =
          oppProf.defVulnerabilityBox * 0.45 +
          clamp(oppProf.groundDuelsLostPct * 1.4, 20, 90) * 0.3 +
          oppProf.defVulnerabilityOverall * 0.25;
        tacticalAlignment = (myTeamProf.highPressIntensity + oppProf.defVulnerabilityBox) / 2;
        if (chancesCreatedPer90 >= 1.6) {
          matchupReasons.push(`صناعة عالية (${chancesCreatedPer90} فرصة و ${finalThirdPassesPer90} تمريرة ثلث أخير/90)`);
        }
      } else {
        // defcon_destroyer
        targetedOppVuln =
          p.pos === 'GKP'
            ? clamp(fStr.lambdaOpp * 45, 20, 95)
            : clamp(oppProf.possessionAvg * 0.9 + oppProf.shotsInBoxPer90 * 2.2, 25, 92);
        tacticalAlignment =
          p.pos === 'DEF' || p.pos === 'GKP'
            ? (clamp(fStr.teamCsProb * 170, 15, 92) + targetedOppVuln) / 2
            : (clamp((defConPer90 ?? 6) * 8, 20, 95) + targetedOppVuln) / 2;
        if (defConPer90 !== null && defConPer90 >= 8.5 && p.pos !== 'GKP') {
          matchupReasons.push(`معدل DefCon ${defConPer90}/90 قريب جداً من مكافأة +2 نقاط كل مباراة`);
        }
      }
    }

    // Add team xG / clean sheet context
    if (p.pos === 'GKP' || p.pos === 'DEF') {
      if (fStr.teamCsProb >= 0.36) {
        matchupReasons.push(`احتمال شباك نظيفة مرتفع (${Math.round(fStr.teamCsProb * 100)}%) حسب Dixon-Coles`);
      }
    } else if (fStr.lambdaTeam >= 1.65) {
      matchupReasons.push(`هجوم ${p.club} متوقع له ${fStr.lambdaTeam} هدف (ميزة ${primaryFx.isHome ? 'الأرض' : 'التحول'})`);
    }
    if (finishingQualityXgotDiff !== null && finishingQualityXgotDiff >= 0.08) {
      matchupReasons.push(`جودة تسديد حادة (xGOT − xG = +${finishingQualityXgotDiff.toFixed(2)}/90)`);
    }

    // 3. Finishing & Creation Form (0..100)
    const xgiRate90 = (p.xg + p.xa) / Math.max(1, p.minutes / 90);
    const formRecent = a.recentW > 0 ? a.recentPtsSum / a.recentW : p.form;
    const finishingAndCreationForm = clamp(
      xgiRate90 * 78 +
        chancesCreatedPer90 * 9 +
        clamp((finishingQualityXgotDiff ?? 0) * 35, -8, 16) +
        formRecent * 4.5 +
        (p.pos === 'DEF' || p.pos === 'GKP' ? fStr.teamCsProb * 42 : 0),
      10,
      98
    );

    // 4. Minutes Security (0..100)
    const predMinProb = p.prediction?.minutes.p60Plus ?? clamp((a.recentStarts / 5) * 0.88, 0.15, 0.94);
    const copFactor = p.chanceOfPlaying !== null ? p.chanceOfPlaying / 100 : 1;
    const minutesSecurity = clamp(predMinProb * 100 * copFactor, 5, 98);
    if (minutesSecurity < 42) continue;

    // 5. Poisson / Dixon-Coles Synergy Bonus + Surge Score
    const fixtureFactor = clamp((fStr.lambdaTeam - 1.25) * 20 + (primaryFx.isHome ? 6 : 0), -12, 24);
    const oppVulnScore = clamp(targetedOppVuln + fixtureFactor * 0.5, 12, 98);
    const dgwBonus = teamFixes.length > 1 ? 10 : 0;

    const breakoutScore = round1(
      clamp(
        tacticalAlignment * 0.27 +
          oppVulnScore * 0.24 +
          athleticCapability * 0.21 +
          finishingAndCreationForm * 0.18 +
          minutesSecurity * 0.1 +
          dgwBonus,
        5,
        99
      )
    );

    const expectedXp = p.prediction
      ? p.prediction.calibratedXp
      : round2(Math.max(1.2, (p.epNext || 3.5) * (0.85 + breakoutScore / 320)));
    const baselinePpg = round2(Math.max(1.8, p.pointsPerGame || p.form || 3.0));
    const tacticalFactor = clamp(0.86 + ((breakoutScore - 50) / 100) * 0.58, 0.72, 1.38);
    const projectedBreakoutXp = round2(Math.max(expectedXp, expectedXp * tacticalFactor));
    const surgeMultiplier = round2(clamp(projectedBreakoutXp / baselinePpg, 0.75, 2.6));
    const breakoutGainOverBaseline = round2(projectedBreakoutXp - baselinePpg);

    const pHaul10Plus =
      p.prediction?.monteCarlo.p10Plus !== undefined
        ? round1(clamp(p.prediction.monteCarlo.p10Plus * 100 * (0.85 + tacticalAlignment / 240), 2, 65))
        : round1(clamp(breakoutScore * 0.36, 3, 55));
    const pReturn5Plus =
      p.prediction?.monteCarlo.p5Plus !== undefined
        ? round1(clamp(p.prediction.monteCarlo.p5Plus * 100 * (0.88 + tacticalAlignment / 320), 8, 85))
        : round1(clamp(breakoutScore * 0.62, 10, 82));

    candidates.push({
      playerId: p.id,
      webName: p.webName,
      fullName: p.fullName,
      club: p.club,
      teamId: p.teamId,
      pos: p.pos,
      price: p.price,
      selectedByPercent: p.selectedByPercent,
      gw: targetGw,
      opponentId: primaryFx.opponentId,
      opponentShort: primaryFx.opponentShort,
      isHome: primaryFx.isHome,
      fdr: primaryFx.fdr,
      kickoffTime: primaryFx.kickoffTime,
      breakoutScore,
      surgeMultiplier,
      expectedXp: projectedBreakoutXp,
      pHaul10Plus,
      pReturn5Plus,
      baselinePpg,
      breakoutGainOverBaseline,
      archetype,
      archetypeLabel: ARCHETYPE_LABELS[archetype],
      athleticMetrics: {
        topSpeedKmh,
        sprintsPer90,
        sprintDistPer90,
        distanceKmPer90,
        finishingQualityXgotDiff,
        shotsOnTargetPer90,
        boxTouchesPer90,
        chancesCreatedPer90,
        finalThirdPassesPer90,
        dribblesPer90,
        aerialWinPct,
        defConPer90,
        matchesTracked: a.matchesTracked,
      },
      decomposition: {
        athleticCapability: Math.round(athleticCapability),
        tacticalMatchupFit: Math.round(tacticalAlignment),
        opponentVulnerability: Math.round(oppVulnScore),
        finishingAndCreationForm: Math.round(finishingAndCreationForm),
        minutesSecurity: Math.round(minutesSecurity),
      },
      matchupReasons:
        matchupReasons.length > 0
          ? matchupReasons.slice(0, 3)
          : [`تطابق تكتيكي إيجابي ضد ${primaryFx.opponentShort} مع ثبات الدقائق (${Math.round(minutesSecurity)}%)`],
    });
  }

  candidates.sort((a, b) => b.breakoutScore - a.breakoutScore || b.expectedXp - a.expectedXp);
  const trackedRatioPct =
    totalPmRows > 0 ? round1((speedTrackedRows / totalPmRows) * 100) : 0;

  return { candidates, trackedRatioPct };
}

export function buildBreakoutReport(params: {
  teams: TeamInfo[];
  players: Player[];
  fixtures: FixtureItem[];
  matchesByGw: Map<number, Array<Record<string, string>>>;
  pmsByGw: Map<number, Array<Record<string, string>>>;
  gwPlayerStatsByGw: Map<number, Map<number, Record<string, string>>>;
  teamByCode: Map<number, TeamInfo>;
  targetGw: number;
  latestCompletedGw: number;
}): BreakoutReport {
  const {
    teams,
    players,
    fixtures,
    matchesByGw,
    pmsByGw,
    gwPlayerStatsByGw,
    teamByCode,
    targetGw,
    latestCompletedGw,
  } = params;

  const teamById = new Map(teams.map((t) => [t.id, t]));

  // Fit current Dixon-Coles on all finished matches up to targetGw - 1
  const finishedHistory: HistoricalMatchRecord[] = [];
  let matchesAnalyzedTotal = 0;
  for (const [gw, rows] of matchesByGw.entries()) {
    if (gw >= targetGw) continue;
    for (const m of rows) {
      if (m.finished !== 'True' && m.finished !== 'true') continue;
      const ht = teamByCode.get(toNum(m.home_team));
      const at = teamByCode.get(toNum(m.away_team));
      if (!ht || !at || m.home_score === '' || m.away_score === '') continue;
      matchesAnalyzedTotal++;
      finishedHistory.push({
        gw,
        homeTeamId: ht.id,
        awayTeamId: at.id,
        homeGoals: toNum(m.home_score),
        awayGoals: toNum(m.away_score),
      });
    }
  }

  const dixonFit = fitDixonColesModel(teams, finishedHistory, targetGw);
  const teamProfileMap = buildTeamTacticalProfiles({
    teams,
    teamByCode,
    matchesByGw,
    pmsByGw,
    maxGwExclusive: targetGw,
  });

  const gwFixtures = fixtures.filter((f) => f.event === targetGw);
  const perTeamFixList: Array<{
    teamId: number;
    opponentId: number;
    opponentShort: string;
    isHome: boolean;
    fdr: number;
    kickoffTime: string | null;
  }> = [];

  for (const fx of gwFixtures) {
    perTeamFixList.push({
      teamId: fx.teamH,
      opponentId: fx.teamA,
      opponentShort: fx.teamAShort,
      isHome: true,
      fdr: fx.difficultyH,
      kickoffTime: fx.kickoffTime,
    });
    perTeamFixList.push({
      teamId: fx.teamA,
      opponentId: fx.teamH,
      opponentShort: fx.teamHShort,
      isHome: false,
      fdr: fx.difficultyA,
      kickoffTime: fx.kickoffTime,
    });
  }

  const { candidates, trackedRatioPct } = scorePlayersForTargetGw({
    players,
    fixturesForGw: perTeamFixList,
    targetGw,
    teamProfiles: teamProfileMap,
    dixonFit,
    pmsByGw,
    gwPlayerStatsByGw,
    maxGwExclusive: targetGw,
  });

  // Build FixtureTacticalMatchup objects for each match in targetGw
  const fixtureMatchups: FixtureTacticalMatchup[] = gwFixtures.map((fx) => {
    const hTeam = teamById.get(fx.teamH);
    const aTeam = teamById.get(fx.teamA);
    const hProf = teamProfileMap.get(fx.teamH);
    const aProf = teamProfileMap.get(fx.teamA);
    const fStrH = estimateFixtureStrength(dixonFit, fx.teamH, fx.teamA, fx.teamAShort, targetGw, true);
    const fStrA = estimateFixtureStrength(dixonFit, fx.teamA, fx.teamH, fx.teamHShort, targetGw, false);

    const buildExploitChannels = (
      atkProf: TeamTacticalProfile | undefined,
      defProf: TeamTacticalProfile | undefined,
      oppShort: string
    ) => {
      if (!atkProf || !defProf) return [];
      const channels = [
        {
          channel: 'العمق والتحولات السريعة',
          score: Math.round((atkProf.attackSpeedTransition + defProf.defVulnerabilityTransition) / 2),
          reason: `سرعة انتقال ${atkProf.shortName} (${atkProf.attackSpeedTransition}) × انكشاف خط ${oppShort} (${defProf.defVulnerabilityTransition})`,
        },
        {
          channel: 'اختراق الصندوق والمحاولات القريبة',
          score: Math.round((atkProf.boxControlIndex + defProf.defVulnerabilityBox) / 2),
          reason: `سيطرة صندوق ${atkProf.shortName} (${atkProf.boxControlIndex}) × تسديدات مستقبلة (${defProf.shotsInBoxConcededPer90}/90)`,
        },
        {
          channel: 'الكرات الثابتة والعرضيات الهوائية',
          score: Math.round(
            ((atkProf.setPieceThreatIndex + atkProf.aerialDominanceIndex) / 2 +
              (defProf.defVulnerabilitySetPiece + defProf.defVulnerabilityAerial) / 2) /
              2
          ),
          reason: `خطورة ثابتة ${round2(atkProf.setPlayXgPer90)} xG × خسائر ${oppShort} الهوائية (${defProf.aerialDuelsLostPct}%)`,
        },
      ].sort((a, b) => b.score - a.score);
      return channels;
    };

    const homeExploitChannels = buildExploitChannels(hProf, aProf, fx.teamAShort);
    const awayExploitChannels = buildExploitChannels(aProf, hProf, fx.teamHShort);

    const topHomeBreakouts = candidates
      .filter((c) => c.teamId === fx.teamH)
      .slice(0, 3);
    const topAwayBreakouts = candidates
      .filter((c) => c.teamId === fx.teamA)
      .slice(0, 3);

    const tacticalEdgeHome = homeExploitChannels.length
      ? Math.round(homeExploitChannels[0].score * 0.65 + fStrH.lambdaTeam * 14)
      : 50;
    const tacticalEdgeAway = awayExploitChannels.length
      ? Math.round(awayExploitChannels[0].score * 0.65 + fStrA.lambdaTeam * 14)
      : 50;

    const dominantSide = tacticalEdgeHome >= tacticalEdgeAway ? fx.teamHShort : fx.teamAShort;
    const topChannel =
      tacticalEdgeHome >= tacticalEdgeAway
        ? homeExploitChannels[0]?.channel || 'العمق'
        : awayExploitChannels[0]?.channel || 'العمق';
    const matchNarrative = `أفضلية تكتيكية لصالح ${dominantSide} عبر قناة «${topChannel}» (توقع أهداف ${fStrH.lambdaTeam} مقابل ${fStrA.lambdaTeam} · احتمال +2.5 أهداف ${Math.round(
      fStrH.over25Prob * 100
    )}%).`;

    return {
      fixtureId: fx.id,
      gw: targetGw,
      kickoffTime: fx.kickoffTime,
      homeTeamId: fx.teamH,
      awayTeamId: fx.teamA,
      homeShort: fx.teamHShort,
      awayShort: fx.teamAShort,
      homeName: hTeam?.name || fx.teamHShort,
      awayName: aTeam?.name || fx.teamAShort,
      fdrHome: fx.difficultyH,
      fdrAway: fx.difficultyA,
      homeLambda: fStrH.lambdaTeam,
      awayLambda: fStrA.lambdaTeam,
      homeCsProb: fStrH.teamCsProb,
      awayCsProb: fStrA.teamCsProb,
      over25Prob: fStrH.over25Prob,
      tacticalEdgeHome,
      tacticalEdgeAway,
      homeExploitChannels,
      awayExploitChannels,
      topHomeBreakouts,
      topAwayBreakouts,
      matchNarrative,
    };
  });

  // Sort fixture matchups by total tactical excitement (highest lambda + top breakout score)
  fixtureMatchups.sort((a, b) => {
    const aPeak = Math.max(
      a.topHomeBreakouts[0]?.breakoutScore || 0,
      a.topAwayBreakouts[0]?.breakoutScore || 0
    );
    const bPeak = Math.max(
      b.topHomeBreakouts[0]?.breakoutScore || 0,
      b.topAwayBreakouts[0]?.breakoutScore || 0
    );
    return bPeak - aPeak;
  });

  // Walk-Forward Leak-Free Empirical Validation across past completed GWs (GW3..latestCompletedGw)
  const evaluatedGws: number[] = [];
  let totalPlayerGws = 0;
  let top20PtsSum = 0;
  let top20Count = 0;
  let top20Hauls = 0;
  let top10Hits5Plus = 0;
  let top10Count = 0;
  let starterPtsSum = 0;
  let starterCount = 0;
  let starterHauls = 0;
  const recentRealizedHits: BreakoutReport['empiricalValidation']['recentRealizedHits'] = [];

  const startEvalGw = Math.max(3, latestCompletedGw - 6);
  for (let evalGw = startEvalGw; evalGw <= latestCompletedGw; evalGw++) {
    const evalMatches = matchesByGw.get(evalGw) || [];
    const actualStats = gwPlayerStatsByGw.get(evalGw);
    if (evalMatches.length === 0 || !actualStats || actualStats.size === 0) continue;

    const priorFinished: HistoricalMatchRecord[] = [];
    for (const [gw, rows] of matchesByGw.entries()) {
      if (gw >= evalGw) continue;
      for (const m of rows) {
        if (m.finished !== 'True' && m.finished !== 'true') continue;
        const ht = teamByCode.get(toNum(m.home_team));
        const at = teamByCode.get(toNum(m.away_team));
        if (!ht || !at || m.home_score === '' || m.away_score === '') continue;
        priorFinished.push({
          gw,
          homeTeamId: ht.id,
          awayTeamId: at.id,
          homeGoals: toNum(m.home_score),
          awayGoals: toNum(m.away_score),
        });
      }
    }

    const evalFit = fitDixonColesModel(teams, priorFinished, evalGw);
    const evalTeamProfiles = buildTeamTacticalProfiles({
      teams,
      teamByCode,
      matchesByGw,
      pmsByGw,
      maxGwExclusive: evalGw,
    });

    const evalFixList: Array<{
      teamId: number;
      opponentId: number;
      opponentShort: string;
      isHome: boolean;
      fdr: number;
      kickoffTime: string | null;
    }> = [];
    for (const m of evalMatches) {
      const ht = teamByCode.get(toNum(m.home_team));
      const at = teamByCode.get(toNum(m.away_team));
      if (!ht || !at) continue;
      evalFixList.push({
        teamId: ht.id,
        opponentId: at.id,
        opponentShort: at.shortName,
        isHome: true,
        fdr: 3,
        kickoffTime: m.kickoff_time || null,
      });
      evalFixList.push({
        teamId: at.id,
        opponentId: ht.id,
        opponentShort: ht.shortName,
        isHome: false,
        fdr: 3,
        kickoffTime: m.kickoff_time || null,
      });
    }

    const { candidates: evalCands } = scorePlayersForTargetGw({
      players,
      fixturesForGw: evalFixList,
      targetGw: evalGw,
      teamProfiles: evalTeamProfiles,
      dixonFit: evalFit,
      pmsByGw,
      gwPlayerStatsByGw,
      maxGwExclusive: evalGw,
    });

    if (evalCands.length < 20) continue;
    evaluatedGws.push(evalGw);

    const candSet = new Set(evalCands.map((c) => c.playerId));
    for (const c of evalCands) {
      const act = actualStats.get(c.playerId);
      if (!act) continue;
      const mins = toNum(act.minutes);
      if (mins <= 0) continue;
      const pts = toNum(act.total_points);
      totalPlayerGws++;
      starterPtsSum += pts;
      starterCount++;
      if (pts >= 10) starterHauls++;
    }

    // Add remaining starters >= 45m from actualStats who weren't in evalCands
    for (const [pid, act] of actualStats.entries()) {
      if (candSet.has(pid)) continue;
      const mins = toNum(act.minutes);
      if (mins < 45) continue;
      const pts = toNum(act.total_points);
      totalPlayerGws++;
      starterPtsSum += pts;
      starterCount++;
      if (pts >= 10) starterHauls++;
    }

    const top20 = evalCands.slice(0, 20);
    top20.forEach((pick, idx) => {
      const act = actualStats.get(pick.playerId);
      if (!act) return;
      const mins = toNum(act.minutes);
      if (mins <= 0) return;
      const pts = toNum(act.total_points);
      top20PtsSum += pts;
      top20Count++;
      if (pts >= 10) top20Hauls++;
      if (idx < 10) {
        top10Count++;
        if (pts >= 5) top10Hits5Plus++;
      }
      if (pts >= 9 && evalGw >= Math.max(3, latestCompletedGw - 2)) {
        recentRealizedHits.push({
          gw: evalGw,
          webName: pick.webName,
          club: pick.club,
          pos: pick.pos,
          opponentShort: pick.opponentShort,
          breakoutScore: pick.breakoutScore,
          actualPts: pts,
          actualMin: mins,
          archetypeLabel: pick.archetypeLabel,
        });
      }
    });
  }

  const top20BreakoutAvgPts = top20Count > 0 ? round2(top20PtsSum / top20Count) : 0;
  const leagueStarterAvgPts = starterCount > 0 ? round2(starterPtsSum / starterCount) : 0;
  const top20Haul10RatePct = top20Count > 0 ? round1((top20Hauls / top20Count) * 100) : 0;
  const baselineHaul10RatePct =
    starterCount > 0 ? round1((starterHauls / starterCount) * 100) : 0;
  const top10HitRate5PlusPct =
    top10Count > 0 ? round1((top10Hits5Plus / top10Count) * 100) : 0;
  const upliftMultiplier =
    leagueStarterAvgPts > 0 ? round2(top20BreakoutAvgPts / leagueStarterAvgPts) : 1.0;

  recentRealizedHits.sort((a, b) => b.actualPts - a.actualPts || b.gw - a.gw);

  return {
    generatedAt: new Date().toISOString(),
    targetGw,
    matchesAnalyzedTotal,
    optaTrackingCoveragePct: trackedRatioPct,
    teamProfiles: Array.from(teamProfileMap.values()).sort(
      (a, b) => b.boxControlIndex - b.defVulnerabilityOverall - (a.boxControlIndex - a.defVulnerabilityOverall)
    ),
    fixtureMatchups,
    topBreakouts: candidates.slice(0, 60),
    empiricalValidation: {
      evaluatedGws,
      totalPlayerGws,
      top20BreakoutAvgPts,
      leagueStarterAvgPts,
      top20Haul10RatePct,
      baselineHaul10RatePct,
      top10HitRate5PlusPct,
      upliftMultiplier,
      recentRealizedHits: recentRealizedHits.slice(0, 8),
    },
  };
}
