import { EplOracleSystem } from '../match-oracle/oraclePipeline.ts';

const sys = new EplOracleSystem(process.cwd());
const report = sys.bootstrapAndSeedIfNeeded(true);

console.log('=== EPL ORACLE FINAL — WALK-FORWARD VALIDATION & 5-SEASON INDEPENDENT TEST ===');
console.log('Data Version:', report.dataVersionId, '| Hash:', report.datasetHash.slice(0, 16));
console.log('\n[1] Hyperparameter Search (Validation 2018-21, 1140 matches):');
for (const h of report.hyperparameterSearch) {
  console.log(`  - ${h.label}: RPS=${h.valRps} LogLoss=${h.valLogLoss} Acc=${h.valAcc}%`);
}

console.log('\n[2] Validation Model Comparison (2018-21):');
for (const m of report.validationComparison) {
  console.log(
    `  - ${m.label}: RPS=${m.rps} [${m.rpsCi95.ciLow}, ${m.rpsCi95.ciHigh}] | LL=${m.logLoss} | Brier=${m.brier} | ECE=${m.ece} | 1X2=${m.overall1X2Accuracy}% | Exact=${m.exactScoreAccuracy}%`
  );
}
console.log('Bivariate Decision:', report.bivariateDecision.reason);
console.log('Ensemble Decision:', report.ensembleDecision.reason);

console.log('\n[3] Calibration (Validation Only):');
console.log(report.calibration);

console.log('\n[4] Selection Thresholds (Validation Only):');
console.log(report.selectionThresholds);

console.log('\n[5] INDEPENDENT 5-SEASON TEST RESULTS (2021-22 to 2025-26, FROZEN MODEL):');
console.log(JSON.stringify(report.testSummary, null, 2));

console.log('\n[6] Head-to-Head vs Phase 1 Baselines on Exact Same 1,900 Test Matches:');
for (const b of report.testVsBaselines) {
  const deltaStr =
    b.vsSimpleDixonColesDeltaRps !== null && b.vsSimpleDixonColesCi95
      ? ` | ΔRPS vs DC1=${b.vsSimpleDixonColesDeltaRps} [${b.vsSimpleDixonColesCi95.ciLow}, ${b.vsSimpleDixonColesCi95.ciHigh}]`
      : '';
  console.log(
    `  - ${b.label}: RPS=${b.rps} | LL=${b.logLoss} | ECE=${b.ece} | All1X2=${b.overall1X2Accuracy}% | Sel1X2=${b.selective1X2Accuracy ?? 'N/A'}% (Cov=${b.coveragePct ?? 'N/A'}%)${deltaStr}`
  );
}

console.log('\n[7] Live Season 2026-27 (150 played matches):');
console.log(JSON.stringify(report.liveSummary, null, 2));
