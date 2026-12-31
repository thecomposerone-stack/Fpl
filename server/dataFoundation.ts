// FPL EDGE — Unified Data Foundation & 4-Tier Isolated Cache Manager
// Separates PUBLIC_DATA_CACHE, LIVE_DATA_CACHE, ACCOUNT_DATA_CACHE, HISTORICAL_DATA_CACHE.
// Guarantees accountId isolation, TTL expiry, staleness tagging, timeout/retry/backoff,
// provider fallback, deduplication, and field validation.

import type { FixtureItem, Player } from '../src/types/fpl.ts';
import type { CacheTier, DataStatus } from './sharedContracts.ts';

export interface CacheEntry<T> {
  key: string;
  tier: CacheTier;
  value: T;
  source: string;
  storedAtMs: number;
  expiresAtMs: number;
  maxStaleMs: number;
  dataStatus: DataStatus;
}

export interface CacheLookupResult<T> {
  hit: boolean;
  stale: boolean;
  expired: boolean;
  value: T | null;
  source: string | null;
  ageMs: number | null;
  dataStatus: DataStatus;
}

export interface ProviderAttemptLog {
  provider: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
  at: string;
}

export interface TierStats {
  entries: number;
  hits: number;
  staleHits: number;
  misses: number;
  writes: number;
  evictions: number;
}

const DEFAULT_TIER_TTLS_MS: Record<CacheTier, { ttlMs: number; maxStaleMs: number; maxEntries: number }> = {
  PUBLIC_DATA_CACHE: { ttlMs: 10 * 60_000, maxStaleMs: 60 * 60_000, maxEntries: 200 },
  LIVE_DATA_CACHE: { ttlMs: 45_000, maxStaleMs: 5 * 60_000, maxEntries: 150 },
  ACCOUNT_DATA_CACHE: { ttlMs: 2 * 60_000, maxStaleMs: 15 * 60_000, maxEntries: 300 },
  HISTORICAL_DATA_CACHE: { ttlMs: 6 * 60 * 60_000, maxStaleMs: 24 * 60 * 60_000, maxEntries: 200 },
};

function sanitizeKeyPart(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9:_./-]/g, '_').slice(0, 128);
}

/** Formats an account-isolated cache key — refuses invalid accountId so no cross-user bleed can occur. */
export function buildAccountCacheKey(accountId: number, resource: string): string {
  if (!Number.isInteger(accountId) || accountId <= 0) {
    throw new Error('INVALID_ACCOUNT_ID_FOR_CACHE');
  }
  const cleanResource = sanitizeKeyPart(resource);
  if (!cleanResource) {
    throw new Error('EMPTY_ACCOUNT_CACHE_RESOURCE');
  }
  return `acct:${accountId}:${cleanResource}`;
}

export class TieredCacheStore {
  private readonly buckets: Record<CacheTier, Map<string, CacheEntry<unknown>>> = {
    PUBLIC_DATA_CACHE: new Map(),
    LIVE_DATA_CACHE: new Map(),
    ACCOUNT_DATA_CACHE: new Map(),
    HISTORICAL_DATA_CACHE: new Map(),
  };

  private readonly stats: Record<CacheTier, TierStats> = {
    PUBLIC_DATA_CACHE: { entries: 0, hits: 0, staleHits: 0, misses: 0, writes: 0, evictions: 0 },
    LIVE_DATA_CACHE: { entries: 0, hits: 0, staleHits: 0, misses: 0, writes: 0, evictions: 0 },
    ACCOUNT_DATA_CACHE: { entries: 0, hits: 0, staleHits: 0, misses: 0, writes: 0, evictions: 0 },
    HISTORICAL_DATA_CACHE: { entries: 0, hits: 0, staleHits: 0, misses: 0, writes: 0, evictions: 0 },
  };

  private readonly failureLog: ProviderAttemptLog[] = [];

  set<T>(
    tier: CacheTier,
    key: string,
    value: T,
    opts?: {
      source?: string;
      ttlMs?: number;
      maxStaleMs?: number;
      dataStatus?: DataStatus;
      nowMs?: number;
    }
  ): CacheEntry<T> {
    if (tier === 'ACCOUNT_DATA_CACHE' && !/^acct:\d+:.+/.test(key)) {
      throw new Error('ACCOUNT_CACHE_KEY_MISSING_ACCOUNT_ID');
    }
    const cfg = DEFAULT_TIER_TTLS_MS[tier];
    const nowMs = opts?.nowMs ?? Date.now();
    const ttlMs = opts?.ttlMs ?? cfg.ttlMs;
    const maxStaleMs = opts?.maxStaleMs ?? cfg.maxStaleMs;
    const bucket = this.buckets[tier];

    if (!bucket.has(key) && bucket.size >= cfg.maxEntries) {
      const oldestKey = bucket.keys().next().value;
      if (oldestKey !== undefined) {
        bucket.delete(oldestKey);
        this.stats[tier].evictions++;
      }
    }

    const entry: CacheEntry<T> = {
      key,
      tier,
      value,
      source: opts?.source || 'internal',
      storedAtMs: nowMs,
      expiresAtMs: nowMs + Math.max(0, ttlMs),
      maxStaleMs: Math.max(ttlMs, maxStaleMs),
      dataStatus: opts?.dataStatus || (tier === 'LIVE_DATA_CACHE' ? 'LIVE_ESTIMATED' : 'OFFICIAL_CONFIRMED'),
    };
    bucket.set(key, entry);
    this.stats[tier].writes++;
    this.stats[tier].entries = bucket.size;
    return entry;
  }

