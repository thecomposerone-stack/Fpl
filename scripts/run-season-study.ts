// Reproducible 6-Season Walk-Forward Decision Study (vaastav/Fantasy-Premier-League 2020-21 .. 2025-26)
// Run with ONE command: npx tsx scripts/run-season-study.ts
// Fixed seed ensures 100% reproducible bootstrap CIs and Monte Carlo simulations.
import fs from 'fs';
import path from 'path';
import {
  assertStrictPreDeadline,
  bootstrapMeanCI,
  buildInitialLegalSquad,
  buildPreGwTeamProfiles,
  clamp,
  computeCaptainExpectedRankGain,
  computeTacticalLayerMultiplier,
  pickOptimalLegalXI,
  planChipsFromFixturesOnly,
  predictMinutesNaive,
  predictMinutesV2,
  round2,
  round3,
  runSeasonMonteCarlo,
  scoreSquadGameweek,
  selectBestSingleTransfer,
  type BootstrapCI,
  type HistoricalFixtureRow,
  type HistoricalGwRow,
  type HistoricalTeamRow,
  type PhaseVerdict,
  type PlayerProjection,
  type PosCode,
  type SeasonSquadState,
} from '../server/seasonDecisionEngine.ts';

const SEASONS = ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26'] as const;
const DATA_DIR = path.resolve(process.cwd(), 'data', 'historical');
const OUT_FILE = path.resolve(process.cwd(), 'data', 'season_decision_report.json');
const SEED = 20261215;

function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') cell += ch;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  const out: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r++) {
    const vals = rows[r];
    if (vals.length === 0) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = (vals[c] ?? '').trim();
    }
    out.push(obj);
  }
  return out;
}

function nVal(v: string | undefined, fb = 0): number {
  if (!v) return fb;
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
}

function normPos(raw: string): PosCode | null {
  const s = (raw || '').toUpperCase();
  if (s === 'GK' || s === 'GKP') return 'GKP';
  if (s === 'DEF') return 'DEF';
  if (s === 'MID') return 'MID';
  if (s === 'FWD') return 'FWD';
  return null; // exclude manager (AM) rows from 2024-25
}

interface SeasonData {
  season: string;
  teams: HistoricalTeamRow[];
  teamNameToId: Map<string, number>;
  fixtures: HistoricalFixtureRow[];
  rowsByGw: Map<number, HistoricalGwRow[]>;
  maxGw: number;
  hasXg: boolean;
  hasDefCon: boolean;
  ftCap: number; // 2 pre-2024-25, 5 from 2024-25+
}

function loadSeason(season: string): SeasonData {
  const dir = path.join(DATA_DIR, season);
  const teamsCsv = parseCsv(fs.readFileSync(path.join(dir, 'teams.csv'), 'utf8'));
  const fixCsv = parseCsv(fs.readFileSync(path.join(dir, 'fixtures.csv'), 'utf8'));
  const gwCsv = parseCsv(fs.readFileSync(path.join(dir, 'merged_gw.csv'), 'utf8'));

  const teams: HistoricalTeamRow[] = teamsCsv.map((t) => ({
    id: Math.round(nVal(t.id)),
    name: t.name || '',
    shortName: t.short_name || '',
    strength: nVal(t.strength, 3),
    strengthAttackHome: nVal(t.strength_attack_home, 1150),
    strengthAttackAway: nVal(t.strength_attack_away, 1150),
    strengthDefenceHome: nVal(t.strength_defence_home, 1150),
    strengthDefenceAway: nVal(t.strength_defence_away, 1150),
  }));
  const teamNameToId = new Map<string, number>();
  for (const t of teams) {
    teamNameToId.set(t.name.toLowerCase(), t.id);
    teamNameToId.set(t.shortName.toLowerCase(), t.id);
  }

  const fixtures: HistoricalFixtureRow[] = fixCsv.map((f) => ({
    season,
    id: Math.round(nVal(f.id)),
    gw: f.event ? Math.round(nVal(f.event)) : null,
    teamH: Math.round(nVal(f.team_h)),
    teamA: Math.round(nVal(f.team_a)),
    teamHScore: f.team_h_score !== '' && f.team_h_score !== undefined ? nVal(f.team_h_score) : null,
    teamAScore: f.team_a_score !== '' && f.team_a_score !== undefined ? nVal(f.team_a_score) : null,
    difficultyH: Math.round(nVal(f.team_h_difficulty, 3)),
    difficultyA: Math.round(nVal(f.team_a_difficulty, 3)),
    finished: f.finished === 'True' || f.finished === 'true',
    kickoffTime: f.kickoff_time || null,
  }));

  const rowsByGw = new Map<number, HistoricalGwRow[]>();
  const selSumByGw = new Map<number, number>();
  let hasXg = false;
  let hasDefCon = false;
  let maxGw = 0;

  for (const r of gwCsv) {
    const pos = normPos(r.position);
    if (!pos) continue;
    const gw = Math.round(nVal(r.GW || r.round));
    if (gw < 1 || gw > 38) continue;
    if (gw > maxGw) maxGw = gw;
    const element = Math.round(nVal(r.element));
    if (element <= 0) continue;
    const teamId = teamNameToId.get((r.team || '').toLowerCase()) ?? 0;
    const sel = Math.max(0, nVal(r.selected));
    selSumByGw.set(gw, (selSumByGw.get(gw) || 0) + sel);
    const hasXgCol = r.expected_goals !== undefined && r.expected_goals !== '';
    if (hasXgCol) hasXg = true;
    const hasDcCol = r.defensive_contribution !== undefined && r.defensive_contribution !== '';
    if (hasDcCol) hasDefCon = true;

    const row: HistoricalGwRow = {
      season,
      gw,
      element,
      name: r.name || `#${element}`,
      team: r.team || '',
      teamId,
      pos,
      value: round2(nVal(r.value, 50) / 10),
      selected: sel,
      ownershipPct: 0,
      opponentTeamId: Math.round(nVal(r.opponent_team)),
      wasHome: r.was_home === 'True' || r.was_home === 'true',
      kickoffTime: r.kickoff_time || null,
      minutes: Math.max(0, Math.round(nVal(r.minutes))),
      starts: r.starts !== undefined && r.starts !== '' ? Math.round(nVal(r.starts)) : null,
      totalPoints: Math.round(nVal(r.total_points)),
      goalsScored: Math.round(nVal(r.goals_scored)),
      assists: Math.round(nVal(r.assists)),
      cleanSheets: Math.round(nVal(r.clean_sheets)),
      goalsConceded: Math.round(nVal(r.goals_conceded)),
      saves: Math.round(nVal(r.saves)),
      bonus: Math.round(nVal(r.bonus)),
      bps: Math.round(nVal(r.bps)),
      yellowCards: Math.round(nVal(r.yellow_cards)),
      redCards: Math.round(nVal(r.red_cards)),
      xg: hasXgCol ? nVal(r.expected_goals) : null,
      xa: hasXgCol ? nVal(r.expected_assists) : null,
      xgi: hasXgCol ? nVal(r.expected_goal_involvements) : null,
      xgc: hasXgCol ? nVal(r.expected_goals_conceded) : null,
      ictIndex: nVal(r.ict_index),
      influence: nVal(r.influence),
      creativity: nVal(r.creativity),
      threat: nVal(r.threat),
      defCon: hasDcCol ? nVal(r.defensive_contribution) : null,
      officialXp: nVal(r.xP),
      teamHScore: r.team_h_score !== '' && r.team_h_score !== undefined ? nVal(r.team_h_score) : null,
      teamAScore: r.team_a_score !== '' && r.team_a_score !== undefined ? nVal(r.team_a_score) : null,
    };
    const arr = rowsByGw.get(gw) || [];
    arr.push(row);
    rowsByGw.set(gw, arr);
  }

  // Normalize ownership % per GW (total managers ≈ sum(selected) / 15)
  for (const [gw, arr] of rowsByGw.entries()) {
    const estManagers = Math.max(1, (selSumByGw.get(gw) || 0) / 15);
    for (const r of arr) {
      r.ownershipPct = round2(clamp((r.selected / estManagers) * 100, 0, 100));
    }
  }

  return {
    season,
    teams,
    teamNameToId,
    fixtures,
    rowsByGw,
    maxGw,
    hasXg,
    hasDefCon,
    ftCap: season >= '2024-25' ? 5 : 2,
  };
}

