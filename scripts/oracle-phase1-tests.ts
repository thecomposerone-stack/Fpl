// Match Oracle — Phase 1 Mandatory Unit Tests
// Run: npx tsx scripts/oracle-phase1-tests.ts
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import {
  assertNoTemporalLeakage,
  brierScore,
  computeEceAndCurve,
  devigClosingOdds,
  filterAllowedMatches,
  logLoss,
  maeGoalDiff,
  rps,
  type EvalMatch,
} from '../match-oracle/core.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

console.log('Running Match Oracle Phase 1 Mandatory Unit Tests...');

// 1. SEALED_GUARD enforcement
test('SEALED_GUARD blocks 2024-25, 2025-26, and 2026-27 by default', () => {
  for (const [season, split] of [
    ['2024-25', 'sealed'],
    ['2025-26', 'sealed'],
    ['2026-27', 'live'],
  ] as const) {
    const sample: EvalMatch = {
      season,
      split,
      matchDateIso: '2025-01-01T15:00:00Z',
      asOfIso: '2024-12-31T15:00:00Z',
      gwApprox: 20,
      homeTeamId: 'ARS',
      awayTeamId: 'CHE',
      homeGoals: 1,
      awayGoals: 0,
      result: 'H',
      closingOddsH: 1.8,
      closingOddsD: 3.5,
      closingOddsA: 4.2,
    };
    assert.throws(() => filterAllowedMatches([sample]), /SEALED_GUARD_VIOLATION/);
  }
});

// 2. Temporal leakage test
test('assertNoTemporalLeakage passes strictly < as_of and throws on >= as_of', () => {
  assertNoTemporalLeakage(
    [{ matchDateIso: '2022-08-05T19:00:00Z' }, { matchDateIso: '2022-08-06T14:00:00Z' }],
    '2022-08-07T15:00:00Z',
    'unit'
  );
  assert.throws(
    () =>
      assertNoTemporalLeakage(
        [{ matchDateIso: '2022-08-07T15:00:00Z' }],
        '2022-08-07T15:00:00Z',
        'unit'
      ),
    /TEMPORAL_LEAKAGE_DETECTED/
  );
  assert.throws(
    () =>
      assertNoTemporalLeakage(
        [{ matchDateIso: '2022-08-08T15:00:00Z' }],
        '2022-08-07T15:00:00Z',
        'unit'
      ),
    /TEMPORAL_LEAKAGE_DETECTED/
  );
});

// 3. Metrics on known analytical cases
test('Perfect prediction gives RPS≈0, Brier≈0, LogLoss≈0', () => {
  assert.ok(rps({ h: 1, d: 0, a: 0 }, 'H') < 1e-9);
  assert.ok(brierScore({ h: 1, d: 0, a: 0 }, 'H') < 1e-9);
  assert.ok(logLoss({ h: 1, d: 0, a: 0 }, 'H') < 1e-5);
});

test('Uniform (1/3, 1/3, 1/3) matches exact closed-form values', () => {
  const u = { h: 1 / 3, d: 1 / 3, a: 1 / 3 };
  // RPS(H) = 0.5 * ((1/3 - 1)^2 + (2/3 - 1)^2) = 0.5 * (4/9 + 1/9) = 5/18 ≈ 0.27778
  assert.ok(Math.abs(rps(u, 'H') - 5 / 18) < 1e-5);
  // RPS(D) = 0.5 * ((1/3 - 0)^2 + (2/3 - 1)^2) = 0.5 * (1/9 + 1/9) = 1/9 ≈ 0.11111
  assert.ok(Math.abs(rps(u, 'D') - 1 / 9) < 1e-5);
  // Brier(H) = (2/3)^2 + (1/3)^2 + (1/3)^2 = 6/9 = 2/3
  assert.ok(Math.abs(brierScore(u, 'H') - 2 / 3) < 1e-5);
  // LogLoss = -ln(1/3) = ln(3) ≈ 1.09861
  assert.ok(Math.abs(logLoss(u, 'H') - Math.log(3)) < 1e-5);
});

test('Home-constant baseline produces expected deterministic penalty on Away win', () => {
  const hc = { h: 0.45, d: 0.27, a: 0.28 };
  // For Away win (0,0,1): cO1=0, cO2=0 => RPS = 0.5 * (0.45^2 + 0.72^2)
  const expected = 0.5 * (0.45 ** 2 + 0.72 ** 2);
  assert.ok(Math.abs(rps(hc, 'A') - expected) < 1e-6);
});

test('ECE equals 0 for perfectly calibrated deterministic set', () => {
  const { ece } = computeEceAndCurve([
    { probs: { h: 1, d: 0, a: 0 }, actual: 'H' },
    { probs: { h: 0, d: 1, a: 0 }, actual: 'D' },
    { probs: { h: 0, d: 0, a: 1 }, actual: 'A' },
  ]);
  assert.ok(ece < 1e-4);
});

test('MAE(GD) matches exact arithmetic', () => {
  assert.equal(maeGoalDiff([1, -1, 0], [2, -1, 2]), 1);
});

test('De-vigged closing odds sum to 1.0', () => {
  const p = devigClosingOdds(2.0, 3.4, 3.8);
  assert.ok(p !== null);
  assert.ok(Math.abs(p.h + p.d + p.a - 1.0) < 1e-9);
});

// 4. team_map.json completeness across ALL raw files
test('team_map.json covers 100% of club names in football-data & openfootball raw files', () => {
  const tm = JSON.parse(fs.readFileSync(path.resolve('data/team_map.json'), 'utf8')) as {
    teams: Array<{ id: string; canonical: string; aliases: string[] }>;
  };
  const lookup = new Set<string>();
  for (const t of tm.teams) {
    lookup.add(t.canonical.toLowerCase());
    for (const a of t.aliases) lookup.add(a.toLowerCase());
  }
  const missing: string[] = [];
  for (const f of fs.readdirSync(path.resolve('data/raw/football-data'))) {
    const lines = fs.readFileSync(path.resolve('data/raw/football-data', f), 'utf8').split(/\r?\n/);
    const h = lines[0].replace(/^\uFEFF/, '').trim().split(',');
    const ih = h.indexOf('HomeTeam'), ia = h.indexOf('AwayTeam');
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].split(',');
      if (c[ih] && !lookup.has(c[ih].trim().toLowerCase())) missing.push(`fd:${f}:${c[ih]}`);
      if (c[ia] && !lookup.has(c[ia].trim().toLowerCase())) missing.push(`fd:${f}:${c[ia]}`);
    }
  }
  for (const f of fs.readdirSync(path.resolve('data/raw/openfootball'))) {
    const j = JSON.parse(fs.readFileSync(path.resolve('data/raw/openfootball', f), 'utf8')) as {
      matches?: Array<{ team1?: string; team2?: string }>;
    };
    for (const m of j.matches || []) {
      if (m.team1 && !lookup.has(m.team1.toLowerCase())) missing.push(`of:${f}:${m.team1}`);
      if (m.team2 && !lookup.has(m.team2.toLowerCase())) missing.push(`of:${f}:${m.team2}`);
    }
  }
  assert.deepEqual(missing, [], `Unmapped club names: ${missing.join(', ')}`);
});

console.log(`\nALL ${passed} PHASE 1 UNIT TESTS PASSED.`);
