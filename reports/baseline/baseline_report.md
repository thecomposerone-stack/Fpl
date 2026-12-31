# FPL Edge — Baseline Report

Recorded BEFORE any code modifications (`2026-12-31`).

## Git Checkpoint
- Status: **NOT A GIT REPOSITORY** (`.git` missing in workspace; filesystem snapshot used as baseline reference).

## Original Build & Lint Results
- `tsc --noEmit` (`lint_applet`): **PASS** (0 errors)
- `vite build` (`compile_applet`): **PASS** (0 errors)
- `eslint` installed: `v10.17.0`

## Original Test Suite Results
| Test Script | Result | Key Evidence |
|---|---|---|
| `scripts/verify-scoring.ts` | **PASS** | `2023-24: 11,384 rows (0 mismatch)`, `2024-25: 11,566 rows (0 mismatch)`, `2025-26: 11,498 rows (0 mismatch)` — total **34,448 rows, 0 mismatches** |
| `scripts/verify-auth-contract.ts` | **PASS** | `ALL_6_ACCEPTANCE_RULES_PASSED { verifyCalls: 5 }` |
| `scripts/test-season-invariants.ts` | **PASS** | `ALL 11 INVARIANT TESTS PASSED` |
| `scripts/oracle-acceptance-tests.ts` | **PASS** | `ALL 10/10 EPL ORACLE ACCEPTANCE TESTS PASSED` |
| `scripts/oracle-phase1-tests.ts` | **PASS** | `ALL 9 PHASE 1 UNIT TESTS PASSED` |

## Recorded Historical Prediction Metrics (Source: `docs/accuracy.md` & `data/breakout_validation_2025_26.json`)
- Player Prediction (`2025-26`, `n=13,148`, `marketWeight=0.85`): RMSE `2.6499`, MAE `1.8054`, Bias `+0.0297`, Spearman `0.5461`, Captain avg `7.48 pts/GW`
- Match Oracle (`2021-26`, `1,900` matches): Market RPS `0.1949` (Brier `0.5699`, LogLoss `0.9594`, Acc `55.32%`), Model RPS `0.2012`
- Breakout Engine (`2025-26`, GW 6–38, `13,148` player-GWs): Top-20 avg `4.78` vs starter baseline `2.22` (`2.15x` uplift), 10+ haul rate `13.5%` vs `3.5%`, Top-10 Hit Rate 5+: `41.2%` vs form baseline `31.5%`

## Known External Blockers
- Official `fantasy.premierleague.com/api` returns HTTP `403` (Varnish CDN block) from cloud container IPs (documented in `data/SOURCES.md`).
- Local Android SDK/Gradle availability checked in baseline phase.
