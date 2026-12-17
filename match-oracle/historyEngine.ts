// Module 8: Match History Engine — Browsing Stored Predictions vs Actuals by Season, GW, Model, and Status
import type {
  MatchPredictionWithEvaluation,
  PredictionEvalStatus,
} from './contracts.ts';
import type { OracleStorageEngine } from './storageEngine.ts';

export interface HistoryQueryParams {
  season?: string | null;
  gw?: number | null;
  modelVersion?: string | null;
  status?: PredictionEvalStatus | 'ALL' | null;
  teamId?: string | null;
  search?: string | null;
  limit?: number;
  offset?: number;
}

export interface HistoryQueryResult {
  totalMatched: number;
  items: MatchPredictionWithEvaluation[];
  availableSeasons: string[];
  availableGws: number[];
  availableModels: string[];
}

export class OracleHistoryEngine {
  private readonly storage: OracleStorageEngine;

  constructor(storage: OracleStorageEngine) {
    this.storage = storage;
  }

  queryHistory(params: HistoryQueryParams = {}): HistoryQueryResult {
    const preds = this.storage.getAllPredictions();
    const evals = this.storage.getAllEvaluations();
    const evalByPredId = new Map(evals.map((e) => [e.predictionId, e]));

    const activeModel = this.storage.getActiveModelConfig()?.modelVersion || null;
    const modelFilter = params.modelVersion ?? activeModel;

    const availableModels = Array.from(new Set(preds.map((p) => p.modelVersion))).sort();
    const availableSeasons = Array.from(
      new Set(
        preds
          .filter((p) => !modelFilter || p.modelVersion === modelFilter)
          .map((p) => p.season)
      )
    ).sort();

    const seasonScoped = preds.filter(
      (p) =>
        (!modelFilter || p.modelVersion === modelFilter) &&
        (!params.season || p.season === params.season)
    );
    const availableGws = Array.from(new Set(seasonScoped.map((p) => p.gw))).sort(
      (a, b) => a - b
    );

    const searchLower = (params.search || '').trim().toLowerCase();
    const joined: MatchPredictionWithEvaluation[] = [];

    for (const p of seasonScoped) {
      if (params.gw !== undefined && params.gw !== null && p.gw !== params.gw) {
        continue;
      }
      if (
        params.teamId &&
        p.homeTeamId !== params.teamId &&
        p.awayTeamId !== params.teamId
      ) {
        continue;
      }
      if (searchLower) {
        const hay = `${p.homeTeamName} ${p.awayTeamName} ${p.homeTeamId} ${p.awayTeamId}`.toLowerCase();
        if (!hay.includes(searchLower)) continue;
      }

      const ev = evalByPredId.get(p.predictionId) || {
        predictionId: p.predictionId,
        matchKey: p.matchKey,
        actualHomeGoals: null,
        actualAwayGoals: null,
        actualOutcome: null,
        status: 'PENDING' as const,
        exactScoreHit: null,
        outcomeHit: null,
        rps: null,
        logLoss: null,
        brier: null,
        settledAt: null,
      };

      if (params.status && params.status !== 'ALL' && ev.status !== params.status) {
        continue;
      }

      joined.push({ prediction: p, evaluation: ev });
    }

    // Sort newest season/GW/date first unless browsing a specific GW chronologically
    joined.sort((a, b) => {
      if (params.gw !== undefined && params.gw !== null) {
        return Date.parse(a.prediction.matchDateIso) - Date.parse(b.prediction.matchDateIso);
      }
      return Date.parse(b.prediction.matchDateIso) - Date.parse(a.prediction.matchDateIso);
    });

    const offset = Math.max(0, params.offset ?? 0);
    const limit = Math.max(1, Math.min(400, params.limit ?? 100));

    return {
      totalMatched: joined.length,
      items: joined.slice(offset, offset + limit),
      availableSeasons,
      availableGws,
      availableModels,
    };
  }
}
