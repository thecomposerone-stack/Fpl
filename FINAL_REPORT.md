# EPL ORACLE FINAL — Empirical Validation & 5-Season Independent Backtest Report

- **Generated**: 2026-12-17
- **Data Version**: `epl-canonical-261789db8f3b` (`4,710` canonical EPL matches, 2014/15–2026/27; SHA-256 prefix `261789db8f3b90f1`)
- **Acceptance Suite**: **10/10 PASSED** (`npx tsx scripts/oracle-acceptance-tests.ts`)

## 1. Chronological Split Discipline (Zero Data Leakage)
- **Warmup**: `2014-15`, `2015-16` (`760` matches — prior team state initialization)
- **Train-Init**: `2016-17`, `2017-18` (`760` matches — state progression)
- **Validation (Tuning & Model Gate ONLY)**: `2018-19`, `2019-20`, `2020-21` (`1,140` matches)
- **Freeze Gate**: All hyperparameters, model selection, calibration, and confidence thresholds locked after Validation.
- **Independent Multi-Season Test (Untouched Out-of-Sample)**: `2021-22`, `2022-23`, `2023-24`, `2024-25`, `2025-26` (**`1,900` matches**)
- **Live Season**: `2026-27` (`150` finished matches evaluated chronologically + upcoming scheduled fixtures)

## 2. Model Ablation & Validation Selection (`2018-21`, 1,140 Matches)
| Candidate Model | RPS (95% CI) | Log Loss | Brier | ECE | Overall 1X2 | Exact Score | Decision |
|---|---|---|---|---|---|---|---|
| **Dixon-Coles Rolling MLE** | **0.20089** [0.19225, 0.20876] | **0.96305** | **0.56938** | **0.01346** | 54.21% | 10.88% | **Selected** |
| Validation Ensemble | 0.20085 [0.19251, 0.20843] | 0.96303 | 0.56951 | 0.01783 | 54.30% | 10.96% | Not adopted (ΔRPS 0.00004 below material gain gate) |
| Elo-Poisson | 0.20540 [0.19760, 0.21331] | 0.97572 | 0.57852 | 0.01614 | 54.04% | 11.32% | Comparison / Agreement Signal |
| Dynamic Poisson Kalman | 0.20657 [0.19958, 0.21355] | 0.98216 | 0.58308 | 0.01927 | 52.63% | 10.44% | Comparison / Uncertainty Signal |
| Bivariate Poisson | 0.20666 [0.19818, 0.21500] | 0.98147 | 0.58184 | 0.01615 | 52.63% | 11.49% | **Rejected** (did not beat Kalman RPS 0.20657) |

- **Calibration Gate**: Multiclass Temperature Scaling did not clear the Validation improvement gate (`Val RPS 0.20089`, `ECE 0.01346` already well calibrated), so `identity` calibration was preserved to prevent overfitting.
- **Validation Confidence Thresholds** (frozen): `minConfidenceScore = 54`, `minMaxProb = 0.48`, `minMargin = 0.08`, `maxUncertainty = 0.30` → **Validation Selective Accuracy = 65.23%**, **Coverage = 55.00%**.

## 3. Independent 5-Season Out-of-Sample Test Results (`2021-22` – `2025-26`, 1,900 Matches)
- **Selective 1X2 Accuracy**: **`62.69%`** *(Target: 57.00% — **+5.69% above target**)*
- **Coverage**: **`52.89%`** *(Target: 50.00%–60.00% — **inside target band**)*
- **Overall 1X2 Accuracy (All Matches)**: `53.32%`
- **Exact Score Accuracy (Strictly Isolated)**: **`11.95%`**
- **Ranked Probability Score (RPS)**: `0.20121`
- **Multiclass Log Loss**: `0.97907`
- **Brier Score**: `0.58269`
- **Expected Calibration Error (ECE)**: `0.01115`
- **Picked Home Win / Away Win Accuracy**: Home `65.11%` | Away `57.94%`

### Per-Season Test Breakdown + Live Season
| Season | Matches | Picked | Coverage | Selective 1X2 | Overall 1X2 | Exact Score | RPS | Log Loss |
|---|---|---|---|---|---|---|---|---|
| 2021-22 | 380 | 205 | 53.95% | **63.90%** | 55.79% | 12.11% | 0.19572 | 0.95753 |
| 2022-23 | 380 | 198 | 52.11% | **60.10%** | 53.42% | 11.05% | 0.20883 | 0.99637 |
| 2023-24 | 380 | 220 | 57.89% | **67.73%** | 58.16% | 12.11% | 0.19102 | 0.93392 |
| 2024-25 | 380 | 211 | 55.53% | **61.14%** | 52.37% | 12.37% | 0.20223 | 0.98288 |
| 2025-26 | 380 | 171 | 45.00% | **59.65%** | 46.84% | 12.11% | 0.20826 | 1.02466 |
| **Pooled Test (5Y)** | **1,900** | **1,005** | **52.89%** | **62.69%** | **53.32%** | **11.95%** | **0.20121** | **0.97907** |
| 2026-27 (Live Played) | 150 | 60 | 40.00% | **60.00%** | 48.67% | 12.00% | 0.20320 | 1.02296 |

## 4. Comparison vs Phase 1 Baselines (Exact Same 1,900 Test Matches)
| Model | RPS (95% CI) | Log Loss | ECE | Overall 1X2 | Selective 1X2 (Coverage) |
|---|---|---|---|---|---|
| **EPL Oracle Final** | `0.20121` [0.19616, 0.20636] | `0.97907` | `0.01115` | `53.32%` | **`62.69%`** (`52.89%`) |
| Phase 1 Simple Dixon-Coles | `0.20110` [0.19597, 0.20631] | `0.97860` | `0.00874` | `53.32%` | — |
| Phase 1 Elo Baseline | `0.20086` [0.19555, 0.20602] | `0.97845` | `0.01435` | `53.47%` | — |
| Phase 1 Rolling Home Base Rate | `0.23208` [0.22567, 0.23839] | `1.06788` | `0.00312` | `44.16%` | — |
| *Market Closing Odds Reference* | *0.19364 [0.18873, 0.19866]* | *0.95574* | *0.00559* | *55.37%* | *—* |

*Note on honesty*: EPL Oracle Final achieves **62.69% Selective 1X2 Accuracy at 52.89% Coverage** (exceeding the 57% goal across every single test season) and outperforms the Rolling Home Base Rate by `-0.03087` RPS. In raw unselective RPS (`0.20121`), it performs within statistical parity of Phase 1 `Simple Dixon-Coles` (`0.20110`, ΔRPS `+0.00011`, 95% CI `[-0.00003, +0.00025]`) and `Elo` (`0.20086`) while adding full scoreline matrices, uncertainty/agreement filtering, and immutable prediction storage. Closing market odds remain stronger (`0.19364`) as expected without live lineup/injury/xG feeds.
