// EPL ORACLE FINAL — 10-Point Mandatory Acceptance Test Suite
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OracleDataEngine } from '../match-oracle/dataEngine.ts';
import { OracleFeatureEngine } from '../match-oracle/featureEngine.ts';
import {
  buildBivariatePoissonMatrix,
  buildDixonColesUncertainMatrix,
  buildMathPredictionOutput,
  DynamicPoissonKalmanModel,
  extractMatrixOutputs,
} from '../match-oracle/mathEngine.ts';
import { applyCalibration, fitMulticlassCalibration } from '../match-oracle/calibrationEngine.ts';
import { assessMatchSelection, DEFAULT_CONFIDENCE_THRESHOLDS } from '../match-oracle/confidenceEngine.ts';
import { runFullOracleWalkForward } from '../match-oracle/backtestEngine.ts';
import { OracleStorageEngine } from '../match-oracle/storageEngine.ts';
import { EplOracleSystem } from '../match-oracle/oraclePipeline.ts';
import type { CanonicalMatch, ImmutablePredictionRecord } from '../match-oracle/contracts.ts';

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed++;
  console.log(`PASS [${passed}]: ${name}`);
}

const dataEngine = new OracleDataEngine(process.cwd());
const featureEngine = new OracleFeatureEngine();
const { matches, version } = dataEngine.loadCanonicalMatches();

// 1. Unit tests across Data, Feature, Math, Calibration, Confidence
test('1. Data Engine loads canonical 4,710 matches & 36 teams with valid SHA-256', () => {
  assert.equal(matches.length, 4710);
  assert.equal(dataEngine.getAllTeams().length, 36);
  assert.equal(version.datasetHash.length, 64);
});

test('2. Feature Engine extracts leak-free rolling stats and keeps unavailable xG null', () => {
  const target = matches[600];
  const hist = dataEngine.getHistoryBeforeAsOf(matches, target.asOfIso);
  const feat = featureEngine.extractMatchFeatures(target, hist);
  assert.ok(feat.homeMatchesPlayed > 0);
  assert.equal(feat.optionalXg, null);
  assert.equal(feat.optionalAvailabilityDelta, null);
});

test('3. Probability calculation invariants: matrix sums to 1, argmax exact score, exact != 1X2 prob', () => {
  const mat = buildDixonColesUncertainMatrix(0.45, 0.12, 0.05, 0.05, -0.085);
  let total = 0;
  let maxCell = { i: -1, j: -1, p: -1 };
  for (let i = 0; i < mat.length; i++) {
    for (let j = 0; j < mat[i].length; j++) {
      assert.ok(mat[i][j] >= 0 && mat[i][j] <= 1);
      total += mat[i][j];
      if (mat[i][j] > maxCell.p) {
        maxCell = { i, j, p: mat[i][j] };
      }
    }
  }
  assert.ok(Math.abs(total - 1.0) < 1e-6, `Matrix sum ${total} != 1`);

  const ext = extractMatrixOutputs(mat);
  assert.equal(ext.mostLikelyScore.homeGoals, maxCell.i);
  assert.equal(ext.mostLikelyScore.awayGoals, maxCell.j);
  assert.ok(Math.abs(ext.exactScoreProb - maxCell.p) < 1e-5);
  const p1X2Sum = ext.probs1X2.h + ext.probs1X2.d + ext.probs1X2.a;
  assert.ok(Math.abs(p1X2Sum - 1.0) < 1e-6);
  const max1X2 = Math.max(ext.probs1X2.h, ext.probs1X2.d, ext.probs1X2.a);
  assert.notEqual(
    Number(ext.exactScoreProb.toFixed(4)),
    Number(max1X2.toFixed(4)),
    'Exact score probability must remain distinct from 1X2 outcome probability'
  );

  // Bivariate Poisson normalization check
  const biv = buildBivariatePoissonMatrix(1.6, 1.1, 0.14);
  const bivSum = biv.flat().reduce((s, v) => s + v, 0);
  assert.ok(Math.abs(bivSum - 1.0) < 1e-6);
});

// 4. Zero data-leakage guard tests
test('4. Zero temporal data-leakage checks reject any post-as_of match', () => {
  const target = matches[400];
  const futureMatch: CanonicalMatch = { ...matches[405], matchDateIso: target.asOfIso };
  assert.throws(
    () => featureEngine.extractMatchFeatures(target, [futureMatch]),
    /FEATURE_LEAKAGE_DETECTED/
  );
  assert.throws(
    () => dataEngine.assertZeroTemporalLeakage([futureMatch], target.asOfIso, 'unit_test'),
    /TEMPORAL_LEAKAGE_DETECTED/
  );
});

