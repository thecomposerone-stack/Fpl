-- EPL Oracle Final — Relational Storage Schema (PostgreSQL / SQLite Compatible DDL)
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