  get<T>(
    tier: CacheTier,
    key: string,
    opts?: { allowStale?: boolean; nowMs?: number }
  ): CacheLookupResult<T> {
    if (tier === 'ACCOUNT_DATA_CACHE' && !/^acct:\d+:.+/.test(key)) {
      throw new Error('ACCOUNT_CACHE_KEY_MISSING_ACCOUNT_ID');
    }
    const nowMs = opts?.nowMs ?? Date.now();
    const entry = this.buckets[tier].get(key) as CacheEntry<T> | undefined;
    if (!entry) {
      this.stats[tier].misses++;
      return {
        hit: false,
        stale: false,
        expired: false,
        value: null,
        source: null,
        ageMs: null,
        dataStatus: 'UNAVAILABLE',
      };
    }

    const ageMs = Math.max(0, nowMs - entry.storedAtMs);
    if (nowMs <= entry.expiresAtMs) {
      this.stats[tier].hits++;
      return {
        hit: true,
        stale: false,
        expired: false,
        value: entry.value,
        source: entry.source,
        ageMs,
        dataStatus: entry.dataStatus,
      };
    }

    if (opts?.allowStale && ageMs <= entry.maxStaleMs) {
      this.stats[tier].staleHits++;
      // Never mark stale data as LIVE_ESTIMATED or OFFICIAL_CONFIRMED
      return {
        hit: true,
        stale: true,
        expired: true,
        value: entry.value,
        source: entry.source,
        ageMs,
        dataStatus: 'STALE',
      };
    }

    this.stats[tier].misses++;
    return {
      hit: false,
      stale: false,
      expired: true,
      value: null,
      source: entry.source,
      ageMs,
      dataStatus: 'STALE',
    };
  }

  clearAccount(accountId: number): number {
    if (!Number.isInteger(accountId) || accountId <= 0) return 0;
    const prefix = `acct:${accountId}:`;
    const bucket = this.buckets.ACCOUNT_DATA_CACHE;
    let removed = 0;
    for (const k of Array.from(bucket.keys())) {
      if (k.startsWith(prefix)) {
        bucket.delete(k);
        removed++;
      }
    }
    this.stats.ACCOUNT_DATA_CACHE.entries = bucket.size;
    return removed;
  }

  recordAttempt(log: ProviderAttemptLog): void {
    this.failureLog.push(log);
    if (this.failureLog.length > 200) {
      this.failureLog.splice(0, this.failureLog.length - 200);
    }
  }

  getHealthSnapshot(): {
    tiers: Record<CacheTier, TierStats>;
    recentFailures: ProviderAttemptLog[];
    cacheHitRate: number;
  } {
    let totalHits = 0;
    let totalLookups = 0;
    const tiers = { ...this.stats };
    for (const t of Object.keys(tiers) as CacheTier[]) {
      tiers[t] = { ...tiers[t], entries: this.buckets[t].size };
      totalHits += tiers[t].hits + tiers[t].staleHits;
      totalLookups += tiers[t].hits + tiers[t].staleHits + tiers[t].misses;
    }
    return {
      tiers,
      recentFailures: this.failureLog.filter((l) => !l.ok).slice(-25),
      cacheHitRate: totalLookups > 0 ? Number((totalHits / totalLookups).toFixed(4)) : 0,
    };
  }
}

export const sharedDataCache = new TieredCacheStore();

/** Safe JSON parse with explicit failure reporting (never returns malformed partial objects). */
export function parseJsonStrict<T>(raw: string): { ok: true; data: T } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') {
      return { ok: false, error: 'JSON_NOT_OBJECT' };
    }
    return { ok: true, data: parsed as T };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'INVALID_JSON' };
  }
}

export interface NormalizationValidationReport<T> {
  items: T[];
  duplicatesRemoved: number;
  invalidRecordsRejected: number;
  missingFields: string[];
}

