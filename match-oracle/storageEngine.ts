// Module 7: Prediction Storage Engine — Persistent Atomic DB, Migrations, Strict Immutability & Model Registry Rollback
import fs from 'node:fs';
import path from 'node:path';
import type {
  DataVersionRecord,
  ImmutablePredictionRecord,
  OracleModelConfig,
  Outcome1X2,
  PredictionEvaluationRecord,
} from './contracts.ts';
import { brierScore, logLoss, rps } from './core.ts';

export interface SchemaMigrationRecord {
  id: string;
  name: string;
  appliedAt: string;
  checksum: string;
}

export interface SystemLogRecord {
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  module: string;
  event: string;
  detail: string;
}

interface ModelRegistryFile {
  activeModelVersion: string | null;
  models: OracleModelConfig[];
}

export const DB_SQL_DDL = `-- EPL Oracle Final — Relational Storage Schema (PostgreSQL / SQLite Compatible DDL)
CREATE TABLE IF NOT EXISTS schema_migrations (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  applied_at TIMESTAMP NOT NULL,
  checksum VARCHAR(64) NOT NULL
);

CREATE TABLE IF NOT EXISTS data_versions (
  version_id VARCHAR(64) PRIMARY KEY,
  dataset_hash VARCHAR(64) NOT NULL,
  total_matches INTEGER NOT NULL,
  finished_matches INTEGER NOT NULL,
  upcoming_matches INTEGER NOT NULL,
  seasons_json TEXT NOT NULL,
  source_manifest_hash VARCHAR(64),
  created_at TIMESTAMP NOT NULL
);

CREATE TABLE IF NOT EXISTS model_registry (
  model_version VARCHAR(64) PRIMARY KEY,
  description TEXT NOT NULL,
  active_strategy VARCHAR(32) NOT NULL,
  config_json TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL
);

-- Immutable pre-kickoff predictions ledger (updates to predicted fields rejected by trigger/app guard)
CREATE TABLE IF NOT EXISTS predictions (
  prediction_id VARCHAR(128) PRIMARY KEY,
  match_key VARCHAR(128) NOT NULL,
  season VARCHAR(16) NOT NULL,
  gw INTEGER NOT NULL,
  match_date_iso TIMESTAMP NOT NULL,
  as_of_iso TIMESTAMP NOT NULL,
  home_team_id VARCHAR(16) NOT NULL,
  away_team_id VARCHAR(16) NOT NULL,
  model_version VARCHAR(64) NOT NULL REFERENCES model_registry(model_version),
  data_version_hash VARCHAR(64) NOT NULL,
  prediction_timestamp TIMESTAMP NOT NULL,
  predicted_home_goals INTEGER NOT NULL,
  predicted_away_goals INTEGER NOT NULL,
  exact_score_prob DOUBLE PRECISION NOT NULL,
  prob_home DOUBLE PRECISION NOT NULL,
  prob_draw DOUBLE PRECISION NOT NULL,
  prob_away DOUBLE PRECISION NOT NULL,
  predicted_outcome CHAR(1) NOT NULL CHECK (predicted_outcome IN ('H','D','A')),
  confidence DOUBLE PRECISION NOT NULL,
  selection_decision VARCHAR(16) NOT NULL CHECK (selection_decision IN ('PICK','NO_BET')),
  predictive_uncertainty DOUBLE PRECISION NOT NULL,
  model_agreement DOUBLE PRECISION NOT NULL,
  data_quality_score DOUBLE PRECISION NOT NULL,
  top_scorelines_json TEXT NOT NULL,
  reason_codes_json TEXT NOT NULL,
  immutable_locked BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE(match_key, model_version)
);

-- Post-match settlement & evaluation table (isolated from immutable predictions)
CREATE TABLE IF NOT EXISTS prediction_evaluations (
  prediction_id VARCHAR(128) PRIMARY KEY REFERENCES predictions(prediction_id),
  match_key VARCHAR(128) NOT NULL,
  actual_home_goals INTEGER,
  actual_away_goals INTEGER,
  actual_outcome CHAR(1) CHECK (actual_outcome IN ('H','D','A')),
  status VARCHAR(16) NOT NULL CHECK (status IN ('PENDING','CORRECT','WRONG','NO_BET')),
  exact_score_hit BOOLEAN,
  outcome_hit BOOLEAN,
  rps DOUBLE PRECISION,
  log_loss DOUBLE PRECISION,
  brier DOUBLE PRECISION,
  settled_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS system_logs (
  id INTEGER PRIMARY KEY,
  timestamp TIMESTAMP NOT NULL,
  level VARCHAR(16) NOT NULL,
  module VARCHAR(64) NOT NULL,
  event VARCHAR(64) NOT NULL,
  detail TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_predictions_season_gw ON predictions(season, gw, model_version);
CREATE INDEX IF NOT EXISTS idx_evaluations_status ON prediction_evaluations(status);
`;

