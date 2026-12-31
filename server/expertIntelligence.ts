// FPL EDGE — Engine 6: Expert Intelligence & Traceable News Engine
// Enforces source reliability hierarchy (OFFICIAL > VERIFIED_MEDIA > EXPERT_OPINION > UNVERIFIED),
// deduplication, expiry, timestamp validation, conflict resolution, and immutable historical snapshots.

import crypto from 'node:crypto';
import type { Player } from '../src/types/fpl.ts';
import type {
  NewsInformationType,
  NewsItem,
  PredictionSnapshot,
  SourceReliability,
} from './sharedContracts.ts';

const RELIABILITY_RANK: Record<SourceReliability, number> = {
  OFFICIAL: 4,
  VERIFIED_MEDIA: 3,
  EXPERT_OPINION: 2,
  UNVERIFIED: 1,
};

function makeNewsId(playerId: number, sourceName: string, infoType: string, publishedAt: string): string {
  return crypto
    .createHash('sha1')
    .update(`${playerId}|${sourceName}|${infoType}|${publishedAt}`)
    .digest('hex')
    .slice(0, 16);
}

function isValidIsoTimestamp(ts: string): boolean {
  if (!ts || typeof ts !== 'string') return false;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export interface NewsValidationResult {
  accepted: NewsItem[];
  rejected: Array<{ news_id: string; reason: string }>;
  duplicatesRemoved: number;
  expiredRemoved: number;
}

/**
 * Validates, deduplicates, expires, and resolves conflicting news items.
 * - Never presents EXPERT_OPINION or UNVERIFIED items as confirmed lineups.
 * - Missing/invalid timestamps or invalid player IDs are rejected explicitly.
 * - Conflicts for the same player resolve by highest SourceReliability, then newest published_at.
 */
export function validateAndNormalizeNews(
  rawItems: NewsItem[],
  validPlayerIds: Set<number>,
  nowMs = Date.now()
): NewsValidationResult {
  const rejected: Array<{ news_id: string; reason: string }> = [];
  const seenKeys = new Set<string>();
  let duplicatesRemoved = 0;
  let expiredRemoved = 0;
  const accepted: NewsItem[] = [];

  for (const item of rawItems) {
    const id = item?.news_id || 'unknown';
    if (!item || !Number.isInteger(item.player_id) || item.player_id <= 0 || !validPlayerIds.has(item.player_id)) {
      rejected.push({ news_id: id, reason: 'INVALID_PLAYER_ASSOCIATION' });
      continue;
    }
    if (!item.source_name || !RELIABILITY_RANK[item.verification_status]) {
      rejected.push({ news_id: id, reason: 'INVALID_SOURCE_RELIABILITY' });
      continue;
    }
    if (!isValidIsoTimestamp(item.published_at) || !isValidIsoTimestamp(item.retrieved_at)) {
      rejected.push({ news_id: id, reason: 'MISSING_OR_INVALID_TIMESTAMP' });
      continue;
    }
    if (!isValidIsoTimestamp(item.expiration_time)) {
      rejected.push({ news_id: id, reason: 'MISSING_EXPIRATION_TIME' });
      continue;
    }
    if (Date.parse(item.expiration_time) <= nowMs) {
      expiredRemoved++;
      continue;
    }

    const dedupeKey = `${item.player_id}:${item.source_name.toLowerCase()}:${item.information_type}:${item.summary.trim().toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) {
      duplicatesRemoved++;
      continue;
    }
    seenKeys.add(dedupeKey);

    // CRITICAL SAFETY RULE: Never allow predicted/opinion/unverified items to masquerade as confirmed lineups
    const isConfirmedLineup =
      item.verification_status === 'OFFICIAL' && item.information_type === 'confirmed_lineup';

    accepted.push({
      ...item,
      confidence: Number(clamp01(item.confidence).toFixed(3)),
      expected_minutes_multiplier: Number(clamp01(item.expected_minutes_multiplier).toFixed(3)),
      is_confirmed_lineup: isConfirmedLineup,
    });
  }

  accepted.sort((a, b) => {
    const rDiff = RELIABILITY_RANK[b.verification_status] - RELIABILITY_RANK[a.verification_status];
    if (rDiff !== 0) return rDiff;
    return Date.parse(b.published_at) - Date.parse(a.published_at);
  });

  return { accepted, rejected, duplicatesRemoved, expiredRemoved };
}

/** Resolves the highest-authority active NewsItem per player without discarding audit trail. */
export function resolveWinningNewsByPlayer(
  items: NewsItem[],
  nowMs = Date.now()
): Map<number, { winning: NewsItem; allSources: NewsItem[]; hasConflict: boolean }> {
  const byPlayer = new Map<number, NewsItem[]>();
  for (const it of items) {
    if (Date.parse(it.expiration_time) <= nowMs) continue;
    const arr = byPlayer.get(it.player_id);
    if (arr) arr.push(it);
    else byPlayer.set(it.player_id, [it]);
  }

  const out = new Map<number, { winning: NewsItem; allSources: NewsItem[]; hasConflict: boolean }>();
  for (const [pid, arr] of byPlayer.entries()) {
    arr.sort((a, b) => {
      const rDiff = RELIABILITY_RANK[b.verification_status] - RELIABILITY_RANK[a.verification_status];
      if (rDiff !== 0) return rDiff;
      return Date.parse(b.published_at) - Date.parse(a.published_at);
    });
    const availSet = new Set(arr.map((x) => x.availability_pct).filter((x) => x !== null));
    out.set(pid, {
      winning: arr[0],
      allSources: arr,
      hasConflict: availSet.size > 1,
    });
  }
  return out;
}

/**
 * Generates real, traceable OFFICIAL NewsItems directly from live FPL bootstrap player status/news.
 * Zero fabricated opinions — only genuine upstream injury/suspension/availability records.
 */
export function buildOfficialFplNewsItems(
  players: Player[],
  sourceLabel: string,
  fetchedAtIso: string,
  ttlHours = 72
): NewsItem[] {
  const validFetchedAt = isValidIsoTimestamp(fetchedAtIso) ? fetchedAtIso : new Date().toISOString();
  const expiresAt = new Date(Date.parse(validFetchedAt) + ttlHours * 3600_000).toISOString();
  const items: NewsItem[] = [];

  for (const p of players) {
    const hasNews = Boolean(p.news && p.news.trim().length > 0);
    const isFlagged = p.status !== 'a' || (p.chanceOfPlaying !== null && p.chanceOfPlaying < 100);
    if (!hasNews && !isFlagged) continue;

    let infoType: NewsInformationType = 'injury';
    let availPct: number | null = p.chanceOfPlaying;
    let mult = 1;
    let conf = 0.85;

    if (p.status === 's') {
      infoType = 'suspension';
      availPct = 0;
      mult = 0;
      conf = 0.98;
    } else if (p.status === 'i' || p.status === 'u' || p.status === 'n') {
      infoType = 'injury';
      availPct = 0;
      mult = 0;
      conf = 0.95;
    } else if (p.status === 'd') {
      infoType = 'injury';
      availPct = p.chanceOfPlaying ?? 50;
      mult = Math.max(0.2, Math.min(1, (availPct ?? 50) / 100));
      conf = 0.78;
    } else if (p.chanceOfPlaying !== null && p.chanceOfPlaying < 100) {
      infoType = 'rotation_risk';
      mult = Math.max(0.25, p.chanceOfPlaying / 100);
      conf = 0.75;
    } else {
      infoType = 'manager_statement';
      availPct = 100;
      mult = 1;
      conf = 0.7;
    }

    const summary = p.news?.trim() || `الحالة الرسمية: ${p.status} (جاهزية ${availPct ?? 'غير محددة'}%)`;
    items.push({
      news_id: makeNewsId(p.id, sourceLabel, infoType, validFetchedAt),
      player_id: p.id,
      team_id: p.teamId,
      source_name: sourceLabel,
      source_url: 'https://fantasy.premierleague.com/api/bootstrap-static/',
      published_at: validFetchedAt,
      retrieved_at: validFetchedAt,
      information_type: infoType,
      confidence: conf,
      expiration_time: expiresAt,
      verification_status: 'OFFICIAL',
      summary,
      availability_pct: availPct,
      expected_minutes_multiplier: Number(mult.toFixed(3)),
      is_confirmed_lineup: false,
    });
  }

  return items;
}

/**
 * Applies winning active NewsItems to produce a NEW adjusted prediction snapshot
 * WITHOUT mutating any existing historical snapshot (immutable copy semantics).
 */
export function applyNewsToPredictionSnapshot(
  original: PredictionSnapshot,
  winningNews: NewsItem | null
): { updated: PredictionSnapshot; originalPreserved: PredictionSnapshot } {
  // Deep-clone original reference to guarantee immutability
  const originalPreserved: PredictionSnapshot = Object.freeze({
    ...original,
    components: { ...original.components },
    source_news_ids: [...original.source_news_ids],
  }) as PredictionSnapshot;

  if (!winningNews || original.prediction_status === 'HISTORICAL_IMMUTABLE') {
    return { updated: originalPreserved, originalPreserved };
  }

  const m = clamp01(winningNews.expected_minutes_multiplier);
  // Weight adjustment by source confidence so unverified rumours don't nuke expected points
  const authorityWeight =
    winningNews.verification_status === 'OFFICIAL'
      ? 1.0
      : winningNews.verification_status === 'VERIFIED_MEDIA'
      ? 0.85
      : winningNews.verification_status === 'EXPERT_OPINION'
      ? 0.55
      : 0.25;
  const effectiveFactor = Number((1 - (1 - m) * winningNews.confidence * authorityWeight).toFixed(3));

  const updated: PredictionSnapshot = {
    ...originalPreserved,
    snapshot_id: `${original.snapshot_id}_news_${winningNews.news_id}`,
    generated_at: new Date().toISOString(),
    expected_minutes: Number((original.expected_minutes * effectiveFactor).toFixed(1)),
    expected_points: Number((original.expected_points * effectiveFactor).toFixed(2)),
    p_start: Number((original.p_start * effectiveFactor).toFixed(3)),
    p_60_plus: Number((original.p_60_plus * effectiveFactor).toFixed(3)),
    components: {
      appearance: Number((original.components.appearance * effectiveFactor).toFixed(3)),
      goals: Number((original.components.goals * effectiveFactor).toFixed(3)),
      assists: Number((original.components.assists * effectiveFactor).toFixed(3)),
      clean_sheet: Number((original.components.clean_sheet * effectiveFactor).toFixed(3)),
      bonus: Number((original.components.bonus * effectiveFactor).toFixed(3)),
      defensive_contribution: Number((original.components.defensive_contribution * effectiveFactor).toFixed(3)),
      saves: Number((original.components.saves * effectiveFactor).toFixed(3)),
      deductions: Number((original.components.deductions * effectiveFactor).toFixed(3)),
    },
    source_news_ids: Array.from(new Set([...original.source_news_ids, winningNews.news_id])),
  };

  return { updated, originalPreserved };
}
