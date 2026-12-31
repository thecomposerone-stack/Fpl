# FPL Edge — Repository Map

Generated during Phase 1 Baseline Inspection (`2026-12-31`).

## Top-Level Structure
- `src/` — React 19 + Vite 8 + TypeScript + Tailwind v4 RTL frontend
  - `src/App.tsx` — Root router (5 bottom-nav routes: `/today`, `/team`, `/scout`, `/predictions`, `/fixtures`), `LoginGatePage` gate, 3 modals (`PlayerModal`, `ConflictResolutionModal`, `AuthSettingsModal`)
  - `src/auth/` — Multi-account authentication & isolation (`auth.contract.ts`, `accountAuthManager.ts`, `accountCacheStore.ts`, `secureSessionStore.ts`)
  - `src/components/` — Domain views & modals (`TodayView`, `DashboardAndTeamViews`, `ScoutView`, `PredictionsView`, `FixturesView`, `EplOracleView`, `BreakoutEngineView`, `SeasonDecisionView`, `BacktestView`, `DataHealthView`, `AuthSettingsModal`, `FplBrowserPanel`, `PlayerModal`, `ConflictResolutionModal`, `LoginGatePage`, `ClubKit`, `Charts`, `UxHelpers`)
  - `src/utils/` — `apiClient.ts` (multi-environment HTTP + APK loopback + offline cache), `fplEngine.ts` (client lineup/transfer/wildcard optimizer), `fplBridge.ts` (Android WebView bridge)
  - `src/types/fpl.ts` — Shared domain & API TypeScript interfaces
- `server.ts` — Express full-stack server with Vite middleware in dev (34 existing `/api/*` endpoints)
- `server/` — Core backend engines
  - `predictionEngine.ts` — Player xP, minutes, bonus, Monte Carlo, Dixon-Coles fixture lambdas
  - `liveScoring.ts` — Official FPL points calculator + ESPN live overlay
  - `breakoutEngine.ts` — Tactical matchup & breakout detection engine
  - `seasonDecisionEngine.ts` — Season strategy & Monte Carlo chip/hit simulator
  - `backtestEngine.ts` — Walk-forward player prediction backtest
  - `espnProvider.ts` — ESPN provider client, team mapping, metrics, Data Health report
  - `marketOdds.ts` — Pre-match closing/market odds ingestion (`football-data.co.uk`)
  - `fplCompanion.ts` — Zero-cookie one-tap browser companion bridge
  - `squadHistory.ts` — Pre-deadline prediction snapshot persistence
  - `tacticalEngine.ts` — Tactical team profile helpers
- `match-oracle/` — Unified EPL Match Oracle subsystem (13 modules: `contracts`, `core`, `dataEngine`, `featureEngine`, `mathEngine`, `baselines`, `calibrationEngine`, `confidenceEngine`, `backtestEngine`, `analyticsEngine`, `historyEngine`, `storageEngine`, `oraclePipeline`)
- `android-app/` — Native Android wrapper (`MainActivity.java`, `LocalAssetHttpServer`, Gradle Kotlin DSL)
- `data/` — Historical datasets (2014–2027 raw/processed), `oracle_db/`, `breakout_validation_2025_26.json`, `season_decision_report.json`, `SOURCES.md`, `FEATURE_AVAILABILITY.md`
- `scripts/` — Verification, backtest, seed generation, and study scripts (16 files)
- `tests/ui.test.cjs` — Playwright phone viewport (`360x780`) UI smoke test
- `.github/workflows/` — `release-apk.yml` (APK build & release), `ui-test.yml` (lint + UI test + Java compile)
- `firebase-blueprint.json`, `firestore.rules`, `firestore.rules.test.ts`, `security_spec.md` — Firebase Firestore security schema & rules
