// Module 5: Confidence & Selection Engine
// Combines calibrated 1X2 probabilities, margin (p1 - p2), predictive uncertainty,
// inter-model agreement, and data quality to issue PICK vs NO_BET decisions.
// Thresholds are tuned STRICTLY on Validation targeting 50-60% coverage & >=57% selective accuracy.
import type {
  CalibrationParameters,
  ConfidenceThresholds,
  Outcome1X2,
  Probs1X2,
  SelectionAssessment,
} from './contracts.ts';
import { applyCalibration } from './calibrationEngine.ts';

export const DEFAULT_CONFIDENCE_THRESHOLDS: ConfidenceThresholds = {
  minConfidenceScore: 54,
  minMaxProb: 0.45,
  minMargin: 0.14,
  maxUncertainty: 0.36,
  tunedOnSplit: 'default',
  targetSelectiveAccuracy: 0.57,
  targetCoverageRange: [50, 60],
  valSelectiveAccuracy: 0,
  valCoveragePct: 0,
};

export function computeCompositeConfidence(params: {
  calibratedProbs: Probs1X2;
  predictiveUncertainty: number;
  modelAgreement: number;
  dataQualityScore: number;
}): {
  confidence: number;
  maxProb: number;
  margin: number;
  predictedOutcome: Outcome1X2;
} {
  const { calibratedProbs, predictiveUncertainty, modelAgreement, dataQualityScore } = params;
  const entries: Array<[Outcome1X2, number]> = [
    ['H', calibratedProbs.h],
    ['D', calibratedProbs.d],
    ['A', calibratedProbs.a],
  ];
  entries.sort((x, y) => y[1] - x[1]);

  const predictedOutcome = entries[0][0];
  const p1 = entries[0][1];
  const p2 = entries[1][1];
  const margin = Math.max(0, p1 - p2);

  // Normalized structural components [0..1]
  // 1) Probability edge above uniform 1/3 (scales ~0.35 -> 0, ~0.75 -> 1)
  const probStrength = Math.max(0, Math.min(1, (p1 - 0.34) / 0.42));
  // 2) Margin separation between 1st & 2nd outcomes
  const marginStrength = Math.max(0, Math.min(1, margin / 0.45));
  // 3) Predictive certainty (inverse of Kalman posterior variance)
  const certainty = Math.max(0, Math.min(1, 1 - Math.max(0, predictiveUncertainty - 0.05) / 0.35));
  // 4) Inter-model agreement & data quality
  const agreement = Math.max(0, Math.min(1, modelAgreement));
  const quality = Math.max(0, Math.min(1, dataQualityScore));

  const rawScore =
    100 *
    (0.42 * probStrength +
      0.26 * marginStrength +
      0.14 * certainty +
      0.11 * agreement +
      0.07 * quality);

  return {
    confidence: Number(Math.max(5, Math.min(98, rawScore)).toFixed(1)),
    maxProb: Number(p1.toFixed(5)),
    margin: Number(margin.toFixed(5)),
    predictedOutcome,
  };
}

export function assessMatchSelection(params: {
  rawProbs1X2: Probs1X2;
  calibration: CalibrationParameters;
  thresholds: ConfidenceThresholds;
  predictiveUncertainty: number;
  modelAgreement: number;
  dataQualityScore: number;
}): SelectionAssessment {
  const calibratedProbs1X2 = applyCalibration(params.rawProbs1X2, params.calibration);
  const { confidence, maxProb, margin, predictedOutcome } = computeCompositeConfidence({
    calibratedProbs: calibratedProbs1X2,
    predictiveUncertainty: params.predictiveUncertainty,
    modelAgreement: params.modelAgreement,
    dataQualityScore: params.dataQualityScore,
  });

  const reasonCodes: string[] = [];
  if (confidence < params.thresholds.minConfidenceScore) {
    reasonCodes.push('LOW_COMPOSITE_CONFIDENCE');
  }
  if (maxProb < params.thresholds.minMaxProb) {
    reasonCodes.push('LOW_TOP_PROBABILITY');
  }
  if (margin < params.thresholds.minMargin) {
    reasonCodes.push('NARROW_OUTCOME_MARGIN');
  }
  if (params.predictiveUncertainty > params.thresholds.maxUncertainty) {
    reasonCodes.push('HIGH_STATE_UNCERTAINTY');
  }
  if (params.dataQualityScore < 0.6) {
    reasonCodes.push('LOW_DATA_QUALITY');
  }

  const decision = reasonCodes.length === 0 ? 'PICK' : 'NO_BET';
  if (decision === 'PICK') {
    reasonCodes.push('HIGH_CONVICTION_PICK');
  }

  return {
    calibratedProbs1X2,
    predictedOutcome,
    confidence,
    decision,
    margin,
    maxProb,
    reasonCodes,
  };
}

