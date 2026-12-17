// Module 6: Chronological Walk-Forward Backtesting Engine
// Strict protocol:
// 1. Warmup (2014-16) + TrainInit (2016-18) -> state initialization
// 2. Validation (2018-21, 1140 matches) -> hyperparameter selection, Bivariate ablation, Ensemble gate, Calibration fit, Confidence threshold tuning
// 3. FREEZE all parameters & thresholds
// 4. Independent 5-Season Out-of-Sample Test (2021-22..2025-26, 1900 matches) + Live 2026-27
// 5. Compare against Phase 1 Baselines (HomeBaseRate, Elo, SimpleDixonColes, ClosingOddsRef) with Bootstrap 95% CIs
import {
  bootstrapCI,
  brierScore,
  computeEceAndCurve,
  logLoss,
  rps,
  type BootstrapCI,
  type EvalMatch,
} from './core.ts';
import {
  EloBaselineModel,
  HomeBaseRateModel,
  predictClosingOddsBenchmark,
  SimpleDixonColesModel,
} from './baselines.ts';
import type {
  CalibrationParameters,
  CanonicalMatch,
  ConfidenceThresholds,
  IndividualModelOutput,
  KalmanHyperparams,
  MathPredictionOutput,
  OracleModelConfig,
  Outcome1X2,
  Probs1X2,
} from './contracts.ts';
import { OracleDataEngine } from './dataEngine.ts';
import { OracleFeatureEngine } from './featureEngine.ts';
import {
  blendScorelineMatrices,
  buildMathPredictionOutput,
  DEFAULT_KALMAN_HYPERPARAMS,
  DixonColesRollingModel,
  DynamicPoissonKalmanModel,
  EloPoissonModel,
  extractMatrixOutputs,
  predictBivariateFromLambdas,
} from './mathEngine.ts';
import { applyCalibration, fitMulticlassCalibration } from './calibrationEngine.ts';
import {
  assessMatchSelection,
  computeCompositeConfidence,
  tuneSelectionThresholdsOnValidation,
} from './confidenceEngine.ts';

export const SPLIT_CONFIG = {
  warmupSeasons: ['2014-15', '2015-16'],
  trainInitSeasons: ['2016-17', '2017-18'],
  validationSeasons: ['2018-19', '2019-20', '2020-21'],
  testSeasons: ['2021-22', '2022-23', '2023-24', '2024-25', '2025-26'],
  liveSeasons: ['2026-27'],
};

export interface WalkForwardRow {
  match: CanonicalMatch;
  mathOutput: MathPredictionOutput;
  calibratedProbs: Probs1X2;
  predictedOutcome: Outcome1X2;
  confidence: number;
  decision: 'PICK' | 'NO_BET';
  reasonCodes: string[];
}

export interface ModelComparisonRow {
  modelId: string;
  label: string;
  matches: number;
  overall1X2Accuracy: number;
  exactScoreAccuracy: number;
  rps: number;
  logLoss: number;
  brier: number;
  ece: number;
  rpsCi95: BootstrapCI;
}

export interface FullBacktestReport {
  generatedAt: string;
  dataVersionId: string;
  datasetHash: string;
  splits: typeof SPLIT_CONFIG;
  hyperparameterSearch: Array<{
    label: string;
    valRps: number;
    valLogLoss: number;
    valAcc: number;
  }>;
  validationComparison: ModelComparisonRow[];
  bivariateDecision: {
    valRpsKalman: number;
    valRpsBivariate: number;
    adopted: boolean;
    reason: string;
  };
  ensembleDecision: {
    bestSingleModelId: string;
    bestSingleValRps: number;
    bestSingleValLogLoss: number;
    ensembleWeights: Record<string, number>;
    ensembleValRps: number;
    ensembleValLogLoss: number;
    adopted: boolean;
    reason: string;
  };
  calibration: CalibrationParameters;
  selectionThresholds: ConfidenceThresholds;
  activeConfig: OracleModelConfig;
  testSummary: {
    seasons: string[];
    matches: number;
    overall1X2Accuracy: number;
    selective1X2Accuracy: number;
    coveragePct: number;
    exactScoreAccuracy: number;
    rps: number;
    logLoss: number;
    brier: number;
    ece: number;
    homeWinAccPicked: number;
    drawAccPicked: number;
    awayWinAccPicked: number;
    perSeason: Array<{
      season: string;
      matches: number;
      picked: number;
      coveragePct: number;
      overall1X2Accuracy: number;
      selective1X2Accuracy: number;
      exactScoreAccuracy: number;
      rps: number;
      logLoss: number;
    }>;
  };
  testVsBaselines: Array<{
    modelId: string;
    label: string;
    matches: number;
    overall1X2Accuracy: number;
    selective1X2Accuracy: number | null;
    coveragePct: number | null;
    rps: number;
    logLoss: number;
    brier: number;
    ece: number;
    rpsCi95: BootstrapCI;
    vsSimpleDixonColesDeltaRps: number | null;
    vsSimpleDixonColesCi95: BootstrapCI | null;
  }>;
  liveSummary: {
    season: string;
    finishedMatches: number;
    picked: number;
    coveragePct: number;
    overall1X2Accuracy: number;
    selective1X2Accuracy: number;
    exactScoreAccuracy: number;
    rps: number;
    logLoss: number;
  } | null;
  validationRows: WalkForwardRow[];
  testRows: WalkForwardRow[];
  liveRows: WalkForwardRow[];
  baselineDcTestRows: WalkForwardRow[];
}