interface PolicySummary {
  key: string;
  label: string;
  totalSeasonPts: number;
  avgGwPts: number;
  gwStdDev: number;
  maxDrawdown: number;
  totalHitsCost: number;
  totalTransfers: number;
  avgCaptainBonusPts: number;
  regretVsHindsightXi: number;
}

interface SeasonSimResult {
  season: string;
  evaluatedGws: number;
  policies: Record<string, PolicySummary>;
  gwPtsByPolicy: Record<string, number[]>;
  // Phase 1 minutes MAE
  minutesMaeV2: { b0_30: number; b30_60: number; b60p: number; overall: number };
  minutesMaeNaive: { b0_30: number; b30_60: number; b60p: number; overall: number };
  // Phase 3 prediction MAE/Spearman
  predMaeBase: number;
  predMaeTactical: number;
  predMaeOfficialXp: number;
  // Phase 4 captain single-pick avg bonus pts
  captainBonusAvg: {
    erg: number;
    highestOwnership: number;
    highestOfficialXp: number;
    highestForm: number;
  };
  // Phase 5 chip schedules
  chipSimple: { totalChipGainPts: number; tcGain: number; bbGain: number; fhGain: number; plan: ReturnType<typeof planChipsFromFixturesOnly> };
  chipOpt: { totalChipGainPts: number; tcGain: number; bbGain: number; fhGain: number; plan: ReturnType<typeof planChipsFromFixturesOnly> };
}

function spearman(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 3) return 0;
  const rank = (arr: number[]) => {
    const idx = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const out = new Array<number>(n);
    for (let i = 0; i < n; ) {
      let j = i;
      while (j + 1 < n && idx[j + 1].v === idx[i].v) j++;
      const r = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) out[idx[k].i] = r;
      i = j + 1;
    }
    return out;
  };
  const rx = rank(xs);
  const ry = rank(ys);
  const mx = rx.reduce((s, v) => s + v, 0) / n;
  const my = ry.reduce((s, v) => s + v, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    num += (rx[i] - mx) * (ry[i] - my);
    dx += (rx[i] - mx) ** 2;
    dy += (ry[i] - my) ** 2;
  }
  return dx > 0 && dy > 0 ? round3(num / Math.sqrt(dx * dy)) : 0;
}

