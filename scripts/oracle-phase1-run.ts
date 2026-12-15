// Match Oracle — Phase 1 Deterministic Walk-Forward Evaluator (DEV SEASONS ONLY: 2016/17–2023/24)
// Enforces SEALED_GUARD so 2024/25, 2025/26, and 2026/27 are NEVER read or scored.
// Run: npx tsx scripts/oracle-phase1-run.ts
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  assertNoTemporalLeakage,
  bootstrapCI,
  brierScore,
  computeEceAndCurve,
  filterAllowedMatches,
  logLoss,
  maeGoalDiff,
  minDetectableRpsDiff,
  rps,
  type EvalMatch,
  type Outcome1X2,
  type Probs1X2,
} from '../match-oracle/core.ts';
import {
  EloBaselineModel,
  HomeBaseRateModel,
  SimpleDixonColesModel,
  predictClosingOddsBenchmark,
} from '../match-oracle/baselines.ts';

const SEED = 20261215;
const BOOT_ITERS = 1500;
const OUT_RESULTS = path.resolve('data/processed/phase1_results.json');
const EXP_LOG = path.resolve('experiments/LOG.md');

interface MatchEvalRecord {
  season: string;
  gw: number;
  actual: Outcome1X2;
  actualGd: number;
  probs: Probs1X2;
  expGd: number;
  rps: number;
  logLoss: number;
  brier: number;
}

function summarize(records: MatchEvalRecord[], seedOffset: number) {
  const n = records.length;
  const rpsVals = records.map((r) => r.rps);
  const llVals = records.map((r) => r.logLoss);
  const brVals = records.map((r) => r.brier);
  const { ece, curve } = computeEceAndCurve(
    records.map((r) => ({ probs: r.probs, actual: r.actual }))
  );
  return {
    matches: n,
    rps: bootstrapCI(rpsVals, BOOT_ITERS, SEED + seedOffset),
    logLoss: bootstrapCI(llVals, BOOT_ITERS, SEED + seedOffset + 100),
    brier: bootstrapCI(brVals, BOOT_ITERS, SEED + seedOffset + 200),
    ece,
    maeGoalDiff: maeGoalDiff(
      records.map((r) => r.expGd),
      records.map((r) => r.actualGd)
    ),
    calibrationCurve: curve,
  };
}