const MIGRATIONS: Array<{ id: string; name: string; checksum: string }> = [
  { id: '001', name: '001_initial_immutable_predictions_and_evals', checksum: 'sha256_001_v1' },
  { id: '002', name: '002_model_registry_versions_and_rollback', checksum: 'sha256_002_v1' },
  { id: '003', name: '003_season_gw_indexes_and_audit_logs', checksum: 'sha256_003_v1' },
];

export class OracleStorageEngine {
  readonly dbDir: string;
  private migrationsPath: string;
  private dataVersionsPath: string;
  private modelRegistryPath: string;
  private predictionsPath: string;
  private evaluationsPath: string;
  private logsPath: string;

  constructor(dbDir = path.join(process.cwd(), 'data', 'oracle_db')) {
    this.dbDir = dbDir;
    this.migrationsPath = path.join(dbDir, 'schema_migrations.json');
    this.dataVersionsPath = path.join(dbDir, 'data_versions.json');
    this.modelRegistryPath = path.join(dbDir, 'model_registry.json');
    this.predictionsPath = path.join(dbDir, 'predictions.json');
    this.evaluationsPath = path.join(dbDir, 'evaluations.json');
    this.logsPath = path.join(dbDir, 'system_logs.json');
    this.ensureInitialized();
  }