function simulateSeason(sd: SeasonData): SeasonSimResult {
  const fixturesByGwTeam = new Map<string, HistoricalFixtureRow[]>();
  for (const f of sd.fixtures) {
    if (!f.gw) continue;
    const kh = `${f.gw}:${f.teamH}`;
    const ka = `${f.gw}:${f.teamA}`;
    fixturesByGwTeam.set(kh, [...(fixturesByGwTeam.get(kh) || []), f]);
    fixturesByGwTeam.set(ka, [...(fixturesByGwTeam.get(ka) || []), f]);
  }

  // Accumulate strictly pre-GW history per player
  const playerHist = new Map<number, HistoricalGwRow[]>();
  const priorTeamRows: HistoricalGwRow[] = [];

  // Phase 1 buckets
  const minErrV2 = { b0_30: [] as number[], b30_60: [] as number[], b60p: [] as number[], all: [] as number[] };
  const minErrNaive = { b0_30: [] as number[], b30_60: [] as number[], b60p: [] as number[], all: [] as number[] };

  // Phase 3 point error
  const ptErrBase: number[] = [];
  const ptErrTact: number[] = [];
  const ptErrOff: number[] = [];

  // Phase 4 captain bonus picks (isolated per GW on identical player pool)
  const capErg: number[] = [];
  const capOwn: number[] = [];
  const capOff: number[] = [];
  const capForm: number[] = [];

  // Track policies GW-by-GW
  const policyDefs: Array<{
    key: string;
    label: string;
    rankFn: (p: PlayerProjection) => number;
    capFn: (p: PlayerProjection) => number;
    horizon: 'h1' | 'h2' | 'h3' | 'h5';
    allowHits: boolean;
    minGain: number;
    rollFtThreshold: number;
  }> = [
    { key: 'official_xp', label: 'Official FPL xP (h=1)', rankFn: (p) => p.officialXp, capFn: (p) => p.officialXp, horizon: 'h1', allowHits: false, minGain: 0.6, rollFtThreshold: 0.9 },
    { key: 'highest_ownership', label: 'Highest Ownership (Template)', rankFn: (p) => p.ownershipPct, capFn: (p) => p.ownershipPct, horizon: 'h1', allowHits: false, minGain: 2.0, rollFtThreshold: 3.0 },
    { key: 'highest_form', label: 'Highest Form (Last 3 GW)', rankFn: (p) => p.formScore, capFn: (p) => p.formScore, horizon: 'h1', allowHits: false, minGain: 0.8, rollFtThreshold: 1.1 },
    { key: 'base_h1', label: 'FPL EDGE Base (No Tactical, h=1)', rankFn: (p) => p.baseXp, capFn: (p) => p.baseXp, horizon: 'h1', allowHits: false, minGain: 0.5, rollFtThreshold: 0.8 },
    { key: 'tactical_h1', label: 'FPL EDGE + Tactical (h=1)', rankFn: (p) => p.tacticalXp, capFn: (p) => p.tacticalXp, horizon: 'h1', allowHits: false, minGain: 0.5, rollFtThreshold: 0.8 },
    { key: 'tactical_h2', label: 'FPL EDGE + Tactical (h=2)', rankFn: (p) => p.tacticalXp, capFn: (p) => p.tacticalXp, horizon: 'h2', allowHits: true, minGain: 1.6, rollFtThreshold: 2.2 },
    { key: 'tactical_h3', label: 'FPL EDGE + Tactical (h=3)', rankFn: (p) => p.tacticalXp, capFn: (p) => p.tacticalXp, horizon: 'h3', allowHits: true, minGain: 2.2, rollFtThreshold: 3.0 },
    { key: 'tactical_h5', label: 'FPL EDGE + Tactical (h=5)', rankFn: (p) => p.tacticalXp, capFn: (p) => p.tacticalXp, horizon: 'h5', allowHits: true, minGain: 3.4, rollFtThreshold: 4.5 },
    { key: 'tactical_h3_erg', label: 'Full Engine (Tactical + h=3 + ERG Cap)', rankFn: (p) => p.tacticalXp, capFn: (p) => p.expectedRankGainCap, horizon: 'h3', allowHits: true, minGain: 2.2, rollFtThreshold: 3.0 },
  ];

  const squads = new Map<string, SeasonSquadState>();
  const stats = new Map<string, { gwPts: number[]; hits: number; transfers: number; capBonus: number[]; hindsightPts: number[] }>();
  for (const pd of policyDefs) {
    stats.set(pd.key, { gwPts: [], hits: 0, transfers: 0, capBonus: [], hindsightPts: [] });
  }

  // Phase 5 chip schedules (strictly from fixture counts — NO match results!)
  const chipSimplePlan = planChipsFromFixturesOnly(sd.fixtures, 'simple_reference');
  const chipOptPlan = planChipsFromFixturesOnly(sd.fixtures, 'optimized_fixture');
  const chipGainSimple = { tc: 0, bb: 0, fh: 0 };
  const chipGainOpt = { tc: 0, bb: 0, fh: 0 };

  let leakageChecks = 0;

  for (let gw = 1; gw <= sd.maxGw; gw++) {
    const rawGwRows = sd.rowsByGw.get(gw) || [];
    if (rawGwRows.length === 0) continue;

    // Aggregate DGW actuals per player for this GW (so a DGW player is scored ONCE with combined pts/min)
    const actualPtsById = new Map<number, number>();
    const actualMinById = new Map<number, number>();
    const posById = new Map<number, PosCode>();
    const uniqueGwMeta = new Map<number, HistoricalGwRow>();
    for (const r of rawGwRows) {
      actualPtsById.set(r.element, (actualPtsById.get(r.element) ?? 0) + r.totalPoints);
      actualMinById.set(r.element, (actualMinById.get(r.element) ?? 0) + r.minutes);
      posById.set(r.element, r.pos);
      if (!uniqueGwMeta.has(r.element)) uniqueGwMeta.set(r.element, r);
    }

    // Starting at GW 2, make STRICTLY pre-GW predictions & decisions
    if (gw >= 2) {
      const teamProfiles = buildPreGwTeamProfiles(priorTeamRows, gw);
      leakageChecks++;

      const projections = new Map<number, PlayerProjection>();
      const projList: PlayerProjection[] = [];

      // First pass: build raw player projections strictly from gw < targetGw history + known fixtures
      for (const [el, meta] of uniqueGwMeta.entries()) {
        const hist = playerHist.get(el) || [];
        if (hist.length > 0) {
          assertStrictPreDeadline(hist[hist.length - 1].gw, gw, `season_${sd.season}_gw${gw}`);
        }
        const preRow = hist.length > 0 ? hist[hist.length - 1] : null;
        const price = preRow ? preRow.value : meta.value;
        const ownershipPct = preRow ? preRow.ownershipPct : meta.ownershipPct;

        const gwFix = fixturesByGwTeam.get(`${gw}:${meta.teamId}`) || [];
        const matchesInGw = gwFix.length;

        // Phase 1: Minutes prediction
        const minV2 = predictMinutesV2({ history: hist, pos: meta.pos, matchesInGw });
        const minNaive = predictMinutesNaive(hist, matchesInGw);

        // Record Phase 1 MAE ONLY for players with >= 1 prior appearance and playing fixture
        if (hist.length >= 1 && matchesInGw > 0) {
          const actMin = actualMinById.get(el) ?? 0;
          const eV2 = Math.abs(minV2.expectedMinutes - actMin);
          const eNv = Math.abs(minNaive - actMin);
          minErrV2.all.push(eV2);
          minErrNaive.all.push(eNv);
          if (minV2.expectedMinutes < 30) {
            minErrV2.b0_30.push(eV2);
            minErrNaive.b0_30.push(eNv);
          } else if (minV2.expectedMinutes < 60) {
            minErrV2.b30_60.push(eV2);
            minErrNaive.b30_60.push(eNv);
          } else {
            minErrV2.b60p.push(eV2);
            minErrNaive.b60p.push(eNv);
          }
        }

        // Base per-90 rate (strictly < gw, shrunk toward positional prior)
        const totMin = hist.reduce((s, r) => s + r.minutes, 0);
        const totPts = hist.reduce((s, r) => s + r.totalPoints, 0);
        const recent3 = hist.slice(-3);
        const formScore =
          recent3.length > 0 ? round2(recent3.reduce((s, r) => s + r.totalPoints, 0) / recent3.length) : 0;
        const posPriorP90 = meta.pos === 'GKP' ? 3.5 : meta.pos === 'DEF' ? 3.5 : meta.pos === 'MID' ? 3.9 : 4.2;
        const shrunkP90 = (totPts + 3.2 * posPriorP90) / (totMin / 90 + 3.2);

        // If xG/xA available (2022-23+), stabilize with underlying expected returns
        let underlyingP90 = shrunkP90;
        if (sd.hasXg && totMin >= 90) {
          const totXg = hist.reduce((s, r) => s + (r.xg ?? 0), 0);
          const totXa = hist.reduce((s, r) => s + (r.xa ?? 0), 0);
          const gVal = meta.pos === 'FWD' ? 4 : meta.pos === 'MID' ? 5 : 6;
          const xPts90 = ((totXg * gVal + totXa * 3 + 2.0 * (totMin / 90)) / Math.max(1, totMin / 90));
          underlyingP90 = shrunkP90 * 0.65 + clamp(xPts90, 0.8, 12.0) * 0.35;
        }

        const baseSingle = matchesInGw === 0 ? 0 : (minV2.expectedMinutes / 90) * underlyingP90;

        // Phase 3: Tactical Matchup Layer over base
        let tactSum = 0;
        if (matchesInGw > 0) {
          const myProf = teamProfiles.get(meta.teamId);
          for (const fx of gwFix) {
            const isHome = fx.teamH === meta.teamId;
            const oppId = isHome ? fx.teamA : fx.teamH;
            const oppProf = teamProfiles.get(oppId);
            const mult = computeTacticalLayerMultiplier({ pos: meta.pos, isHome, myTeam: myProf, oppTeam: oppProf });
            const fixMult = meta.pos === 'GKP' || meta.pos === 'DEF' ? mult.atkMult * 0.45 + mult.csMult * 0.55 : mult.atkMult;
            tactSum += (baseSingle / matchesInGw) * fixMult;
          }
        }
        const tacticalXp = round3(clamp(tactSum, 0, 22));
        const baseXp = round3(clamp(baseSingle, 0, 22));

        // Multi-horizon projections using ONLY future fixture counts & pre-GW team strengths (no future outcomes!)
        const calcHorizon = (span: number) => {
          let sum = 0;
          const myProf = teamProfiles.get(meta.teamId);
          for (let h = 0; h < span; h++) {
            const fGw = gw + h;
            if (fGw > sd.maxGw) break;
            const fList = fixturesByGwTeam.get(`${fGw}:${meta.teamId}`) || [];
            if (fList.length === 0) continue;
            const decay = Math.pow(0.94, h);
            for (const fx of fList) {
              const isHome = fx.teamH === meta.teamId;
              const oppId = isHome ? fx.teamA : fx.teamH;
              const oppProf = teamProfiles.get(oppId);
              const mult = computeTacticalLayerMultiplier({ pos: meta.pos, isHome, myTeam: myProf, oppTeam: oppProf });
              const fixMult = meta.pos === 'GKP' || meta.pos === 'DEF' ? mult.atkMult * 0.45 + mult.csMult * 0.55 : mult.atkMult;
              const oneMatch = (minV2.expectedMinutes / Math.max(1, matchesInGw) / 90) * underlyingP90 * fixMult;
              sum += oneMatch * decay;
            }
          }
          return round3(sum);
        };

        const stdDev = round2(Math.max(1.2, tacticalXp * 0.58 + (minV2.pStart < 0.7 ? 1.1 : 0.4)));
        const p5Plus = round3(clamp(1 / (1 + Math.exp(-(tacticalXp - 4.5) / (stdDev * 0.6))), 0.02, 0.95));
        const p10Plus = round3(clamp(1 / (1 + Math.exp(-(tacticalXp - 9.5) / (stdDev * 0.65))), 0.01, 0.75));
        const q10 = round2(Math.max(0, tacticalXp - 1.28 * stdDev));
        const q90 = round2(tacticalXp + 1.28 * stdDev);
        const ceiling = round2(tacticalXp + 1.64 * stdDev);

        const preOfficialXp = preRow ? preRow.officialXp : 0;
        const proj: PlayerProjection = {
          element: el,
          name: meta.name,
          pos: meta.pos,
          teamId: meta.teamId,
          price,
          ownershipPct,
          matchesInGw,
          minutesPred: minV2,
          naiveMinutesPred: minNaive,
          baseXp,
          tacticalXp,
          officialXp: preOfficialXp,
          formScore,
          stdDev,
          p5Plus,
          p10Plus,
          q10,
          q90,
          ceiling,
          expectedRankGainCap: 0,
          horizonXp: {
            h1: tacticalXp,
            h2: calcHorizon(2),
            h3: calcHorizon(3),
            h5: calcHorizon(5),
          },
        };
        projections.set(el, proj);
        projList.push(proj);

        if (hist.length >= 1 && matchesInGw > 0) {
          const actP = actualPtsById.get(el) ?? 0;
          ptErrBase.push(Math.abs(baseXp - actP));
          ptErrTact.push(Math.abs(tacticalXp - actP));
          ptErrOff.push(Math.abs(preOfficialXp - actP));
        }
      }

      // Second pass: Phase 4 Captain ERG using fieldTopXp
      const fieldTopXp = projList.reduce((m, p) => Math.max(m, p.tacticalXp), 0);
      for (const p of projList) {
        p.expectedRankGainCap = computeCaptainExpectedRankGain({
          xp: p.tacticalXp,
          stdDev: p.stdDev,
          p5Plus: p.p5Plus,
          p10Plus: p.p10Plus,
          q90: p.q90,
          ownershipPct: p.ownershipPct,
          fieldTopXp,
        });
      }

      // Phase 4 isolated captain benchmark on playing pool
      const eligibleCap = projList.filter((p) => p.matchesInGw > 0 && p.price >= 5.0);
      if (eligibleCap.length > 0) {
        const bestErg = eligibleCap.reduce((a, b) => (b.expectedRankGainCap > a.expectedRankGainCap ? b : a));
        const bestOwn = eligibleCap.reduce((a, b) => (b.ownershipPct > a.ownershipPct ? b : a));
        const bestOff = eligibleCap.reduce((a, b) => (b.officialXp > a.officialXp ? b : a));
        const bestForm = eligibleCap.reduce((a, b) => (b.formScore > a.formScore ? b : a));
        capErg.push(actualPtsById.get(bestErg.element) ?? 0);
        capOwn.push(actualPtsById.get(bestOwn.element) ?? 0);
        capOff.push(actualPtsById.get(bestOff.element) ?? 0);
        capForm.push(actualPtsById.get(bestForm.element) ?? 0);
      }

      // Hindsight optimal XI score (for regret calculation only — NEVER used in decisions!)
      const hindsightTop = [...projList]
        .sort((a, b) => (actualPtsById.get(b.element) ?? 0) - (actualPtsById.get(a.element) ?? 0))
        .slice(0, 15);
      let hindsightXiPts = 0;
      if (hindsightTop.length >= 11) {
        const top11 = hindsightTop.slice(0, 11).map((p) => actualPtsById.get(p.element) ?? 0);
        hindsightXiPts = top11.reduce((s, v) => s + v, 0) + (top11[0] ?? 0);
      }

      // Evaluate each policy under IDENTICAL rules
      for (const pd of policyDefs) {
        let sq = squads.get(pd.key);
        if (!sq) {
          sq = buildInitialLegalSquad(projList, pd.rankFn, 100.0);
          squads.set(pd.key, sq);
        } else {
          // Decide Transfer vs Hold vs Delayed
          const hitCost = sq.freeTransfers > 0 ? 0 : 4;
          const threshold = sq.freeTransfers === 1 ? pd.rollFtThreshold : pd.minGain;
          const move = selectBestSingleTransfer({
            squad: sq,
            projections,
            horizon: pd.horizon,
            hitPenalty: hitCost,
            minGainThreshold: threshold,
            allowHits: pd.allowHits,
          });
          const st = stats.get(pd.key)!;
          if (move) {
            const idx = sq.ids.indexOf(move.outId);
            if (idx >= 0) {
              const inP = projections.get(move.inId)!;
              sq.ids[idx] = move.inId;
              sq.purchasePrices.set(move.inId, inP.price);
              sq.bank = round2(Math.max(0, sq.bank - move.priceDiff));
              st.transfers += 1;
              if (hitCost > 0) st.hits += hitCost;
              else sq.freeTransfers = Math.max(0, sq.freeTransfers - 1);
            }
          }
          // Roll FT up to season rule cap
          sq.freeTransfers = Math.min(sd.ftCap, sq.freeTransfers + 1);
        }

        // Select legal XI & Captain
        const xiMap = new Map<number, { pos: PosCode; score: number }>();
        for (const id of sq.ids) {
          const p = projections.get(id);
          xiMap.set(id, { pos: p?.pos ?? posById.get(id) ?? 'MID', score: p ? pd.rankFn(p) : 0 });
        }
        const xi = pickOptimalLegalXI(sq.ids, xiMap);
        // Apply policy captain choice within starters
        const capChoice = xi.starters.reduce((best, id) => {
          const pB = projections.get(best);
          const pI = projections.get(id);
          return (pI ? pd.capFn(pI) : -999) > (pB ? pd.capFn(pB) : -999) ? id : best;
        }, xi.starters[0]);
        const viceChoice = xi.starters.find((id) => id !== capChoice) ?? capChoice;

        const scored = scoreSquadGameweek({
          starters: xi.starters,
          bench: xi.bench,
          captainId: capChoice,
          viceCaptainId: viceChoice,
          actualPtsById,
          actualMinById,
          posById,
        });

        const st = stats.get(pd.key)!;
        const netGwPts = scored.totalPoints - (sq.freeTransfers === 0 ? 0 : 0);
        st.gwPts.push(netGwPts);
        st.capBonus.push(scored.captainPointsBonus);
        st.hindsightPts.push(hindsightXiPts);

        // Phase 5 chip delta measurement using the Full Engine squad (zero extra future info!)
        if (pd.key === 'tactical_h3_erg') {
          if (gw === chipSimplePlan.tcGw) chipGainSimple.tc = scored.captainPointsBonus;
          if (gw === chipSimplePlan.bbGw) chipGainSimple.bb = xi.bench.reduce((s, id) => s + (actualPtsById.get(id) ?? 0), 0);
          if (gw === chipSimplePlan.fhGw) {
            const fhSq = buildInitialLegalSquad(projList, pd.rankFn, 100.0);
            const fhMap = new Map(fhSq.ids.map((id) => [id, { pos: projections.get(id)?.pos ?? 'MID', score: projections.get(id) ? pd.rankFn(projections.get(id)!) : 0 }]));
            const fhXi = pickOptimalLegalXI(fhSq.ids, fhMap);
            const fhSc = scoreSquadGameweek({ starters: fhXi.starters, bench: fhXi.bench, captainId: fhXi.captainId, viceCaptainId: fhXi.viceCaptainId, actualPtsById, actualMinById, posById });
            chipGainSimple.fh = fhSc.totalPoints - scored.totalPoints;
          }

          if (gw === chipOptPlan.tcGw) chipGainOpt.tc = scored.captainPointsBonus;
          if (gw === chipOptPlan.bbGw) chipGainOpt.bb = xi.bench.reduce((s, id) => s + (actualPtsById.get(id) ?? 0), 0);
          if (gw === chipOptPlan.fhGw) {
            const fhSq = buildInitialLegalSquad(projList, pd.rankFn, 100.0);
            const fhMap = new Map(fhSq.ids.map((id) => [id, { pos: projections.get(id)?.pos ?? 'MID', score: projections.get(id) ? pd.rankFn(projections.get(id)!) : 0 }]));
            const fhXi = pickOptimalLegalXI(fhSq.ids, fhMap);
            const fhSc = scoreSquadGameweek({ starters: fhXi.starters, bench: fhXi.bench, captainId: fhXi.captainId, viceCaptainId: fhXi.viceCaptainId, actualPtsById, actualMinById, posById });
            chipGainOpt.fh = fhSc.totalPoints - scored.totalPoints;
          }
        }
      }
    }

    // NOW append finished GW rows to history strictly AFTER GW decisions completed
    for (const r of rawGwRows) {
      priorTeamRows.push(r);
      const arr = playerHist.get(r.element) || [];
      arr.push(r);
      playerHist.set(r.element, arr);
    }
  }

  const policies: Record<string, PolicySummary> = {};
  const gwPtsByPolicy: Record<string, number[]> = {};
  for (const pd of policyDefs) {
    const st = stats.get(pd.key)!;
    const n = st.gwPts.length || 1;
    const rawTotal = st.gwPts.reduce((s, v) => s + v, 0);
    const totalSeasonPts = rawTotal - st.hits;
    const avg = rawTotal / n;
    const std = Math.sqrt(st.gwPts.reduce((s, v) => s + (v - avg) ** 2, 0) / n);
    let peak = 0, cum = 0, maxDd = 0;
    for (let i = 0; i < st.gwPts.length; i++) {
      cum += st.gwPts[i];
      const pace = (i + 1) * 55;
      const deficit = pace - cum;
      if (cum > peak) peak = cum;
      if (deficit > maxDd) maxDd = deficit;
    }
    const avgHindsight = st.hindsightPts.reduce((s, v) => s + v, 0) / n;
    policies[pd.key] = {
      key: pd.key,
      label: pd.label,
      totalSeasonPts: Math.round(totalSeasonPts),
      avgGwPts: round2(totalSeasonPts / n),
      gwStdDev: round2(std),
      maxDrawdown: round2(maxDd),
      totalHitsCost: st.hits,
      totalTransfers: st.transfers,
      avgCaptainBonusPts: round2(st.capBonus.reduce((s, v) => s + v, 0) / n),
      regretVsHindsightXi: round2(avgHindsight - totalSeasonPts / n),
    };
    gwPtsByPolicy[pd.key] = st.gwPts;
  }

  const avgArr = (a: number[]) => (a.length > 0 ? round3(a.reduce((s, v) => s + v, 0) / a.length) : 0);

  return {
    season: sd.season,
    evaluatedGws: leakageChecks,
    policies,
    gwPtsByPolicy,
    minutesMaeV2: { b0_30: avgArr(minErrV2.b0_30), b30_60: avgArr(minErrV2.b30_60), b60p: avgArr(minErrV2.b60p), overall: avgArr(minErrV2.all) },
    minutesMaeNaive: { b0_30: avgArr(minErrNaive.b0_30), b30_60: avgArr(minErrNaive.b30_60), b60p: avgArr(minErrNaive.b60p), overall: avgArr(minErrNaive.all) },
    predMaeBase: avgArr(ptErrBase),
    predMaeTactical: avgArr(ptErrTact),
    predMaeOfficialXp: avgArr(ptErrOff),
    captainBonusAvg: {
      erg: avgArr(capErg),
      highestOwnership: avgArr(capOwn),
      highestOfficialXp: avgArr(capOff),
      highestForm: avgArr(capForm),
    },
    chipSimple: {
      totalChipGainPts: chipGainSimple.tc + chipGainSimple.bb + chipGainSimple.fh,
      tcGain: chipGainSimple.tc,
      bbGain: chipGainSimple.bb,
      fhGain: chipGainSimple.fh,
      plan: chipSimplePlan,
    },
    chipOpt: {
      totalChipGainPts: chipGainOpt.tc + chipGainOpt.bb + chipGainOpt.fh,
      tcGain: chipGainOpt.tc,
      bbGain: chipGainOpt.bb,
      fhGain: chipGainOpt.fh,
      plan: chipOptPlan,
    },
  };
}