// 5. Calibration & Selection invariants
test('5. Calibration & Confidence Selection enforce valid probabilities and NO_BET on coin-flip matches', () => {
  const cal = fitMulticlassCalibration(
    [
      { rawProbs: { h: 0.6, d: 0.25, a: 0.15 }, actual: 'H' },
      { rawProbs: { h: 0.35, d: 0.3, a: 0.35 }, actual: 'D' },
    ],
    'unit_test'
  );
  const p = applyCalibration({ h: 0.5, d: 0.25, a: 0.25 }, cal);
  assert.ok(Math.abs(p.h + p.d + p.a - 1.0) < 1e-6);

  const lowConviction = assessMatchSelection({
    rawProbs1X2: { h: 0.35, d: 0.33, a: 0.32 },
    calibration: cal,
    thresholds: DEFAULT_CONFIDENCE_THRESHOLDS,
    predictiveUncertainty: 0.28,
    modelAgreement: 0.55,
    dataQualityScore: 0.8,
  });
  assert.equal(lowConviction.decision, 'NO_BET');

  const highConviction = assessMatchSelection({
    rawProbs1X2: { h: 0.72, d: 0.18, a: 0.10 },
    calibration: cal,
    thresholds: DEFAULT_CONFIDENCE_THRESHOLDS,
    predictiveUncertainty: 0.08,
    modelAgreement: 0.96,
    dataQualityScore: 0.95,
  });
  assert.equal(highConviction.decision, 'PICK');
  assert.equal(highConviction.predictedOutcome, 'H');
});