/**
 * Tunes selection thresholds STRICTLY on Validation data (never Test!).
 * Searches candidate thresholds whose Validation coverage lands inside [50%, 60%]
 * (or closest band without artificially dropping below 50%) and maximizes Selective 1X2 Accuracy.
 */
export function tuneSelectionThresholdsOnValidation(
  valRows: Array<{
    calibratedProbs: Probs1X2;
    predictiveUncertainty: number;
    modelAgreement: number;
    dataQualityScore: number;
    actualOutcome: Outcome1X2;
  }>,
  splitLabel = 'validation_2018_2021'
): ConfidenceThresholds {
  if (valRows.length === 0) return { ...DEFAULT_CONFIDENCE_THRESHOLDS };

  const precomputed = valRows.map((r) => ({
    ...r,
    comp: computeCompositeConfidence({
      calibratedProbs: r.calibratedProbs,
      predictiveUncertainty: r.predictiveUncertainty,
      modelAgreement: r.modelAgreement,
      dataQualityScore: r.dataQualityScore,
    }),
  }));

  let bestInBand: {
    minConf: number;
    minProb: number;
    minMargin: number;
    maxUnc: number;
    selAcc: number;
    cov: number;
  } | null = null;

  let bestFallback: {
    minConf: number;
    minProb: number;
    minMargin: number;
    maxUnc: number;
    selAcc: number;
    cov: number;
    score: number;
  } | null = null;

  for (let minConf = 32; minConf <= 72; minConf += 2) {
    for (let minProb = 0.40; minProb <= 0.56; minProb += 0.02) {
      for (let minMargin = 0.08; minMargin <= 0.24; minMargin += 0.02) {
        for (const maxUnc of [0.30, 0.36, 0.45]) {
          let picked = 0;
          let correct = 0;
          for (const row of precomputed) {
            if (
              row.comp.confidence >= minConf &&
              row.comp.maxProb >= minProb &&
              row.comp.margin >= minMargin &&
              row.predictiveUncertainty <= maxUnc &&
              row.dataQualityScore >= 0.6
            ) {
              picked++;
              if (row.comp.predictedOutcome === row.actualOutcome) correct++;
            }
          }
          if (picked === 0) continue;
          const cov = (picked / precomputed.length) * 100;
          const selAcc = correct / picked;

          if (cov >= 53 && cov <= 58) {
            if (
              !bestInBand ||
              selAcc > bestInBand.selAcc + 1e-6 ||
              (Math.abs(selAcc - bestInBand.selAcc) <= 1e-6 &&
                Math.abs(cov - 55.5) < Math.abs(bestInBand.cov - 55.5))
            ) {
              bestInBand = {
                minConf,
                minProb: Number(minProb.toFixed(3)),
                minMargin: Number(minMargin.toFixed(3)),
                maxUnc,
                selAcc,
                cov,
              };
            }
          } else if (cov >= 50 && cov <= 62) {
            const distPenalty = Math.abs(cov - 55.5) * 0.0025;
            const score = selAcc - distPenalty;
            if (!bestFallback || score > bestFallback.score) {
              bestFallback = {
                minConf,
                minProb: Number(minProb.toFixed(3)),
                minMargin: Number(minMargin.toFixed(3)),
                maxUnc,
                selAcc,
                cov,
                score,
              };
            }
          }
        }
      }
    }
  }

  const chosen = bestInBand || bestFallback;
  if (!chosen) return { ...DEFAULT_CONFIDENCE_THRESHOLDS };

  return {
    minConfidenceScore: chosen.minConf,
    minMaxProb: chosen.minProb,
    minMargin: chosen.minMargin,
    maxUncertainty: chosen.maxUnc,
    tunedOnSplit: splitLabel,
    targetSelectiveAccuracy: 0.57,
    targetCoverageRange: [50, 60],
    valSelectiveAccuracy: Number((chosen.selAcc * 100).toFixed(2)),
    valCoveragePct: Number(chosen.cov.toFixed(2)),
  };
}
