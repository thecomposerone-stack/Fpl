// Module 9: Analytics & Reporting Engine
// Computes Overall Accuracy, Selective Accuracy, Coverage, Home/Draw/Away Accuracies,
// Strictly Isolated Exact Score Accuracy, Log Loss, Brier, RPS, and ECE from stored DB records.
import { computeEceAndCurve } from './core.ts';
import type {
  MatchPredictionWithEvaluation,
  OracleAnalyticsReport,
  Outcome1X2,
  Probs1X2,
} from './contracts.ts';
import type { OracleStorageEngine } from './storageEngine.ts';

function pct(num: number, den: number): number {
  return den > 0 ? Number(((num / den) * 100).toFixed(2)) : 0;
}

function avg(sum: number, count: number): number {
  return count > 0 ? Number((sum / count).toFixed(5)) : 0;
}

export class OracleAnalyticsEngine {
  private readonly storage: OracleStorageEngine;

  constructor(storage: OracleStorageEngine) {
    this.storage = storage;
  }

  buildReport(filters?: {
    season?: string | null;
    gw?: number | null;
    modelVersion?: string | null;
  }): OracleAnalyticsReport {
    const activeModel = this.storage.getActiveModelConfig()?.modelVersion || null;
    const modelFilter = filters?.modelVersion ?? activeModel;

    const preds = this.storage.getAllPredictions();
    const evals = this.storage.getAllEvaluations();
    const evalById = new Map(evals.map((e) => [e.predictionId, e]));

    const allJoined: MatchPredictionWithEvaluation[] = preds.map((p) => ({
      prediction: p,
      evaluation: evalById.get(p.predictionId) || {
        predictionId: p.predictionId,
        matchKey: p.matchKey,
        actualHomeGoals: null,
        actualAwayGoals: null,
        actualOutcome: null,
        status: 'PENDING',
        exactScoreHit: null,
        outcomeHit: null,
        rps: null,
        logLoss: null,
        brier: null,
        settledAt: null,
      },
    }));

    const scoped = allJoined.filter(
      (r) =>
        (!modelFilter || r.prediction.modelVersion === modelFilter) &&
        (!filters?.season || r.prediction.season === filters.season) &&
        (filters?.gw === undefined ||
          filters?.gw === null ||
          r.prediction.gw === filters.gw)
    );

    const settled = scoped.filter((r) => r.evaluation.status !== 'PENDING');
    const pending = scoped.filter((r) => r.evaluation.status === 'PENDING');
    const picked = settled.filter((r) => r.prediction.selectionDecision === 'PICK');
    const noBet = settled.filter((r) => r.prediction.selectionDecision === 'NO_BET');

    let allHits = 0;
    let exactHits = 0;
    let sumRps = 0;
    let sumLl = 0;
    let sumBrier = 0;

    const byOutcomeAll: Record<Outcome1X2, { total: number; hits: number }> = {
      H: { total: 0, hits: 0 },
      D: { total: 0, hits: 0 },
      A: { total: 0, hits: 0 },
    };
    const byOutcomePicked: Record<Outcome1X2, { total: number; hits: number }> = {
      H: { total: 0, hits: 0 },
      D: { total: 0, hits: 0 },
      A: { total: 0, hits: 0 },
    };
    const calPairs: Array<{ probs: Probs1X2; actual: Outcome1X2 }> = [];

    for (const r of settled) {
      const ev = r.evaluation;
      const p = r.prediction;
      if (ev.outcomeHit) allHits++;
      if (ev.exactScoreHit) exactHits++;
      sumRps += ev.rps ?? 0;
      sumLl += ev.logLoss ?? 0;
      sumBrier += ev.brier ?? 0;

      if (ev.actualOutcome) {
        byOutcomeAll[p.predictedOutcome].total++;
        if (ev.outcomeHit) byOutcomeAll[p.predictedOutcome].hits++;
        if (p.selectionDecision === 'PICK') {
          byOutcomePicked[p.predictedOutcome].total++;
          if (ev.outcomeHit) byOutcomePicked[p.predictedOutcome].hits++;
        }
        calPairs.push({ probs: p.probs1X2, actual: ev.actualOutcome });
      }
    }

    const pickedHits = picked.filter((r) => r.evaluation.outcomeHit === true).length;
    const { ece, curve } = computeEceAndCurve(calPairs, 10);

    // Breakdown by Season
    const seasonsMap = new Map<string, MatchPredictionWithEvaluation[]>();
    for (const r of settled) {
      const arr = seasonsMap.get(r.prediction.season) || [];
      arr.push(r);
      seasonsMap.set(r.prediction.season, arr);
    }
    const bySeason = Array.from(seasonsMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([season, rows]) => {
        const pk = rows.filter((r) => r.prediction.selectionDecision === 'PICK');
        const pkHits = pk.filter((r) => r.evaluation.outcomeHit).length;
        const allH = rows.filter((r) => r.evaluation.outcomeHit).length;
        const exH = rows.filter((r) => r.evaluation.exactScoreHit).length;
        const rSum = rows.reduce((s, r) => s + (r.evaluation.rps ?? 0), 0);
        const lSum = rows.reduce((s, r) => s + (r.evaluation.logLoss ?? 0), 0);
        return {
          season,
          settled: rows.length,
          picked: pk.length,
          coveragePct: pct(pk.length, rows.length),
          overall1X2Accuracy: pct(allH, rows.length),
          selective1X2Accuracy: pct(pkHits, pk.length),
          exactScoreAccuracy: pct(exH, rows.length),
          rps: avg(rSum, rows.length),
          logLoss: avg(lSum, rows.length),
        };
      });

    // Breakdown by Gameweek
    const gwMap = new Map<number, MatchPredictionWithEvaluation[]>();
    for (const r of settled) {
      const arr = gwMap.get(r.prediction.gw) || [];
      arr.push(r);
      gwMap.set(r.prediction.gw, arr);
    }
    const byGw = Array.from(gwMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([gw, rows]) => {
        const pk = rows.filter((r) => r.prediction.selectionDecision === 'PICK');
        const pkHits = pk.filter((r) => r.evaluation.outcomeHit).length;
        const allH = rows.filter((r) => r.evaluation.outcomeHit).length;
        const exH = rows.filter((r) => r.evaluation.exactScoreHit).length;
        const rSum = rows.reduce((s, r) => s + (r.evaluation.rps ?? 0), 0);
        return {
          gw,
          settled: rows.length,
          picked: pk.length,
          coveragePct: pct(pk.length, rows.length),
          overall1X2Accuracy: pct(allH, rows.length),
          selective1X2Accuracy: pct(pkHits, pk.length),
          exactScoreAccuracy: pct(exH, rows.length),
          rps: avg(rSum, rows.length),
        };
      });

    // Breakdown by Model Version (across season/gw filters ignoring modelFilter)
    const modelScoped = allJoined.filter(
      (r) =>
        r.evaluation.status !== 'PENDING' &&
        (!filters?.season || r.prediction.season === filters.season) &&
        (filters?.gw === undefined ||
          filters?.gw === null ||
          r.prediction.gw === filters.gw)
    );
    const modelMap = new Map<string, MatchPredictionWithEvaluation[]>();
    for (const r of modelScoped) {
      const arr = modelMap.get(r.prediction.modelVersion) || [];
      arr.push(r);
      modelMap.set(r.prediction.modelVersion, arr);
    }
    const byModel = Array.from(modelMap.entries()).map(([modelVersion, rows]) => {
      const pk = rows.filter((r) => r.prediction.selectionDecision === 'PICK');
      const pkHits = pk.filter((r) => r.evaluation.outcomeHit).length;
      const allH = rows.filter((r) => r.evaluation.outcomeHit).length;
      const exH = rows.filter((r) => r.evaluation.exactScoreHit).length;
      const rSum = rows.reduce((s, r) => s + (r.evaluation.rps ?? 0), 0);
      const lSum = rows.reduce((s, r) => s + (r.evaluation.logLoss ?? 0), 0);
      return {
        modelVersion,
        settled: rows.length,
        picked: pk.length,
        coveragePct: pct(pk.length, rows.length),
        overall1X2Accuracy: pct(allH, rows.length),
        selective1X2Accuracy: pct(pkHits, pk.length),
        exactScoreAccuracy: pct(exH, rows.length),
        rps: avg(rSum, rows.length),
        logLoss: avg(lSum, rows.length),
      };
    });

    return {
      generatedAt: new Date().toISOString(),
      filters: {
        season: filters?.season || null,
        gw: filters?.gw ?? null,
        modelVersion: modelFilter,
      },
      metrics: {
        totalPredictions: scoped.length,
        settledMatches: settled.length,
        pendingMatches: pending.length,
        pickedMatches: picked.length,
        noBetMatches: noBet.length,
        overall1X2Accuracy: pct(allHits, settled.length),
        selective1X2Accuracy: pct(pickedHits, picked.length),
        coveragePct: pct(picked.length, settled.length),
        homeWinAccuracyAll: pct(byOutcomeAll.H.hits, byOutcomeAll.H.total),
        drawAccuracyAll: pct(byOutcomeAll.D.hits, byOutcomeAll.D.total),
        awayWinAccuracyAll: pct(byOutcomeAll.A.hits, byOutcomeAll.A.total),
        homeWinAccuracyPicked: pct(byOutcomePicked.H.hits, byOutcomePicked.H.total),
        drawAccuracyPicked: pct(byOutcomePicked.D.hits, byOutcomePicked.D.total),
        awayWinAccuracyPicked: pct(byOutcomePicked.A.hits, byOutcomePicked.A.total),
        exactScoreAccuracy: pct(exactHits, settled.length),
        logLoss: avg(sumLl, settled.length),
        brierScore: avg(sumBrier, settled.length),
        rps: avg(sumRps, settled.length),
        ece,
      },
      reliabilityCurve: curve,
      bySeason,
      byGw,
      byModel,
    };
  }
}
