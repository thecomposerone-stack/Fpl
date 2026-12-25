// EPL ORACLE FINAL — System Pipeline Orchestrator
// Bridges Data, Features, Math, Calibration, Confidence, Backtest, Storage, History, and Analytics Engines
// cleanly without coupling mathematical equations to Express routes or UI components.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FixtureItem, TeamInfo } from '../src/types/fpl.ts';
import type {
  CanonicalMatch,
  ImmutablePredictionRecord,
  OracleAnalyticsReport,
  OracleModelConfig,
  PredictionEvalStatus,
} from './contracts.ts';
import { OracleDataEngine } from './dataEngine.ts';
import { OracleFeatureEngine } from './featureEngine.ts';
import {
  blendScorelineMatrices,
  buildMathPredictionOutput,
  DixonColesRollingModel,
  DynamicPoissonKalmanModel,
  EloPoissonModel,
  predictBivariateFromLambdas,
} from './mathEngine.ts';
import { assessMatchSelection } from './confidenceEngine.ts';
import {
  runFullOracleWalkForward,
  type FullBacktestReport,
  type WalkForwardRow,
} from './backtestEngine.ts';
import { OracleStorageEngine } from './storageEngine.ts';
import { OracleHistoryEngine, type HistoryQueryResult } from './historyEngine.ts';
import { OracleAnalyticsEngine } from './analyticsEngine.ts';
import type { MarketQuote } from '../server/marketOdds.ts';

/** اسم النادي (كل المرادفات) → معرّف المحرك. */
function loadTeamIds(rootDir: string): Map<string, string> {
  const raw = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'team_map.json'), 'utf8')) as {
    teams: Array<{ id: string; canonical: string; aliases: string[] }>;
  };
  return new Map(raw.teams.flatMap((t) => [t.canonical, ...t.aliases].map((n) => [n.toLowerCase(), t.id] as [string, string])));
}

function makePredictionId(matchKey: string, modelVersion: string): string {
  return crypto
    .createHash('sha256')
    .update(`${matchKey}::${modelVersion}`)
    .digest('hex')
    .slice(0, 24);
}

function toImmutableRecord(
  row: WalkForwardRow,
  modelVersion: string,
  dataVersionHash: string,
  issuedAtIso: string
): ImmutablePredictionRecord {
  return {
    predictionId: makePredictionId(row.match.matchKey, modelVersion),
    matchKey: row.match.matchKey,
    season: row.match.season,
    gw: row.match.gwApprox,
    matchDateIso: row.match.matchDateIso,
    asOfIso: row.match.asOfIso,
    homeTeamId: row.match.homeTeamId,
    awayTeamId: row.match.awayTeamId,
    homeTeamName: row.match.homeTeamName,
    awayTeamName: row.match.awayTeamName,
    modelVersion,
    dataVersionHash,
    predictionTimestamp: issuedAtIso,
    predictedScore: row.mathOutput.mostLikelyScore,
    exactScoreProb: row.mathOutput.exactScoreProb,
    probs1X2: {
      h: Number(row.calibratedProbs.h.toFixed(5)),
      d: Number(row.calibratedProbs.d.toFixed(5)),
      a: Number(row.calibratedProbs.a.toFixed(5)),
    },
    predictedOutcome: row.predictedOutcome,
    confidence: row.confidence,
    selectionDecision: row.decision,
    predictiveUncertainty: row.mathOutput.predictiveUncertainty,
    modelAgreement: row.mathOutput.modelAgreement,
    dataQualityScore: row.match.dataQualityScore,
    topScorelines: row.mathOutput.topScorelines,
    reasonCodes: row.reasonCodes,
    immutableLocked: true,
  };
}

export class EplOracleSystem {
  readonly rootDir: string;
  readonly dataEngine: OracleDataEngine;
  readonly featureEngine: OracleFeatureEngine;
  readonly storage: OracleStorageEngine;
  readonly history: OracleHistoryEngine;
  readonly analytics: OracleAnalyticsEngine;
  readonly reportCachePath: string;

  constructor(rootDir = process.cwd(), dbDir?: string) {
    this.rootDir = rootDir;
    this.dataEngine = new OracleDataEngine(rootDir);
    this.featureEngine = new OracleFeatureEngine();
    this.storage = new OracleStorageEngine(
      dbDir || path.join(rootDir, 'data', 'oracle_db')
    );
    this.history = new OracleHistoryEngine(this.storage);
    this.analytics = new OracleAnalyticsEngine(this.storage);
    this.reportCachePath = path.join(rootDir, 'data', 'oracle_backtest_report.json');
  }