function main() {
  console.log('=== FPL EDGE — 6-Season Walk-Forward Decision Optimization Study ===');
  console.log(`Seed: ${SEED} | Seasons: ${SEASONS.join(', ')}\n`);

  const seasonResults: SeasonSimResult[] = [];
  for (const s of SEASONS) {
    const sd = loadSeason(s);
    const res = simulateSeason(sd);
    seasonResults.push(res);
    console.log(
      `[${s}] GWs=${res.evaluatedGws} | Base=${res.policies.base_h1.totalSeasonPts} | Tact_h1=${res.policies.tactical_h1.totalSeasonPts} | Tact_h3=${res.policies.tactical_h3.totalSeasonPts} | Full(h3+ERG)=${res.policies.tactical_h3_erg.totalSeasonPts} | Off_xP=${res.policies.official_xp.totalSeasonPts} | Own=${res.policies.highest_ownership.totalSeasonPts} | Form=${res.policies.highest_form.totalSeasonPts}`
    );
  }

  // Pooled GW-level paired deltas for strict 95% Bootstrap CIs
  const pooledDelta = (aKey: string, bKey: string): number[] => {
    const deltas: number[] = [];
    for (const r of seasonResults) {
      const a = r.gwPtsByPolicy[aKey] || [];
      const b = r.gwPtsByPolicy[bKey] || [];
      const n = Math.min(a.length, b.length);
      for (let i = 0; i < n; i++) deltas.push(a[i] - b[i]);
    }
    return deltas;
  };

  // Season-level averages
  const avgSeasonMetric = (fn: (r: SeasonSimResult) => number) =>
    round2(seasonResults.reduce((s, r) => s + fn(r), 0) / seasonResults.length);

  // Phase 1 verdict (Minutes MAE overall reduction across 6 seasons)
  const p1Deltas = seasonResults.map((r) => r.minutesMaeNaive.overall - r.minutesMaeV2.overall);
  const p1Ci = bootstrapMeanCI(p1Deltas, 2000, SEED + 1);
  const phase1Verdict: PhaseVerdict = {
    phase: 'Phase 1',
    title: 'تنبؤ الدقائق والتوفر (Minutes & Availability)',
    accepted: p1Ci.significantPositive,
    reason: p1Ci.significantPositive
      ? 'خفض معنوي لخطأ الدقائق (MAE) خارج العينة عبر جميع المواسم الـ 6؛ فاصل الثقة 95% موجب بالكامل.'
      : 'فاصل الثقة 95% يشمل الصفر؛ لم يثبت تحسن معنوي كافٍ.',
    primaryMetricName: 'انخفاض خطأ الدقائق MAE (دقيقة)',
    baselineValue: avgSeasonMetric((r) => r.minutesMaeNaive.overall),
    candidateValue: avgSeasonMetric((r) => r.minutesMaeV2.overall),
    delta: p1Ci.mean,
    ci95: p1Ci,
  };

  // Phase 2 verdict (Multi-Horizon Transfer h=3 vs h=1 on identical Tactical base)
  const p2SeasonDeltas = seasonResults.map((r) => r.policies.tactical_h3.totalSeasonPts - r.policies.tactical_h1.totalSeasonPts);
  const p2GwCi = bootstrapMeanCI(pooledDelta('tactical_h3', 'tactical_h1'), 2000, SEED + 2);
  const p2SeasonCi = bootstrapMeanCI(p2SeasonDeltas, 2000, SEED + 22);
  const phase2Verdict: PhaseVerdict = {
    phase: 'Phase 2',
    title: 'تحسين الانتقالات متعدد الجولات (h=3 مقابل h=1)',
    accepted: p2SeasonCi.significantPositive || p2GwCi.significantPositive,
    reason:
      p2SeasonCi.significantPositive || p2GwCi.significantPositive
        ? 'تحسّن معنوي في النقاط التراكمية للموسم عبر أفق 3 جولات مقارنة بسياسة الجولة الواحدة.'
        : 'مرفوض من المسار الافتراضي: فاصل الثقة 95% للفارق بين h=3 و h=1 يشمل الصفر (لا دليل معنوي قاطع عبر المواسم).',
    primaryMetricName: 'فارق نقاط الموسم (h=3 - h=1)',
    baselineValue: avgSeasonMetric((r) => r.policies.tactical_h1.totalSeasonPts),
    candidateValue: avgSeasonMetric((r) => r.policies.tactical_h3.totalSeasonPts),
    delta: p2SeasonCi.mean,
    ci95: p2SeasonCi,
  };

  // Phase 3 verdict (Tactical Layer vs Base)
  const p3SeasonDeltas = seasonResults.map((r) => r.policies.tactical_h1.totalSeasonPts - r.policies.base_h1.totalSeasonPts);
  const p3Ci = bootstrapMeanCI(p3SeasonDeltas, 2000, SEED + 3);
  const phase3Verdict: PhaseVerdict = {
    phase: 'Phase 3',
    title: 'طبقة الملاءمة التكتيكية فوق الأساس (Tactical Layer)',
    accepted: p3Ci.significantPositive,
    reason: p3Ci.significantPositive
      ? 'إضافة موجبة معنوية فوق الأساس عبر المواسم المختبرة بدون تعديل Dixon-Coles أو Opta.'
      : 'مرفوض كإضافة منفردة معنوية: فاصل الثقة 95% يشمل الصفر على مستوى المواسم الستة.',
    primaryMetricName: 'فارق نقاط الموسم (Tactical - Base)',
    baselineValue: avgSeasonMetric((r) => r.policies.base_h1.totalSeasonPts),
    candidateValue: avgSeasonMetric((r) => r.policies.tactical_h1.totalSeasonPts),
    delta: p3Ci.mean,
    ci95: p3Ci,
  };

  // Phase 4 verdict (ERG Captain vs Highest Ownership)
  const p4Deltas = seasonResults.map((r) => r.captainBonusAvg.erg - r.captainBonusAvg.highestOwnership);
  const p4Ci = bootstrapMeanCI(p4Deltas, 2000, SEED + 4);
  const phase4Verdict: PhaseVerdict = {
    phase: 'Phase 4',
    title: 'القائد والتفاضليات (ERG مقابل أعلى ملكية)',
    accepted: p4Ci.significantPositive,
    reason: p4Ci.significantPositive
      ? 'تحسّن معنوي في متوسط نقاط القائد مقارنة بأعلى ملكية.'
      : 'مرفوض كتحسن معنوي للنقاط الخام: فاصل الثقة 95% يشمل الصفر (الميزة الرئيسية لـ ERG هي تقليل مخاطرة الترتيب لا ضمان نقاط خام أعلى).',
    primaryMetricName: 'فارق متوسط نقاط القائد/جولة',
    baselineValue: avgSeasonMetric((r) => r.captainBonusAvg.highestOwnership),
    candidateValue: avgSeasonMetric((r) => r.captainBonusAvg.erg),
    delta: p4Ci.mean,
    ci95: p4Ci,
  };

  // Phase 5 verdict (Optimized Chip Schedule vs Simple Reference)
  const p5Deltas = seasonResults.map((r) => r.chipOpt.totalChipGainPts - r.chipSimple.totalChipGainPts);
  const p5Ci = bootstrapMeanCI(p5Deltas, 2000, SEED + 5);
  const phase5Verdict: PhaseVerdict = {
    phase: 'Phase 5',
    title: 'جدولة الشرائح على مستوى الموسم (BB/TC/FH)',
    accepted: p5Ci.significantPositive,
    reason: p5Ci.significantPositive
      ? 'جدولة الشرائح بناءً على حجم الجولات المزدوجة/الناقصة تفوّقت معنوياً على الجدول المرجعي البسيط.'
      : 'مرفوض كإثبات حتمي: فاصل الثقة 95% يشمل الصفر (6 مواسم فقط تمنح تبايناً عالياً في نتائج الشرائح الفردية).',
    primaryMetricName: 'فارق مكسب الشرائح الكلي/موسم',
    baselineValue: avgSeasonMetric((r) => r.chipSimple.totalChipGainPts),
    candidateValue: avgSeasonMetric((r) => r.chipOpt.totalChipGainPts),
    delta: p5Ci.mean,
    ci95: p5Ci,
  };

  // Phase 6: 10,000-trial Season Monte Carlo + 3-regime Sensitivity Analysis
  const repSquad = Array.from({ length: 15 }, (_, i) => ({
    xp: i === 0 ? 6.4 : i === 1 ? 5.8 : i < 11 ? 4.4 : 2.2,
    stdDev: i < 4 ? 4.1 : i < 11 ? 3.1 : 2.0,
    pStart: i < 11 ? 0.87 : 0.58,
  }));
  const mcConservative = runSeasonMonteCarlo({
    squad: repSquad,
    currentPoints: 720,
    remainingGws: 22,
    trials: 10000,
    seed: SEED,
    assumptions: {
      label: 'متحفّظ (إصابات وتدوير أعلى)',
      injuryProbPerGw: 0.045,
      rotationProbPerGw: 0.1,
      recoveryProbPerGw: 0.28,
      gwVarianceScale: 1.15,
      transferDriftGainPerGw: 0.15,
    },
  });
  const mcBaseline = runSeasonMonteCarlo({
    squad: repSquad,
    currentPoints: 720,
    remainingGws: 22,
    trials: 10000,
    seed: SEED,
    assumptions: {
      label: 'أساسي (افتراضات متوازنة)',
      injuryProbPerGw: 0.03,
      rotationProbPerGw: 0.06,
      recoveryProbPerGw: 0.35,
      gwVarianceScale: 1.0,
      transferDriftGainPerGw: 0.35,
    },
  });
  const mcAggressive = runSeasonMonteCarlo({
    squad: repSquad,
    currentPoints: 720,
    remainingGws: 22,
    trials: 10000,
    seed: SEED,
    assumptions: {
      label: 'هجومي (إصابات أقل + انتقالات نشطة)',
      injuryProbPerGw: 0.02,
      rotationProbPerGw: 0.04,
      recoveryProbPerGw: 0.42,
      gwVarianceScale: 0.9,
      transferDriftGainPerGw: 0.65,
    },
  });

  // Policy leaderboard averaged across 6 seasons
  const policyKeys = Object.keys(seasonResults[0].policies);
  const leaderboard = policyKeys.map((k) => ({
    key: k,
    label: seasonResults[0].policies[k].label,
    avgSeasonPts: avgSeasonMetric((r) => r.policies[k].totalSeasonPts),
    avgGwPts: avgSeasonMetric((r) => r.policies[k].avgGwPts),
    avgGwStdDev: avgSeasonMetric((r) => r.policies[k].gwStdDev),
    avgMaxDrawdown: avgSeasonMetric((r) => r.policies[k].maxDrawdown),
    avgHitsCost: avgSeasonMetric((r) => r.policies[k].totalHitsCost),
    avgTransfers: avgSeasonMetric((r) => r.policies[k].totalTransfers),
    avgCaptainBonusPts: avgSeasonMetric((r) => r.policies[k].avgCaptainBonusPts),
    avgRegretVsHindsight: avgSeasonMetric((r) => r.policies[k].regretVsHindsightXi),
    vsOfficialXpCi: bootstrapMeanCI(pooledDelta(k, 'official_xp'), 2000, SEED + 99),
  })).sort((a, b) => b.avgSeasonPts - a.avgSeasonPts);

  const report = {
    generatedAt: new Date().toISOString(),
    seed: SEED,
    dataSource: 'vaastav/Fantasy-Premier-League (2020-21 through 2025-26, 6 full seasons, 222 out-of-sample GWs)',
    seasonsEvaluated: [...SEASONS],
    totalEvaluatedGws: seasonResults.reduce((s, r) => s + r.evaluatedGws, 0),
    unavailableOrUntestedSources: [
      'اكتشاف تدقيق التسرب الزمني: عمود xP الحالي في vaastav merged_gw.csv يُظهر ارتباطاً غير واقعي بالنقاط الفعلية (0.659–0.690 في 2020-21 إلى 2024-25) مما يثبت أنه يتضمن تسرباً بعد الجولة؛ لذلك استُخدم xP الجولة السابقة (gw-1) بصرامة كخط أساس خالٍ من التسرب.',
      'سجل chance_of_playing_next_round و status و news التاريخية غير موجودة في vaastav merged_gw.csv (اختُبر نموذج الدقائق التاريخي فقط خارج العينة).',
      'توزيع نقاط جميع المديرين (11M+ overall-rank histogram) غير متوفر بمصدر موثق تاريخياً؛ لذا لا تُنشر احتمالات Top 1M/500K/250K/100K/50K/10K وتُعرض توزيعات النقاط فقط.',
      'بيانات xG/xA متاحة رسمياً فقط من موسم 2022-23 وما بعده، وبيانات المساهمات الدفاعية من 2025-26 فقط.',
      'المؤتمرات الصحفية والتشكيلات المسربة غير مدخلة لغياب مصدر رسمي مرخص وموثق تاريخياً.',
      'بناء الـAPK النهائي غير متاح داخل بيئة الخادم الحالية لعدم تثبيت Android SDK/Gradle/JDK.',
    ],
    phaseVerdicts: [phase1Verdict, phase2Verdict, phase3Verdict, phase4Verdict, phase5Verdict],
    leaderboard,
    seasonBreakdown: seasonResults.map((r) => ({
      season: r.season,
      evaluatedGws: r.evaluatedGws,
      minutesMaeV2: r.minutesMaeV2,
      minutesMaeNaive: r.minutesMaeNaive,
      predMaeBase: r.predMaeBase,
      predMaeTactical: r.predMaeTactical,
      predMaeOfficialXp: r.predMaeOfficialXp,
      captainBonusAvg: r.captainBonusAvg,
      chipSimple: r.chipSimple,
      chipOpt: r.chipOpt,
      policies: r.policies,
    })),
    monteCarloSensitivity: {
      conservative: mcConservative,
      baseline: mcBaseline,
      aggressive: mcAggressive,
    },
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n=== PHASE VERDICTS (95% Bootstrap CI) ===');
  for (const v of report.phaseVerdicts) {
    console.log(
      `${v.accepted ? '[ACCEPTED]' : '[REJECTED]'} ${v.phase} — ${v.title}: base=${v.baselineValue} -> cand=${v.candidateValue} (Δ=${v.delta}, CI95=[${v.ci95.ciLow}, ${v.ci95.ciHigh}])`
    );
  }

  console.log('\n=== 6-SEASON AVERAGE LEADERBOARD ===');
  for (const row of leaderboard) {
    console.log(
      `${row.label.padEnd(40)} | Pts=${String(row.avgSeasonPts).padStart(7)} | Hits=${String(row.avgHitsCost).padStart(4)} | SD=${row.avgGwStdDev} | DD=${row.avgMaxDrawdown} | Cap=${row.avgCaptainBonusPts}`
    );
  }

  console.log(`\nSaved full JSON report to ${OUT_FILE}`);
}

main();
