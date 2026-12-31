// FPL EDGE — Shared Canonical Contracts (All 6 Engines)
// Single source of truth for primary identifiers, prediction envelopes,
// data freshness states, live event ledger items, rival intelligence, and news items.

import type { PositionCode } from '../src/types/fpl.ts';

export type DataStatus =
  | 'LIVE_ESTIMATED'
  | 'OFFICIAL_CONFIRMED'
  | 'STALE'
  | 'UNAVAILABLE';

export type CacheTier =
  | 'PUBLIC_DATA_CACHE'
  | 'LIVE_DATA_CACHE'
  | 'ACCOUNT_DATA_CACHE'
  | 'HISTORICAL_DATA_CACHE';

export interface PredictionEnvelope {
  player_id: number; // Official FPL element ID (never player name)
  gameweek: number;
  model_version: string;
  generated_at: string; // ISO-8601
  data_cutoff: string; // ISO-8601 (strictly pre-deadline / pre-match)
  expected_points: number;
  confidence: number; // [0, 1]
  prediction_status: 'VALID' | 'DEGRADED' | 'UNAVAILABLE' | 'HISTORICAL_IMMUTABLE';
}

export interface PredictionSnapshot extends PredictionEnvelope {
  snapshot_id: string;
  immutable: true;
  expected_minutes: number;
  p_start: number;
  p_60_plus: number;
  components: {
    appearance: number;
    goals: number;
    assists: number;
    clean_sheet: number;
    bonus: number;
    defensive_contribution: number;
    saves: number;
    deductions: number;
  };
  source_news_ids: string[];
}

export type LiveEventOperation = 'new' | 'updated' | 'corrected' | 'removed' | 'delayed';

export interface PlayerLiveEvent {
  event_id: string; // Logical unique key per player+fixture+stat version
  player_id: number; // Official FPL element ID
  fixture_id: number;
  gameweek: number;
  operation: LiveEventOperation;
  revision: number; // Monotonic revision for idempotent overwrite/correction
  event_timestamp: string; // ISO-8601
  received_at: string; // ISO-8601
  status: DataStatus;
  pos: PositionCode;
  stats: {
    minutes: number;
    goalsScored: number;
    assists: number;
    cleanSheets: number;
    goalsConceded: number;
    bonusProvisional: number;
    bonusConfirmed: number | null;
    defensiveContribution: number;
    saves: number;
    ownGoals: number;
    penaltiesSaved: number;
    penaltiesMissed: number;
    yellowCards: number;
    redCards: number;
  };
}

export type SourceReliability =
  | 'OFFICIAL'
  | 'VERIFIED_MEDIA'
  | 'EXPERT_OPINION'
  | 'UNVERIFIED';

export type NewsInformationType =
  | 'injury'
  | 'suspension'
  | 'return_from_injury'
  | 'rotation_risk'
  | 'starting_probability'
  | 'predicted_lineup'
  | 'confirmed_lineup'
  | 'manager_statement'
  | 'tactical_change';

export interface NewsItem {
  news_id: string;
  player_id: number; // Official FPL element ID
  team_id: number;
  source_name: string;
  source_url: string;
  published_at: string; // ISO-8601
  retrieved_at: string; // ISO-8601
  information_type: NewsInformationType;
  confidence: number; // [0, 1]
  expiration_time: string; // ISO-8601
  verification_status: SourceReliability;
  summary: string;
  availability_pct: number | null; // 0, 25, 50, 75, 100 or null
  expected_minutes_multiplier: number; // [0, 1]
  is_confirmed_lineup: boolean;
}

export interface ApiEnvelope<T> {
  ok: boolean;
  data: T;
  meta: {
    contract_version: 'v1';
    source: string;
    cache_tier: CacheTier;
    data_status: DataStatus;
    generated_at: string;
    data_cutoff: string | null;
    stale: boolean;
    model_version?: string;
    warnings?: string[];
  };
}

export interface ApiErrorEnvelope {
  ok: false;
  error: {
    code: string;
    message: string;
    retryable: boolean;
    timestamp: string;
  };
}

export const MODEL_VERSIONS = {
  playerPrediction: 'v2.2.0-calibrated-dc-mc',
  matchOracleMarket: 'v2.1.0-oracle-market-hybrid',
  matchOraclePure: 'v2.0.0-oracle-kalman-dc',
  optimizer: 'v1.0.0-multi-gw-exact-constraints',
  liveScoring: 'v1.0.0-official-fpl-idempotent',
  breakout: 'v1.1.0-xp-ranked-tactical',
  rivalIntelligence: 'v1.0.0-league-eo-mc',
  expertIntelligence: 'v1.0.0-traceable-news',
} as const;
