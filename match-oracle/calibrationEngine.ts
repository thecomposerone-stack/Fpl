// Module 4: Probability Calibration Engine
// Multiclass Temperature + Class-Bias Scaling fitted STRICTLY on Validation data (never Test!).
// Only adopted if it strictly improves Validation Log-Loss & RPS without harming calibration.
import { computeEceAndCurve, logLoss, normalizeProbs, rps } from './core.ts';
import type { CalibrationParameters, Outcome1X2, Probs1X2 } from './contracts.ts';

export function applyCalibration(
  rawProbs: Probs1X2,
  params: Pick<CalibrationParameters, 'method' | 'temperature' | 'biasH' | 'biasD' | 'biasA'>
): Probs1X2 {
  const p = normalizeProbs(rawProbs);
  if (params.method === 'identity') return p;

  const invT = 1 / Math.max(0.45, Math.min(2.5, params.temperature));
  const lH = Math.log(p.h) * invT + params.biasH;
  const lD = Math.log(p.d) * invT + params.biasD;
  const lA = Math.log(p.a) * invT + params.biasA;
  const m = Math.max(lH, lD, lA);
  const eH = Math.exp(lH - m);
  const eD = Math.exp(lD - m);
  const eA = Math.exp(lA - m);
  const s = eH + eD + eA;
  return { h: eH / s, d: eD / s, a: eA / s };
}

export function fitMulticlassCalibration(
  valSamples: Array<{ rawProbs: Probs1X2; actual: Outcome1X2 }>,
  splitLabel = 'validation_2018_2021'
): CalibrationParameters {
  if (valSamples.length < 50) {
    return {
      method: 'identity',
      temperature: 1,
      biasH: 0,
      biasD: 0,
      biasA: 0,
      fittedOnSplit: splitLabel,
      fittedSamples: valSamples.length,
      valLogLossBefore: 0,
      valLogLossAfter: 0,
      valRpsBefore: 0,
      valRpsAfter: 0,
      valEceBefore: 0,
      valEceAfter: 0,
      adopted: false,
    };
  }

  const evalSet = (pSet: {
    method: 'identity' | 'temperature_bias';
    temperature: number;
    biasH: number;
    biasD: number;
    biasA: number;
  }) => {
    let ll = 0;
    let r = 0;
    const pairs: Array<{ probs: Probs1X2; actual: Outcome1X2 }> = [];
    for (const row of valSamples) {
      const cal = applyCalibration(row.rawProbs, pSet);
      ll += logLoss(cal, row.actual);
      r += rps(cal, row.actual);
      pairs.push({ probs: cal, actual: row.actual });
    }
    const { ece } = computeEceAndCurve(pairs, 10);
    return {
      ll: ll / valSamples.length,
      rps: r / valSamples.length,
      ece,
    };
  };

  const baseline = evalSet({
    method: 'identity',
    temperature: 1,
    biasH: 0,
    biasD: 0,
    biasA: 0,
  });

  // Coordinate-descent grid search strictly on Validation for temperature & small draw/away bias
  let best = {
    temperature: 1,
    biasH: 0,
    biasD: 0,
    biasA: 0,
    ll: baseline.ll,
    rps: baseline.rps,
    ece: baseline.ece,
  };

  for (let T = 0.98; T <= 1.38; T += 0.04) {
    for (let bD = -0.08; bD <= 0.08; bD += 0.04) {
      for (let bA = -0.06; bA <= 0.06; bA += 0.03) {
        const res = evalSet({
          method: 'temperature_bias',
          temperature: Number(T.toFixed(3)),
          biasH: 0,
          biasD: Number(bD.toFixed(3)),
          biasA: Number(bA.toFixed(3)),
        });
        // Joint strictly proper + calibration objective: LogLoss + 1.5*RPS + 0.4*ECE
        const obj = res.ll + 1.5 * res.rps + 0.4 * res.ece;
        const bestObj = best.ll + 1.5 * best.rps + 0.4 * best.ece;
        if (obj < bestObj - 1e-6) {
          best = {
            temperature: Number(T.toFixed(3)),
            biasH: 0,
            biasD: Number(bD.toFixed(3)),
            biasA: Number(bA.toFixed(3)),
            ll: res.ll,
            rps: res.rps,
            ece: res.ece,
          };
        }
      }
    }
  }

  const adopted =
    best.ll < baseline.ll - 0.0025 &&
    best.rps <= baseline.rps - 0.0004 &&
    best.ece <= baseline.ece + 0.001;

  return {
    method: adopted ? 'temperature_bias' : 'identity',
    temperature: adopted ? best.temperature : 1,
    biasH: 0,
    biasD: adopted ? best.biasD : 0,
    biasA: adopted ? best.biasA : 0,
    fittedOnSplit: splitLabel,
    fittedSamples: valSamples.length,
    valLogLossBefore: Number(baseline.ll.toFixed(5)),
    valLogLossAfter: Number((adopted ? best.ll : baseline.ll).toFixed(5)),
    valRpsBefore: Number(baseline.rps.toFixed(5)),
    valRpsAfter: Number((adopted ? best.rps : baseline.rps).toFixed(5)),
    valEceBefore: Number(baseline.ece.toFixed(5)),
    valEceAfter: Number((adopted ? best.ece : baseline.ece).toFixed(5)),
    adopted,
  };
}
