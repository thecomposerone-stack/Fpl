# EPL Oracle Final — System Architecture, DB Schema, API & Operations Manual

## 1. Decoupled 10-Module Architecture
All modules communicate strictly through typed interfaces in `match-oracle/contracts.ts`. No mathematical formulas are coupled to the Express HTTP layer or React UI.

| # | Module | File | Responsibility |
|---|---|---|---|
| 1 | **Data Engine** | `match-oracle/dataEngine.ts` | Loads canonical EPL dataset (`data/processed/matches_all.json`, 4,710 matches, 36 teams), computes SHA-256 dataset hash, scores data quality, merges live schedule safely, enforces `matchDateIso < asOfIso`. |
| 2 | **Feature Engineering** | `match-oracle/featureEngine.ts` | Extracts strictly pre-kickoff rolling stats (goals, rest days, shot differentials, promoted status) + pluggable optional providers (`OptionalXgProvider`, `OptionalInjuriesProvider`, `OptionalLineupsProvider`, `OptionalPlayerFeaturesProvider`). Never fabricates unavailable sources. |
| 3 | **Mathematical Engine** | `match-oracle/mathEngine.ts` | Dynamic Poisson State-Space + Kalman Filter, Bayesian Shrinkage for newly promoted teams, Time Decay, Dynamic Home Advantage, Gauss-Hermite Uncertainty Integration, Dixon-Coles $\tau$ Scoreline Matrix (`0..7 x 0..7`), independent `DixonColesRollingModel`, `EloPoissonModel`, `BivariatePoisson`, and Validation-gated Ensemble blender. |
| 4 | **Calibration Engine** | `match-oracle/calibrationEngine.ts` | Multiclass Temperature + Class-Bias Scaling fitted strictly on Validation (`2018-21`) and adopted only upon statistically meaningful Log-Loss/RPS improvement. |
| 5 | **Confidence & Selection Engine** | `match-oracle/confidenceEngine.ts` | Combines calibrated probabilities, outcome margin (`p1 - p2`), Kalman predictive uncertainty, inter-model agreement, and data quality to issue `PICK` vs `NO_BET / LOW CONFIDENCE`. Thresholds tuned only on Validation. |
| 6 | **Backtesting Engine** | `match-oracle/backtestEngine.ts` | Chronological walk-forward protocol: Warmup (`2014-16`) + TrainInit (`2016-18`) → Validation (`2018-21`) → Freeze → 5-Season Independent Test (`2021-26`, 1,900 matches) + Live (`2026-27`, 150 played). |
| 7 | **Prediction Storage Engine** | `match-oracle/storageEngine.ts` | Atomic temp-rename persistent DB (`data/oracle_db/`), versioned schema migrations (`001`–`003`), SQL DDL reference (`data/oracle_db/schema.sql`), immutable pre-kickoff predictions ledger, isolated post-match evaluations, model version registry & rollback, backup export. |
| 8 | **Match History Engine** | `match-oracle/historyEngine.ts` | Joins immutable predictions and evaluations with filtering by `season`, `gw`, `modelVersion`, `status`, and team `search`. |
| 9 | **Analytics & Reporting** | `match-oracle/analyticsEngine.ts` | Computes Overall 1X2 Accuracy, Selective 1X2 Accuracy, Coverage, Home/Draw/Away Accuracies, strictly isolated Exact Score Accuracy, Log Loss, Brier, RPS, and ECE + reliability curve across Season/GW/Model slices. |
| 10 | **User Interface** | `src/components/EplOracleView.tsx` | Pure API-driven dashboard showing Most Likely Score, 1X2 Outcome / `NO BET`, separated Exact Score Prob vs 1X2 Probabilities vs Confidence, Match History browser, Analytics, and Model Rollback controls. |

## 2. Database Schema & Migrations
Location: `data/oracle_db/`
- SQL DDL Specification: `data/oracle_db/schema.sql`
- Applied Migrations (`schema_migrations.json`):
  - `001_initial_immutable_predictions_and_evals`
  - `002_model_registry_versions_and_rollback`
  - `003_season_gw_indexes_and_audit_logs`
- **Immutability Enforcement**: `predictions.json` is append-only per `(matchKey, modelVersion)`. Any overwrite attempt throws `IMMUTABLE_PREDICTION_VIOLATION`. Actual scores, outcome hits, exact-score hits, and proper scoring rules (`RPS`, `LogLoss`, `Brier`) are stored strictly in `evaluations.json`.

## 3. REST API Documentation (`/api/oracle/*`)
- `GET /api/oracle/overview` — Returns active model config, registered versions, migrations, data lineage, upcoming `PENDING` predictions, recent settled matches, summary analytics, and backtest report.
- `POST /api/oracle/sync` — Syncs latest live fixtures, settles completed matches in `evaluations.json`, and inserts immutable pre-kickoff predictions for upcoming fixtures.
- `GET /api/oracle/history?season=&gw=&modelVersion=&status=&search=&limit=&offset=` — Paginated match history joined with evaluations.
- `GET /api/oracle/analytics?season=&gw=&modelVersion=` — Full 11-metric analytics report and breakdowns.
- `GET /api/oracle/backtest` — Complete Validation + 5-Season Test + Phase 1 Baseline comparison report.
- `POST /api/oracle/rollback` — Body `{ "modelVersion": "..." }` switches active model version in registry with audit log.
- `GET /api/oracle/backup` — Exports portable full JSON snapshot of migrations, versions, registry, predictions, and evaluations.

## 4. Installation, Verification, Backup & Recovery
- **Requirements**: Node.js >= 20, npm.
- **Install & Run**:
  1. `npm install`
  2. `npx tsx scripts/oracle-final-backtest.ts` (builds backtest & seeds `data/oracle_db/`)
  3. `npx tsx scripts/oracle-acceptance-tests.ts` (runs all 10 verification gates)
  4. `npm run dev` (serves Express API + Vite SPA on port `3000`)
- **Backup**: Download/archive `GET /api/oracle/backup` or copy `data/oracle_db/`.
- **Recovery**: Restore `data/oracle_db/*.json` (or regenerate deterministic historical baseline via `npx tsx scripts/oracle-final-backtest.ts`) and restart server (`EplOracleSystem` auto-applies migrations idempotently).