  private atomicWriteJson(filePath: string, data: unknown): void {
    fs.mkdirSync(this.dbDir, { recursive: true });
    const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  private readJsonSafe<T>(filePath: string, fallback: T): T {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  }

  private ensureInitialized(): void {
    fs.mkdirSync(this.dbDir, { recursive: true });

    // Write SQL DDL reference alongside atomic JSON tables
    const sqlPath = path.join(this.dbDir, 'schema.sql');
    if (!fs.existsSync(sqlPath)) {
      fs.writeFileSync(sqlPath, DB_SQL_DDL, 'utf8');
    }

    const applied = this.readJsonSafe<SchemaMigrationRecord[]>(this.migrationsPath, []);
    const appliedIds = new Set(applied.map((m) => m.id));
    let changed = false;
    for (const mig of MIGRATIONS) {
      if (!appliedIds.has(mig.id)) {
        applied.push({
          ...mig,
          appliedAt: new Date().toISOString(),
        });
        changed = true;
      }
    }
    if (changed || !fs.existsSync(this.migrationsPath)) {
      this.atomicWriteJson(this.migrationsPath, applied);
    }
    if (!fs.existsSync(this.dataVersionsPath)) {
      this.atomicWriteJson(this.dataVersionsPath, []);
    }
    if (!fs.existsSync(this.modelRegistryPath)) {
      this.atomicWriteJson(this.modelRegistryPath, {
        activeModelVersion: null,
        models: [],
      } satisfies ModelRegistryFile);
    }
    if (!fs.existsSync(this.predictionsPath)) {
      this.atomicWriteJson(this.predictionsPath, []);
    }
    if (!fs.existsSync(this.evaluationsPath)) {
      this.atomicWriteJson(this.evaluationsPath, []);
    }
    if (!fs.existsSync(this.logsPath)) {
      this.atomicWriteJson(this.logsPath, []);
    }
  }

  getMigrations(): SchemaMigrationRecord[] {
    return this.readJsonSafe<SchemaMigrationRecord[]>(this.migrationsPath, []);
  }

  appendLog(
    level: SystemLogRecord['level'],
    module: string,
    event: string,
    detail: string
  ): void {
    const logs = this.readJsonSafe<SystemLogRecord[]>(this.logsPath, []);
    logs.push({
      timestamp: new Date().toISOString(),
      level,
      module,
      event,
      detail,
    });
    // Retain latest 500 log records
    const trimmed = logs.slice(-500);
    this.atomicWriteJson(this.logsPath, trimmed);
  }

  getLogs(limit = 100): SystemLogRecord[] {
    return this.readJsonSafe<SystemLogRecord[]>(this.logsPath, []).slice(-limit).reverse();
  }

  // ============================================================================
  // Data Versions
  // ============================================================================
  recordDataVersion(version: DataVersionRecord): void {
    const list = this.readJsonSafe<DataVersionRecord[]>(this.dataVersionsPath, []);
    if (!list.some((v) => v.datasetHash === version.datasetHash)) {
      list.push(version);
      this.atomicWriteJson(this.dataVersionsPath, list);
      this.appendLog('INFO', 'DataEngine', 'DATA_VERSION_REGISTERED', version.versionId);
    }
  }

  getDataVersions(): DataVersionRecord[] {
    return this.readJsonSafe<DataVersionRecord[]>(this.dataVersionsPath, []);
  }

  // ============================================================================
  // Model Registry & Rollback
  // ============================================================================
  registerModelVersion(
    config: OracleModelConfig,
    options?: { activate?: boolean }
  ): void {
    const reg = this.readJsonSafe<ModelRegistryFile>(this.modelRegistryPath, {
      activeModelVersion: null,
      models: [],
    });
    const idx = reg.models.findIndex((m) => m.modelVersion === config.modelVersion);
    if (idx >= 0) {
      reg.models[idx] = config;
    } else {
      reg.models.push(config);
    }
    if (options?.activate || !reg.activeModelVersion) {
      reg.activeModelVersion = config.modelVersion;
    }
    this.atomicWriteJson(this.modelRegistryPath, reg);
    this.appendLog(
      'INFO',
      'ModelRegistry',
      'MODEL_REGISTERED',
      `version=${config.modelVersion} active=${reg.activeModelVersion}`
    );
  }

  getModelRegistry(): ModelRegistryFile {
    return this.readJsonSafe<ModelRegistryFile>(this.modelRegistryPath, {
      activeModelVersion: null,
      models: [],
    });
  }

  getActiveModelConfig(): OracleModelConfig | null {
    const reg = this.getModelRegistry();
    if (!reg.activeModelVersion) return reg.models[0] || null;
    return (
      reg.models.find((m) => m.modelVersion === reg.activeModelVersion) ||
      reg.models[0] ||
      null
    );
  }

  rollbackModelVersion(targetVersion: string): OracleModelConfig {
    const reg = this.getModelRegistry();
    const target = reg.models.find((m) => m.modelVersion === targetVersion);
    if (!target) {
      throw new Error(`MODEL_VERSION_NOT_FOUND: ${targetVersion}`);
    }
    const prev = reg.activeModelVersion;
    reg.activeModelVersion = targetVersion;
    this.atomicWriteJson(this.modelRegistryPath, reg);
    this.appendLog(
      'WARN',
      'ModelRegistry',
      'MODEL_ROLLBACK',
      `switched active model from ${prev ?? 'none'} to ${targetVersion}`
    );
    return target;
  }

  // ============================================================================
  // Immutable Pre-Match Predictions & Isolated Post-Match Evaluations
  // ============================================================================
  getAllPredictions(): ImmutablePredictionRecord[] {
    return this.readJsonSafe<ImmutablePredictionRecord[]>(this.predictionsPath, []);
  }

  getAllEvaluations(): PredictionEvaluationRecord[] {
    return this.readJsonSafe<PredictionEvaluationRecord[]>(this.evaluationsPath, []);
  }

  /**
   * Inserts a NEW immutable pre-match prediction + initial PENDING evaluation.
   * STRICT IMMUTABILITY GUARD: refuses to overwrite any existing prediction!
   */
  insertImmutablePrediction(record: ImmutablePredictionRecord): void {
    const preds = this.getAllPredictions();
    const duplicate = preds.find(
      (p) =>
        p.predictionId === record.predictionId ||
        (p.matchKey === record.matchKey && p.modelVersion === record.modelVersion)
    );
    if (duplicate) {
      throw new Error(
        `IMMUTABLE_PREDICTION_VIOLATION: Prediction for match=${record.matchKey} model=${record.modelVersion} is already locked and cannot be overwritten.`
      );
    }
    const lockedRecord: ImmutablePredictionRecord = {
      ...record,
      immutableLocked: true,
    };
    preds.push(lockedRecord);
    this.atomicWriteJson(this.predictionsPath, preds);

    const evals = this.getAllEvaluations();
    if (!evals.some((e) => e.predictionId === lockedRecord.predictionId)) {
      evals.push({
        predictionId: lockedRecord.predictionId,
        matchKey: lockedRecord.matchKey,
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
      });
      this.atomicWriteJson(this.evaluationsPath, evals);
    }
  }

  /**
   * Batch insert helper skipping already-locked records idempotently while NEVER overwriting existing ones.
   */
  upsertBatchIfAbsent(
    records: Array<{
      prediction: ImmutablePredictionRecord;
      settlement?: {
        homeGoals: number;
        awayGoals: number;
        outcome: Outcome1X2;
      } | null;
    }>
  ): { inserted: number; skippedImmutable: number; settled: number } {
    const preds = this.getAllPredictions();
    const evals = this.getAllEvaluations();
    const existingPairSet = new Set(
      preds.map((p) => `${p.matchKey}__${p.modelVersion}`)
    );
    const evalById = new Map(evals.map((e, idx) => [e.predictionId, idx]));

    let inserted = 0;
    let skippedImmutable = 0;
    let settled = 0;
    const nowIso = new Date().toISOString();

    for (const item of records) {
      const p = { ...item.prediction, immutableLocked: true as const };
      const pairKey = `${p.matchKey}__${p.modelVersion}`;
      if (existingPairSet.has(pairKey)) {
        skippedImmutable++;
      } else {
        preds.push(p);
        existingPairSet.add(pairKey);
        inserted++;
      }

      const existingEvalIdx = evalById.get(p.predictionId);
      const evalRec = this.buildEvaluationRecord(p, item.settlement || null, nowIso);
      if (existingEvalIdx !== undefined) {
        // Only settle PENDING rows if a real score just arrived; never touch prediction fields
        const cur = evals[existingEvalIdx];
        if (cur.status === 'PENDING' && evalRec.status !== 'PENDING') {
          evals[existingEvalIdx] = evalRec;
          settled++;
        }
      } else {
        evalById.set(p.predictionId, evals.length);
        evals.push(evalRec);
        if (evalRec.status !== 'PENDING') settled++;
      }
    }

    if (inserted > 0) this.atomicWriteJson(this.predictionsPath, preds);
    if (inserted > 0 || settled > 0) this.atomicWriteJson(this.evaluationsPath, evals);
    return { inserted, skippedImmutable, settled };
  }

  /**
   * Explicitly forbids modifying any core pre-match prediction attributes.
   * Always throws IMMUTABLE_PREDICTION_VIOLATION.
   */
  attemptOverwritePrediction(
    predictionId: string,
    _patch: Partial<ImmutablePredictionRecord>
  ): never {
    throw new Error(
      `IMMUTABLE_PREDICTION_VIOLATION: Prediction ${predictionId} is permanently locked pre-kickoff and cannot be mutated.`
    );
  }

  private buildEvaluationRecord(
    p: ImmutablePredictionRecord,
    settlement: { homeGoals: number; awayGoals: number; outcome: Outcome1X2 } | null,
    nowIso: string
  ): PredictionEvaluationRecord {
    if (!settlement) {
      return {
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
      };
    }

    const outcomeHit = p.predictedOutcome === settlement.outcome;
    const exactScoreHit =
      p.predictedScore.homeGoals === settlement.homeGoals &&
      p.predictedScore.awayGoals === settlement.awayGoals;
    const status =
      p.selectionDecision === 'NO_BET'
        ? 'NO_BET'
        : outcomeHit
        ? 'CORRECT'
        : 'WRONG';

    return {
      predictionId: p.predictionId,
      matchKey: p.matchKey,
      actualHomeGoals: settlement.homeGoals,
      actualAwayGoals: settlement.awayGoals,
      actualOutcome: settlement.outcome,
      status,
      exactScoreHit,
      outcomeHit,
      rps: Number(rps(p.probs1X2, settlement.outcome).toFixed(5)),
      logLoss: Number(logLoss(p.probs1X2, settlement.outcome).toFixed(5)),
      brier: Number(brierScore(p.probs1X2, settlement.outcome).toFixed(5)),
      settledAt: nowIso,
    };
  }

  /**
   * Settles post-match outcomes cleanly in the isolated evaluations store without touching predictions.json.
   */
  settleMatchResult(
    matchKey: string,
    actualHomeGoals: number,
    actualAwayGoals: number
  ): number {
    const preds = this.getAllPredictions().filter((p) => p.matchKey === matchKey);
    if (preds.length === 0) return 0;

    const evals = this.getAllEvaluations();
    const evalIdxByPredId = new Map(evals.map((e, i) => [e.predictionId, i]));
    const actualOutcome: Outcome1X2 =
      actualHomeGoals > actualAwayGoals
        ? 'H'
        : actualHomeGoals === actualAwayGoals
        ? 'D'
        : 'A';
    const nowIso = new Date().toISOString();
    let updated = 0;

    for (const p of preds) {
      const rec = this.buildEvaluationRecord(
        p,
        { homeGoals: actualHomeGoals, awayGoals: actualAwayGoals, outcome: actualOutcome },
        nowIso
      );
      const idx = evalIdxByPredId.get(p.predictionId);
      if (idx !== undefined) {
        const cur = evals[idx];
        if (
          cur.status !== 'PENDING' &&
          cur.actualHomeGoals === actualHomeGoals &&
          cur.actualAwayGoals === actualAwayGoals
        ) {
          continue;
        }
        evals[idx] = rec;
      } else {
        evals.push(rec);
      }
      updated++;
    }

    if (updated > 0) {
      this.atomicWriteJson(this.evaluationsPath, evals);
      this.appendLog(
        'INFO',
        'StorageEngine',
        'MATCH_SETTLED',
        `match=${matchKey} score=${actualHomeGoals}-${actualAwayGoals} count=${updated}`
      );
    }
    return updated;
  }

  /** Create a full portable JSON backup snapshot of the Oracle DB */
  exportBackup(): {
    exportedAt: string;
    migrations: SchemaMigrationRecord[];
    dataVersions: DataVersionRecord[];
    modelRegistry: ModelRegistryFile;
    predictions: ImmutablePredictionRecord[];
    evaluations: PredictionEvaluationRecord[];
  } {
    return {
      exportedAt: new Date().toISOString(),
      migrations: this.getMigrations(),
      dataVersions: this.getDataVersions(),
      modelRegistry: this.getModelRegistry(),
      predictions: this.getAllPredictions(),
      evaluations: this.getAllEvaluations(),
    };
  }
}
