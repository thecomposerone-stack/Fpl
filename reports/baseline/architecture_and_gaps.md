# FPL Edge — Architecture, Inventory, Dependency Graph & Integration Gap Report

## Classification Legend
- `EXISTING_AND_WORKING` — Verified by executable test or runtime check
- `EXISTING_BUT_INCOMPLETE` — Core logic exists; missing required contract, endpoint, or safety layer
- `EXISTING_BUT_DISCONNECTED` — Module exists but not wired into full API/UI flow
- `MISSING` — Required capability not implemented yet
- `BROKEN` — Verified defect
- `NOT_VERIFIED` — Cannot verify due to external toolchain/provider restriction

## Feature & Engine Inventory
| Capability | Classification | Evidence / Source Files | Gaps to Close |
|---|---|---|---|
| Shared Domain Contracts | `EXISTING_BUT_INCOMPLETE` | `src/types/fpl.ts`, `match-oracle/contracts.ts` | Add unified `PlayerPrediction`, `PlayerLiveEvent`, `NewsItem`, `PredictionSnapshot`, `DataStatus` contract helpers |
| Unified Data Foundation & 4-Tier Cache | `EXISTING_BUT_INCOMPLETE` | `server.ts`, `server/espnProvider.ts`, `src/auth/accountCacheStore.ts` | Separate `PUBLIC_DATA_CACHE`, `LIVE_DATA_CACHE`, `ACCOUNT_DATA_CACHE`, `HISTORICAL_DATA_CACHE` with explicit TTL, staleness, validation, dedup, retry/backoff |
| Engine 1: Multi-GW Squad Optimizer | `EXISTING_BUT_INCOMPLETE` | `src/utils/fplEngine.ts`, `server/seasonDecisionEngine.ts` | Expose server-side `GET /api/optimizer/plan` & `POST /api/optimizer/evaluate`, add exhaustive constraint + brute-force tests |
| Engine 2: Probabilistic Match Engine | `EXISTING_AND_WORKING` | `match-oracle/*`, `server/predictionEngine.ts` (`10/10` oracle tests, `9/9` phase 1 tests) | Expose unified `GET /api/matches/probabilities` & `GET /api/players/predictions` with version/cutoff metadata |
| Engine 3: Live Event & Points Engine | `EXISTING_BUT_INCOMPLETE` | `server/liveScoring.ts` (`34,448` rows, `0` mismatches) | Add idempotent event ledger (new/update/correct/remove/delayed/duplicate), VC fallback, auto-subs, `LIVE_ESTIMATED`/`OFFICIAL_CONFIRMED`/`STALE`/`UNAVAILABLE`, `GET /api/live/fixtures` & `GET /api/live/entry/:entryId` |
| Engine 4: Rival Intelligence Engine | `MISSING` | Only global league 314 top-10 snippet in `server.ts` | Implement `server/rivalIntelligence.ts` (standings, EO, differentials, captain diff, remaining players, rank sim, account isolation) + `/api/leagues/:leagueId/rivals` & `/compare/:entryId` |
| Engine 5: Player Breakout Detection | `EXISTING_AND_WORKING` | `server/breakoutEngine.ts`, `data/breakout_validation_2025_26.json` | Add `/api/breakout` route alias and cross-engine test feeding breakout candidates into Optimizer |
| Engine 6: Expert Intelligence Engine | `MISSING` | Raw FPL `news`/`chanceOfPlaying` only | Implement `server/expertIntelligence.ts` (`NewsItem`, source reliability tiers, dedup, expiry, conflict resolution, traceable adjustment without mutating historical snapshots) + `GET /api/intelligence/news` |
| Security & Account Isolation | `EXISTING_AND_WORKING` | `src/auth/*` (`6/6` tests), `firestore.rules`, `security_spec.md` | Fix global `CookieManager.removeAllCookies` in `MainActivity.java`; replace `window.confirm` in `FplBrowserPanel.tsx` |
| Frontend Integration | `EXISTING_BUT_DISCONNECTED` | `src/App.tsx`, `TodayView`, `DashboardAndTeamViews`, `ScoutView`, `FixturesView`, `PredictionsView` | Integrate Rival Intelligence, Expert Intelligence, and Live Center freshness panel cleanly into existing RTL UI |
| Android APK Build | `NOT_VERIFIED` | `android-app/`, `.github/workflows/release-apk.yml` | Depends on local Android SDK/Gradle availability or GitHub Actions |
| Live Official FPL API (Cloud) | `NOT_VERIFIED` | `data/SOURCES.md` (HTTP `403` Varnish) | External CDN restriction on cloud IPs |

## Dependency Graph
```
[Official FPL API / FPL Core Insights / ESPN / football-data.co.uk]
                          │
                          ▼
            [Data Foundation (4-Tier Cache)]
          ┌───────────────┼───────────────┐
          ▼               ▼               ▼
   [Match Engine]  [Expert Intel]  [Live Event Ledger]
     (Oracle+xP)    (News/Avail)    (Idempotent + Rules)
          │               │               │
          ├───────────────┘               │
          ▼                               ▼
   [Breakout Engine] ──► [Multi-GW Optimizer] ◄── [Rival Intel]
                                  │
                                  ▼
                [REST API Contracts (server.ts)]
                                  │
                                  ▼
               [React RTL UI & Android WebView]
```