  /**
   * Initializes/bootstraps model registry, backtest artifact, and historical immutable DB
   * cleanly if DB is empty or new version needs seeding.
   */
  bootstrapAndSeedIfNeeded(forceRecompute = false): FullBacktestReport {
    if (!forceRecompute && fs.existsSync(this.reportCachePath)) {
      const cached = JSON.parse(
        fs.readFileSync(this.reportCachePath, 'utf8')
      ) as Omit<
        FullBacktestReport,
        'validationRows' | 'testRows' | 'liveRows' | 'baselineDcTestRows'
      >;
      const existingPreds = this.storage.getAllPredictions();
      const activeCfg = this.storage.getActiveModelConfig();
      if (existingPreds.length >= 1900 && activeCfg) {
        return {
          ...cached,
          validationRows: [],
          testRows: [],
          liveRows: [],
          baselineDcTestRows: [],
        };
      }
    }

    const full = runFullOracleWalkForward(this.rootDir);
    const { version } = this.dataEngine.loadCanonicalMatches();
    this.storage.recordDataVersion(version);

    // Register v1.0.0 baseline first (for rollback & A/B analytics comparison)
    const v1Config: OracleModelConfig = {
      modelVersion: 'v1.0.0-dc-baseline',
      description: 'Phase 1 Simple Time-Decayed Dixon-Coles Baseline',
      activeStrategy: 'dixon_coles',
      ensembleWeights: { dixon_coles: 1 },
      kalman: full.activeConfig.kalman,
      calibration: {
        ...full.calibration,
        method: 'identity',
        temperature: 1,
        biasH: 0,
        biasD: 0,
        biasA: 0,
        adopted: false,
      },
      selection: full.selectionThresholds,
      createdAt: full.generatedAt,
      validationSummary: null,
      testSummary: null,
    };
    this.storage.registerModelVersion(v1Config, { activate: false });
    this.storage.registerModelVersion(full.activeConfig, { activate: true });

    // Persist immutable historical predictions + settlements for Validation, Test, Live, and v1 baseline
    const allMainRows = [...full.validationRows, ...full.testRows, ...full.liveRows];
    const mainRecords = allMainRows.map((row) => ({
      prediction: toImmutableRecord(
        row,
        full.activeConfig.modelVersion,
        version.datasetHash,
        row.match.asOfIso
      ),
      settlement: row.match.finished
        ? {
            homeGoals: row.match.homeGoals!,
            awayGoals: row.match.awayGoals!,
            outcome: row.match.result!,
          }
        : null,
    }));

    const v1Records = full.baselineDcTestRows.map((row) => ({
      prediction: toImmutableRecord(
        row,
        v1Config.modelVersion,
        version.datasetHash,
        row.match.asOfIso
      ),
      settlement: row.match.finished
        ? {
            homeGoals: row.match.homeGoals!,
            awayGoals: row.match.awayGoals!,
            outcome: row.match.result!,
          }
        : null,
    }));

    this.storage.upsertBatchIfAbsent([...mainRecords, ...v1Records]);

    // Save lightweight summary report (omit massive per-row matrices from JSON cache)
    const {
      validationRows: _vr,
      testRows: _tr,
      liveRows: _lr,
      baselineDcTestRows: _br,
      ...lightweight
    } = full;
    fs.mkdirSync(path.dirname(this.reportCachePath), { recursive: true });
    const tmp = `${this.reportCachePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(lightweight, null, 2), 'utf8');
    fs.renameSync(tmp, this.reportCachePath);

    return full;
  }

  /**
   * Predicts upcoming/live fixtures from FPL bootstrap using ONLY strictly pre-kickoff history
   * and freezes predictions into the immutable DB (`upsertBatchIfAbsent`).
   * Also settles any finished live fixtures in `evaluations` without mutating original predictions!
   */
  syncLiveAndPredictUpcoming(params: {
    seasonLabel: string;
    teams: TeamInfo[];
    fixtures: FixtureItem[];
    marketQuotes?: MarketQuote[];
  }): {
    insertedUpcoming: number;
    settledLive: number;
    upcomingPredictions: Array<{
      prediction: ImmutablePredictionRecord;
      evaluationStatus: PredictionEvalStatus;
    }>;
  } {
    this.bootstrapAndSeedIfNeeded(false);
    const activeConfig = this.storage.getActiveModelConfig();
    if (!activeConfig) {
      throw new Error('NO_ACTIVE_ORACLE_MODEL');
    }

    const { matches: canonical, version } = this.dataEngine.loadCanonicalMatches();
    const merged = this.dataEngine.mergeLiveFixtures(
      canonical,
      params.seasonLabel,
      params.teams,
      params.fixtures
    );

    const finished = merged.filter(
      (m) => m.finished && m.homeGoals !== null && m.awayGoals !== null && m.result !== null
    );
    const upcoming = merged.filter((m) => !m.finished);

    // 1) Settle any newly finished matches cleanly in evaluations table
    let settledLive = 0;
    for (const fm of finished) {
      if (fm.season === params.seasonLabel) {
        settledLive += this.storage.settleMatchResult(
          fm.matchKey,
          fm.homeGoals!,
          fm.awayGoals!
        );
      }
    }

    // 2) Fit Kalman, Dixon-Coles, Elo on strictly finished historical matches before upcoming target
    const kalman = new DynamicPoissonKalmanModel(activeConfig.kalman);
    const elo = new EloPoissonModel();
    for (const m of finished) {
      kalman.update(m);
      elo.update(m);
    }

    const teamIds = loadTeamIds(this.rootDir);
    const market = new Map(
      (params.marketQuotes || []).map((q) => [
        `${teamIds.get(q.home.toLowerCase())}:${teamIds.get(q.away.toLowerCase())}`,
        q,
      ])
    );

    const dc = new DixonColesRollingModel();
    const nowIso = new Date().toISOString();
    const batchToInsert: Array<{
      prediction: ImmutablePredictionRecord;
      settlement: null;
    }> = [];

    // Predict next 20 upcoming fixtures chronologically (without leaking future fixtures)
    const nextUpcoming = upcoming.slice(0, 20);
    if (nextUpcoming.length > 0) {
      const earliestUpcomingAsOfMs = Math.min(
        ...nextUpcoming.map((u) => Date.parse(u.asOfIso))
      );
      const safeHist = finished.filter(
        (hm) => Date.parse(hm.matchDateIso) < earliestUpcomingAsOfMs
      );
      if (safeHist.length >= 60) {
        dc.fit(safeHist, earliestUpcomingAsOfMs);
      }

      for (const um of nextUpcoming) {
        const feat = this.featureEngine.extractMatchFeatures(um, safeHist);
        const kRes = kalman.predict(um);
        const dRes = dc.predict(um);
        const eRes = elo.predict(um);
        const bRes = predictBivariateFromLambdas(
          kRes.output.lambdaHome,
          kRes.output.lambdaAway,
          0.14
        );

        const w = activeConfig.ensembleWeights;
        const wK = w.kalman_poisson || 0;
        const wD = w.dixon_coles || 0;
        const wE = w.elo_poisson || 0;
        const wB = w.bivariate_poisson || 0;
        const totalW = Math.max(1e-6, wK + wD + wE + wB);

        const matrix = blendScorelineMatrices([
          { matrix: kRes.matrix, weight: wK },
          { matrix: dRes.matrix, weight: wD },
          { matrix: eRes.matrix, weight: wE },
          { matrix: bRes.matrix, weight: wB },
        ]);
        const lamH =
          (wK * kRes.output.lambdaHome +
            wD * dRes.output.lambdaHome +
            wE * eRes.output.lambdaHome +
            wB * bRes.output.lambdaHome) /
          totalW;
        const lamA =
          (wK * kRes.output.lambdaAway +
            wD * dRes.output.lambdaAway +
            wE * eRes.output.lambdaAway +
            wB * bRes.output.lambdaAway) /
          totalW;
        const unc =
          (wK * kRes.predictiveVariance + wD * dRes.output.uncertainty + wE * 0.06) /
          totalW;

        const math = buildMathPredictionOutput({
          match: um,
          modelId: activeConfig.activeStrategy,
          matrix,
          lambdaHome: lamH,
          lambdaAway: lamA,
          predictiveUncertainty: unc,
          componentModels: [kRes.output, dRes.output, eRes.output, bRes.output],
        });

        const sel = assessMatchSelection({
          rawProbs1X2: math.rawProbs1X2,
          calibration: activeConfig.calibration,
          thresholds: activeConfig.selection,
          predictiveUncertainty: math.predictiveUncertainty,
          modelAgreement: math.modelAgreement,
          dataQualityScore: feat.dataQualityScore,
        });

        // عند توفر السعر: احتمالات السوق (أدق من النموذج في اختبار 1900 مباراة)
        const quote = market.get(`${um.homeTeamId}:${um.awayTeamId}`);
        if (quote) {
          const probs = { h: quote.pH, d: quote.pD, a: quote.pA };
          sel.calibratedProbs1X2 = probs;
          sel.predictedOutcome = probs.h >= probs.d && probs.h >= probs.a ? 'H' : probs.a >= probs.d ? 'A' : 'D';
          sel.reasonCodes = [...sel.reasonCodes, 'MARKET_ODDS'];
        }

        const pred = toImmutableRecord(
          {
            match: { ...um, dataQualityScore: feat.dataQualityScore },
            mathOutput: math,
            calibratedProbs: sel.calibratedProbs1X2,
            predictedOutcome: sel.predictedOutcome,
            confidence: sel.confidence,
            decision: sel.decision,
            reasonCodes: sel.reasonCodes,
          },
          activeConfig.modelVersion,
          version.datasetHash,
          nowIso
        );
        batchToInsert.push({ prediction: pred, settlement: null });
      }
    }

    const resUpsert = this.storage.upsertBatchIfAbsent(batchToInsert);

    // Return active stored upcoming (PENDING) predictions from DB so UI matches DB 100%
    const pendingHist = this.history.queryHistory({
      modelVersion: activeConfig.modelVersion,
      status: 'PENDING',
      limit: 30,
    });

    return {
      insertedUpcoming: resUpsert.inserted,
      settledLive,
      upcomingPredictions: pendingHist.items
        .slice()
        .sort(
          (a, b) =>
            Date.parse(a.prediction.matchDateIso) - Date.parse(b.prediction.matchDateIso)
        )
        .map((item) => ({
          prediction: item.prediction,
          evaluationStatus: item.evaluation.status,
        })),
    };
  }

  getOverview(): {
    activeModel: OracleModelConfig | null;
    registeredModels: OracleModelConfig[];
    migrations: ReturnType<OracleStorageEngine['getMigrations']>;
    dataVersions: ReturnType<OracleStorageEngine['getDataVersions']>;
    upcomingPredictions: ReturnType<OracleHistoryEngine['queryHistory']>['items'];
    recentSettled: ReturnType<OracleHistoryEngine['queryHistory']>['items'];
    analyticsSummary: OracleAnalyticsReport;
    backtestReport: Omit<
      FullBacktestReport,
      'validationRows' | 'testRows' | 'liveRows' | 'baselineDcTestRows'
    >;
  } {
    const backtestReport = this.bootstrapAndSeedIfNeeded(false);
    const reg = this.storage.getModelRegistry();
    const activeModel = this.storage.getActiveModelConfig();
    const activeVer = activeModel?.modelVersion || null;

    const upcoming = this.history.queryHistory({
      modelVersion: activeVer,
      status: 'PENDING',
      limit: 20,
    }).items;
    upcoming.sort(
      (a, b) =>
        Date.parse(a.prediction.matchDateIso) - Date.parse(b.prediction.matchDateIso)
    );

    const recentSettled = this.history
      .queryHistory({
        modelVersion: activeVer,
        limit: 20,
      })
      .items.filter((x) => x.evaluation.status !== 'PENDING');

    const analyticsSummary = this.analytics.buildReport({ modelVersion: activeVer });

    return {
      activeModel,
      registeredModels: reg.models,
      migrations: this.storage.getMigrations(),
      dataVersions: this.storage.getDataVersions(),
      upcomingPredictions: upcoming,
      recentSettled,
      analyticsSummary,
      backtestReport,
    };
  }

  getHistory(params: {
    season?: string | null;
    gw?: number | null;
    modelVersion?: string | null;
    status?: PredictionEvalStatus | 'ALL' | null;
    search?: string | null;
    limit?: number;
    offset?: number;
  }): HistoryQueryResult {
    this.bootstrapAndSeedIfNeeded(false);
    return this.history.queryHistory(params);
  }

  getAnalytics(params: {
    season?: string | null;
    gw?: number | null;
    modelVersion?: string | null;
  }): OracleAnalyticsReport {
    this.bootstrapAndSeedIfNeeded(false);
    return this.analytics.buildReport(params);
  }
}