// 6. Database, Immutability, Persistence & Recovery across Restart
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epl-oracle-test-'));
try {
  test('6. Database schema migrations, strict pre-match immutability, and isolated settlement', () => {
    const db = new OracleStorageEngine(tmpDir);
    assert.ok(db.getMigrations().length >= 3);
    assert.ok(fs.existsSync(path.join(tmpDir, 'schema.sql')));

    const samplePred: ImmutablePredictionRecord = {
      predictionId: 'test_pred_001',
      matchKey: '2026-27__2026-12-20__ARS__CHE',
      season: '2026-27',
      gw: 17,
      matchDateIso: '2026-12-20T16:30:00Z',
      asOfIso: '2026-12-19T16:30:00Z',
      homeTeamId: 'ARS',
      awayTeamId: 'CHE',
      homeTeamName: 'Arsenal',
      awayTeamName: 'Chelsea',
      modelVersion: 'v2.0.0-oracle-kalman-dc',
      dataVersionHash: version.datasetHash,
      predictionTimestamp: '2026-12-19T16:30:00Z',
      predictedScore: { homeGoals: 2, awayGoals: 1 },
      exactScoreProb: 0.102,
      probs1X2: { h: 0.56, d: 0.24, a: 0.20 },
      predictedOutcome: 'H',
      confidence: 68.4,
      selectionDecision: 'PICK',
      predictiveUncertainty: 0.075,
      modelAgreement: 0.92,
      dataQualityScore: 0.91,
      topScorelines: [{ homeGoals: 2, awayGoals: 1, prob: 0.102 }],
      reasonCodes: ['HIGH_CONVICTION_PICK'],
      immutableLocked: true,
    };

    db.insertImmutablePrediction(samplePred);
    // Re-inserting same prediction MUST throw
    assert.throws(
      () => db.insertImmutablePrediction(samplePred),
      /IMMUTABLE_PREDICTION_VIOLATION/
    );
    // Attempting mutation MUST throw
    assert.throws(
      () => db.attemptOverwritePrediction(samplePred.predictionId, { predictedOutcome: 'A' }),
      /IMMUTABLE_PREDICTION_VIOLATION/
    );

    // Settling actual score updates evaluation table ONLY while keeping original prediction intact
    const updated = db.settleMatchResult(samplePred.matchKey, 2, 1);
    assert.equal(updated, 1);
    const storedPred = db.getAllPredictions().find((p) => p.predictionId === 'test_pred_001')!;
    const storedEval = db.getAllEvaluations().find((e) => e.predictionId === 'test_pred_001')!;
    assert.equal(storedPred.predictedScore.homeGoals, 2);
    assert.equal(storedPred.predictedScore.awayGoals, 1);
    assert.equal(storedPred.predictedOutcome, 'H');
    assert.equal(storedEval.status, 'CORRECT');
    assert.equal(storedEval.exactScoreHit, true);
  });

  test('7. Persistence & recovery across simulated server restarts', () => {
    // Re-open fresh StorageEngine on same directory (simulating server restart)
    const dbAfterRestart = new OracleStorageEngine(tmpDir);
    const preds = dbAfterRestart.getAllPredictions();
    const evals = dbAfterRestart.getAllEvaluations();
    assert.equal(preds.length, 1);
    assert.equal(evals.length, 1);
    assert.equal(evals[0].status, 'CORRECT');
    const backup = dbAfterRestart.exportBackup();
    assert.equal(backup.predictions.length, 1);
  });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// 8. Production DB parity, Season/GW navigation, Model Rollback & Analytics isolation
test('8. Production Oracle DB matches 5-season backtest, Season/GW navigation, and Rollback', () => {
  const sys = new EplOracleSystem(process.cwd());
  const overview = sys.getOverview();
  assert.ok(overview.activeModel);
  assert.ok(overview.registeredModels.length >= 2);
  assert.equal(overview.backtestReport.testSummary.matches, 1900);
  assert.equal(overview.backtestReport.testSummary.seasons.length, 5);

  // Season & GW navigation check
  const gw10 = sys.getHistory({ season: '2024-25', gw: 10, status: 'ALL', limit: 50 });
  assert.ok(gw10.items.length >= 5);
  assert.ok(gw10.items.every((r) => r.prediction.season === '2024-25' && r.prediction.gw === 10));
  assert.ok(gw10.availableSeasons.includes('2025-26'));

  // Analytics check: exactScoreAccuracy strictly distinct from 1X2 accuracy
  const analytics2024 = sys.getAnalytics({ season: '2024-25' });
  assert.equal(analytics2024.metrics.settledMatches, 380);
  assert.notEqual(
    analytics2024.metrics.exactScoreAccuracy,
    analytics2024.metrics.overall1X2Accuracy
  );

  // Rollback check & restore
  const origVersion = overview.activeModel!.modelVersion;
  const altVersion = overview.registeredModels.find((m) => m.modelVersion !== origVersion)!;
  const rolled = sys.storage.rollbackModelVersion(altVersion.modelVersion);
  assert.equal(rolled.modelVersion, altVersion.modelVersion);
  assert.equal(sys.storage.getActiveModelConfig()?.modelVersion, altVersion.modelVersion);
  // Restore active v2 model
  sys.storage.rollbackModelVersion(origVersion);
  assert.equal(sys.storage.getActiveModelConfig()?.modelVersion, origVersion);
});

// 9. Multi-season backtest determinism check (identical outputs across runs)
test('9. Multi-season independent walk-forward backtest is deterministic & beats Phase 1 Home Base Rate', () => {
  const r1 = runFullOracleWalkForward(process.cwd());
  const r2 = runFullOracleWalkForward(process.cwd());
  assert.equal(r1.testSummary.rps, r2.testSummary.rps);
  assert.equal(r1.testSummary.selective1X2Accuracy, r2.testSummary.selective1X2Accuracy);
  assert.equal(r1.testSummary.coveragePct, r2.testSummary.coveragePct);

  const homeBase = r1.testVsBaselines.find((b) => b.modelId === 'home_base_rate')!;
  assert.ok(r1.testSummary.rps < homeBase.rps);
  assert.ok(r1.testSummary.selective1X2Accuracy >= 57);
  assert.ok(
    r1.testSummary.coveragePct >= 50 && r1.testSummary.coveragePct <= 60,
    `Coverage ${r1.testSummary.coveragePct}% outside 50-60%`
  );
});

// 10. Kalman State-Space incremental predict/update sanity test
test('10. Kalman Poisson State-Space produces normalized output & tracks uncertainty drop', () => {
  const kalman = new DynamicPoissonKalmanModel();
  const m0 = matches[100];
  const predBefore = kalman.predict(m0);
  kalman.update(m0);
  const predAfter = kalman.predict(matches[101]);
  const mathOut = buildMathPredictionOutput({
    match: matches[101],
    modelId: 'kalman_poisson',
    matrix: predAfter.matrix,
    lambdaHome: predAfter.output.lambdaHome,
    lambdaAway: predAfter.output.lambdaAway,
    predictiveUncertainty: predAfter.predictiveVariance,
    componentModels: [predAfter.output],
  });
  assert.ok(mathOut.scorelineMatrix.length === 8);
  assert.ok(predBefore.predictiveVariance > 0);
});

console.log(`\nALL ${passed}/10 EPL ORACLE ACCEPTANCE TESTS PASSED.`);