function toEvalMatch(m: CanonicalMatch): EvalMatch {
  return {
    season: m.season,
    split: m.split,
    matchDateIso: m.matchDateIso,
    asOfIso: m.asOfIso,
    gwApprox: m.gwApprox,
    homeTeamId: m.homeTeamId,
    awayTeamId: m.awayTeamId,
    homeGoals: m.homeGoals ?? 0,
    awayGoals: m.awayGoals ?? 0,
    result: m.result ?? 'D',
    closingOddsH: m.closingOddsH,
    closingOddsD: m.closingOddsD,
    closingOddsA: m.closingOddsA,
  };
}

function evaluateProbStream(
  rows: Array<{
    probs: Probs1X2;
    actual: Outcome1X2;
    exactHit?: boolean;
  }>,
  modelId: string,
  label: string
): ModelComparisonRow {
  const n = rows.length;
  const rpsVals: number[] = [];
  let sumLl = 0;
  let sumBr = 0;
  let hits = 0;
  let exactHits = 0;
  const calPairs: Array<{ probs: Probs1X2; actual: Outcome1X2 }> = [];

  for (const r of rows) {
    const rv = rps(r.probs, r.actual);
    rpsVals.push(rv);
    sumLl += logLoss(r.probs, r.actual);
    sumBr += brierScore(r.probs, r.actual);
    const pred: Outcome1X2 =
      r.probs.h >= r.probs.d && r.probs.h >= r.probs.a
        ? 'H'
        : r.probs.d >= r.probs.a
        ? 'D'
        : 'A';
    if (pred === r.actual) hits++;
    if (r.exactHit) exactHits++;
    calPairs.push({ probs: r.probs, actual: r.actual });
  }
  const { ece } = computeEceAndCurve(calPairs, 10);
  const meanRps = n > 0 ? rpsVals.reduce((s, v) => s + v, 0) / n : 0;

  return {
    modelId,
    label,
    matches: n,
    overall1X2Accuracy: n > 0 ? Number(((hits / n) * 100).toFixed(2)) : 0,
    exactScoreAccuracy: n > 0 ? Number(((exactHits / n) * 100).toFixed(2)) : 0,
    rps: Number(meanRps.toFixed(5)),
    logLoss: n > 0 ? Number((sumLl / n).toFixed(5)) : 0,
    brier: n > 0 ? Number((sumBr / n).toFixed(5)) : 0,
    ece,
    rpsCi95: bootstrapCI(rpsVals, 1200, 20261217),
  };
}

/**
 * Runs chronological walk-forward across all finished canonical matches.
 * Refits DixonColesRollingModel strictly before each matchday date batch (zero leakage!).
 */
function runKalmanOnlyOnValidation(
  allFinished: CanonicalMatch[],
  hp: KalmanHyperparams
): { valRps: number; valLogLoss: number; valAcc: number } {
  const valSet = new Set(SPLIT_CONFIG.validationSeasons);
  const stopSeasons = new Set([...SPLIT_CONFIG.testSeasons, ...SPLIT_CONFIG.liveSeasons]);
  const kalman = new DynamicPoissonKalmanModel(hp);

  let n = 0;
  let sumRps = 0;
  let sumLl = 0;
  let hits = 0;

  // Group strictly by matchDateIso day so same-day matches do not leak into each other
  let idx = 0;
  while (idx < allFinished.length) {
    const dayKey = allFinished[idx].matchDateIso.slice(0, 10);
    const batch: CanonicalMatch[] = [];
    while (idx < allFinished.length && allFinished[idx].matchDateIso.slice(0, 10) === dayKey) {
      batch.push(allFinished[idx]);
      idx++;
    }
    if (batch.some((m) => stopSeasons.has(m.season))) break;

    if (valSet.has(batch[0].season)) {
      for (const m of batch) {
        const pred = kalman.predict(m);
        sumRps += rps(pred.output.probs1X2, m.result!);
        sumLl += logLoss(pred.output.probs1X2, m.result!);
        const top: Outcome1X2 =
          pred.output.probs1X2.h >= pred.output.probs1X2.d &&
          pred.output.probs1X2.h >= pred.output.probs1X2.a
            ? 'H'
            : pred.output.probs1X2.d >= pred.output.probs1X2.a
            ? 'D'
            : 'A';
        if (top === m.result) hits++;
        n++;
      }
    }
    for (const m of batch) kalman.update(m);
  }

  return {
    valRps: Number((sumRps / Math.max(1, n)).toFixed(5)),
    valLogLoss: Number((sumLl / Math.max(1, n)).toFixed(5)),
    valAcc: Number(((hits / Math.max(1, n)) * 100).toFixed(2)),
  };
}