/** Validates & deduplicates players keyed strictly by official FPL element ID. */
export function validateAndDedupePlayers(rawPlayers: Player[]): NormalizationValidationReport<Player> {
  const byId = new Map<number, Player>();
  let duplicatesRemoved = 0;
  let invalidRecordsRejected = 0;
  const missingFields = new Set<string>();

  for (const p of rawPlayers) {
    if (!p || !Number.isInteger(p.id) || p.id <= 0) {
      invalidRecordsRejected++;
      missingFields.add('player.id');
      continue;
    }
    if (!p.pos || !['GKP', 'DEF', 'MID', 'FWD'].includes(p.pos)) {
      invalidRecordsRejected++;
      missingFields.add('player.pos');
      continue;
    }
    if (!Number.isInteger(p.teamId) || p.teamId <= 0) {
      invalidRecordsRejected++;
      missingFields.add('player.teamId');
      continue;
    }
    if (!Number.isFinite(p.price) || p.price < 0) {
      invalidRecordsRejected++;
      missingFields.add('player.price');
      continue;
    }
    if (byId.has(p.id)) {
      duplicatesRemoved++;
    }
    byId.set(p.id, p);
  }

  return {
    items: Array.from(byId.values()).sort((a, b) => a.id - b.id),
    duplicatesRemoved,
    invalidRecordsRejected,
    missingFields: Array.from(missingFields),
  };
}

/** Validates & deduplicates fixtures keyed strictly by official fixture ID. */
export function validateAndDedupeFixtures(rawFixtures: FixtureItem[]): NormalizationValidationReport<FixtureItem> {
  const byId = new Map<number, FixtureItem>();
  let duplicatesRemoved = 0;
  let invalidRecordsRejected = 0;
  const missingFields = new Set<string>();

  for (const f of rawFixtures) {
    if (!f || !Number.isInteger(f.id) || f.id <= 0) {
      invalidRecordsRejected++;
      missingFields.add('fixture.id');
      continue;
    }
    if (!Number.isInteger(f.teamH) || f.teamH <= 0 || !Number.isInteger(f.teamA) || f.teamA <= 0 || f.teamH === f.teamA) {
      invalidRecordsRejected++;
      missingFields.add('fixture.teams');
      continue;
    }
    if (byId.has(f.id)) {
      duplicatesRemoved++;
    }
    byId.set(f.id, f);
  }

  return {
    items: Array.from(byId.values()).sort((a, b) => a.id - b.id),
    duplicatesRemoved,
    invalidRecordsRejected,
    missingFields: Array.from(missingFields),
  };
}

/**
 * Fetches via ordered providers with timeout, exponential backoff retry, and automatic fallback.
 * Never throws unhandled rejections; reports exact provider failure telemetry.
 */
export async function fetchWithRetryAndFallback<T>(params: {
  providers: Array<{ name: string; run: (signal: AbortSignal) => Promise<T> }>;
  timeoutMs?: number;
  retriesPerProvider?: number;
  baseBackoffMs?: number;
  cache?: TieredCacheStore;
}): Promise<{ ok: true; data: T; provider: string; fallbackUsed: boolean } | { ok: false; errors: string[] }> {
  const timeoutMs = Math.max(20, params.timeoutMs ?? 8000);
  const retries = Math.max(0, Math.min(3, params.retriesPerProvider ?? 1));
  const baseBackoffMs = Math.max(10, params.baseBackoffMs ?? 120);
  const errors: string[] = [];
  const cache = params.cache ?? sharedDataCache;

  for (let pIdx = 0; pIdx < params.providers.length; pIdx++) {
    const prov = params.providers[pIdx];
    for (let attempt = 0; attempt <= retries; attempt++) {
      const started = Date.now();
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      try {
        const data = await Promise.race([
          prov.run(controller.signal),
          new Promise<never>((_resolve, reject) => {
            controller.signal.addEventListener('abort', () => {
              reject(new Error(timedOut ? `TIMEOUT_${timeoutMs}MS` : 'ABORTED'));
            });
          }),
        ]);
        clearTimeout(timer);
        cache.recordAttempt({
          provider: prov.name,
          ok: true,
          statusCode: 200,
          latencyMs: Date.now() - started,
          error: null,
          at: new Date().toISOString(),
        });
        return { ok: true, data, provider: prov.name, fallbackUsed: pIdx > 0 };
      } catch (err) {
        clearTimeout(timer);
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${prov.name}#${attempt + 1}:${msg}`);
        cache.recordAttempt({
          provider: prov.name,
          ok: false,
          statusCode: null,
          latencyMs: Date.now() - started,
          error: msg,
          at: new Date().toISOString(),
        });
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, baseBackoffMs * Math.pow(2, attempt)));
        }
      }
    }
  }

  return { ok: false, errors };
}