function main() {
  const raw = JSON.parse(fs.readFileSync(path.resolve('data/processed/matches_all.json'), 'utf8')) as {
    matches: EvalMatch[];
  };

  // Strictly drop sealed & live BEFORE calling filterAllowedMatches so the guard verifies 0 violations
  const nonSealedInput = raw.matches.filter((m) => m.split === 'warmup' || m.split === 'dev');
  const allowed = filterAllowedMatches(nonSealedInput, {
    allowSealedForFinalAudit: false,
    includeWarmup: true,
  });

  // Sort strictly chronologically
  allowed.sort((a, b) => Date.parse(a.matchDateIso) - Date.parse(b.matchDateIso));

  const homeBase = new HomeBaseRateModel();
  const elo = new EloBaselineModel();
  const dc = new SimpleDixonColesModel();

  const history: EvalMatch[] = [];
  const results: Record<string, MatchEvalRecord[]> = {
    home_base_rate: [],
    elo: [],
    simple_dixon_coles: [],
    closing_odds_ref: [],
  };

  // Group into chronological (season, gwApprox) batches so walk-forward mirrors weekly decision time
  const batches: EvalMatch[][] = [];
  let curKey = '';
  for (const m of allowed) {
    const k = `${m.season}:${m.gwApprox}`;
    if (k !== curKey) {
      batches.push([]);
      curKey = k;
    }
    batches[batches.length - 1].push(m);
  }

  for (const batch of batches) {
    const isDev = batch[0].split === 'dev';
    const earliestAsOf = batch[0].asOfIso;
    const earliestAsOfMs = Date.parse(earliestAsOf);

    // Strictly filter training set to matches BEFORE this batch's as_of deadline
    const trainHistory = isDev
      ? history.filter((hm) => Date.parse(hm.matchDateIso) < earliestAsOfMs)
      : [];
    if (isDev && trainHistory.length > 0) {
      assertNoTemporalLeakage(
        trainHistory,
        earliestAsOf,
        `batch_${batch[0].season}_gw${batch[0].gwApprox}`
      );
    }

    // Refit SimpleDixonColes strictly on history available before this GW batch
    if (isDev) {
      dc.fit(trainHistory, earliestAsOfMs);
    }

    // 1. Predict all matches in this batch using ONLY pre-batch state
    if (isDev) {
      for (const m of batch) {
        const gd = m.homeGoals - m.awayGoals;
        const pHb = homeBase.predict();
        results.home_base_rate.push({
          season: m.season,
          gw: m.gwApprox,
          actual: m.result,
          actualGd: gd,
          probs: pHb.probs,
          expGd: pHb.expectedGoalDiff,
          rps: rps(pHb.probs, m.result),
          logLoss: logLoss(pHb.probs, m.result),
          brier: brierScore(pHb.probs, m.result),
        });

        const pElo = elo.predict(m);
        results.elo.push({
          season: m.season,
          gw: m.gwApprox,
          actual: m.result,
          actualGd: gd,
          probs: pElo.probs,
          expGd: pElo.expectedGoalDiff,
          rps: rps(pElo.probs, m.result),
          logLoss: logLoss(pElo.probs, m.result),
          brier: brierScore(pElo.probs, m.result),
        });

        const pDc = dc.predict(m);
        results.simple_dixon_coles.push({
          season: m.season,
          gw: m.gwApprox,
          actual: m.result,
          actualGd: gd,
          probs: pDc.probs,
          expGd: pDc.expectedGoalDiff,
          rps: rps(pDc.probs, m.result),
          logLoss: logLoss(pDc.probs, m.result),
          brier: brierScore(pDc.probs, m.result),
        });

        const pOdds = predictClosingOddsBenchmark(m);
        if (pOdds) {
          results.closing_odds_ref.push({
            season: m.season,
            gw: m.gwApprox,
            actual: m.result,
            actualGd: gd,
            probs: pOdds.probs,
            expGd: pOdds.expectedGoalDiff,
            rps: rps(pOdds.probs, m.result),
            logLoss: logLoss(pOdds.probs, m.result),
            brier: brierScore(pOdds.probs, m.result),
          });
        }
      }
    }

    // 2. Append finished matches to history strictly AFTER predictions are recorded
    for (const m of batch) {
      homeBase.update(m);
      elo.update(m);
      history.push(m);
    }
  }

  const devSeasons = Array.from(new Set(results.elo.map((r) => r.season))).sort();
  const modelKeys = ['home_base_rate', 'elo', 'simple_dixon_coles', 'closing_odds_ref'] as const;

  const overall: Record<string, ReturnType<typeof summarize>> = {};
  const bySeason: Record<string, Record<string, ReturnType<typeof summarize>>> = {};

  for (let i = 0; i < modelKeys.length; i++) {
    const k = modelKeys[i];
    overall[k] = summarize(results[k], i * 10);
    bySeason[k] = {};
    for (let sIdx = 0; sIdx < devSeasons.length; sIdx++) {
      const s = devSeasons[sIdx];
      bySeason[k][s] = summarize(
        results[k].filter((r) => r.season === s),
        i * 1000 + sIdx * 10
      );
    }
  }

  // Statistical Power Analysis using empirical paired stdDev(DC_rps - Elo_rps) on dev set
  const pairedDiffs = results.simple_dixon_coles.map((r, i) => r.rps - results.elo[i].rps);
  const meanDiff = pairedDiffs.reduce((s, v) => s + v, 0) / pairedDiffs.length;
  const sdPaired = Math.sqrt(
    pairedDiffs.reduce((s, v) => s + (v - meanDiff) ** 2, 0) / (pairedDiffs.length - 1)
  );
  const powerAnalysis = {
    alphaTwoSided: 0.05,
    power: 0.8,
    empiricalPairedRpsStdDev: Number(sdPaired.toFixed(5)),
    minDetectableDiffDevAll3040: minDetectableRpsDiff({ pairedDiffStdDev: sdPaired, sampleSize: results.elo.length }),
    minDetectableDiffSingleSeason380: minDetectableRpsDiff({ pairedDiffStdDev: sdPaired, sampleSize: 380 }),
    minDetectableDiffSealed760: minDetectableRpsDiff({ pairedDiffStdDev: sdPaired, sampleSize: 760 }),
    pairedDcMinusEloCi95: bootstrapCI(pairedDiffs, BOOT_ITERS, SEED + 777),
  };

  // Deterministic payload (NO wall-clock timestamp inside payload so SHA-256 matches across runs!)
  const deterministicPayload = {
    schemaVersion: '1.0.0',
    seed: SEED,
    bootstrapIterations: BOOT_ITERS,
    devSeasons,
    sealedSeasonsUntouched: ['2024-25', '2025-26', '2026-27'],
    overall,
    bySeason,
    powerAnalysis,
  };
  const jsonText = JSON.stringify(deterministicPayload, null, 2);
  const payloadSha256 = crypto.createHash('sha256').update(jsonText).digest('hex');

  fs.mkdirSync(path.dirname(OUT_RESULTS), { recursive: true });
  fs.writeFileSync(OUT_RESULTS, jsonText, 'utf8');

  // Update experiments/LOG.md
  fs.mkdirSync(path.dirname(EXP_LOG), { recursive: true });
  const logLines = [
    '# Match Oracle — سجل التجارب والمقارنات (Experiment Log)',
    '',
    'يسجّل كل تجربة تُجرى عبر المراحل (بما فيها المرفوضة) لضبط المقارنات المتعددة لاحقاً.',
    '',
    '| المعرّف | المرحلة | النموذج | التقسيم | المباريات | RPS (CI95%) | LogLoss | Brier | ECE | MAE(GD) | Payload SHA-256 |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    ...modelKeys.map(
      (k) =>
        `| EXP-P1-${k.toUpperCase()} | Phase 1 | ${k} | dev (2016/17–2023/24) | ${overall[k].matches} | ${overall[k].rps.mean.toFixed(5)} [${overall[k].rps.ciLow.toFixed(5)}, ${overall[k].rps.ciHigh.toFixed(5)}] | ${overall[k].logLoss.mean.toFixed(4)} | ${overall[k].brier.mean.toFixed(4)} | ${overall[k].ece.toFixed(4)} | ${overall[k].maeGoalDiff.toFixed(4)} | \`${payloadSha256.slice(0, 12)}\` |`
    ),
    '',
  ];
  fs.writeFileSync(EXP_LOG, logLines.join('\n'), 'utf8');

  console.log('=== MATCH ORACLE PHASE 1 — DEV BASELINES (2016/17–2023/24 ONLY) ===');
  for (const k of modelKeys) {
    const o = overall[k];
    console.log(
      `${k.padEnd(20)} | N=${o.matches} | RPS=${o.rps.mean.toFixed(5)} [${o.rps.ciLow.toFixed(5)}, ${o.rps.ciHigh.toFixed(5)}] | LL=${o.logLoss.mean.toFixed(4)} | Brier=${o.brier.mean.toFixed(4)} | ECE=${o.ece.toFixed(4)} | MAE_GD=${o.maeGoalDiff.toFixed(4)}`
    );
  }
  console.log('\n=== POWER ANALYSIS (80% power, alpha=0.05) ===');
  console.log(`Paired SD (DC - Elo): ${powerAnalysis.empiricalPairedRpsStdDev}`);
  console.log(`MDD Dev (N=${results.elo.length}): ${powerAnalysis.minDetectableDiffDevAll3040}`);
  console.log(`MDD 1 Season (N=380): ${powerAnalysis.minDetectableDiffSingleSeason380}`);
  console.log(`MDD Sealed (N=760):   ${powerAnalysis.minDetectableDiffSealed760}`);
  console.log(`\nDETERMINISTIC_OUTPUT_SHA256=${payloadSha256}`);
}

main();
