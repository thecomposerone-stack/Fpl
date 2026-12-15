// Unit tests for temporal leakage, double-counting, determinism, and unavailability invariants
// Run with: npx tsx scripts/test-season-invariants.ts
import assert from 'node:assert/strict';
import {
  assertStrictPreDeadline,
  buildPreGwTeamProfiles,
  pickOptimalLegalXI,
  predictMinutesV2,
  runSeasonMonteCarlo,
  scoreSquadGameweek,
  type HistoricalGwRow,
  type PosCode,
} from '../server/seasonDecisionEngine.ts';

function makeRow(gw: number, min = 90, pts = 6, teamId = 1, oppId = 2): HistoricalGwRow {
  return {
    season: '2024-25',
    gw,
    element: 100,
    name: 'Test Player',
    team: 'ARS',
    teamId,
    pos: 'MID',
    value: 7.5,
    selected: 1000000,
    ownershipPct: 10,
    opponentTeamId: oppId,
    wasHome: true,
    kickoffTime: null,
    minutes: min,
    starts: min >= 45 ? 1 : 0,
    totalPoints: pts,
    goalsScored: 0,
    assists: 0,
    cleanSheets: 0,
    goalsConceded: 0,
    saves: 0,
    bonus: 0,
    bps: 20,
    yellowCards: 0,
    redCards: 0,
    xg: 0.3,
    xa: 0.2,
    xgi: 0.5,
    xgc: 0.8,
    ictIndex: 5,
    influence: 15,
    creativity: 15,
    threat: 20,
    defCon: null,
    officialXp: 4.5,
    teamHScore: 2,
    teamAScore: 1,
  };
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

console.log('Running FPL EDGE Season Decision Invariant Tests...');

// 1. Temporal leakage assertions
test('assertStrictPreDeadline rejects equal or future GW', () => {
  assertStrictPreDeadline(4, 5, 'unit');
  assert.throws(() => assertStrictPreDeadline(5, 5, 'unit'), /TEMPORAL_LEAKAGE_DETECTED/);
  assert.throws(() => assertStrictPreDeadline(6, 5, 'unit'), /TEMPORAL_LEAKAGE_DETECTED/);
});

test('buildPreGwTeamProfiles rejects leaked rows >= targetGw', () => {
  const clean = [makeRow(1, 90, 5, 1, 2), makeRow(2, 90, 5, 1, 2)];
  const prof = buildPreGwTeamProfiles(clean, 3);
  assert.ok(prof.has(1));

  const leaked = [makeRow(1, 90, 5, 1, 2), makeRow(3, 90, 5, 1, 2)];
  assert.throws(() => buildPreGwTeamProfiles(leaked, 3), /TEMPORAL_LEAKAGE_DETECTED/);
});

// 2. Zero double-counting tests
test('scoreSquadGameweek rejects duplicate starter IDs', () => {
  const posById = new Map<number, PosCode>();
  const pts = new Map<number, number>();
  const mins = new Map<number, number>();
  for (let i = 1; i <= 15; i++) {
    posById.set(i, i <= 2 ? 'GKP' : i <= 7 ? 'DEF' : i <= 12 ? 'MID' : 'FWD');
    pts.set(i, 5);
    mins.set(i, 90);
  }
  assert.throws(
    () =>
      scoreSquadGameweek({
        starters: [1, 1, 3, 4, 5, 8, 9, 10, 11, 13, 14],
        bench: [2, 6, 7, 15],
        captainId: 8,
        viceCaptainId: 9,
        actualPtsById: pts,
        actualMinById: mins,
        posById,
      }),
    /DOUBLE_COUNT_ERROR/
  );
});

test('scoreSquadGameweek rejects player appearing in both starters and bench', () => {
  const posById = new Map<number, PosCode>();
  const pts = new Map<number, number>();
  const mins = new Map<number, number>();
  for (let i = 1; i <= 15; i++) {
    posById.set(i, i <= 2 ? 'GKP' : i <= 7 ? 'DEF' : i <= 12 ? 'MID' : 'FWD');
    pts.set(i, 5);
    mins.set(i, 90);
  }
  assert.throws(
    () =>
      scoreSquadGameweek({
        starters: [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14],
        bench: [2, 3, 7, 15],
        captainId: 8,
        viceCaptainId: 9,
        actualPtsById: pts,
        actualMinById: mins,
        posById,
      }),
    /DOUBLE_COUNT_ERROR/
  );
});

test('Regular captain is 2x total (base + 1x), NOT 3x', () => {
  const posById = new Map<number, PosCode>();
  const pts = new Map<number, number>();
  const mins = new Map<number, number>();
  for (let i = 1; i <= 15; i++) {
    posById.set(i, i <= 2 ? 'GKP' : i <= 7 ? 'DEF' : i <= 12 ? 'MID' : 'FWD');
    pts.set(i, i === 8 ? 10 : 2);
    mins.set(i, 90);
  }
  const res = scoreSquadGameweek({
    starters: [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14],
    bench: [2, 7, 12, 15],
    captainId: 8,
    viceCaptainId: 9,
    actualPtsById: pts,
    actualMinById: mins,
    posById,
  });
  // Base: 10*2 + 10 = 30. Captain bonus: +10. Total MUST be 40.
  assert.equal(res.totalPoints, 40);
  assert.equal(res.captainPointsBonus, 10);
});

test('Triple Captain is 3x total (base + 2x), NOT 4x', () => {
  const posById = new Map<number, PosCode>();
  const pts = new Map<number, number>();
  const mins = new Map<number, number>();
  for (let i = 1; i <= 15; i++) {
    posById.set(i, i <= 2 ? 'GKP' : i <= 7 ? 'DEF' : i <= 12 ? 'MID' : 'FWD');
    pts.set(i, i === 8 ? 10 : 2);
    mins.set(i, 90);
  }
  const res = scoreSquadGameweek({
    starters: [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14],
    bench: [2, 7, 12, 15],
    captainId: 8,
    viceCaptainId: 9,
    actualPtsById: pts,
    actualMinById: mins,
    posById,
    chip: 'TC',
  });
  assert.equal(res.totalPoints, 50);
  assert.equal(res.captainPointsBonus, 20);
});

test('Vice-captain activates ONLY when captain plays 0 minutes', () => {
  const posById = new Map<number, PosCode>();
  const pts = new Map<number, number>();
  const mins = new Map<number, number>();
  for (let i = 1; i <= 15; i++) {
    posById.set(i, i <= 2 ? 'GKP' : i <= 7 ? 'DEF' : i <= 12 ? 'MID' : 'FWD');
    pts.set(i, i === 9 ? 12 : i === 8 ? 0 : 2);
    mins.set(i, i === 8 ? 0 : 90);
  }
  const res = scoreSquadGameweek({
    starters: [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14],
    bench: [2, 7, 12, 15],
    captainId: 8,
    viceCaptainId: 9,
    actualPtsById: pts,
    actualMinById: mins,
    posById,
  });
  assert.equal(res.captainUsedId, 9);
  assert.equal(res.captainPointsBonus, 12);
  assert.equal(res.autoSubsCount, 1);
  // Base after auto-sub #7 (2 pts) replacing #8 (0 pts): 9*2 + 12 + 2 = 32; +12 VC = 44
  assert.equal(res.totalPoints, 44);
});

test('Bench Boost counts all 15 players strictly once', () => {
  const posById = new Map<number, PosCode>();
  const pts = new Map<number, number>();
  const mins = new Map<number, number>();
  for (let i = 1; i <= 15; i++) {
    posById.set(i, i <= 2 ? 'GKP' : i <= 7 ? 'DEF' : i <= 12 ? 'MID' : 'FWD');
    pts.set(i, 4);
    mins.set(i, 90);
  }
  const res = scoreSquadGameweek({
    starters: [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14],
    bench: [2, 7, 12, 15],
    captainId: 8,
    viceCaptainId: 9,
    actualPtsById: pts,
    actualMinById: mins,
    posById,
    chip: 'BB',
  });
  // 15 * 4 = 60 + 4 captain bonus = 64
  assert.equal(res.totalPoints, 64);
  assert.equal(res.benchPointsCounted, 16);
});

test('pickOptimalLegalXI never overlaps starters and bench', () => {
  const squadIds = Array.from({ length: 15 }, (_, i) => i + 1);
  const projById = new Map<number, { pos: PosCode; score: number }>();
  for (let i = 1; i <= 15; i++) {
    projById.set(i, {
      pos: i <= 2 ? 'GKP' : i <= 7 ? 'DEF' : i <= 12 ? 'MID' : 'FWD',
      score: i,
    });
  }
  const xi = pickOptimalLegalXI(squadIds, projById);
  assert.equal(xi.starters.length, 11);
  assert.equal(xi.bench.length, 4);
  const combined = new Set([...xi.starters, ...xi.bench]);
  assert.equal(combined.size, 15);
});

// 3. Unavailable player rule
test('Unavailable / injured / 0% player gets 0 expected minutes', () => {
  const hist = [makeRow(1, 90, 8), makeRow(2, 90, 7), makeRow(3, 90, 9)];
  for (const status of ['i', 's', 'u']) {
    const r = predictMinutesV2({ history: hist, pos: 'MID', matchesInGw: 1, status });
    assert.equal(r.expectedMinutes, 0);
    assert.equal(r.pStart, 0);
    assert.equal(r.pNoPlay, 1);
  }
  const rZero = predictMinutesV2({ history: hist, pos: 'MID', matchesInGw: 1, chanceOfPlaying: 0 });
  assert.equal(rZero.expectedMinutes, 0);
  const rBgw = predictMinutesV2({ history: hist, pos: 'MID', matchesInGw: 0 });
  assert.equal(rBgw.expectedMinutes, 0);
});

// 4. Deterministic Monte Carlo
test('Season Monte Carlo is bit-identical for the same seed', () => {
  const squad = Array.from({ length: 15 }, (_, i) => ({
    xp: i < 11 ? 5.2 - i * 0.15 : 2.1,
    stdDev: i < 11 ? 3.5 : 2.2,
    pStart: i < 11 ? 0.88 : 0.55,
  }));
  const assumptions = {
    label: 'baseline',
    injuryProbPerGw: 0.03,
    rotationProbPerGw: 0.06,
    recoveryProbPerGw: 0.35,
    gwVarianceScale: 1.0,
    transferDriftGainPerGw: 0.35,
  };
  const a = runSeasonMonteCarlo({ squad, currentPoints: 700, remainingGws: 20, trials: 1000, seed: 42, assumptions });
  const b = runSeasonMonteCarlo({ squad, currentPoints: 700, remainingGws: 20, trials: 1000, seed: 42, assumptions });
  assert.equal(a.mean, b.mean);
  assert.equal(a.stdDev, b.stdDev);
  assert.equal(a.q95, b.q95);
  assert.equal(a.rankProbabilitiesAvailable, false);
});

console.log(`\nALL ${passed} INVARIANT TESTS PASSED.`);