export function runFullOracleWalkForward(rootDir = process.cwd()): FullBacktestReport {
  const dataEngine = new OracleDataEngine(rootDir);
  const featureEngine = new OracleFeatureEngine();
  const { matches, version } = dataEngine.loadCanonicalMatches();
  const finished = matches.filter(
    (m) => m.finished && m.homeGoals !== null && m.awayGoals !== null && m.result !== null
  );

  // ============================================================================
  // Step 1: Compact Hyperparameter Search STRICTLY on Validation (2018-21)
  // ============================================================================
  const candidates: Array<{ label: string; hp: KalmanHyperparams }> = [
    {
      label: 'Baseline Kalman (goals only)',
      hp: { ...DEFAULT_KALMAN_HYPERPARAMS, shotBlendWeight: 0, measurementNoiseScale: 1.0 },
    },
    {
      label: 'Kalman + Shots 20% + Scale 1.0',
      hp: { ...DEFAULT_KALMAN_HYPERPARAMS, shotBlendWeight: 0.20, measurementNoiseScale: 1.0 },
    },
    {
      label: 'Kalman + Shots 28% + Process 0.0055',
      hp: { ...DEFAULT_KALMAN_HYPERPARAMS, shotBlendWeight: 0.28, measurementNoiseScale: 0.92, processNoisePerMatch: 0.0055 },
    },
    {
      label: 'Kalman + Shots 35% + Process 0.0065',
      hp: { ...DEFAULT_KALMAN_HYPERPARAMS, shotBlendWeight: 0.35, measurementNoiseScale: 0.88, processNoisePerMatch: 0.0065 },
    },
  ];

  const searchResults = candidates.map((c) => ({
    label: c.label,
    hp: c.hp,
    ...runKalmanOnlyOnValidation(finished, c.hp),
  }));
  searchResults.sort((a, b) => a.valRps - b.valRps);
  const chosenHyperparams = searchResults[0].hp;

  // ============================================================================
  // Step 2: Run All 4 Independent Models Chronologically (Zero Leakage)
  // ============================================================================
  const kalmanModel = new DynamicPoissonKalmanModel(chosenHyperparams);
  const dcModel = new DixonColesRollingModel();
  const eloModel = new EloPoissonModel();

  // Phase 1 Baselines for exact head-to-head comparison on Test
  const p1Home = new HomeBaseRateModel();
  const p1Elo = new EloBaselineModel();
  const p1Dc = new SimpleDixonColesModel();

  interface RawCapturedMatch {
    match: CanonicalMatch;
    dataQuality: number;
    kalman: { matrix: number[][]; output: IndividualModelOutput; variance: number };
    dc: { matrix: number[][]; output: IndividualModelOutput };
    elo: { matrix: number[][]; output: IndividualModelOutput };
    biv: { matrix: number[][]; output: IndividualModelOutput };
    p1HomeProbs: Probs1X2;
    p1EloProbs: Probs1X2;
    p1DcProbs: Probs1X2;
  }

  const captured: RawCapturedMatch[] = [];
  const valSet = new Set(SPLIT_CONFIG.validationSeasons);
  const testSet = new Set(SPLIT_CONFIG.testSeasons);
  const liveSet = new Set(SPLIT_CONFIG.liveSeasons);

  let lastDcFitMonth = '';
  let idx = 0;
  const processedHistory: CanonicalMatch[] = [];

  while (idx < finished.length) {
    const dayKey = finished[idx].matchDateIso.slice(0, 10);
    const batch: CanonicalMatch[] = [];
    while (idx < finished.length && finished[idx].matchDateIso.slice(0, 10) === dayKey) {
      batch.push(finished[idx]);
      idx++;
    }

    const earliestAsOfMs = Math.min(...batch.map((m) => Date.parse(m.asOfIso)));
    const earliestAsOfIso = new Date(earliestAsOfMs).toISOString();
    // Strict temporal history strictly before earliest as_of in this day batch
    const cleanHistory = processedHistory.filter(
      (hm) => Date.parse(hm.matchDateIso) < earliestAsOfMs
    );
    dataEngine.assertZeroTemporalLeakage(cleanHistory, earliestAsOfIso, `backtest_${dayKey}`);

    const season = batch[0].season;
    const isEvalSeason = valSet.has(season) || testSet.has(season) || liveSet.has(season);

    // Refit rolling MLE models roughly every 14 days (or every new matchday batch in Test/Val) strictly before earliestAsOfMs
    const weekBucket = `${dayKey.slice(0, 7)}_${Math.floor(Number(dayKey.slice(8, 10)) / 7)}`;
    if (isEvalSeason && weekBucket !== lastDcFitMonth && cleanHistory.length >= 100) {
      dcModel.fit(cleanHistory, earliestAsOfMs);
      p1Dc.fit(cleanHistory.map(toEvalMatch), earliestAsOfMs);
      lastDcFitMonth = weekBucket;
    }

    if (isEvalSeason) {
      for (const m of batch) {
        const feat = featureEngine.extractMatchFeatures(m, cleanHistory);
        const kRes = kalmanModel.predict(m);
        const dRes = dcModel.predict(m);
        const eRes = eloModel.predict(m);
        const bRes = predictBivariateFromLambdas(
          kRes.output.lambdaHome,
          kRes.output.lambdaAway,
          0.14
        );

        const em = toEvalMatch(m);
        captured.push({
          match: m,
          dataQuality: feat.dataQualityScore,
          kalman: { matrix: kRes.matrix, output: kRes.output, variance: kRes.predictiveVariance },
          dc: dRes,
          elo: eRes,
          biv: bRes,
          p1HomeProbs: p1Home.predict().probs,
          p1EloProbs: p1Elo.predict(em).probs,
          p1DcProbs: p1Dc.predict(em).probs,
        });
      }
    }

    // Update sequential models ONLY after predicting the entire day batch
    for (const m of batch) {
      kalmanModel.update(m);
      eloModel.update(m);
      const em = toEvalMatch(m);
      p1Home.update(em);
      p1Elo.update(em);
      processedHistory.push(m);
    }
  }

  // ============================================================================
  // Step 3: Evaluate Independent Models & Ensemble strictly on Validation (2018-21)
  // ============================================================================
  const valCaptured = captured.filter((c) => valSet.has(c.match.season));

  const valKalmanEval = evaluateProbStream(
    valCaptured.map((c) => ({
      probs: c.kalman.output.probs1X2,
      actual: c.match.result!,
      exactHit:
        c.kalman.output.mostLikelyScore.homeGoals === c.match.homeGoals &&
        c.kalman.output.mostLikelyScore.awayGoals === c.match.awayGoals,
    })),
    'kalman_poisson',
    'Dynamic Poisson Kalman'
  );
  const valDcEval = evaluateProbStream(
    valCaptured.map((c) => ({
      probs: c.dc.output.probs1X2,
      actual: c.match.result!,
      exactHit:
        c.dc.output.mostLikelyScore.homeGoals === c.match.homeGoals &&
        c.dc.output.mostLikelyScore.awayGoals === c.match.awayGoals,
    })),
    'dixon_coles',
    'Dixon-Coles Rolling MLE'
  );
  const valEloEval = evaluateProbStream(
    valCaptured.map((c) => ({
      probs: c.elo.output.probs1X2,
      actual: c.match.result!,
      exactHit:
        c.elo.output.mostLikelyScore.homeGoals === c.match.homeGoals &&
        c.elo.output.mostLikelyScore.awayGoals === c.match.awayGoals,
    })),
    'elo_poisson',
    'Elo-Poisson'
  );
  const valBivEval = evaluateProbStream(
    valCaptured.map((c) => ({
      probs: c.biv.output.probs1X2,
      actual: c.match.result!,
      exactHit:
        c.biv.output.mostLikelyScore.homeGoals === c.match.homeGoals &&
        c.biv.output.mostLikelyScore.awayGoals === c.match.awayGoals,
    })),
    'bivariate_poisson',
    'Bivariate Poisson'
  );

  const bivariateAdopted =
    valBivEval.rps < valKalmanEval.rps - 0.0003 &&
    valBivEval.logLoss < valKalmanEval.logLoss - 0.0005;

  const singleModels = [valKalmanEval, valDcEval, valEloEval, ...(bivariateAdopted ? [valBivEval] : [])];
  singleModels.sort((a, b) => a.rps - b.rps);
  const bestSingle = singleModels[0];

  // Test candidate ensembles on Validation ONLY
  const weightCandidates: Array<Record<string, number>> = [
    { kalman_poisson: 0.15, dixon_coles: 0.70, elo_poisson: 0.15 },
    { kalman_poisson: 0.10, dixon_coles: 0.75, elo_poisson: 0.15 },
    { kalman_poisson: 0.15, dixon_coles: 0.65, elo_poisson: 0.20 },
    { kalman_poisson: 0.20, dixon_coles: 0.65, elo_poisson: 0.15 },
    { kalman_poisson: 0.25, dixon_coles: 0.65, elo_poisson: 0.10 },
    { kalman_poisson: 0.30, dixon_coles: 0.50, elo_poisson: 0.20 },
    { kalman_poisson: 0.15, dixon_coles: 0.85, elo_poisson: 0 },
  ];

  let bestEnsemble = {
    weights: weightCandidates[0],
    evalRow: { ...valKalmanEval, rps: 1.0, logLoss: 10.0 },
  };

  for (const w of weightCandidates) {
    const ensRows = valCaptured.map((c) => {
      const mat = blendScorelineMatrices([
        { matrix: c.kalman.matrix, weight: w.kalman_poisson || 0 },
        { matrix: c.dc.matrix, weight: w.dixon_coles || 0 },
        { matrix: c.elo.matrix, weight: w.elo_poisson || 0 },
      ]);
      const ext = extractMatrixOutputs(mat);
      return {
        probs: ext.probs1X2,
        actual: c.match.result!,
        exactHit:
          ext.mostLikelyScore.homeGoals === c.match.homeGoals &&
          ext.mostLikelyScore.awayGoals === c.match.awayGoals,
      };
    });
    const ev = evaluateProbStream(ensRows, 'ensemble', 'Validation Ensemble');
    if (ev.rps < bestEnsemble.evalRow.rps) {
      bestEnsemble = { weights: w, evalRow: ev };
    }
  }

  const ensembleAdopted =
    bestEnsemble.evalRow.rps < bestSingle.rps - 0.0001 ||
    (bestEnsemble.evalRow.rps <= bestSingle.rps &&
      bestEnsemble.evalRow.logLoss < bestSingle.logLoss - 0.0005);

  const chosenStrategy: OracleModelConfig['activeStrategy'] = ensembleAdopted
    ? 'ensemble'
    : (bestSingle.modelId as OracleModelConfig['activeStrategy']);

  const chosenWeights: Record<string, number> = ensembleAdopted
    ? bestEnsemble.weights
    : { [bestSingle.modelId]: 1 };

  const assembleMathForCaptured = (c: RawCapturedMatch): MathPredictionOutput => {
    const components = [c.kalman.output, c.dc.output, c.elo.output, c.biv.output];
    const wK = chosenWeights.kalman_poisson || 0;
    const wD = chosenWeights.dixon_coles || 0;
    const wE = chosenWeights.elo_poisson || 0;
    const wB = chosenWeights.bivariate_poisson || 0;
    const totalW = Math.max(1e-6, wK + wD + wE + wB);

    const matrix = blendScorelineMatrices([
      { matrix: c.kalman.matrix, weight: wK },
      { matrix: c.dc.matrix, weight: wD },
      { matrix: c.elo.matrix, weight: wE },
      { matrix: c.biv.matrix, weight: wB },
    ]);

    const lamH =
      (wK * c.kalman.output.lambdaHome +
        wD * c.dc.output.lambdaHome +
        wE * c.elo.output.lambdaHome +
        wB * c.biv.output.lambdaHome) /
      totalW;
    const lamA =
      (wK * c.kalman.output.lambdaAway +
        wD * c.dc.output.lambdaAway +
        wE * c.elo.output.lambdaAway +
        wB * c.biv.output.lambdaAway) /
      totalW;

    const unc =
      (wK * c.kalman.variance + wD * c.dc.output.uncertainty + wE * 0.06) / totalW;

    return buildMathPredictionOutput({
      match: c.match,
      modelId: chosenStrategy,
      matrix,
      lambdaHome: lamH,
      lambdaAway: lamA,
      predictiveUncertainty: unc,
      componentModels: components,
    });
  };

  // ============================================================================
  // Step 4: Fit Multiclass Calibration & Tune Confidence Thresholds STRICTLY on Validation
  // ============================================================================
  const valMath = valCaptured.map((c) => ({
    c,
    math: assembleMathForCaptured(c),
  }));

  const calibration = fitMulticlassCalibration(
    valMath.map((r) => ({
      rawProbs: r.math.rawProbs1X2,
      actual: r.c.match.result!,
    })),
    'validation_2018_2021'
  );

  const selectionThresholds = tuneSelectionThresholdsOnValidation(
    valMath.map((r) => ({
      calibratedProbs: applyCalibration(r.math.rawProbs1X2, calibration),
      predictiveUncertainty: r.math.predictiveUncertainty,
      modelAgreement: r.math.modelAgreement,
      dataQualityScore: r.c.dataQuality,
      actualOutcome: r.c.match.result!,
    })),
    'validation_2018_2021'
  );

  // ============================================================================
  // Step 5: FREEZE Config & Evaluate Once on Independent 5-Season Test + Live
  // ============================================================================
  const scoreRow = (c: RawCapturedMatch, math: MathPredictionOutput): WalkForwardRow => {
    const sel = assessMatchSelection({
      rawProbs1X2: math.rawProbs1X2,
      calibration,
      thresholds: selectionThresholds,
      predictiveUncertainty: math.predictiveUncertainty,
      modelAgreement: math.modelAgreement,
      dataQualityScore: c.dataQuality,
    });
    return {
      match: c.match,
      mathOutput: math,
      calibratedProbs: sel.calibratedProbs1X2,
      predictedOutcome: sel.predictedOutcome,
      confidence: sel.confidence,
      decision: sel.decision,
      reasonCodes: sel.reasonCodes,
    };
  };

  const validationRows = valMath.map((r) => scoreRow(r.c, r.math));
  const testCaptured = captured.filter((c) => testSet.has(c.match.season));
  const liveCaptured = captured.filter((c) => liveSet.has(c.match.season));

  const testRows = testCaptured.map((c) => scoreRow(c, assembleMathForCaptured(c)));
  const liveRows = liveCaptured.map((c) => scoreRow(c, assembleMathForCaptured(c)));

  // Baseline DC rows (v1.0.0) for registry & rollback parity
  const baselineDcTestRows: WalkForwardRow[] = testCaptured.map((c) => {
    const math = buildMathPredictionOutput({
      match: c.match,
      modelId: 'simple_dixon_coles_v1',
      matrix: c.dc.matrix,
      lambdaHome: c.dc.output.lambdaHome,
      lambdaAway: c.dc.output.lambdaAway,
      predictiveUncertainty: c.dc.output.uncertainty,
      componentModels: [c.dc.output],
    });
    const comp = computeCompositeConfidence({
      calibratedProbs: c.p1DcProbs,
      predictiveUncertainty: math.predictiveUncertainty,
      modelAgreement: 1,
      dataQualityScore: c.dataQuality,
    });
    return {
      match: c.match,
      mathOutput: math,
      calibratedProbs: c.p1DcProbs,
      predictedOutcome: comp.predictedOutcome,
      confidence: comp.confidence,
      decision: comp.confidence >= selectionThresholds.minConfidenceScore ? 'PICK' : 'NO_BET',
      reasonCodes: ['BASELINE_V1_COMPARISON'],
    };
  });

  // Summarize Test metrics
  const summarizeGroup = (rows: WalkForwardRow[]) => {
    const n = rows.length;
    const picked = rows.filter((r) => r.decision === 'PICK');
    const allHits = rows.filter((r) => r.predictedOutcome === r.match.result).length;
    const pickedHits = picked.filter((r) => r.predictedOutcome === r.match.result).length;
    const exactHits = rows.filter(
      (r) =>
        r.mathOutput.mostLikelyScore.homeGoals === r.match.homeGoals &&
        r.mathOutput.mostLikelyScore.awayGoals === r.match.awayGoals
    ).length;

    const rpsVals = rows.map((r) => rps(r.calibratedProbs, r.match.result!));
    const llVals = rows.map((r) => logLoss(r.calibratedProbs, r.match.result!));
    const brVals = rows.map((r) => brierScore(r.calibratedProbs, r.match.result!));
    const { ece } = computeEceAndCurve(
      rows.map((r) => ({ probs: r.calibratedProbs, actual: r.match.result! })),
      10
    );

    const byPickedOutcome = (o: Outcome1X2) => {
      const sub = picked.filter((r) => r.predictedOutcome === o);
      const h = sub.filter((r) => r.match.result === o).length;
      return sub.length > 0 ? Number(((h / sub.length) * 100).toFixed(2)) : 0;
    };

    return {
      matches: n,
      picked: picked.length,
      coveragePct: n > 0 ? Number(((picked.length / n) * 100).toFixed(2)) : 0,
      overall1X2Accuracy: n > 0 ? Number(((allHits / n) * 100).toFixed(2)) : 0,
      selective1X2Accuracy:
        picked.length > 0 ? Number(((pickedHits / picked.length) * 100).toFixed(2)) : 0,
      exactScoreAccuracy: n > 0 ? Number(((exactHits / n) * 100).toFixed(2)) : 0,
      rps: n > 0 ? Number((rpsVals.reduce((s, v) => s + v, 0) / n).toFixed(5)) : 0,
      logLoss: n > 0 ? Number((llVals.reduce((s, v) => s + v, 0) / n).toFixed(5)) : 0,
      brier: n > 0 ? Number((brVals.reduce((s, v) => s + v, 0) / n).toFixed(5)) : 0,
      ece,
      homeWinAccPicked: byPickedOutcome('H'),
      drawAccPicked: byPickedOutcome('D'),
      awayWinAccPicked: byPickedOutcome('A'),
    };
  };

  const valSummaryStats = summarizeGroup(validationRows);
  const testSummaryStats = summarizeGroup(testRows);

  const perSeasonTest = SPLIT_CONFIG.testSeasons.map((season) => {
    const sRows = testRows.filter((r) => r.match.season === season);
    const st = summarizeGroup(sRows);
    return {
      season,
      matches: st.matches,
      picked: st.picked,
      coveragePct: st.coveragePct,
      overall1X2Accuracy: st.overall1X2Accuracy,
      selective1X2Accuracy: st.selective1X2Accuracy,
      exactScoreAccuracy: st.exactScoreAccuracy,
      rps: st.rps,
      logLoss: st.logLoss,
    };
  });

  // Head-to-head comparison vs Phase 1 baselines on exact same 1,900 Test matches
  const buildBaselineComparison = (
    modelId: string,
    label: string,
    getProbs: (c: RawCapturedMatch) => Probs1X2 | null,
    selAcc: number | null,
    covPct: number | null
  ) => {
    const valid = testCaptured
      .map((c, idxRow) => ({ c, p: getProbs(c), oracleRow: testRows[idxRow] }))
      .filter((x): x is { c: RawCapturedMatch; p: Probs1X2; oracleRow: WalkForwardRow } => x.p !== null);

    const ev = evaluateProbStream(
      valid.map((x) => ({ probs: x.p, actual: x.c.match.result! })),
      modelId,
      label
    );

    let vsDcDelta: number | null = null;
    let vsDcCi: BootstrapCI | null = null;
    if (modelId !== 'simple_dixon_coles') {
      const pairedDiffs = valid.map(
        (x) => rps(x.p, x.c.match.result!) - rps(x.c.p1DcProbs, x.c.match.result!)
      );
      const ci = bootstrapCI(pairedDiffs, 1200, 20261217);
      vsDcDelta = ci.mean;
      vsDcCi = ci;
    }

    return {
      modelId,
      label,
      matches: ev.matches,
      overall1X2Accuracy: ev.overall1X2Accuracy,
      selective1X2Accuracy: selAcc,
      coveragePct: covPct,
      rps: ev.rps,
      logLoss: ev.logLoss,
      brier: ev.brier,
      ece: ev.ece,
      rpsCi95: ev.rpsCi95,
      vsSimpleDixonColesDeltaRps: vsDcDelta,
      vsSimpleDixonColesCi95: vsDcCi,
    };
  };

  const testVsBaselines = [
    buildBaselineComparison(
      'oracle_final',
      'EPL Oracle Final (Kalman+DC+Calibrated)',
      (_, ) => null, // populated below cleanly
      testSummaryStats.selective1X2Accuracy,
      testSummaryStats.coveragePct
    ),
  ];
  // Recompute oracle_final properly using testRows directly
  testVsBaselines[0] = buildBaselineComparison(
    'oracle_final',
    'EPL Oracle Final (Kalman + DC + Calibrated)',
    (c) => {
      const row = testRows.find((r) => r.match.matchKey === c.match.matchKey);
      return row ? row.calibratedProbs : c.kalman.output.probs1X2;
    },
    testSummaryStats.selective1X2Accuracy,
    testSummaryStats.coveragePct
  );
  testVsBaselines.push(
    buildBaselineComparison(
      'simple_dixon_coles',
      'Phase 1 Baseline: Simple Dixon-Coles',
      (c) => c.p1DcProbs,
      null,
      null
    ),
    buildBaselineComparison(
      'elo_baseline',
      'Phase 1 Baseline: Elo',
      (c) => c.p1EloProbs,
      null,
      null
    ),
    buildBaselineComparison(
      'home_base_rate',
      'Phase 1 Baseline: Rolling Home Base Rate',
      (c) => c.p1HomeProbs,
      null,
      null
    ),
    buildBaselineComparison(
      'closing_odds_ref',
      'Reference Benchmark: Closing Market Odds (De-vigged)',
      (c) => predictClosingOddsBenchmark(toEvalMatch(c.match))?.probs || null,
      null,
      null
    )
  );

  const liveStats = liveRows.length > 0 ? summarizeGroup(liveRows) : null;

  const activeConfig: OracleModelConfig = {
    modelVersion: 'v2.0.0-oracle-kalman-dc',
    description:
      'Dynamic Poisson State-Space Kalman Filter + Dixon-Coles Uncertainty Matrix + Multiclass Calibration + Validation-Tuned Selection',
    activeStrategy: chosenStrategy,
    ensembleWeights: chosenWeights,
    kalman: chosenHyperparams,
    calibration,
    selection: selectionThresholds,
    createdAt: new Date().toISOString(),
    validationSummary: {
      seasons: SPLIT_CONFIG.validationSeasons,
      matches: valSummaryStats.matches,
      overallAccuracy: valSummaryStats.overall1X2Accuracy,
      selectiveAccuracy: valSummaryStats.selective1X2Accuracy,
      coveragePct: valSummaryStats.coveragePct,
      rps: valSummaryStats.rps,
      logLoss: valSummaryStats.logLoss,
      brier: valSummaryStats.brier,
      ece: valSummaryStats.ece,
      exactScoreAccuracy: valSummaryStats.exactScoreAccuracy,
    },
    testSummary: {
      seasons: SPLIT_CONFIG.testSeasons,
      matches: testSummaryStats.matches,
      overallAccuracy: testSummaryStats.overall1X2Accuracy,
      selectiveAccuracy: testSummaryStats.selective1X2Accuracy,
      coveragePct: testSummaryStats.coveragePct,
      rps: testSummaryStats.rps,
      logLoss: testSummaryStats.logLoss,
      brier: testSummaryStats.brier,
      ece: testSummaryStats.ece,
      exactScoreAccuracy: testSummaryStats.exactScoreAccuracy,
    },
  };

  return {
    generatedAt: new Date().toISOString(),
    dataVersionId: version.versionId,
    datasetHash: version.datasetHash,
    splits: SPLIT_CONFIG,
    hyperparameterSearch: searchResults.map((s) => ({
      label: s.label,
      valRps: s.valRps,
      valLogLoss: s.valLogLoss,
      valAcc: s.valAcc,
    })),
    validationComparison: [
      valKalmanEval,
      valDcEval,
      valEloEval,
      valBivEval,
      bestEnsemble.evalRow,
    ],
    bivariateDecision: {
      valRpsKalman: valKalmanEval.rps,
      valRpsBivariate: valBivEval.rps,
      adopted: bivariateAdopted,
      reason: bivariateAdopted
        ? 'Bivariate Poisson improved both Validation RPS and Log-Loss over Kalman Poisson.'
        : `Rejected: Validation RPS (${valBivEval.rps}) did not improve over Dynamic Poisson Kalman (${valKalmanEval.rps}).`,
    },
    ensembleDecision: {
      bestSingleModelId: bestSingle.modelId,
      bestSingleValRps: bestSingle.rps,
      bestSingleValLogLoss: bestSingle.logLoss,
      ensembleWeights: bestEnsemble.weights,
      ensembleValRps: bestEnsemble.evalRow.rps,
      ensembleValLogLoss: bestEnsemble.evalRow.logLoss,
      adopted: ensembleAdopted,
      reason: ensembleAdopted
        ? `Adopted Ensemble (${JSON.stringify(bestEnsemble.weights)}): beat best single model (${bestSingle.modelId}) on Validation RPS (${bestEnsemble.evalRow.rps} vs ${bestSingle.rps}).`
        : `Kept single model ${bestSingle.modelId}: Ensemble did not materially beat it on Validation.`,
    },
    calibration,
    selectionThresholds,
    activeConfig,
    testSummary: {
      seasons: SPLIT_CONFIG.testSeasons,
      matches: testSummaryStats.matches,
      overall1X2Accuracy: testSummaryStats.overall1X2Accuracy,
      selective1X2Accuracy: testSummaryStats.selective1X2Accuracy,
      coveragePct: testSummaryStats.coveragePct,
      exactScoreAccuracy: testSummaryStats.exactScoreAccuracy,
      rps: testSummaryStats.rps,
      logLoss: testSummaryStats.logLoss,
      brier: testSummaryStats.brier,
      ece: testSummaryStats.ece,
      homeWinAccPicked: testSummaryStats.homeWinAccPicked,
      drawAccPicked: testSummaryStats.drawAccPicked,
      awayWinAccPicked: testSummaryStats.awayWinAccPicked,
      perSeason: perSeasonTest,
    },
    testVsBaselines,
    liveSummary: liveStats
      ? {
          season: SPLIT_CONFIG.liveSeasons[0],
          finishedMatches: liveStats.matches,
          picked: liveStats.picked,
          coveragePct: liveStats.coveragePct,
          overall1X2Accuracy: liveStats.overall1X2Accuracy,
          selective1X2Accuracy: liveStats.selective1X2Accuracy,
          exactScoreAccuracy: liveStats.exactScoreAccuracy,
          rps: liveStats.rps,
          logLoss: liveStats.logLoss,
        }
      : null,
    validationRows,
    testRows,
    liveRows,
    baselineDcTestRows,
  };
}
