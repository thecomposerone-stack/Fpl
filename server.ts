import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import type {
  BacktestReport,
  BootstrapPayload,
  BreakoutReport,
  DgwBgwAlert,
  ExternalSourceVerification,
  FixtureItem,
  GameweekInfo,
  HumanPredictionLock,
  HumanVsModelGwComparison,
  LearnedEnsembleWeights,
  LeagueLeaderEntry,
  ManagerBundle,
  ManagerPick,
  Player,
  PlayerGranularStats,
  PlayerMatchHistory,
  PlayerSummaryResponse,
  PositionCode,
  ShotEvent,
  TeamInfo,
  UpcomingFixture,
} from './src/types/fpl.ts';
import {
  clearEspnProviderCaches,
  fetchEspnScoreboardWindow,
  fetchEspnStandingsNormalized,
  fetchEspnTeamsDirectory,
  fetchTheSportsDbStandings,
  getEnrichedEspnScoreboardMatches,
  getEspnMatchDetail,
  getProviderMetricsSnapshot,
  recordProviderOutcome,
  verifyExternalSources,
  buildDataHealthReport,
} from './server/espnProvider.ts';
import {
  attachPredictionsToBootstrap,
  fitStackingWeights,
  type ProbabilityCalibrators,
} from './server/predictionEngine.ts';
import {
  getLockedSnapshotsForEntry,
  saveLockedSquadSnapshot,
  summarizeSquadHistory,
  type SquadGwPredictionRecord,
  type SquadPlayerSnapshot,
} from './server/squadHistory.ts';
import {
  buildCompanionBookmarklet,
  consumeCompanionSession,
  createCompanionSession,
  getCompanionSession,
  sanitizeCompanionBundle,
  type CompanionLineupPick,
  type CompanionMode,
} from './server/fplCompanion.ts';

import { parseMarketCsv, type MarketQuote } from './server/marketOdds.ts';
import { EplOracleSystem } from './match-oracle/oraclePipeline.ts';
import { MODEL_VERSIONS, type ApiEnvelope, type DataStatus } from './server/sharedContracts.ts';
import { buildAccountCacheKey, sharedDataCache } from './server/dataFoundation.ts';
import { buildOptimalSquadPlan } from './server/optimizerService.ts';
import { sharedLiveEventLedger } from './server/liveEventLedger.ts';
import {
  analyzeLeagueRivals,
  compareUserVsRival,
  type RivalManagerSquadInput,
} from './server/rivalIntelligence.ts';
import {
  buildOfficialFplNewsItems,
  resolveWinningNewsByPlayer,
  validateAndNormalizeNews,
} from './server/expertIntelligence.ts';
import type { PredictionEvalStatus } from './match-oracle/contracts.ts';
import {
  computeEspnLiveMatchOverlays,
  computeOfficialFplPointsBreakdown,
  type LivePlayerOverlayResult,
} from './server/liveScoring.ts';
import {
  lockPreDeadlineSnapshotIfMissing,
  runWalkForwardBacktest,
} from './server/backtestEngine.ts';
import { buildBreakoutReport } from './server/breakoutEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const cliPortIdx = process.argv.indexOf('--port');
const cliPort = cliPortIdx !== -1 ? Number(process.argv[cliPortIdx + 1]) : NaN;
const envPort =
  process.env.PORT && process.env.PORT !== process.env.NGINX_PORT
    ? Number(process.env.PORT)
    : NaN;
const PORT =
  Number.isFinite(cliPort) && cliPort > 0
    ? cliPort
    : Number.isFinite(envPort) && envPort > 0
    ? envPort
    : Number(process.env.DEFAULT_APP_PORT || 3000);

const FPL_API_BASE = 'https://fantasy.premierleague.com/api';
const CORE_BASE =
  'https://raw.githubusercontent.com/olbauday/FPL-Core-Insights/main/data/2026-2027';

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

interface CoreDataset {
  fetchedAt: number;
  teams: TeamInfo[];
  teamByCode: Map<number, TeamInfo>;
  teamById: Map<number, TeamInfo>;
  events: GameweekInfo[];
  currentGw: number;
  nextGw: number;
  latestCompletedGw: number;
  nextDeadline: string | null;
  totalManagers: number | null;
  players: Player[];
  fixtures: FixtureItem[];
  matchesByGw: Map<number, Array<Record<string, string>>>;
  pmsByGw: Map<number, Array<Record<string, string>>>;
  pmsByPlayerMatch: Map<string, Record<string, string>>;
  gwPlayerStatsByGw: Map<number, Map<number, Record<string, string>>>;
  playerStatHistoryById: Map<number, Array<Record<string, string>>>;
  defConByPlayerGw: Map<string, number>;
}

interface BootstrapCacheBundle {
  expiresAt: number;
  bootstrap: BootstrapPayload;
  officialFplReachable: boolean;
  dataset: CoreDataset;
  liveOverlays: LivePlayerOverlayResult;
  externalVerifications: ExternalSourceVerification[];
}

let bootstrapBundleCache: BootstrapCacheBundle | null = null;
let bootstrapInflight: Promise<BootstrapCacheBundle> | null = null;
let backtestCache: {
  expiresAt: number;
  report: BacktestReport;
  learnedWeights: LearnedEnsembleWeights;
  calibrators: ProbabilityCalibrators;
} | null = null;
let breakoutCache: { expiresAt: number; report: BreakoutReport } | null = null;
const shotsByGwCache = new Map<number, Map<number, ShotEvent[]>>();

function parseCsv(csvText: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.length > 1 || (row.length === 1 && row[0] !== '')) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else if (ch !== '\r') {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim());
  const out: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r++) {
    const vals = rows[r];
    if (vals.length === 0) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = (vals[c] ?? '').trim();
    }
    out.push(obj);
  }
  return out;
}

function nVal(v: unknown, fallback = 0): number {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function optNum(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function mapPositionCode(raw: string | number): { pos: PositionCode; elementType: 1 | 2 | 3 | 4 } {
  const s = String(raw || '').toLowerCase();
  if (s === '1' || s.includes('goal') || s === 'gkp' || s === 'gk') {
    return { pos: 'GKP', elementType: 1 };
  }
  if (s === '2' || s.includes('def')) {
    return { pos: 'DEF', elementType: 2 };
  }
  if (s === '3' || s.includes('mid')) {
    return { pos: 'MID', elementType: 3 };
  }
  return { pos: 'FWD', elementType: 4 };
}

async function fetchCoreText(relPath: string, timeoutMs = 8000): Promise<string> {
  const url = `${CORE_BASE}/${relPath}`;
  const started = Date.now();
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: DEFAULT_HEADERS,
    });
    const latency = Date.now() - started;
    if (!res.ok) {
      recordProviderOutcome({
        provider: 'fpl-core-insights',
        endpointKey: 'core_players_matches',
        label: 'FPL Core Insights CSV (Players & Matches)',
        url: CORE_BASE,
        role: 'مصدر أولي/تاريخي مدقق (Validated Primary/Opta)',
        ok: false,
        latencyMs: latency,
        httpStatus: res.status,
        errorMessage: `HTTP_${res.status}`,
      });
      throw new Error(`CORE_HTTP_${res.status}:${relPath}`);
    }
    const text = await res.text();
    recordProviderOutcome({
      provider: 'fpl-core-insights',
      endpointKey: 'core_players_matches',
      label: 'FPL Core Insights CSV (Players & Matches)',
      url: CORE_BASE,
      role: 'مصدر أولي/تاريخي مدقق (Validated Primary/Opta)',
      ok: true,
      latencyMs: latency,
      httpStatus: res.status,
    });
    return text;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'CORE_FETCH_ERR';
    if (!msg.startsWith('CORE_HTTP_')) {
      recordProviderOutcome({
        provider: 'fpl-core-insights',
        endpointKey: 'core_players_matches',
        label: 'FPL Core Insights CSV (Players & Matches)',
        url: CORE_BASE,
        role: 'مصدر أولي/تاريخي مدقق (Validated Primary/Opta)',
        ok: false,
        latencyMs: Date.now() - started,
        httpStatus: null,
        errorMessage: msg,
      });
    }
    throw err;
  }
}

/** أسعار المباريات القادمة (اختيارية: عند الفشل يعمل النموذج بدونها مع مهلة إعادة محاولة). */
const MARKET_SUCCESS_TTL_MS = 3 * 3600 * 1000;
const MARKET_FAILURE_BACKOFF_MS = 5 * 60 * 1000;
let marketCache: { at: number; retryAt: number; quotes: MarketQuote[] } = {
  at: 0,
  retryAt: 0,
  quotes: [],
};
let marketInFlight: Promise<MarketQuote[]> | null = null;
async function fetchMarketQuotes(): Promise<MarketQuote[]> {
  const now = Date.now();
  if (now < marketCache.retryAt) return marketCache.quotes;
  if (marketInFlight) return marketInFlight;
  marketInFlight = (async () => {
    try {
      const res = await fetch('https://football-data.co.uk/fixtures.csv', {
        signal: AbortSignal.timeout(6000),
        headers: DEFAULT_HEADERS,
      });
      if (res.ok) {
        const parsed = parseMarketCsv(await res.text());
        marketCache = {
          at: Date.now(),
          retryAt: Date.now() + MARKET_SUCCESS_TTL_MS,
          quotes: parsed.length > 0 ? parsed : marketCache.quotes,
        };
      } else {
        marketCache = { ...marketCache, retryAt: Date.now() + MARKET_FAILURE_BACKOFF_MS };
      }
    } catch {
      marketCache = { ...marketCache, retryAt: Date.now() + MARKET_FAILURE_BACKOFF_MS };
    } finally {
      marketInFlight = null;
    }
    return marketCache.quotes;
  })();
  return marketInFlight;
}

async function fetchCoreTextOptional(relPath: string): Promise<string | null> {
  try {
    const res = await fetch(`${CORE_BASE}/${relPath}`, {
      signal: AbortSignal.timeout(6500),
      headers: DEFAULT_HEADERS,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function fetchOfficialFplJson<T>(endpoint: string): Promise<{ ok: true; data: T } | { ok: false; status: number | null; error: string }> {
  const url = `${FPL_API_BASE}${endpoint}`;
  const started = Date.now();
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(5500),
      headers: {
        ...DEFAULT_HEADERS,
        Referer: 'https://fantasy.premierleague.com/',
        Origin: 'https://fantasy.premierleague.com',
      },
    });
    const latency = Date.now() - started;
    if (!res.ok) {
      recordProviderOutcome({
        provider: 'official-fpl',
        endpointKey: 'fpl_bootstrap',
        label: 'Official FPL Bootstrap & Fixtures',
        url: `${FPL_API_BASE}/bootstrap-static/`,
        role: 'مصدر أولي مرجعي (Authoritative Primary)',
        ok: false,
        latencyMs: latency,
        httpStatus: res.status,
        errorMessage: `HTTP_${res.status}`,
      });
      return { ok: false, status: res.status, error: `HTTP_${res.status}` };
    }
    const data = (await res.json()) as T;
    recordProviderOutcome({
      provider: 'official-fpl',
      endpointKey: 'fpl_bootstrap',
      label: 'Official FPL Bootstrap & Fixtures',
      url: `${FPL_API_BASE}/bootstrap-static/`,
      role: 'مصدر أولي مرجعي (Authoritative Primary)',
      ok: true,
      latencyMs: latency,
      httpStatus: res.status,
    });
    return { ok: true, data };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'FPL_FETCH_FAILED';
    recordProviderOutcome({
      provider: 'official-fpl',
      endpointKey: 'fpl_bootstrap',
      label: 'Official FPL Bootstrap & Fixtures',
      url: `${FPL_API_BASE}/bootstrap-static/`,
      role: 'مصدر أولي مرجعي (Authoritative Primary)',
      ok: false,
      latencyMs: Date.now() - started,
      httpStatus: null,
      errorMessage: msg,
    });
    return { ok: false, status: null, error: msg };
  }
}

function estimateFdr(team: TeamInfo, opp: TeamInfo, isHome: boolean): number {
  const teamStr = (team.strength || 3) * 100 + (isHome ? 20 : -15);
  const oppStr = (opp.strength || 3) * 100;
  const diff = oppStr - teamStr;
  if (diff >= 180) return 5;
  if (diff >= 85) return 4;
  if (diff <= -180) return 1;
  if (diff <= -85) return 2;
  return 3;
}

function computeScheduleAlerts(
  teams: TeamInfo[],
  fixtures: FixtureItem[],
  startGw: number
): DgwBgwAlert[] {
  const alerts: DgwBgwAlert[] = [];
  const endGw = Math.min(38, startGw + 9);
  for (let gw = startGw; gw <= endGw; gw++) {
    const gwFix = fixtures.filter((f) => f.event === gw);
    if (gwFix.length === 0) continue;
    const counts = new Map<number, number>();
    for (const t of teams) counts.set(t.id, 0);
    for (const f of gwFix) {
      counts.set(f.teamH, (counts.get(f.teamH) || 0) + 1);
      counts.set(f.teamA, (counts.get(f.teamA) || 0) + 1);
    }
    const dgwTeams = teams.filter((t) => (counts.get(t.id) || 0) >= 2).map((t) => t.shortName);
    const bgwTeams = teams.filter((t) => (counts.get(t.id) || 0) === 0).map((t) => t.shortName);
    if (dgwTeams.length > 0) alerts.push({ gw, type: 'DGW', teams: dgwTeams });
    if (bgwTeams.length > 0) alerts.push({ gw, type: 'BGW', teams: bgwTeams });
  }
  return alerts;
}

function normalizePrice(rawCost: number): number {
  if (rawCost >= 25) return Number((rawCost / 10).toFixed(1));
  return Number(rawCost.toFixed(1));
}

export async function buildCoreDataset(): Promise<CoreDataset> {
  const [teamsCsv, playersCsv, playerstatsCsv, gwCsv] = await Promise.all([
    fetchCoreText('teams.csv'),
    fetchCoreText('players.csv'),
    fetchCoreText('playerstats.csv'),
    fetchCoreText('gameweek_summaries.csv'),
  ]);

  const rawTeams = parseCsv(teamsCsv);
  const rawPlayers = parseCsv(playersCsv);
  const rawPlayerStats = parseCsv(playerstatsCsv);
  const rawEvents = parseCsv(gwCsv);

  const teams: TeamInfo[] = rawTeams
    .map((r) => ({
      id: nVal(r.id),
      code: nVal(r.code),
      name: r.name || r.short_name || `Team ${r.id}`,
      shortName: (r.short_name || r.name?.slice(0, 3) || 'EPL').toUpperCase(),
      strength: nVal(r.strength, 3),
      strengthAttackHome: nVal(r.strength_attack_home, 1150) || 1150,
      strengthAttackAway: nVal(r.strength_attack_away, 1150) || 1150,
      strengthDefenceHome: nVal(r.strength_defence_home, 1150) || 1150,
      strengthDefenceAway: nVal(r.strength_defence_away, 1150) || 1150,
    }))
    .filter((t) => t.id > 0 && t.code > 0);

  const teamByCode = new Map(teams.map((t) => [t.code, t]));
  const teamById = new Map(teams.map((t) => [t.id, t]));

  const nowMs = Date.now();
  const events: GameweekInfo[] = rawEvents
    .map((e) => ({
      id: nVal(e.id),
      name: e.name || `Gameweek ${e.id}`,
      deadlineTime: e.deadline_time || null,
      finished: e.finished === 'True' || e.finished === 'true',
      isCurrent: e.is_current === 'True' || e.is_current === 'true',
      isNext: e.is_next === 'True' || e.is_next === 'true',
      averageEntryScore: Math.round(nVal(e.average_entry_score)),
      highestScore: Math.round(nVal(e.highest_score)),
      mostCaptainedId: optNum(e.most_captained),
      mostTransferredInId: optNum(e.most_transferred_in),
    }))
    .filter((e) => e.id > 0)
    .sort((a, b) => a.id - b.id);

  // Determine currentGw, nextGw, latestCompletedGw reliably even between deadlines
  let currentEv = events.find((e) => e.isCurrent);
  let nextEv = events.find((e) => e.isNext);
  const finishedEvs = events.filter((e) => e.finished);
  const latestCompletedGw = finishedEvs.length > 0 ? finishedEvs[finishedEvs.length - 1].id : 1;

  if (!nextEv) {
    nextEv =
      events.find((e) => !e.finished && e.deadlineTime && Date.parse(e.deadlineTime) > nowMs) ||
      events.find((e) => e.id === latestCompletedGw + 1) ||
      events[events.length - 1];
  }
  if (!currentEv) {
    currentEv = finishedEvs[finishedEvs.length - 1] || events[0];
  }

  const currentGw = currentEv?.id || latestCompletedGw || 1;
  const nextGw = nextEv?.id || Math.min(38, currentGw + 1);
  const nextDeadline = nextEv?.deadlineTime || null;
  const latestRankedRow = [...rawEvents]
    .reverse()
    .find((e) => nVal(e.ranked_count) > 0);
  const totalManagers = latestRankedRow ? nVal(latestRankedRow.ranked_count) : null;

  // Fetch per-GW CSVs for completed/active GWs + upcoming 10 GWs
  const completedEnd = Math.max(latestCompletedGw, currentGw);
  const fixtureEnd = Math.min(38, nextGw + 9);
  const gwNumbersHistory = Array.from({ length: completedEnd }, (_, i) => i + 1);
  const gwNumbersFixtures = Array.from({ length: fixtureEnd }, (_, i) => i + 1);

  const matchesByGw = new Map<number, Array<Record<string, string>>>();
  const pmsByGw = new Map<number, Array<Record<string, string>>>();
  const pmsByPlayerMatch = new Map<string, Record<string, string>>();
  const gwPlayerStatsByGw = new Map<number, Map<number, Record<string, string>>>();
  const playerStatHistoryById = new Map<number, Array<Record<string, string>>>();
  const defConByPlayerGw = new Map<string, number>();
  const fixtures: FixtureItem[] = [];
  const seenFixKeys = new Set<string>();

  await Promise.all([
    // Fixtures up to nextGw + 9
    ...gwNumbersFixtures.map(async (gw) => {
      const txt =
        (await fetchCoreTextOptional(`By Gameweek/GW${gw}/fixtures.csv`)) ||
        (gw <= completedEnd ? await fetchCoreTextOptional(`By Gameweek/GW${gw}/matches.csv`) : null);
      if (!txt) return;
      const rows = parseCsv(txt);
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const tourn = (r.tournament || '').toLowerCase();
        if (tourn && tourn !== 'prem') continue;
        const ht = teamByCode.get(Math.round(nVal(r.home_team)));
        const at = teamByCode.get(Math.round(nVal(r.away_team)));
        if (!ht || !at) continue;
        const dedupKey = `${gw}:${ht.id}:${at.id}`;
        if (seenFixKeys.has(dedupKey)) continue;
        seenFixKeys.add(dedupKey);
        const finished = r.finished === 'True' || r.finished === 'true';
        const hs = r.home_score !== '' ? Math.round(nVal(r.home_score)) : null;
        const as = r.away_score !== '' ? Math.round(nVal(r.away_score)) : null;
        const kickoffMs = r.kickoff_time ? Date.parse(r.kickoff_time) : NaN;
        const started = finished || (Number.isFinite(kickoffMs) && kickoffMs <= nowMs && hs !== null);
        const fotmobId = Math.round(nVal(r.fotmob_id));
        fixtures.push({
          id: fotmobId > 0 ? fotmobId : gw * 1000 + ht.id * 25 + at.id,
          event: gw,
          kickoffTime: r.kickoff_time || null,
          finished,
          started,
          teamH: ht.id,
          teamA: at.id,
          teamHShort: ht.shortName,
          teamAShort: at.shortName,
          teamHScore: finished || started ? hs : null,
          teamAScore: finished || started ? as : null,
          difficultyH: estimateFdr(ht, at, true),
          difficultyA: estimateFdr(at, ht, false),
        });
      }
    }),
    // Historical matches, player_gameweek_stats, and playermatchstats up to completedEnd
    ...gwNumbersHistory.map(async (gw) => {
      const [mTxt, pgsTxt, pmsTxt] = await Promise.all([
        fetchCoreTextOptional(`By Gameweek/GW${gw}/matches.csv`),
        fetchCoreTextOptional(`By Gameweek/GW${gw}/player_gameweek_stats.csv`),
        fetchCoreTextOptional(`By Gameweek/GW${gw}/playermatchstats.csv`),
      ]);
      if (mTxt) {
        const mRows = parseCsv(mTxt).filter(
          (r) => !r.tournament || r.tournament.toLowerCase() === 'prem'
        );
        matchesByGw.set(gw, mRows);
      }
      if (pgsTxt) {
        const pgsRows = parseCsv(pgsTxt);
        const byPid = new Map<number, Record<string, string>>();
        for (const row of pgsRows) {
          const pid = Math.round(nVal(row.id));
          if (!pid) continue;
          byPid.set(pid, row);
          const list = playerStatHistoryById.get(pid) || [];
          list.push({ ...row, gw: row.gw || String(gw) });
          playerStatHistoryById.set(pid, list);
        }
        gwPlayerStatsByGw.set(gw, byPid);
      }
      if (pmsTxt) {
        const pmsRows = parseCsv(pmsTxt);
        pmsByGw.set(gw, pmsRows);
        for (const row of pmsRows) {
          const pid = Math.round(nVal(row.player_id));
          if (!pid) continue;
          if (row.match_id) {
            pmsByPlayerMatch.set(`${pid}:${row.match_id}`, row);
          }
          const dc = optNum(row.defensive_contributions);
          if (dc !== null) {
            const key = `${pid}_${gw}`;
            defConByPlayerGw.set(key, (defConByPlayerGw.get(key) || 0) + dc);
          }
        }
      }
    }),
  ]);

  // Sort chronological player history rows by gw
  for (const list of playerStatHistoryById.values()) {
    list.sort((a, b) => nVal(a.gw) - nVal(b.gw));
  }

  fixtures.sort((a, b) => (a.event || 99) - (b.event || 99) || Date.parse(a.kickoffTime || '') - Date.parse(b.kickoffTime || ''));

  // Build latest stats map per player id from playerstats.csv (taking max gw row per player)
  const latestStatById = new Map<number, Record<string, string>>();
  for (const row of rawPlayerStats) {
    const id = Math.round(nVal(row.id));
    if (!id) continue;
    const prev = latestStatById.get(id);
    if (!prev || nVal(row.gw) >= nVal(prev.gw)) {
      latestStatById.set(id, row);
    }
  }

  // Group fixtures by teamId for upcoming 5-GW projection
  const upcomingByTeam = new Map<number, UpcomingFixture[]>();
  for (const t of teams) upcomingByTeam.set(t.id, []);
  for (const f of fixtures) {
    if (f.event === null || f.event < nextGw) continue;
    const hList = upcomingByTeam.get(f.teamH);
    const aList = upcomingByTeam.get(f.teamA);
    hList?.push({
      gw: f.event,
      opponentId: f.teamA,
      opponentShort: f.teamAShort,
      isHome: true,
      fdr: f.difficultyH,
      kickoffTime: f.kickoffTime,
    });
    aList?.push({
      gw: f.event,
      opponentId: f.teamH,
      opponentShort: f.teamHShort,
      isHome: false,
      fdr: f.difficultyA,
      kickoffTime: f.kickoffTime,
    });
  }

  const players: Player[] = [];
  for (const rp of rawPlayers) {
    const id = Math.round(nVal(rp.player_id || rp.id));
    if (!id) continue;
    const team = teamByCode.get(Math.round(nVal(rp.team_code)));
    if (!team) continue;

    const st = latestStatById.get(id) || {};
    const { pos, elementType } = mapPositionCode(rp.position);
    const price = normalizePrice(nVal(st.now_cost, 5.0));
    const teamUpcoming = upcomingByTeam.get(team.id) || [];
    const nextGwMatches = teamUpcoming.filter((u) => u.gw === nextGw);
    const firstNext = nextGwMatches[0] || teamUpcoming[0];
    const next5 = teamUpcoming.slice(0, 5);
    const avgFdr5 =
      next5.length > 0
        ? Number((next5.reduce((s, u) => s + u.fdr, 0) / next5.length).toFixed(2))
        : 3.0;

    const nextFixtureLabel =
      nextGwMatches.length > 1
        ? nextGwMatches.map((m) => `${m.opponentShort}(${m.isHome ? 'H' : 'A'})`).join(' + ')
        : firstNext
        ? `${firstNext.opponentShort} (${firstNext.isHome ? 'H' : 'A'})`
        : 'BGW (-)';

    const minutes = Math.round(nVal(st.minutes));
    const xg = nVal(st.expected_goals);
    const xa = nVal(st.expected_assists);
    const xgc = nVal(st.expected_goals_conceded);

    players.push({
      id,
      code: Math.round(nVal(rp.player_code)),
      webName: rp.web_name || st.web_name || `${rp.first_name} ${rp.second_name}`.trim(),
      fullName: `${rp.first_name || st.first_name || ''} ${rp.second_name || st.second_name || ''}`.trim(),
      teamId: team.id,
      club: team.shortName,
      pos,
      elementType,
      price,
      selectedByPercent: nVal(st.selected_by_percent),
      form: nVal(st.form),
      epNext: nVal(st.ep_next),
      epThis: nVal(st.ep_this),
      totalPoints: Math.round(nVal(st.total_points)),
      minutes,
      starts: Math.round(nVal(st.starts)),
      goalsScored: Math.round(nVal(st.goals_scored)),
      assists: Math.round(nVal(st.assists)),
      cleanSheets: Math.round(nVal(st.clean_sheets)),
      goalsConceded: Math.round(nVal(st.goals_conceded)),
      saves: Math.round(nVal(st.saves)),
      bonus: Math.round(nVal(st.bonus)),
      bps: Math.round(nVal(st.bps)),
      yellowCards: Math.round(nVal(st.yellow_cards)),
      redCards: Math.round(nVal(st.red_cards)),
      xg,
      xa,
      xgi: nVal(st.expected_goal_involvements, xg + xa),
      xgc,
      xgPer90: nVal(st.expected_goals_per_90, minutes > 0 ? (xg / minutes) * 90 : 0),
      xaPer90: nVal(st.expected_assists_per_90, minutes > 0 ? (xa / minutes) * 90 : 0),
      xgiPer90: nVal(st.expected_goal_involvements_per_90, minutes > 0 ? ((xg + xa) / minutes) * 90 : 0),
      xgcPer90: nVal(st.expected_goals_conceded_per_90, minutes > 0 ? (xgc / minutes) * 90 : 0),
      influence: nVal(st.influence),
      creativity: nVal(st.creativity),
      threat: nVal(st.threat),
      ictIndex: nVal(st.ict_index),
      pointsPerGame: nVal(st.points_per_game),
      transfersInEvent: Math.round(nVal(st.transfers_in_event)),
      transfersOutEvent: Math.round(nVal(st.transfers_out_event)),
      costChangeEvent: normalizePrice(nVal(st.cost_change_event)),
      costChangeStart: normalizePrice(nVal(st.cost_change_start)),
      chanceOfPlaying: optNum(st.chance_of_playing_next_round),
      status: st.status || 'a',
      news: st.news || '',
      penaltiesOrder: optNum(st.penalties_order),
      cornersOrder: optNum(st.corners_and_indirect_freekicks_order),
      freekicksOrder: optNum(st.direct_freekicks_order),
      nextFixtureLabel,
      nextFdr: firstNext ? firstNext.fdr : 3,
      nextMatchesCount: nextGwMatches.length,
      upcomingFixtures: next5,
      avgFdr5,
      defensiveContribution: Math.round(nVal(st.defensive_contribution)),
      ownGoals: Math.round(nVal(st.own_goals)),
      penaltiesSaved: Math.round(nVal(st.penalties_saved)),
      penaltiesMissed: Math.round(nVal(st.penalties_missed)),
    });
  }

  return {
    fetchedAt: Date.now(),
    teams,
    teamByCode,
    teamById,
    events,
    currentGw,
    nextGw,
    latestCompletedGw,
    nextDeadline,
    totalManagers,
    players,
    fixtures,
    matchesByGw,
    pmsByGw,
    pmsByPlayerMatch,
    gwPlayerStatsByGw,
    playerStatHistoryById,
    defConByPlayerGw,
  };
}

function buildQuickLearnedWeights(dataset: CoreDataset): LearnedEnsembleWeights {
  // Fast empirical calibration weights across completed GWs while full walk-forward backtest caches exact OOS weights + calibrators
  if (backtestCache?.learnedWeights) return backtestCache.learnedWeights;
  const samples: Array<{ rawXp: number; epNext: number; actual: number }> = [];
  for (const rows of dataset.playerStatHistoryById.values()) {
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1];
      const cur = rows[i];
      const ep = nVal(prev.ep_next);
      if (ep <= 0.1) continue;
      // player_gameweek_stats.csv ALREADY stores per-GW values (do NOT subtract cur - prev)
      const actual =
        cur.event_points !== '' && cur.event_points !== undefined
          ? nVal(cur.event_points)
          : nVal(cur.total_points);
      const gwMin = Math.max(0, nVal(cur.minutes));
      const gwXg = Math.max(0, nVal(cur.expected_goals));
      const gwXa = Math.max(0, nVal(cur.expected_assists));
      const rawEst = Math.max(0.2, (gwMin >= 60 ? 2 : gwMin > 0 ? 1 : 0) + gwXg * 4.2 + gwXa * 2.8);
      samples.push({ rawXp: rawEst * 0.5 + ep * 0.5, epNext: ep, actual });
    }
  }
  return fitStackingWeights(samples, Math.max(1, dataset.latestCompletedGw - 1));
}

async function getBootstrap(forceRefresh = false): Promise<BootstrapCacheBundle> {
  if (!forceRefresh && bootstrapBundleCache && Date.now() < bootstrapBundleCache.expiresAt) {
    return bootstrapBundleCache;
  }
  if (!forceRefresh && bootstrapInflight) {
    return bootstrapInflight;
  }

  bootstrapInflight = (async () => {
    try {
      // Probe Official FPL + Hydrate Core Insights in parallel
      const [officialRes, dataset] = await Promise.all([
        fetchOfficialFplJson<{
          events?: Array<Record<string, unknown>>;
          teams?: Array<Record<string, unknown>>;
          elements?: Array<Record<string, unknown>>;
          total_players?: number;
        }>('/bootstrap-static/'),
        buildCoreDataset(),
      ]);

      let primarySource: 'official-fpl' | 'fpl-core-insights' = 'fpl-core-insights';
      let officialFplReachable = false;
      let worldLeaders: LeagueLeaderEntry[] = [];
      let teams = dataset.teams;
      let events = dataset.events;
      let players = dataset.players;
      let fixtures = dataset.fixtures;
      let currentGw = dataset.currentGw;
      let nextGw = dataset.nextGw;
      let nextDeadline = dataset.nextDeadline;
      let totalManagers = dataset.totalManagers;

      // If Official FPL succeeds, overlay live Official FPL values + League 314 standings
      if (officialRes.ok && Array.isArray(officialRes.data.elements)) {
        officialFplReachable = true;
        primarySource = 'official-fpl';
        const offData = officialRes.data;
        if (typeof offData.total_players === 'number') {
          totalManagers = offData.total_players;
        }

        const [offFixRes, offStandRes] = await Promise.all([
          fetchOfficialFplJson<Array<Record<string, unknown>>>('/fixtures/'),
          fetchOfficialFplJson<{ standings?: { results?: Array<Record<string, unknown>> } }>(
            '/leagues-classic/314/standings/'
          ),
        ]);

        if (offStandRes.ok && Array.isArray(offStandRes.data.standings?.results)) {
          worldLeaders = offStandRes.data.standings.results.slice(0, 10).map((r) => ({
            rank: nVal(r.rank),
            entry: nVal(r.entry),
            entryName: String(r.entry_name || ''),
            playerName: String(r.player_name || ''),
            total: nVal(r.total),
            eventTotal: nVal(r.event_total),
          }));
        }

        if (Array.isArray(offData.teams) && offData.teams.length > 0) {
          teams = offData.teams.map((t) => ({
            id: nVal(t.id),
            code: nVal(t.code),
            name: String(t.name || ''),
            shortName: String(t.short_name || ''),
            strength: nVal(t.strength, 3),
            strengthAttackHome: nVal(t.strength_attack_home, 1150),
            strengthAttackAway: nVal(t.strength_attack_away, 1150),
            strengthDefenceHome: nVal(t.strength_defence_home, 1150),
            strengthDefenceAway: nVal(t.strength_defence_away, 1150),
          }));
        }

        const tMap = new Map(teams.map((t) => [t.id, t]));
        if (offFixRes.ok && Array.isArray(offFixRes.data)) {
          fixtures = offFixRes.data.map((f) => {
            const ht = tMap.get(nVal(f.team_h));
            const at = tMap.get(nVal(f.team_a));
            return {
              id: nVal(f.id),
              event: optNum(f.event),
              kickoffTime: f.kickoff_time ? String(f.kickoff_time) : null,
              finished: Boolean(f.finished),
              started: Boolean(f.started),
              teamH: nVal(f.team_h),
              teamA: nVal(f.team_a),
              teamHShort: ht?.shortName || 'HOM',
              teamAShort: at?.shortName || 'AWY',
              teamHScore: optNum(f.team_h_score),
              teamAScore: optNum(f.team_a_score),
              difficultyH: nVal(f.team_h_difficulty, 3),
              difficultyA: nVal(f.team_a_difficulty, 3),
            };
          });
        }

        if (Array.isArray(offData.events) && offData.events.length > 0) {
          events = offData.events.map((e) => ({
            id: nVal(e.id),
            name: String(e.name || `Gameweek ${e.id}`),
            deadlineTime: e.deadline_time ? String(e.deadline_time) : null,
            finished: Boolean(e.finished),
            isCurrent: Boolean(e.is_current),
            isNext: Boolean(e.is_next),
            averageEntryScore: nVal(e.average_entry_score),
            highestScore: nVal(e.highest_score),
            mostCaptainedId: optNum(e.most_captained),
            mostTransferredInId: optNum(e.most_transferred_in),
          }));
          const cur = events.find((e) => e.isCurrent);
          const nxt = events.find((e) => e.isNext);
          if (cur) currentGw = cur.id;
          if (nxt) {
            nextGw = nxt.id;
            nextDeadline = nxt.deadlineTime;
          }
        }

        // Map live Official FPL player values while keeping Core historical data
        const upByTeam = new Map<number, UpcomingFixture[]>();
        for (const t of teams) upByTeam.set(t.id, []);
        for (const fx of fixtures) {
          if (fx.event === null || fx.event < nextGw) continue;
          upByTeam.get(fx.teamH)?.push({
            gw: fx.event,
            opponentId: fx.teamA,
            opponentShort: fx.teamAShort,
            isHome: true,
            fdr: fx.difficultyH,
            kickoffTime: fx.kickoffTime,
          });
          upByTeam.get(fx.teamA)?.push({
            gw: fx.event,
            opponentId: fx.teamH,
            opponentShort: fx.teamHShort,
            isHome: false,
            fdr: fx.difficultyA,
            kickoffTime: fx.kickoffTime,
          });
        }

        players = (offData.elements || []).map((el) => {
          const teamId = nVal(el.team);
          const club = tMap.get(teamId)?.shortName || 'EPL';
          const { pos, elementType } = mapPositionCode(nVal(el.element_type, 3));
          const teamUp = upByTeam.get(teamId) || [];
          const nextGwMatches = teamUp.filter((u) => u.gw === nextGw);
          const firstNext = nextGwMatches[0] || teamUp[0];
          const next5 = teamUp.slice(0, 5);
          const avgFdr5 =
            next5.length > 0
              ? Number((next5.reduce((s, u) => s + u.fdr, 0) / next5.length).toFixed(2))
              : 3.0;
          const nextFixtureLabel =
            nextGwMatches.length > 1
              ? nextGwMatches.map((m) => `${m.opponentShort}(${m.isHome ? 'H' : 'A'})`).join(' + ')
              : firstNext
              ? `${firstNext.opponentShort} (${firstNext.isHome ? 'H' : 'A'})`
              : 'BGW (-)';

          return {
            id: nVal(el.id),
            code: nVal(el.code),
            webName: String(el.web_name || ''),
            fullName: `${el.first_name || ''} ${el.second_name || ''}`.trim(),
            teamId,
            club,
            pos,
            elementType,
            price: normalizePrice(nVal(el.now_cost, 50)),
            selectedByPercent: nVal(el.selected_by_percent),
            form: nVal(el.form),
            epNext: nVal(el.ep_next),
            epThis: nVal(el.ep_this),
            totalPoints: nVal(el.total_points),
            minutes: nVal(el.minutes),
            starts: nVal(el.starts),
            goalsScored: nVal(el.goals_scored),
            assists: nVal(el.assists),
            cleanSheets: nVal(el.clean_sheets),
            goalsConceded: nVal(el.goals_conceded),
            saves: nVal(el.saves),
            bonus: nVal(el.bonus),
            bps: nVal(el.bps),
            yellowCards: nVal(el.yellow_cards),
            redCards: nVal(el.red_cards),
            xg: nVal(el.expected_goals),
            xa: nVal(el.expected_assists),
            xgi: nVal(el.expected_goal_involvements),
            xgc: nVal(el.expected_goals_conceded),
            xgPer90: nVal(el.expected_goals_per_90),
            xaPer90: nVal(el.expected_assists_per_90),
            xgiPer90: nVal(el.expected_goal_involvements_per_90),
            xgcPer90: nVal(el.expected_goals_conceded_per_90),
            influence: nVal(el.influence),
            creativity: nVal(el.creativity),
            threat: nVal(el.threat),
            ictIndex: nVal(el.ict_index),
            pointsPerGame: nVal(el.points_per_game),
            transfersInEvent: nVal(el.transfers_in_event),
            transfersOutEvent: nVal(el.transfers_out_event),
            costChangeEvent: normalizePrice(nVal(el.cost_change_event)),
            costChangeStart: normalizePrice(nVal(el.cost_change_start)),
            chanceOfPlaying: optNum(el.chance_of_playing_next_round),
            status: String(el.status || 'a'),
            news: String(el.news || ''),
            penaltiesOrder: optNum(el.penalties_order),
            cornersOrder: optNum(el.corners_and_indirect_freekicks_order),
            freekicksOrder: optNum(el.direct_freekicks_order),
            nextFixtureLabel,
            nextFdr: firstNext ? firstNext.fdr : 3,
            nextMatchesCount: nextGwMatches.length,
            upcomingFixtures: next5,
            avgFdr5,
            defensiveContribution: nVal(el.defensive_contribution),
            ownGoals: nVal(el.own_goals),
            penaltiesSaved: nVal(el.penalties_saved),
            penaltiesMissed: nVal(el.penalties_missed),
          };
        });
      }

      // Warm ESPN + Live overlays + ESPN Standings in parallel
      const [espnMatches, liveOverlays] = await Promise.all([
        getEnrichedEspnScoreboardMatches(teams, fixtures, primarySource, forceRefresh),
        computeEspnLiveMatchOverlays({
          teams,
          players,
          fixtures,
          matchesByGw: dataset.matchesByGw,
          currentGw,
          nextGw,
          forceRefresh,
        }),
        fetchEspnStandingsNormalized(),
      ]);

      // Overlay live / provisional ESPN statuses onto players
      const playersWithLive = players.map((p) => {
        const ov = liveOverlays.playerOverlayById.get(p.id);
        if (!ov) return p;
        return {
          ...p,
          liveStatus: {
            isLive: ov.isLive,
            isProvisional: ov.isProvisional,
            matchClock: ov.matchClock,
            fixtureLabel: ov.fixtureLabel,
            livePoints: ov.livePoints,
            liveBonus: ov.liveBonus,
            liveBps: ov.liveBps,
            liveMinutes: ov.liveMinutes,
            liveGoals: ov.liveGoals,
            liveAssists: ov.liveAssists,
            liveCleanSheet: ov.liveCleanSheet,
            liveSaves: ov.liveSaves,
            source: ov.source,
          },
        };
      });

      const espnPostponedPairKeys = new Set<string>(
        espnMatches
          .filter((m) => m.normalizedStatus === 'postponed' || m.normalizedStatus === 'cancelled')
          .map((m) => `${m.home}_${m.away}`)
      );

      const learnedWeights = buildQuickLearnedWeights(dataset);
      const { playersWithPredictions, dixonColesRatings } = attachPredictionsToBootstrap({
        teams,
        teamByCode: dataset.teamByCode,
        players: playersWithLive,
        fixtures,
        nextGw,
        espnPostponedPairKeys,
        playerStatHistoryById: dataset.playerStatHistoryById,
        matchesByGw: dataset.matchesByGw,
        pmsByGw: dataset.pmsByGw,
        defConByPlayerGw: dataset.defConByPlayerGw,
        learnedWeights,
        calibrators: backtestCache?.calibrators,
        trials: 10000,
        marketQuotes: await fetchMarketQuotes(),
      });

      const scheduleAlerts = computeScheduleAlerts(teams, fixtures, nextGw);
      const fetchedIso = new Date().toISOString();

      const bootstrap: BootstrapPayload = {
        source: primarySource,
        seasonLabel: '2026/27',
        fetchedAt: fetchedIso,
        currentGw,
        nextGw,
        nextDeadline,
        totalManagers,
        events,
        teams,
        players: playersWithPredictions,
        fixtures,
        scheduleAlerts,
        worldLeaders,
        espnMatches,
        ensembleWeights: learnedWeights,
        dixonColesRatings,
        dataFreshness: {
          lastSyncedAt: fetchedIso,
          liveMatchesCount: liveOverlays.liveMatchesCount,
          provisionalOverlayCount: liveOverlays.provisionalCount,
          officialFplReachable,
          coreLatestGw: dataset.latestCompletedGw,
          espnWindowDates: liveOverlays.espnWindowDates,
        },
      };

      // Hydrate ALL remaining external verification sources (TheSportsDB + OpenFootball)
      // so every provider in the 5-source pipeline is immediately active and verified from boot.
      const externalVerifications = await verifyExternalSources(bootstrap);

      lockPreDeadlineSnapshotIfMissing(bootstrap);

      const bundle: BootstrapCacheBundle = {
        expiresAt: Date.now() + (liveOverlays.liveMatchesCount > 0 ? 45_000 : 180_000),
        bootstrap,
        officialFplReachable,
        dataset,
        liveOverlays,
        externalVerifications,
      };
      bootstrapBundleCache = bundle;
      return bundle;
    } finally {
      bootstrapInflight = null;
    }
  })();

  return bootstrapInflight;
}

async function getShotsForGwPlayer(gw: number, playerId: number): Promise<ShotEvent[]> {
  let byPlayer = shotsByGwCache.get(gw);
  if (!byPlayer) {
    const txt = await fetchCoreTextOptional(`By Gameweek/GW${gw}/shots.csv`);
    if (!txt) {
      // Do NOT cache transient empty failures so retries can succeed cleanly
      return [];
    }
    byPlayer = new Map<number, ShotEvent[]>();
    const rows = parseCsv(txt);
    for (const r of rows) {
      const pid = Math.round(nVal(r.player_id));
      if (!pid) continue;
      const arr = byPlayer.get(pid) || [];
      arr.push({
        gw,
        minute: Math.round(nVal(r.minute)),
        outcome: r.outcome || 'unknown',
        situation: r.situation || 'open-play',
        bodyPart: r.body_part || 'foot',
        xg: nVal(r.xg),
        xgot: nVal(r.xgot),
        startX: nVal(r.start_x, 85),
        startY: nVal(r.start_y, 50),
      });
      byPlayer.set(pid, arr);
    }
    if (byPlayer.size > 0) {
      shotsByGwCache.set(gw, byPlayer);
    }
  }
  return byPlayer.get(playerId) || [];
}

function buildFallbackStandings(bootstrap: BootstrapPayload) {
  const rows = new Map<
    number,
    {
      team: string;
      short: string;
      played: number;
      wins: number;
      draws: number;
      losses: number;
      gf: number;
      ga: number;
      points: number;
      results: string[];
    }
  >();
  for (const t of bootstrap.teams) {
    rows.set(t.id, {
      team: t.name,
      short: t.shortName,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      gf: 0,
      ga: 0,
      points: 0,
      results: [],
    });
  }
  for (const f of bootstrap.fixtures) {
    if (!f.finished || f.teamHScore === null || f.teamAScore === null) continue;
    const h = rows.get(f.teamH);
    const a = rows.get(f.teamA);
    if (!h || !a) continue;
    h.played++;
    a.played++;
    h.gf += f.teamHScore;
    h.ga += f.teamAScore;
    a.gf += f.teamAScore;
    a.ga += f.teamHScore;
    if (f.teamHScore > f.teamAScore) {
      h.wins++;
      h.points += 3;
      h.results.push('W');
      a.losses++;
      a.results.push('L');
    } else if (f.teamHScore < f.teamAScore) {
      a.wins++;
      a.points += 3;
      a.results.push('W');
      h.losses++;
      h.results.push('L');
    } else {
      h.draws++;
      a.draws++;
      h.points++;
      a.points++;
      h.results.push('D');
      a.results.push('D');
    }
  }
  return Array.from(rows.values())
    .sort((a, b) => b.points - a.points || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf)
    .map((r, idx) => ({
      rank: idx + 1,
      team: r.team,
      short: r.short,
      played: r.played,
      wins: r.wins,
      draws: r.draws,
      losses: r.losses,
      gd: String(r.gf - r.ga >= 0 ? `+${r.gf - r.ga}` : r.gf - r.ga),
      points: r.points,
      form: r.results.slice(-5).join(''),
    }));
}

function summarizeAllSources(bundle: BootstrapCacheBundle) {
  const metrics = getProviderMetricsSnapshot();
  const byProvider = new Map<
    string,
    {
      provider: string;
      status: 'healthy' | 'degraded' | 'unavailable' | 'rate_limited' | 'idle';
      endpointsActive: number;
      endpointsTotal: number;
      successCount: number;
      failureCount: number;
      avgLatencyMs: number | null;
      lastSuccessAt: string | null;
      lastError: string | null;
    }
  >();

  for (const m of metrics) {
    const cur = byProvider.get(m.provider) || {
      provider: m.provider,
      status: 'idle' as const,
      endpointsActive: 0,
      endpointsTotal: 0,
      successCount: 0,
      failureCount: 0,
      avgLatencyMs: null as number | null,
      lastSuccessAt: null as string | null,
      lastError: null as string | null,
    };
    cur.endpointsTotal += 1;
    cur.successCount += m.successCount;
    cur.failureCount += m.failureCount;
    if (m.status === 'healthy' || m.status === 'degraded') cur.endpointsActive += 1;
    if (m.lastSuccessAt && (!cur.lastSuccessAt || m.lastSuccessAt > cur.lastSuccessAt)) {
      cur.lastSuccessAt = m.lastSuccessAt;
    }
    if (m.lastError) cur.lastError = m.lastError;
    if (m.avgLatencyMs !== null) {
      cur.avgLatencyMs =
        cur.avgLatencyMs === null
          ? m.avgLatencyMs
          : Math.round((cur.avgLatencyMs + m.avgLatencyMs) / 2);
    }
    // Priority status rollup
    if (m.status === 'healthy') cur.status = 'healthy';
    else if (m.status === 'degraded' && cur.status !== 'healthy') cur.status = 'degraded';
    else if (m.status === 'rate_limited' && cur.status === 'idle') cur.status = 'rate_limited';
    else if (m.status === 'unavailable' && cur.status === 'idle') cur.status = 'unavailable';

    byProvider.set(m.provider, cur);
  }

  const providers = Array.from(byProvider.values());
  const reachableProviders = providers.filter(
    (p) => p.status === 'healthy' || p.status === 'degraded'
  ).length;

  return {
    lastSyncedAt: bundle.bootstrap.fetchedAt,
    primarySource: bundle.bootstrap.source,
    officialFplReachable: bundle.officialFplReachable,
    reachableProviders,
    totalProviders: providers.length,
    providers,
    endpoints: metrics,
    externalVerifications: bundle.externalVerifications,
    dataFreshness: bundle.bootstrap.dataFreshness,
  };
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Buffer(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function collectExportFiles(rootDir: string, curDir = rootDir, out: string[] = []): string[] {
  const skipDirs = new Set([
    'node_modules',
    'dist',
    '.git',
    '.aistudio',
    '.gradle',
    '.idea',
    '.cxx',
    'captures',
  ]);
  const skipFiles = new Set(['bun.lock', 'local.properties']);
  for (const entry of fs.readdirSync(curDir, { withFileTypes: true })) {
    const abs = path.join(curDir, entry.name);
    const rel = path.relative(rootDir, abs).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (
        skipDirs.has(entry.name) ||
        rel === 'public/assets/aistudio' ||
        rel === 'android-app/build' ||
        rel === 'android-app/app/build' ||
        rel === 'android-app/app/src/main/assets/web'
      ) {
        continue;
      }
      collectExportFiles(rootDir, abs, out);
    } else if (entry.isFile()) {
      if (
        skipFiles.has(entry.name) ||
        entry.name.endsWith('.log') ||
        entry.name.endsWith('.apk') ||
        entry.name.endsWith('.aab')
      ) {
        continue;
      }
      if (entry.name.startsWith('.env') && entry.name !== '.env.example') continue;
      out.push(rel);
    }
  }
  return out;
}

function buildProjectZipArchive(rootDir: string): Buffer {
  const relFiles = collectExportFiles(rootDir).sort();
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const rel of relFiles) {
    const raw = fs.readFileSync(path.join(rootDir, rel));
    const compressed = zlib.deflateRawSync(raw);
    const crc = crc32Buffer(raw);
    const nameBuf = Buffer.from(rel, 'utf8');

    // Local File Header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(8, 8); // deflate
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0x5421, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    // Central Directory Header (46 bytes + filename)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x5421, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, compressed);
    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(relFiles.length, 8);
  eocd.writeUInt16LE(relFiles.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Allow seamless connectivity from Android APK WebView, localhost, and hosted clients
  app.use((req, res, next) => {
    if (/^\/api\/fpl\/companion\/(plan|push|ack)\//.test(req.path)) {
      next();
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    const metrics = getProviderMetricsSnapshot();
    const healthyCount = new Set(
      metrics.filter((m) => m.status === 'healthy' || m.status === 'degraded').map((m) => m.provider)
    ).size;
    res.json({
      ok: true,
      service: 'FPL EDGE',
      providersConnected: healthyCount,
      cachedBootstrap: Boolean(bootstrapBundleCache),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/fpl/bootstrap', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const bundle = await getBootstrap(force);
      res.json(bundle.bootstrap);
    } catch (err) {
      console.error('Bootstrap error:', err);
      res.status(502).json({
        error: 'BOOTSTRAP_FAILED',
        message: err instanceof Error ? err.message : 'Failed to build FPL EDGE bootstrap payload',
      });
    }
  });

  app.get('/api/fpl/sources/status', async (_req, res) => {
    try {
      const bundle = await getBootstrap(false);
      res.json(summarizeAllSources(bundle));
    } catch (err) {
      res.status(500).json({
        error: 'SOURCES_STATUS_FAILED',
        message: err instanceof Error ? err.message : 'Failed to load sources status',
      });
    }
  });

  app.post('/api/fpl/sources/sync', async (_req, res) => {
    try {
      clearEspnProviderCaches();
      shotsByGwCache.clear();
      backtestCache = null;
      breakoutCache = null;
      bootstrapBundleCache = null;

      const bundle = await getBootstrap(true);
      await Promise.all([
        fetchEspnTeamsDirectory(),
        fetchEspnScoreboardWindow(true),
        fetchEspnStandingsNormalized(),
      ]);

      res.json({
        ok: true,
        ...summarizeAllSources(bundle),
      });
    } catch (err) {
      res.status(502).json({
        error: 'SOURCES_SYNC_FAILED',
        message: err instanceof Error ? err.message : 'Full source resync failed',
      });
    }
  });

  app.get('/api/fpl/player/:id', async (req, res) => {
    try {
      const playerId = Number(req.params.id);
      if (!Number.isInteger(playerId) || playerId <= 0) {
        res.status(400).json({ error: 'Invalid player ID' });
        return;
      }

      const forceRefresh = req.query.refresh === '1';
      const bundle = await getBootstrap(forceRefresh);
      const { bootstrap, dataset, liveOverlays } = bundle;
      const player = bootstrap.players.find((p) => p.id === playerId);
      if (!player) {
        res.status(404).json({ error: 'Player not found' });
        return;
      }

      const statRows = dataset.playerStatHistoryById.get(playerId) || [];
      const history: PlayerMatchHistory[] = [];
      const matchedGws: number[] = [];

      // Map (gw, teamCode) -> match row for quick score/matchId resolution
      const matchLookup = new Map<string, { matchId: string; oppId: number; wasHome: boolean; teamScore: number | null; oppScore: number | null }>();
      for (const [gw, mRows] of dataset.matchesByGw.entries()) {
        for (const m of mRows) {
          const ht = dataset.teamByCode.get(Math.round(nVal(m.home_team)));
          const at = dataset.teamByCode.get(Math.round(nVal(m.away_team)));
          if (!ht || !at) continue;
          const hs = optNum(m.home_score);
          const as = optNum(m.away_score);
          matchLookup.set(`${gw}:${ht.id}`, {
            matchId: m.match_id || '',
            oppId: at.id,
            wasHome: true,
            teamScore: hs !== null ? Math.round(hs) : null,
            oppScore: as !== null ? Math.round(as) : null,
          });
          matchLookup.set(`${gw}:${at.id}`, {
            matchId: m.match_id || '',
            oppId: ht.id,
            wasHome: false,
            teamScore: as !== null ? Math.round(as) : null,
            oppScore: hs !== null ? Math.round(hs) : null,
          });
        }
      }

      for (let i = 0; i < statRows.length; i++) {
        const cur = statRows[i];
        const gw = Math.round(nVal(cur.gw));
        if (!gw) continue;

        // Core Insights player_gameweek_stats.csv stores PER-GW values directly (do NOT subtract prev GW!)
        const dMin = Math.max(0, Math.round(nVal(cur.minutes)));
        const dGoals = Math.max(0, Math.round(nVal(cur.goals_scored)));
        const dAssists = Math.max(0, Math.round(nVal(cur.assists)));
        const dCs = Math.max(0, Math.round(nVal(cur.clean_sheets)));
        const dGc = Math.max(0, Math.round(nVal(cur.goals_conceded)));
        const dBonus = Math.max(0, Math.round(nVal(cur.bonus)));
        const dBps = Math.max(0, Math.round(nVal(cur.bps)));
        const dSaves = Math.max(0, Math.round(nVal(cur.saves)));
        const dOg = Math.max(0, Math.round(nVal(cur.own_goals)));
        const dPs = Math.max(0, Math.round(nVal(cur.penalties_saved)));
        const dPm = Math.max(0, Math.round(nVal(cur.penalties_missed)));
        const dYc = Math.max(0, Math.round(nVal(cur.yellow_cards)));
        const dRc = Math.max(0, Math.round(nVal(cur.red_cards)));
        const dXg = Math.max(0, Number(nVal(cur.expected_goals).toFixed(2)));
        const dXa = Math.max(0, Number(nVal(cur.expected_assists).toFixed(2)));
        const dPts =
          cur.event_points !== '' && cur.event_points !== undefined
            ? Math.round(nVal(cur.event_points))
            : Math.round(nVal(cur.total_points));

        const mInfo = matchLookup.get(`${gw}:${player.teamId}`);
        const fx = bootstrap.fixtures.find(
          (f) => f.event === gw && (f.teamH === player.teamId || f.teamA === player.teamId)
        );
        const oppId = mInfo?.oppId ?? (fx ? (fx.teamH === player.teamId ? fx.teamA : fx.teamH) : 0);
        const oppTeam = dataset.teamById.get(oppId);
        const wasHome = mInfo?.wasHome ?? (fx ? fx.teamH === player.teamId : true);
        const pms = mInfo?.matchId ? dataset.pmsByPlayerMatch.get(`${playerId}:${mInfo.matchId}`) : undefined;
        const defCon =
          pms && pms.defensive_contributions !== ''
            ? Math.round(nVal(pms.defensive_contributions))
            : dataset.defConByPlayerGw.get(`${playerId}_${gw}`) ?? 0;

        const breakdown = computeOfficialFplPointsBreakdown({
          pos: player.pos,
          minutes: dMin,
          goalsScored: dGoals,
          assists: dAssists,
          cleanSheets: dCs,
          goalsConceded: dGc,
          bonus: dBonus,
          defensiveContribution: defCon,
          saves: dSaves,
          ownGoals: dOg,
          penaltiesSaved: dPs,
          penaltiesMissed: dPm,
          yellowCards: dYc,
          redCards: dRc,
        });

        matchedGws.push(gw);
        history.push({
          round: gw,
          opponentTeamId: oppId,
          opponentShort: oppTeam?.shortName || (fx ? (fx.teamH === player.teamId ? fx.teamAShort : fx.teamHShort) : 'EPL'),
          wasHome,
          totalPoints:
            cur.event_points !== '' && cur.event_points !== undefined
              ? dPts
              : breakdown.total,
          minutes: dMin,
          goalsScored: dGoals,
          assists: dAssists,
          cleanSheets: dCs,
          goalsConceded: dGc,
          bonus: dBonus,
          bps: dBps,
          xg: dXg,
          xa: dXa,
          xgi: Number((dXg + dXa).toFixed(2)),
          influence: Number(nVal(cur.influence).toFixed(1)),
          creativity: Number(nVal(cur.creativity).toFixed(1)),
          threat: Number(nVal(cur.threat).toFixed(1)),
          ictIndex: Number(nVal(cur.ict_index).toFixed(1)),
          value: normalizePrice(nVal(cur.now_cost, player.price)),
          kickoffTime: fx?.kickoffTime || null,
          matchId: mInfo?.matchId || null,
          teamScore: mInfo?.teamScore ?? null,
          opponentScore: mInfo?.oppScore ?? null,
          xgot: pms ? optNum(pms.xgot) ?? undefined : undefined,
          shots: pms ? optNum(pms.total_shots) ?? undefined : undefined,
          shotsOnTarget: pms ? optNum(pms.shots_on_target) ?? undefined : undefined,
          bigChancesMissed: pms ? optNum(pms.big_chances_missed) ?? undefined : undefined,
          touches: pms ? optNum(pms.touches) ?? undefined : undefined,
          touchesInBox: pms ? optNum(pms.touches_opposition_box) ?? undefined : undefined,
          chancesCreated: pms ? optNum(pms.chances_created) ?? undefined : undefined,
          finalThirdPasses: pms ? optNum(pms.final_third_passes) ?? undefined : undefined,
          accuratePasses: pms ? optNum(pms.accurate_passes) ?? undefined : undefined,
          accuratePassesPct: pms ? optNum(pms.accurate_passes_percent) ?? undefined : undefined,
          accurateCrosses: pms ? optNum(pms.accurate_crosses) ?? undefined : undefined,
          accurateLongBalls: pms ? optNum(pms.accurate_long_balls) ?? undefined : undefined,
          successfulDribbles: pms ? optNum(pms.successful_dribbles) ?? undefined : undefined,
          dribblesPct: pms ? optNum(pms.successful_dribbles_percent) ?? undefined : undefined,
          wasFouled: pms ? optNum(pms.was_fouled) ?? undefined : undefined,
          foulsCommitted: pms ? optNum(pms.fouls_committed) ?? undefined : undefined,
          dispossessed: pms ? optNum(pms.dispossessed) ?? undefined : undefined,
          offsides: pms ? optNum(pms.offsides) ?? undefined : undefined,
          tackles: pms ? optNum(pms.tackles) ?? undefined : undefined,
          tacklesWon: pms ? optNum(pms.tackles_won) ?? undefined : undefined,
          interceptions: pms ? optNum(pms.interceptions) ?? undefined : undefined,
          recoveries: pms ? optNum(pms.recoveries) ?? undefined : undefined,
          blocks: pms ? optNum(pms.blocks) ?? undefined : undefined,
          clearances: pms ? optNum(pms.clearances) ?? undefined : undefined,
          headedClearances: pms ? optNum(pms.headed_clearances) ?? undefined : undefined,
          dribbledPast: pms ? optNum(pms.dribbled_past) ?? undefined : undefined,
          duelsWon: pms ? optNum(pms.duels_won) ?? undefined : undefined,
          duelsLost: pms ? optNum(pms.duels_lost) ?? undefined : undefined,
          groundDuelsWon: pms ? optNum(pms.ground_duels_won) ?? undefined : undefined,
          aerialDuelsWon: pms ? optNum(pms.aerial_duels_won) ?? undefined : undefined,
          defensiveContributions: pms ? optNum(pms.defensive_contributions) ?? undefined : defCon || undefined,
          saves: dSaves,
          xgotFaced: pms ? optNum(pms.xgot_faced) ?? undefined : undefined,
          goalsPrevented: pms ? optNum(pms.goals_prevented) ?? undefined : undefined,
          highClaim: pms ? optNum(pms.high_claim) ?? undefined : undefined,
          sweeperActions: pms ? optNum(pms.sweeper_actions) ?? undefined : undefined,
          savesInsideBox: pms ? optNum(pms.saves_inside_box) ?? undefined : undefined,
          topSpeed: pms ? optNum(pms.top_speed) ?? undefined : undefined,
          distanceCovered: pms ? optNum(pms.distance_covered) ?? undefined : undefined,
          sprintingDistance: pms ? optNum(pms.sprinting_distance) ?? undefined : undefined,
          numberOfSprints: pms ? optNum(pms.number_of_sprints) ?? undefined : undefined,
          penaltiesScored: pms ? optNum(pms.penalties_scored) ?? undefined : undefined,
          penaltiesMissed: dPm,
          penaltiesSaved: dPs,
          ownGoals: dOg,
          startMin: pms ? optNum(pms.start_min) ?? undefined : undefined,
          finishMin: pms ? optNum(pms.finish_min) ?? undefined : undefined,
          yellowCards: dYc,
          redCards: dRc,
          hasFullOptaStats: Boolean(pms),
          pointsSource: 'player-gw-stats',
          pointsBreakdown: breakdown,
        });
      }

      // Append live / provisional overlay row if active and not yet recorded
      const liveOv = liveOverlays.playerOverlayById.get(playerId);
      if (liveOv && !history.some((h) => h.round === liveOverlays.gw)) {
        history.push({
          round: liveOverlays.gw,
          opponentTeamId: liveOv.opponentTeamId,
          opponentShort: liveOv.opponentShort,
          wasHome: liveOv.wasHome,
          totalPoints: liveOv.livePoints,
          minutes: liveOv.liveMinutes,
          goalsScored: liveOv.liveGoals,
          assists: liveOv.liveAssists,
          cleanSheets: liveOv.liveCleanSheet ? 1 : 0,
          goalsConceded: liveOv.goalsConceded,
          bonus: liveOv.liveBonus,
          bps: liveOv.liveBps,
          xg: liveOv.xg,
          xa: liveOv.xa,
          xgi: liveOv.xg + liveOv.xa,
          influence: 0,
          creativity: 0,
          threat: 0,
          ictIndex: 0,
          value: player.price,
          kickoffTime: null,
          teamScore: liveOv.teamScore,
          opponentScore: liveOv.opponentScore,
          shots: liveOv.shots,
          shotsOnTarget: liveOv.shotsOnTarget,
          yellowCards: liveOv.yellowCards,
          redCards: liveOv.redCards,
          ownGoals: liveOv.ownGoals,
          saves: liveOv.liveSaves,
          isLive: liveOv.isLive,
          isProvisionalBonus: liveOv.isProvisional,
          pointsSource: 'espn-live',
          pointsBreakdown: liveOv.breakdown,
        });
      }

      // Load shots across all played GWs for the PlayerHeatmapPitch & ShotMapPitch
      const recentShotGws = matchedGws;
      const shotBatches = await Promise.all(
        recentShotGws.map((gw) => getShotsForGwPlayer(gw, playerId))
      );
      const shots = shotBatches.flat();

      const optaRows = history.filter((h) => h.hasFullOptaStats);
      const granular: PlayerGranularStats | null =
        optaRows.length > 0
          ? {
              matchesTracked: optaRows.length,
              totalShots: optaRows.reduce((s, r) => s + (r.shots || 0), 0),
              shotsOnTarget: optaRows.reduce((s, r) => s + (r.shotsOnTarget || 0), 0),
              touchesInBox: optaRows.reduce((s, r) => s + (r.touchesInBox || 0), 0),
              chancesCreated: optaRows.reduce((s, r) => s + (r.chancesCreated || 0), 0),
              successfulDribbles: optaRows.reduce((s, r) => s + (r.successfulDribbles || 0), 0),
              finalThirdPasses: optaRows.reduce((s, r) => s + (r.finalThirdPasses || 0), 0),
              accurateCrosses: optaRows.reduce((s, r) => s + (r.accurateCrosses || 0), 0),
              tacklesWon: optaRows.reduce((s, r) => s + (r.tacklesWon || 0), 0),
              interceptions: optaRows.reduce((s, r) => s + (r.interceptions || 0), 0),
              recoveries: optaRows.reduce((s, r) => s + (r.recoveries || 0), 0),
              clearances: optaRows.reduce((s, r) => s + (r.clearances || 0), 0),
              aerialDuelsWon: optaRows.reduce((s, r) => s + (r.aerialDuelsWon || 0), 0),
              topSpeed: Number(
                optaRows.reduce((m, r) => Math.max(m, r.topSpeed || 0), 0).toFixed(1)
              ),
            }
          : null;

      const payload: PlayerSummaryResponse = {
        playerId,
        source: bootstrap.source,
        fetchedAt: new Date().toISOString(),
        history,
        fixtures: player.upcomingFixtures,
        upcomingForecasts: player.prediction?.upcomingForecasts,
        shots,
        granular,
        historyPast: [],
      };

      res.json(payload);
    } catch (err) {
      res.status(500).json({
        error: 'PLAYER_DETAIL_FAILED',
        message: err instanceof Error ? err.message : 'Failed to load player summary',
      });
    }
  });

  app.get('/api/fpl/entry/:id', async (req, res) => {
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ error: 'INVALID_ENTRY_ID', message: 'معرّف فريق غير صالح.' });
      return;
    }

    try {
      const bundle = await getBootstrap(false);
      const entryRes = await fetchOfficialFplJson<Record<string, unknown>>(`/entry/${entryId}/`);
      if (!entryRes.ok) {
        if (entryRes.status === 403 || entryRes.status === 429) {
          res.status(503).json({
            error: 'FPL_IP_BLOCKED',
            message:
              'خادم FPL الرسمي يحجب الوصول الآلي المباشر لبيانات الحساب من الاستضافة السحابية. استخدم زر "استيراد سريع عبر نسخ JSON من المتصفح" أدناه لتحميل تشكيلتك الكاملة فوراً.',
          });
          return;
        }
        res.status(502).json({
          error: 'FPL_ENTRY_UNAVAILABLE',
          message: `تعذر جلب بيانات الفريق #${entryId} (${entryRes.error}).`,
        });
        return;
      }

      const d = entryRes.data;
      const picksGw = nVal(d.current_event, bundle.bootstrap.currentGw);
      const [histRes, picksRes] = await Promise.all([
        fetchOfficialFplJson<{
          current?: Array<Record<string, unknown>>;
          chips?: Array<Record<string, unknown>>;
        }>(`/entry/${entryId}/history/`),
        fetchOfficialFplJson<{
          active_chip?: string | null;
          picks?: Array<Record<string, unknown>>;
          entry_history?: Record<string, unknown>;
        }>(`/entry/${entryId}/event/${picksGw}/picks/`),
      ]);

      const picks: ManagerPick[] = picksRes.ok && Array.isArray(picksRes.data.picks)
        ? picksRes.data.picks.map((pk) => ({
            element: nVal(pk.element),
            position: nVal(pk.position),
            multiplier: nVal(pk.multiplier, 1),
            isCaptain: Boolean(pk.is_captain),
            isViceCaptain: Boolean(pk.is_vice_captain),
            sellingPrice: optNum(pk.selling_price) !== null ? normalizePrice(nVal(pk.selling_price)) : undefined,
            purchasePrice: optNum(pk.purchase_price) !== null ? normalizePrice(nVal(pk.purchase_price)) : undefined,
          }))
        : [];

      const history = histRes.ok && Array.isArray(histRes.data.current)
        ? histRes.data.current.map((h) => ({
            event: nVal(h.event),
            points: nVal(h.points),
            totalPoints: nVal(h.total_points),
            rank: optNum(h.rank),
            overallRank: optNum(h.overall_rank),
            bank: normalizePrice(nVal(h.bank)),
            value: normalizePrice(nVal(h.value)),
            eventTransfers: nVal(h.event_transfers),
            eventTransfersCost: nVal(h.event_transfers_cost),
            pointsOnBench: nVal(h.points_on_bench),
          }))
        : [];

      const chips = histRes.ok && Array.isArray(histRes.data.chips)
        ? histRes.data.chips.map((c) => ({
            name: String(c.name || ''),
            event: nVal(c.event),
            time: String(c.time || ''),
          }))
        : [];

      const managerBundle: ManagerBundle = {
        profile: {
          id: entryId,
          name: String(d.name || `Team #${entryId}`),
          playerName: `${d.player_first_name || ''} ${d.player_last_name || ''}`.trim() || `Manager #${entryId}`,
          overallPoints: nVal(d.summary_overall_points),
          overallRank: optNum(d.summary_overall_rank),
          eventPoints: nVal(d.summary_event_points),
          eventRank: optNum(d.summary_event_rank),
          lastDeadlineValue: normalizePrice(nVal(d.last_deadline_value, 1000)),
          lastDeadlineBank: normalizePrice(nVal(d.last_deadline_bank, 0)),
          totalTransfers: nVal(d.last_deadline_total_transfers),
          currentGw: picksGw,
        },
        history,
        chips,
        picks,
        activeChip: picksRes.ok ? picksRes.data.active_chip ?? null : null,
        freeTransfersEstimate: 1,
        picksGw,
      };

      res.json(managerBundle);
    } catch (err) {
      res.status(502).json({
        error: 'FPL_IP_BLOCKED',
        message: err instanceof Error ? err.message : 'Failed to load FPL manager bundle',
      });
    }
  });

  // Persist a locked pre-deadline squad prediction snapshot for any connected Entry ID
  app.post('/api/fpl/entry/:id/snapshot', async (req, res) => {
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ error: 'INVALID_ENTRY_ID', message: 'معرّف فريق غير صالح.' });
      return;
    }
    try {
      const bundle = await getBootstrap(false);
      const body = req.body as {
        gw?: number;
        formation?: string;
        starterIds?: number[];
        benchIds?: number[];
        captainId?: number;
        viceCaptainId?: number;
      };
      const gw = Number.isInteger(body?.gw) && body.gw! >= 1 && body.gw! <= 38
        ? body.gw!
        : bundle.bootstrap.nextGw;
      const starterIds = Array.isArray(body?.starterIds)
        ? body.starterIds.filter((x) => Number.isInteger(x) && x > 0)
        : [];
      const benchIds = Array.isArray(body?.benchIds)
        ? body.benchIds.filter((x) => Number.isInteger(x) && x > 0)
        : [];
      if (starterIds.length !== 11 || benchIds.length !== 4) {
        res.status(400).json({ error: 'INVALID_SQUAD', message: 'يجب إرسال 11 أساسياً و4 احتياطيين.' });
        return;
      }
      const byId = new Map(bundle.bootstrap.players.map((p) => [p.id, p]));
      const captainId = starterIds.includes(Number(body?.captainId)) ? Number(body.captainId) : starterIds[0];
      const viceCaptainId =
        starterIds.includes(Number(body?.viceCaptainId)) && Number(body.viceCaptainId) !== captainId
          ? Number(body.viceCaptainId)
          : starterIds.find((id) => id !== captainId) || starterIds[0];

      const makeRow = (id: number, isStarter: boolean): SquadPlayerSnapshot | null => {
        const p = byId.get(id);
        if (!p) return null;
        const isCap = id === captainId;
        const isVice = id === viceCaptainId;
        const multiplier = isStarter ? (isCap ? 2 : 1) : 0;
        const xp = p.prediction ? p.prediction.calibratedXp : p.epNext;
        return {
          id: p.id,
          webName: p.webName,
          club: p.club,
          pos: p.pos,
          isStarter,
          isCaptain: isCap,
          isViceCaptain: isVice,
          multiplier,
          predictedXp: Math.round(xp * 100) / 100,
          actualPoints: null,
        };
      };

      const players = [
        ...starterIds.map((id) => makeRow(id, true)),
        ...benchIds.map((id) => makeRow(id, false)),
      ].filter((x): x is SquadPlayerSnapshot => Boolean(x));

      const predictedTotalXp = Math.round(
        players.reduce((s, pl) => s + pl.predictedXp * pl.multiplier, 0) * 100
      ) / 100;
      const capPlayer = players.find((p) => p.isCaptain);

      const saved = saveLockedSquadSnapshot({
        entryId,
        gw,
        source: 'locked_pre_deadline',
        savedAt: new Date().toISOString(),
        formation: typeof body?.formation === 'string' ? body.formation.slice(0, 10) : '3-4-3',
        predictedTotalXp,
        actualTotalPoints: null,
        diffPoints: null,
        captainId,
        captainName: capPlayer?.webName || '—',
        captainPredictedXp: capPlayer ? Math.round(capPlayer.predictedXp * 2 * 100) / 100 : 0,
        captainActualPoints: null,
        players,
      });

      res.json({ ok: true, snapshot: saved });
    } catch (err) {
      res.status(500).json({
        error: 'SNAPSHOT_SAVE_FAILED',
        message: err instanceof Error ? err.message : 'تعذر حفظ توقع التشكيلة.',
      });
    }
  });

  // Model-predicted vs actual points history for EVERY completed GW of a connected team
  app.get('/api/fpl/entry/:id/model-history', async (req, res) => {
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ error: 'INVALID_ENTRY_ID', message: 'معرّف فريق غير صالح.' });
      return;
    }

    try {
      const bundle = await getBootstrap(false);
      const byId = new Map(bundle.bootstrap.players.map((p) => [p.id, p]));
      const locked = getLockedSnapshotsForEntry(entryId);
      const lockedByGw = new Map(locked.map((r) => [r.gw, r]));
      const maxGw = Math.max(1, bundle.bootstrap.currentGw);
      const gwList: number[] = [];
      for (let g = 1; g <= maxGw; g++) gwList.push(g);

      // Reconcile locked snapshots against actual GW scores if completed
      const results: SquadGwPredictionRecord[] = [];
      const histRes = await fetchOfficialFplJson<{
        current?: Array<Record<string, unknown>>;
      }>(`/entry/${entryId}/history/`);
      const actualGwTotalMap = new Map<number, number>();
      if (histRes.ok && Array.isArray(histRes.data.current)) {
        for (const h of histRes.data.current) {
          actualGwTotalMap.set(nVal(h.event), nVal(h.points));
        }
      }

      // Reuse already-cached per-GW Core Insights player stats directly from bootstrap bundle
      const gwStatsMap = bundle.dataset.gwPlayerStatsByGw;

      const preGwExpectedForPlayer = (pid: number, targetGw: number): number => {
        const p = byId.get(pid);
        const recent: number[] = [];
        for (let g = Math.max(1, targetGw - 5); g < targetGw; g++) {
          const st = gwStatsMap.get(g)?.get(pid);
          if (st) {
            const pts = nVal(st.total_points);
            const mins = nVal(st.minutes);
            const xg = nVal(st.expected_goals);
            const xa = nVal(st.expected_assists);
            const posWeight = p?.pos === 'FWD' ? 4 : p?.pos === 'MID' ? 5 : 6;
            const xgiPts = xg * posWeight + xa * 3;
            const blend = mins > 0 ? pts * 0.45 + Math.max(1.5, xgiPts + (mins >= 60 ? 2 : 1)) * 0.55 : pts * 0.25;
            recent.push(blend);
          }
        }
        if (recent.length === 0) {
          return p?.prediction ? p.prediction.calibratedXp : 2.0;
        }
        // Recency-weighted mean (strictly pre-GW, zero future leakage)
        let wSum = 0;
        let vSum = 0;
        recent.forEach((val, idx) => {
          const w = idx + 1;
          wSum += w;
          vSum += val * w;
        });
        return Math.round((vSum / wSum) * 100) / 100;
      };

      // Fetch real picks for recent/all GWs (bounded batches of 4)
      const pickGwsToFetch = gwList.slice().reverse();
      const picksByGw = new Map<
        number,
        Array<{ element: number; position: number; multiplier: number; is_captain: boolean; is_vice_captain: boolean }>
      >();
      for (let i = 0; i < pickGwsToFetch.length; i += 4) {
        const batch = pickGwsToFetch.slice(i, i + 4);
        const fetched = await Promise.all(
          batch.map(async (gw) => {
            const r = await fetchOfficialFplJson<{
              picks?: Array<{
                element: number;
                position: number;
                multiplier: number;
                is_captain: boolean;
                is_vice_captain: boolean;
              }>;
            }>(`/entry/${entryId}/event/${gw}/picks/`);
            return { gw, picks: r.ok && Array.isArray(r.data.picks) ? r.data.picks : null };
          })
        );
        for (const item of fetched) {
          if (item.picks) picksByGw.set(item.gw, item.picks);
        }
      }

      const seenGws = new Set<number>();
      for (const gw of gwList) {
        const lockedRec = lockedByGw.get(gw);
        const statsThisGw = gwStatsMap.get(gw);
        const actualSquadTotal = actualGwTotalMap.get(gw) ?? null;

        if (lockedRec) {
          seenGws.add(gw);
          const reconciledPlayers = lockedRec.players.map((pl) => {
            const st = statsThisGw?.get(pl.id);
            const act = st ? nVal(st.total_points) : pl.actualPoints;
            return { ...pl, actualPoints: act };
          });
          const cap = reconciledPlayers.find((pl) => pl.isCaptain);
          const finalTotal =
            actualSquadTotal ??
            (reconciledPlayers.some((p) => p.actualPoints !== null)
              ? reconciledPlayers.reduce((s, p) => s + (p.actualPoints || 0) * p.multiplier, 0)
              : null);
          results.push({
            ...lockedRec,
            actualTotalPoints: finalTotal,
            diffPoints: finalTotal !== null ? Math.round((finalTotal - lockedRec.predictedTotalXp) * 100) / 100 : null,
            captainActualPoints:
              cap && cap.actualPoints !== null ? cap.actualPoints * (cap.multiplier || 2) : lockedRec.captainActualPoints,
            players: reconciledPlayers,
          });
          continue;
        }

        const picks = picksByGw.get(gw);
        if (!picks || picks.length === 0) continue;
        seenGws.add(gw);

        const players: SquadPlayerSnapshot[] = picks.map((pk) => {
          const info = byId.get(pk.element);
          const isStarter = pk.position <= 11;
          const mult = pk.multiplier ?? (isStarter ? (pk.is_captain ? 2 : 1) : 0);
          const predXp = preGwExpectedForPlayer(pk.element, gw);
          const st = statsThisGw?.get(pk.element);
          const actPts = st ? nVal(st.total_points) : null;
          return {
            id: pk.element,
            webName: info?.webName || `#${pk.element}`,
            club: info?.club || '—',
            pos: info?.pos || 'MID',
            isStarter,
            isCaptain: Boolean(pk.is_captain),
            isViceCaptain: Boolean(pk.is_vice_captain),
            multiplier: mult,
            predictedXp: predXp,
            actualPoints: actPts,
          };
        });

        const starters = players.filter((p) => p.isStarter);
        const defC = starters.filter((p) => p.pos === 'DEF').length;
        const midC = starters.filter((p) => p.pos === 'MID').length;
        const fwdC = starters.filter((p) => p.pos === 'FWD').length;
        const predTotal = Math.round(
          players.reduce((s, p) => s + p.predictedXp * (p.isStarter ? Math.max(1, p.multiplier) : 0), 0) * 100
        ) / 100;
        const cap = players.find((p) => p.isCaptain);
        const actSum = players.some((p) => p.actualPoints !== null)
          ? players.reduce((s, p) => s + (p.actualPoints || 0) * p.multiplier, 0)
          : null;
        const finalActual = actualSquadTotal ?? actSum;

        results.push({
          entryId,
          gw,
          source: 'walk_forward_reconstructed',
          savedAt: new Date().toISOString(),
          formation: `${defC}-${midC}-${fwdC}`,
          predictedTotalXp: predTotal,
          actualTotalPoints: finalActual,
          diffPoints: finalActual !== null ? Math.round((finalActual - predTotal) * 100) / 100 : null,
          captainId: cap?.id || 0,
          captainName: cap?.webName || '—',
          captainPredictedXp: cap ? Math.round(cap.predictedXp * Math.max(2, cap.multiplier || 2) * 100) / 100 : 0,
          captainActualPoints:
            cap && cap.actualPoints !== null ? cap.actualPoints * Math.max(2, cap.multiplier || 2) : null,
          players,
        });
      }

      // Include any future locked snapshot not in gwList
      for (const rec of locked) {
        if (!seenGws.has(rec.gw)) results.push(rec);
      }

      res.json(summarizeSquadHistory(entryId, results));
    } catch (err) {
      res.status(502).json({
        error: 'MODEL_HISTORY_FAILED',
        message: err instanceof Error ? err.message : 'تعذر حساب سجل توقعات التشكيلة.',
      });
    }
  });

  // ============================================================================
  // Secure FPL Official Live Session Bridge (Pass-through only — NEVER persisted/logged)
  // ============================================================================
  function extractFplSessionCookie(req: express.Request): string | null {
    const raw = req.header('X-FPL-Session');
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 4096 || /[\r\n]/.test(trimmed)) return null;
    return trimmed.includes('=') ? trimmed : `pl_profile=${trimmed}`;
  }

  function requireCustomHeader(req: express.Request, res: express.Response): boolean {
    if (!req.header('X-Requested-With')) {
      res.status(403).json({ error: 'MISSING_REQUEST_HEADER', message: 'طلب غير مصرح به.' });
      return false;
    }
    return true;
  }

  async function fetchFplAuthenticated<T>(
    endpoint: string,
    cookie: string,
    init?: { method?: string; body?: unknown }
  ): Promise<{ ok: true; status: number; data: T } | { ok: false; status: number; error: string }> {
    const allowedPrefix = /^\/(me|my-team\/\d+|transfers)\/?$/;
    if (!allowedPrefix.test(endpoint)) {
      return { ok: false, status: 400, error: 'INVALID_ENDPOINT' };
    }
    try {
      const res = await fetch(`${FPL_API_BASE}${endpoint}`, {
        method: init?.method || 'GET',
        signal: AbortSignal.timeout(10000),
        headers: {
          ...DEFAULT_HEADERS,
          Cookie: cookie,
          Accept: 'application/json',
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          Referer: 'https://fantasy.premierleague.com/',
          Origin: 'https://fantasy.premierleague.com',
        },
        body: init?.body ? JSON.stringify(init.body) : undefined,
      });
      if (!res.ok) {
        return { ok: false, status: res.status, error: `FPL_HTTP_${res.status}` };
      }
      const text = await res.text();
      const data = text ? (JSON.parse(text) as T) : ({} as T);
      return { ok: true, status: res.status, data };
    } catch {
      return { ok: false, status: 502, error: 'FPL_NETWORK_ERROR' };
    }
  }

  app.post('/api/fpl/session/verify', async (req, res) => {
    if (!requireCustomHeader(req, res)) return;
    const cookie = extractFplSessionCookie(req);
    if (!cookie) {
      res.status(400).json({ error: 'MISSING_SESSION', message: 'أدخل رمز جلسة FPL صالح.' });
      return;
    }
    const me = await fetchFplAuthenticated<{
      player?: {
        entry?: number;
        first_name?: string;
        last_name?: string;
        email?: string;
      };
    }>('/me/', cookie);
    if (!me.ok || !me.data?.player?.entry) {
      res.status(me.ok ? 401 : me.status === 403 ? 503 : 401).json({
        error: me.status === 403 ? 'FPL_IP_BLOCKED' : 'INVALID_SESSION',
        message:
          me.status === 403
            ? 'خادم FPL يحجب الاتصال المباشر من السحابة حالياً. يمكنك استخدام ربط Entry ID + تطبيق الخطة يدوياً أو عبر تطبيق الهاتف.'
            : 'الجلسة غير صالحة أو منتهية الصلاحية. حدّث رمز pl_profile من متصفحك ثم أعد المحاولة.',
      });
      return;
    }
    res.json({
      ok: true,
      entryId: me.data.player.entry,
      playerName: `${me.data.player.first_name || ''} ${me.data.player.last_name || ''}`.trim(),
    });
  });

  app.post('/api/fpl/live/my-team', async (req, res) => {
    if (!requireCustomHeader(req, res)) return;
    const cookie = extractFplSessionCookie(req);
    const entryId = Number(req.body?.entryId);
    if (!cookie || !Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ error: 'INVALID_REQUEST', message: 'بيانات الجلسة أو رقم الفريق غير مكتملة.' });
      return;
    }
    const me = await fetchFplAuthenticated<{ player?: { entry?: number } }>('/me/', cookie);
    if (!me.ok || me.data?.player?.entry !== entryId) {
      res.status(403).json({ error: 'OWNERSHIP_MISMATCH', message: 'الجلسة لا تطابق رقم هذا الفريق.' });
      return;
    }
    const mt = await fetchFplAuthenticated<Record<string, unknown>>(`/my-team/${entryId}/`, cookie);
    if (!mt.ok) {
      res.status(mt.status).json({ error: mt.error, message: 'تعذر جلب حالة الفريق الحية من خادم FPL.' });
      return;
    }
    res.json({ ok: true, myTeam: mt.data });
  });

  app.post('/api/fpl/live/lineup', async (req, res) => {
    if (!requireCustomHeader(req, res)) return;
    const cookie = extractFplSessionCookie(req);
    const entryId = Number(req.body?.entryId);
    const picks = req.body?.picks;
    const chip = req.body?.chip ?? null;
    if (!cookie || !Number.isInteger(entryId) || entryId <= 0 || !Array.isArray(picks) || picks.length !== 15) {
      res.status(400).json({ error: 'INVALID_LINEUP', message: 'التشكيلة يجب أن تحتوي على 15 لاعباً بالضبط.' });
      return;
    }
    const seenIds = new Set<number>();
    const cleanPicks = picks.map((pk: Record<string, unknown>, idx: number) => ({
      element: Math.round(Number(pk.element)),
      position: Math.round(Number(pk.position) || idx + 1),
      is_captain: Boolean(pk.is_captain),
      is_vice_captain: Boolean(pk.is_vice_captain),
    }));
    for (const pk of cleanPicks) {
      if (!Number.isInteger(pk.element) || pk.element <= 0 || seenIds.has(pk.element)) {
        res.status(400).json({ error: 'INVALID_PICK', message: 'معرّفات اللاعبين غير صالحة أو مكررة.' });
        return;
      }
      seenIds.add(pk.element);
    }
    const capCount = cleanPicks.filter((p) => p.is_captain && p.position <= 11).length;
    const viceCount = cleanPicks.filter((p) => p.is_vice_captain && p.position <= 11).length;
    if (capCount !== 1 || viceCount !== 1) {
      res.status(400).json({ error: 'INVALID_CAPTAIN', message: 'يجب تحديد قائد ونائب قائد واحد من الأساسيين.' });
      return;
    }
    const me = await fetchFplAuthenticated<{ player?: { entry?: number } }>('/me/', cookie);
    if (!me.ok || me.data?.player?.entry !== entryId) {
      res.status(403).json({ error: 'OWNERSHIP_MISMATCH', message: 'الجلسة غير مخولة لتعديل هذا الفريق.' });
      return;
    }
    const out = await fetchFplAuthenticated(`/my-team/${entryId}/`, cookie, {
      method: 'POST',
      body: { picks: cleanPicks, chip },
    });
    if (!out.ok) {
      res.status(out.status).json({ error: out.error, message: 'رفض خادم FPL حفظ التشكيلة (تأكد من الديدلاين والجاهزية).' });
      return;
    }
    res.json({ ok: true, result: out.data });
  });

  app.post('/api/fpl/live/transfers', async (req, res) => {
    if (!requireCustomHeader(req, res)) return;
    const cookie = extractFplSessionCookie(req);
    const entryId = Number(req.body?.entryId);
    const event = Number(req.body?.event);
    const transfers = req.body?.transfers;
    const chip = req.body?.chip ?? null;
    if (
      !cookie ||
      !Number.isInteger(entryId) ||
      entryId <= 0 ||
      !Number.isInteger(event) ||
      event < 1 ||
      event > 38 ||
      !Array.isArray(transfers) ||
      transfers.length === 0 ||
      transfers.length > 15
    ) {
      res.status(400).json({ error: 'INVALID_TRANSFERS', message: 'بيانات الانتقال غير مكتملة.' });
      return;
    }
    const bundle = await getBootstrap(false);
    const byId = new Map(bundle.bootstrap.players.map((p) => [p.id, p]));
    const cleanTransfers: Array<{ element_in: number; element_out: number; purchase_price: number; selling_price: number }> = [];
    for (const tr of transfers as Array<Record<string, unknown>>) {
      const eIn = Math.round(Number(tr.element_in));
      const eOut = Math.round(Number(tr.element_out));
      const pIn = byId.get(eIn);
      const pOut = byId.get(eOut);
      if (!pIn || !pOut || pIn.pos !== pOut.pos) {
        res.status(400).json({ error: 'POSITION_MISMATCH', message: 'لا يمكن استبدال لاعب بآخر من مركز مختلف.' });
        return;
      }
      cleanTransfers.push({
        element_in: eIn,
        element_out: eOut,
        purchase_price: Math.round(Number(tr.purchase_price) || pIn.price * 10),
        selling_price: Math.round(Number(tr.selling_price) || pOut.price * 10),
      });
    }
    const me = await fetchFplAuthenticated<{ player?: { entry?: number } }>('/me/', cookie);
    if (!me.ok || me.data?.player?.entry !== entryId) {
      res.status(403).json({ error: 'OWNERSHIP_MISMATCH', message: 'الجلسة غير مخولة لتنفيذ انتقالات لهذا الفريق.' });
      return;
    }
    const out = await fetchFplAuthenticated('/transfers/', cookie, {
      method: 'POST',
      body: {
        confirmed: true,
        entry: entryId,
        event,
        chip,
        transfers: cleanTransfers,
      },
    });
    if (!out.ok) {
      res.status(out.status).json({ error: out.error, message: 'رفض خادم FPL تنفيذ الانتقال (تأكد من الميزانية أو عدد لاعبي النادي).' });
      return;
    }
    res.json({ ok: true, result: out.data });
  });

  // --- Connection Status Probe + Zero-Cookie One-Tap Companion Bridge ---
  let fplConnCache: { checkedAt: number; directReachable: boolean; statusCode: number | null; reason: string } | null = null;
  app.get('/api/fpl/connection-status', async (_req, res) => {
    const now = Date.now();
    if (fplConnCache && now - fplConnCache.checkedAt < 60_000) {
      res.json(fplConnCache);
      return;
    }
    try {
      const r = await fetch(`${FPL_API_BASE}/bootstrap-static/`, {
        method: 'HEAD',
        signal: AbortSignal.timeout(3500),
      });
      const ok = r.ok;
      fplConnCache = {
        checkedAt: now,
        directReachable: ok,
        statusCode: r.status,
        reason: ok
          ? 'الاتصال المباشر بخادم FPL يعمل بشكل طبيعي.'
          : r.status === 403 || r.status === 429
          ? 'شبكة توصيل المحتوى الرسمية (Fastly/Varnish) تحجب عناوين خوادم السحابة مؤقتاً.'
          : `خادم FPL أرجع رمز حالة ${r.status}.`,
      };
    } catch {
      fplConnCache = {
        checkedAt: now,
        directReachable: false,
        statusCode: null,
        reason: 'تعذر الوصول المباشر إلى خادم FPL من الاستضافة السحابية.',
      };
    }
    res.json(fplConnCache);
  });

  // Strictly allowlisted read-only GET proxy for the in-app FPL API Mini-Browser
  const BROWSER_ALLOWED_PATH_RE =
    /^\/api\/(bootstrap-static|fixtures|entry\/\d+(?:\/history|\/event\/\d+\/picks)?|element-summary\/\d+|event\/\d+\/live)\/?$/;
  app.get('/api/fpl/browser/fetch', async (req, res) => {
    const rawTarget = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawTarget) {
      res.status(400).json({ ok: false, error: 'MISSING_URL', message: 'أدخل رابط API رسمي من FPL.' });
      return;
    }
    let parsed: URL;
    try {
      parsed = rawTarget.startsWith('/')
        ? new URL(`https://fantasy.premierleague.com${rawTarget}`)
        : new URL(rawTarget);
    } catch {
      res.status(400).json({ ok: false, error: 'INVALID_URL', message: 'صيغة الرابط غير صالحة.' });
      return;
    }
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.toLowerCase() !== 'fantasy.premierleague.com' ||
      !BROWSER_ALLOWED_PATH_RE.test(parsed.pathname)
    ) {
      res.status(403).json({
        ok: false,
        error: 'URL_NOT_ALLOWED',
        message: 'يسمح المتصفح فقط بمسارات القراءة الرسمية من fantasy.premierleague.com/api/.',
      });
      return;
    }
    const safeUrl = `https://fantasy.premierleague.com${parsed.pathname.endsWith('/') ? parsed.pathname : parsed.pathname + '/'}`;
    const started = Date.now();
    try {
      const upstream = await fetch(safeUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
        headers: {
          ...DEFAULT_HEADERS,
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://fantasy.premierleague.com/',
        },
      });
      const latencyMs = Date.now() - started;
      const contentType = upstream.headers.get('content-type') || '';
      const serverHeader = upstream.headers.get('server') || '';
      const rawText = await upstream.text();
      const maxLen = 120_000;
      const truncated = rawText.length > maxLen;
      const previewText = truncated ? rawText.slice(0, maxLen) : rawText;
      res.json({
        ok: upstream.ok,
        status: upstream.status,
        latencyMs,
        url: safeUrl,
        contentType,
        serverHeader,
        blocked: upstream.status === 403 || upstream.status === 429,
        truncated,
        previewText,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        status: 502,
        latencyMs: Date.now() - started,
        url: safeUrl,
        blocked: false,
        error: err instanceof Error ? err.message : 'NETWORK_ERROR',
        message: 'تعذر الوصول إلى خادم FPL حالياً.',
        previewText: '',
      });
    }
  });

  function resolveSafeAppOrigin(req: express.Request): string {
    const envUrl = process.env.APP_URL;
    if (envUrl && /^https:\/\/[a-zA-Z0-9.-]+(:\d+)?\/?$/.test(envUrl)) {
      return envUrl.replace(/\/+$/, '');
    }
    const xfHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const safeHost = /^[a-zA-Z0-9.-]+(:\d+)?$/.test(xfHost) ? xfHost : 'localhost:3000';
    const isLocal = /^localhost(:\d+)?$|^127\.0\.0\.1(:\d+)?$/.test(safeHost);
    return `${isLocal ? 'http' : 'https'}://${safeHost}`;
  }

  function applyFplOriginCors(req: express.Request, res: express.Response): boolean {
    const origin = req.headers.origin;
    if (origin === 'https://fantasy.premierleague.com') {
      res.setHeader('Access-Control-Allow-Origin', 'https://fantasy.premierleague.com');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return true;
    }
    return false;
  }

  app.post('/api/fpl/companion/session', async (req, res) => {
    if (!requireCustomHeader(req, res)) return;
    const rawMode = String(req.body?.mode || 'sync');
    const mode: CompanionMode = rawMode === 'apply_lineup' ? 'apply_lineup' : 'sync';
    let picks: CompanionLineupPick[] | undefined;
    let summaryText = 'مزامنة تشكيلتك وتاريخك الحالي بضغطة واحدة دون مشاركة كلمة المرور أو الكوكيز.';

    if (mode === 'apply_lineup') {
      const rawPicks = req.body?.picks;
      if (!Array.isArray(rawPicks) || rawPicks.length !== 15) {
        res.status(400).json({ error: 'INVALID_LINEUP', message: 'التشكيلة يجب أن تحتوي على 15 لاعباً بالضبط.' });
        return;
      }
      const seen = new Set<number>();
      picks = rawPicks.map((pk: Record<string, unknown>, idx: number) => ({
        element: Math.round(Number(pk.element)),
        position: Math.round(Number(pk.position) || idx + 1),
        is_captain: Boolean(pk.is_captain),
        is_vice_captain: Boolean(pk.is_vice_captain),
      }));
      for (const pk of picks) {
        if (!Number.isInteger(pk.element) || pk.element <= 0 || seen.has(pk.element)) {
          res.status(400).json({ error: 'INVALID_PICK', message: 'معرّفات اللاعبين غير صالحة أو مكررة.' });
          return;
        }
        seen.add(pk.element);
      }
      const capOk = picks.filter((p) => p.is_captain && p.position <= 11).length === 1;
      const viceOk = picks.filter((p) => p.is_vice_captain && p.position <= 11).length === 1;
      if (!capOk || !viceOk) {
        res.status(400).json({ error: 'INVALID_CAPTAIN', message: 'يجب تحديد قائد ونائب قائد واحد من الأساسيين.' });
        return;
      }
      const bundle = await getBootstrap(false);
      const byId = new Map(bundle.bootstrap.players.map((p) => [p.id, p]));
      const capId = picks.find((p) => p.is_captain)?.element;
      const capName = capId ? byId.get(capId)?.webName || `#${capId}` : '—';
      summaryText = `تطبيق التشكيلة المقترحة (11 أساسي + 4 دكة) وتعيين القائد: ${capName}.`;
    }

    const sess = createCompanionSession(mode, {
      mode,
      picks,
      summaryText,
    });
    const appOrigin = resolveSafeAppOrigin(req);
    const bookmarklet = buildCompanionBookmarklet(appOrigin, sess.token);
    res.json({
      ok: true,
      token: sess.token,
      mode: sess.mode,
      bookmarklet,
      expiresInSeconds: 600,
    });
  });

  app.options('/api/fpl/companion/plan/:token', (req, res) => {
    applyFplOriginCors(req, res);
  });
  app.get('/api/fpl/companion/plan/:token', (req, res) => {
    if (applyFplOriginCors(req, res)) return;
    const sess = getCompanionSession(req.params.token);
    if (!sess) {
      res.status(404).json({ error: 'SESSION_EXPIRED', message: 'انتهت صلاحية رابط المزامنة. افتح رابطاً جديداً من FPL EDGE.' });
      return;
    }
    res.json({
      ok: true,
      mode: sess.mode,
      summaryText: sess.plan?.summaryText || '',
      picks: sess.plan?.picks,
    });
  });

  app.options('/api/fpl/companion/push/:token', (req, res) => {
    applyFplOriginCors(req, res);
  });
  app.post('/api/fpl/companion/push/:token', (req, res) => {
    if (applyFplOriginCors(req, res)) return;
    const sess = getCompanionSession(req.params.token);
    if (!sess) {
      res.status(404).json({ error: 'SESSION_EXPIRED', message: 'انتهت صلاحية رابط المزامنة.' });
      return;
    }
    const cleanBundle = sanitizeCompanionBundle(req.body);
    if (!cleanBundle) {
      res.status(400).json({ error: 'INVALID_BUNDLE', message: 'بيانات الفريق المرسلة غير مكتملة أو غير صالحة.' });
      return;
    }
    sess.syncedBundle = cleanBundle;
    sess.status = 'ready';
    res.json({ ok: true, entryId: cleanBundle.profile.id });
  });

  app.options('/api/fpl/companion/ack/:token', (req, res) => {
    applyFplOriginCors(req, res);
  });
  app.post('/api/fpl/companion/ack/:token', (req, res) => {
    if (applyFplOriginCors(req, res)) return;
    const sess = getCompanionSession(req.params.token);
    if (!sess) {
      res.status(404).json({ error: 'SESSION_EXPIRED', message: 'انتهت صلاحية رابط المزامنة.' });
      return;
    }
    const ok = Boolean(req.body?.ok);
    const msg = typeof req.body?.message === 'string'
      ? req.body.message.replace(/[<>]/g, '').slice(0, 140)
      : ok
      ? 'تم التنفيذ بنجاح.'
      : 'تعذر التنفيذ.';
    sess.appliedResult = { ok, message: msg, at: new Date().toISOString() };
    sess.status = ok ? 'applied' : 'cancelled';
    res.json({ ok: true });
  });

  app.get('/api/fpl/companion/pull/:token', (req, res) => {
    if (!requireCustomHeader(req, res)) return;
    const sess = getCompanionSession(req.params.token);
    if (!sess) {
      res.status(404).json({ status: 'expired' });
      return;
    }
    if (sess.status === 'ready' && sess.syncedBundle) {
      const bundle = sess.syncedBundle;
      consumeCompanionSession(req.params.token);
      res.json({ status: 'ready', bundle });
      return;
    }
    if (sess.status === 'applied' || sess.status === 'cancelled') {
      const appliedResult = sess.appliedResult;
      consumeCompanionSession(req.params.token);
      res.json({ status: sess.status, appliedResult });
      return;
    }
    res.json({ status: 'waiting' });
  });

  app.get('/api/fpl/epl-table', async (_req, res) => {
    try {
      const [tsdbRows, espnRows, bundle] = await Promise.all([
        fetchTheSportsDbStandings(),
        fetchEspnStandingsNormalized(),
        getBootstrap(false),
      ]);

      if (tsdbRows.length >= 10) {
        res.json(tsdbRows);
        return;
      }
      if (espnRows.length >= 10) {
        res.json(
          espnRows.map((e) => ({
            rank: e.rank,
            team: e.displayName,
            short: e.abbreviation,
            played: e.played,
            wins: e.wins,
            draws: e.draws,
            losses: e.losses,
            gd: e.gd,
            points: e.points,
          }))
        );
        return;
      }
      res.json(buildFallbackStandings(bundle.bootstrap));
    } catch {
      res.json([]);
    }
  });

  app.get('/api/fpl/breakout', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      if (!force && breakoutCache && Date.now() < breakoutCache.expiresAt) {
        res.json(breakoutCache.report);
        return;
      }
      const { bootstrap, dataset } = await getBootstrap(false);
      const report = buildBreakoutReport({
        teams: bootstrap.teams,
        players: bootstrap.players,
        fixtures: bootstrap.fixtures,
        matchesByGw: dataset.matchesByGw,
        pmsByGw: dataset.pmsByGw,
        gwPlayerStatsByGw: dataset.gwPlayerStatsByGw,
        teamByCode: dataset.teamByCode,
        targetGw: bootstrap.nextGw,
        latestCompletedGw: dataset.latestCompletedGw,
      });
      breakoutCache = { expiresAt: Date.now() + 300_000, report };
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: 'BREAKOUT_FAILED',
        message: err instanceof Error ? err.message : 'Breakout engine failed',
      });
    }
  });

  app.get('/api/fpl/backtest', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      if (!force && backtestCache && Date.now() < backtestCache.expiresAt) {
        res.json(backtestCache.report);
        return;
      }
      const { bootstrap, dataset } = await getBootstrap(false);
      const result = runWalkForwardBacktest({
        teams: bootstrap.teams,
        teamByCode: dataset.teamByCode,
        players: bootstrap.players,
        fixtures: bootstrap.fixtures,
        playerStatHistoryById: dataset.playerStatHistoryById,
        matchesByGw: dataset.matchesByGw,
        pmsByGw: dataset.pmsByGw,
        gwPlayerStatsByGw: dataset.gwPlayerStatsByGw,
        defConByPlayerGw: dataset.defConByPlayerGw,
        latestCompletedGw: dataset.latestCompletedGw,
      });
      backtestCache = {
        expiresAt: Date.now() + 900_000,
        report: result.report,
        learnedWeights: result.learnedWeights,
        calibrators: result.calibrators,
      };
      res.json(result.report);
    } catch (err) {
      res.status(500).json({
        error: 'BACKTEST_FAILED',
        message: err instanceof Error ? err.message : 'Walk-forward backtest failed',
      });
    }
  });

  app.post('/api/fpl/human-vs-model/evaluate', async (req, res) => {
    try {
      const rawLocks = Array.isArray((req.body as { locks?: unknown })?.locks)
        ? ((req.body as { locks: unknown[] }).locks)
        : [];
      const locks = rawLocks
        .slice(0, 50)
        .filter((item): item is HumanPredictionLock => Boolean(item && typeof item === 'object'));
      const { bootstrap, dataset } = await getBootstrap(false);
      const playerNameMap = new Map(bootstrap.players.map((p) => [p.id, p.webName]));

      const comparisons: HumanVsModelGwComparison[] = locks.map((lk) => {
        const gwNum = Math.max(1, Math.min(38, Math.round(Number(lk.gw) || 0)));
        const captainId = Math.round(Number(lk.captainId) || 0);
        const viceCaptainId = Math.round(Number(lk.viceCaptainId) || 0);
        const modelCaptainId = Math.round(Number(lk.modelCaptainId) || 0);
        const starterIds = Array.isArray(lk.starterIds)
          ? lk.starterIds.slice(0, 11).map((id) => Math.round(Number(id) || 0)).filter((id) => id > 0)
          : [];
        const modelXiIds = Array.isArray(lk.modelXiIds)
          ? lk.modelXiIds.slice(0, 11).map((id) => Math.round(Number(id) || 0)).filter((id) => id > 0)
          : [];

        const gwStats = dataset.gwPlayerStatsByGw.get(gwNum);
        const humanCaptainName = playerNameMap.get(captainId) || `#${captainId}`;
        const modelCaptainName = playerNameMap.get(modelCaptainId) || `#${modelCaptainId}`;

        if (!gwStats || gwNum > dataset.latestCompletedGw) {
          return {
            gw: gwNum,
            lockedAt: String(lk.lockedAt || ''),
            humanCaptainName,
            modelCaptainName,
            humanCaptainPts: null,
            modelCaptainPts: null,
            humanXiActualPts: null,
            modelXiActualPts: null,
            deltaPts: null,
            status: 'pending',
            notes: typeof lk.notes === 'string' ? lk.notes.slice(0, 300) : '',
          };
        }

        const getPts = (pid: number) => {
          const r = gwStats.get(pid);
          if (!r) return 0;
          return r.event_points !== '' && r.event_points !== undefined
            ? nVal(r.event_points)
            : nVal(r.total_points);
        };
        const getMin = (pid: number) => {
          const r = gwStats.get(pid);
          return r ? nVal(r.minutes) : 0;
        };

        const humanCapMin = getMin(captainId);
        const effectiveHumanCapId = humanCapMin > 0 ? captainId : viceCaptainId;
        const humanCaptainPts = getPts(effectiveHumanCapId);
        const humanXiActualPts =
          starterIds.reduce((s, id) => s + getPts(id), 0) + humanCaptainPts;

        const modelCaptainPts = getPts(modelCaptainId);
        const modelXiActualPts =
          modelXiIds.reduce((s, id) => s + getPts(id), 0) + modelCaptainPts;

        return {
          gw: gwNum,
          lockedAt: String(lk.lockedAt || ''),
          humanCaptainName,
          modelCaptainName,
          humanCaptainPts,
          modelCaptainPts,
          humanXiActualPts,
          modelXiActualPts,
          deltaPts: Number((humanXiActualPts - modelXiActualPts).toFixed(1)),
          status: 'evaluated',
          notes: typeof lk.notes === 'string' ? lk.notes.slice(0, 300) : '',
        };
      });

      res.json({ comparisons });
    } catch (err) {
      res.status(500).json({
        error: 'HUMAN_VS_MODEL_FAILED',
        message: err instanceof Error ? err.message : 'Failed to evaluate Human vs Model picks',
      });
    }
  });

  app.get('/api/data-health', async (_req, res) => {
    try {
      const bundle = await getBootstrap(false);
      const report = await buildDataHealthReport({
        bootstrap: bundle.bootstrap,
        matchesByGw: bundle.dataset.matchesByGw,
        teamByCode: bundle.dataset.teamByCode,
        officialFplReachable: bundle.officialFplReachable,
      });
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: 'DATA_HEALTH_FAILED',
        message: err instanceof Error ? err.message : 'Failed to build data health report',
      });
    }
  });

  app.get('/api/fpl/espn/match/:eventId', async (req, res) => {
    const eventId = String(req.params.eventId || '').trim();
    if (!/^\d{4,15}$/.test(eventId)) {
      res.status(400).json({ error: 'INVALID_EVENT_ID', message: 'معرّف المباراة غير صالح.' });
      return;
    }
    try {
      const bundle = await getBootstrap(false);
      const detail = await getEspnMatchDetail({
        espnEventId: eventId,
        bootstrap: bundle.bootstrap,
        matchesByGw: bundle.dataset.matchesByGw,
        teamByCode: bundle.dataset.teamByCode,
      });
      res.json(detail);
    } catch (err) {
      res.status(502).json({
        error: 'ESPN_MATCH_FAILED',
        message: err instanceof Error ? err.message : 'Failed to inspect ESPN match detail',
      });
    }
  });

  app.get('/api/season-decision/report', (_req, res) => {
    try {
      const reportPath = path.join(__dirname, 'data', 'season_decision_report.json');
      if (!fs.existsSync(reportPath)) {
        return res.status(404).json({
          error: 'REPORT_NOT_FOUND',
          message: 'Run npx tsx scripts/run-season-study.ts to generate the 6-season report.',
        });
      }
      const raw = fs.readFileSync(reportPath, 'utf8');
      res.setHeader('Content-Type', 'application/json');
      res.send(raw);
    } catch (err) {
      res.status(500).json({
        error: 'SEASON_DECISION_REPORT_FAILED',
        message: err instanceof Error ? err.message : 'Failed to load season decision report',
      });
    }
  });

  // ============================================================================
  // EPL ORACLE FINAL — Decoupled Match Prediction, History & Analytics APIs
  // ============================================================================
  const oracleSystem = new EplOracleSystem(__dirname);
  let oracleLiveSyncedOnce = false;
  let oracleSyncInflight: Promise<void> | null = null;

  const triggerOracleBackgroundSync = () => {
    if (oracleSyncInflight) return oracleSyncInflight;
    oracleSyncInflight = (async () => {
      try {
        const bundle = await getBootstrap(false);
        oracleSystem.syncLiveAndPredictUpcoming({
          marketQuotes: await fetchMarketQuotes(),
          seasonLabel: bundle.bootstrap.seasonLabel,
          teams: bundle.bootstrap.teams,
          fixtures: bundle.bootstrap.fixtures,
        });
        oracleLiveSyncedOnce = true;
      } catch {
        // Keep serving persisted DB overview even if live feed is slow
      } finally {
        oracleSyncInflight = null;
      }
    })();
    return oracleSyncInflight;
  };

  app.get('/api/oracle/overview', async (req, res) => {
    try {
      oracleSystem.bootstrapAndSeedIfNeeded(false);
      if (req.query.sync === '1') {
        await triggerOracleBackgroundSync();
      } else if (!oracleLiveSyncedOnce) {
        // Non-blocking background sync so mobile UI never times out or hangs 8+ seconds
        void triggerOracleBackgroundSync();
      }
      res.json(oracleSystem.getOverview());
    } catch (err) {
      res.status(500).json({
        error: 'ORACLE_OVERVIEW_FAILED',
        message: err instanceof Error ? err.message : 'Failed to load EPL Oracle overview',
      });
    }
  });

  app.post('/api/oracle/sync', async (_req, res) => {
    try {
      const bundle = await getBootstrap(false);
      const result = oracleSystem.syncLiveAndPredictUpcoming({
            marketQuotes: await fetchMarketQuotes(),
        seasonLabel: bundle.bootstrap.seasonLabel,
        teams: bundle.bootstrap.teams,
        fixtures: bundle.bootstrap.fixtures,
      });
      oracleLiveSyncedOnce = true;
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        error: 'ORACLE_SYNC_FAILED',
        message: err instanceof Error ? err.message : 'Failed to sync EPL Oracle fixtures',
      });
    }
  });

  app.get('/api/oracle/history', (req, res) => {
    try {
      const season = typeof req.query.season === 'string' && req.query.season ? req.query.season : null;
      const gwRaw = typeof req.query.gw === 'string' && req.query.gw !== '' ? Number(req.query.gw) : null;
      const gw = gwRaw !== null && Number.isInteger(gwRaw) && gwRaw >= 1 && gwRaw <= 38 ? gwRaw : null;
      const modelVersion =
        typeof req.query.modelVersion === 'string' && req.query.modelVersion
          ? req.query.modelVersion
          : null;
      const statusRaw = typeof req.query.status === 'string' ? req.query.status : null;
      const validStatuses = new Set(['ALL', 'PENDING', 'CORRECT', 'WRONG', 'NO_BET']);
      const status = (
        statusRaw && validStatuses.has(statusRaw) ? statusRaw : 'ALL'
      ) as PredictionEvalStatus | 'ALL';
      const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 80) : null;
      const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 100;
      const offsetRaw = typeof req.query.offset === 'string' ? Number(req.query.offset) : 0;
      const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(400, Math.floor(limitRaw))) : 100;
      const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;

      res.json(
        oracleSystem.getHistory({
          season,
          gw,
          modelVersion,
          status,
          search,
          limit,
          offset,
        })
      );
    } catch (err) {
      res.status(500).json({
        error: 'ORACLE_HISTORY_FAILED',
        message: err instanceof Error ? err.message : 'Failed to load EPL Oracle history',
      });
    }
  });

  app.get('/api/oracle/analytics', (req, res) => {
    try {
      const season = typeof req.query.season === 'string' && req.query.season ? req.query.season : null;
      const gwRaw = typeof req.query.gw === 'string' && req.query.gw !== '' ? Number(req.query.gw) : null;
      const gw = gwRaw !== null && Number.isInteger(gwRaw) && gwRaw >= 1 && gwRaw <= 38 ? gwRaw : null;
      const modelVersion =
        typeof req.query.modelVersion === 'string' && req.query.modelVersion
          ? req.query.modelVersion
          : null;

      res.json(oracleSystem.getAnalytics({ season, gw, modelVersion }));
    } catch (err) {
      res.status(500).json({
        error: 'ORACLE_ANALYTICS_FAILED',
        message: err instanceof Error ? err.message : 'Failed to compute EPL Oracle analytics',
      });
    }
  });

  app.get('/api/oracle/backtest', (_req, res) => {
    try {
      const report = oracleSystem.bootstrapAndSeedIfNeeded(false);
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: 'ORACLE_BACKTEST_FAILED',
        message: err instanceof Error ? err.message : 'Failed to load EPL Oracle backtest',
      });
    }
  });

  app.post('/api/oracle/rollback', (req, res) => {
    try {
      const modelVersion =
        typeof (req.body as { modelVersion?: unknown })?.modelVersion === 'string'
          ? (req.body as { modelVersion: string }).modelVersion.trim()
          : '';
      if (!modelVersion || modelVersion.length > 64) {
        res.status(400).json({ error: 'INVALID_MODEL_VERSION', message: 'نسخة النموذج غير صالحة.' });
        return;
      }
      const activated = oracleSystem.storage.rollbackModelVersion(modelVersion);
      res.json({
        ok: true,
        activeModel: activated,
        registry: oracleSystem.storage.getModelRegistry(),
      });
    } catch (err) {
      res.status(400).json({
        error: 'ORACLE_ROLLBACK_FAILED',
        message: err instanceof Error ? err.message : 'Failed to rollback model version',
      });
    }
  });

  app.get('/api/oracle/backup', (_req, res) => {
    try {
      const backup = oracleSystem.storage.exportBackup();
      res.json(backup);
    } catch (err) {
      res.status(500).json({
        error: 'ORACLE_BACKUP_FAILED',
        message: err instanceof Error ? err.message : 'Failed to export Oracle backup',
      });
    }
  });

  app.get('/api/project-export.zip', (_req, res) => {
    try {
      const zipBuf = buildProjectZipArchive(__dirname);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="fpl-edge-full.zip"');
      res.setHeader('Content-Length', String(zipBuf.length));
      res.send(zipBuf);
    } catch (err) {
      res.status(500).json({
        error: 'EXPORT_FAILED',
        message: err instanceof Error ? err.message : 'Failed to package project zip',
      });
    }
  });

  // =========================================================================
  // UNIFIED v1 API CONTRACTS — ALL 6 INTEGRATED ENGINES
  // =========================================================================

  // 1) Engine 1 — Multi-GW Squad Optimizer
  app.get('/api/optimizer/plan', async (req, res) => {
    try {
      const budget = Math.max(50, Math.min(150, Number(req.query.budget) || 100));
      const horizonGws = Math.max(1, Math.min(8, Math.round(Number(req.query.horizon) || 3)));
      const modeRaw = String(req.query.mode || 'balanced');
      const mode = modeRaw === 'safe' || modeRaw === 'upside' ? modeRaw : 'balanced';
      const cacheKey = `optimizer:plan:${budget}:${horizonGws}:${mode}`;
      const cached = sharedDataCache.get<ApiEnvelope<unknown>>('PUBLIC_DATA_CACHE', cacheKey);
      if (cached.hit && cached.value && req.query.refresh !== '1') {
        res.json(cached.value);
        return;
      }

      const { bootstrap } = await getBootstrap(false);
      const result = buildOptimalSquadPlan({
        players: bootstrap.players,
        budget,
        horizonGws,
        mode,
      });
      if (!result.ok) {
        res.status(422).json({
          ok: false,
          error: { code: result.code, message: result.message, retryable: false, timestamp: new Date().toISOString() },
        });
        return;
      }
      const envelope: ApiEnvelope<typeof result> = {
        ok: true,
        data: result,
        meta: {
          contract_version: 'v1',
          source: bootstrap.source,
          cache_tier: 'PUBLIC_DATA_CACHE',
          data_status: bootstrap.dataFreshness?.officialFplReachable ? 'OFFICIAL_CONFIRMED' : 'STALE',
          generated_at: new Date().toISOString(),
          data_cutoff: bootstrap.fetchedAt,
          stale: !bootstrap.dataFreshness?.officialFplReachable,
          model_version: MODEL_VERSIONS.optimizer,
        },
      };
      sharedDataCache.set('PUBLIC_DATA_CACHE', cacheKey, envelope, { ttlMs: 120_000 });
      res.json(envelope);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: {
          code: 'OPTIMIZER_PLAN_FAILED',
          message: err instanceof Error ? err.message : 'Failed to build optimizer plan',
          retryable: true,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  app.post('/api/optimizer/evaluate', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const horizonGws = Math.max(1, Math.min(8, Math.round(Number(body.horizonGws) || 3)));
      const modeRaw = String(body.mode || 'balanced');
      const mode = modeRaw === 'safe' || modeRaw === 'upside' ? modeRaw : 'balanced';
      const bank = Math.max(0, Number(body.bank) || 0);
      const freeTransfers = Math.max(0, Math.min(5, Math.round(Number(body.freeTransfers) || 1)));
      const currentSquadIds = Array.isArray(body.currentSquadIds)
        ? body.currentSquadIds.map((x) => Math.round(Number(x))).filter((x) => Number.isInteger(x) && x > 0)
        : [];
      const boostedPlayerIds = Array.isArray(body.boostedPlayerIds)
        ? body.boostedPlayerIds.map((x) => Math.round(Number(x))).filter((x) => Number.isInteger(x) && x > 0)
        : undefined;
      const riskPenaltiesById =
        body.riskPenaltiesById && typeof body.riskPenaltiesById === 'object'
          ? (body.riskPenaltiesById as Record<number, number>)
          : undefined;

      const { bootstrap } = await getBootstrap(false);
      const result = buildOptimalSquadPlan({
        players: bootstrap.players,
        budget: Number(body.budget) || 100,
        horizonGws,
        mode,
        bank,
        freeTransfers,
        currentSquadIds: currentSquadIds.length === 15 ? currentSquadIds : undefined,
        boostedPlayerIds,
        riskPenaltiesById,
      });
      if (!result.ok) {
        res.status(422).json({
          ok: false,
          error: { code: result.code, message: result.message, retryable: false, timestamp: new Date().toISOString() },
        });
        return;
      }
      res.json({
        ok: true,
        data: result,
        meta: {
          contract_version: 'v1',
          source: bootstrap.source,
          cache_tier: 'PUBLIC_DATA_CACHE',
          data_status: bootstrap.dataFreshness?.officialFplReachable ? 'OFFICIAL_CONFIRMED' : 'STALE',
          generated_at: new Date().toISOString(),
          data_cutoff: bootstrap.fetchedAt,
          stale: !bootstrap.dataFreshness?.officialFplReachable,
          model_version: MODEL_VERSIONS.optimizer,
        },
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: {
          code: 'OPTIMIZER_EVAL_FAILED',
          message: err instanceof Error ? err.message : 'Invalid optimizer payload',
          retryable: false,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  // 2) Engine 2 — Probabilistic Match Engine & Unified Player Predictions
  app.get('/api/matches/probabilities', async (req, res) => {
    try {
      const { bootstrap } = await getBootstrap(false);
      const gwFilter = req.query.gw ? Number(req.query.gw) : bootstrap.nextGw;
      const teamById = new Map(bootstrap.teams.map((t) => [t.id, t]));
      const gwFixtures = bootstrap.fixtures.filter((f) => f.event === gwFilter);
      const matches = gwFixtures.map((f) => {
        const homePlayers = bootstrap.players.filter((p) => p.teamId === f.teamH);
        const awayPlayers = bootstrap.players.filter((p) => p.teamId === f.teamA);
        const hEst = homePlayers.find((p) => p.prediction?.fixtureEstimates?.[0])?.prediction?.fixtureEstimates?.[0];
        const aEst = awayPlayers.find((p) => p.prediction?.fixtureEstimates?.[0])?.prediction?.fixtureEstimates?.[0];
        const lambdaH = Number((hEst?.lambdaTeam ?? 1.4).toFixed(2));
        const lambdaA = Number((aEst?.lambdaTeam ?? 1.15).toFixed(2));
        // Compute normalized 1X2 Poisson probabilities so P(H)+P(D)+P(A) === 1
        let pH = 0;
        let pD = 0;
        let pA = 0;
        const fact = (n: number) => {
          let r = 1;
          for (let i = 2; i <= n; i++) r *= i;
          return r;
        };
        const pois = (l: number, k: number) => (Math.exp(-l) * Math.pow(l, k)) / fact(k);
        for (let h = 0; h <= 7; h++) {
          for (let a = 0; a <= 7; a++) {
            const prob = pois(lambdaH, h) * pois(lambdaA, a);
            if (h > a) pH += prob;
            else if (h === a) pD += prob;
            else pA += prob;
          }
        }
        const sum = pH + pD + pA || 1;
        pH /= sum;
        pD /= sum;
        pA /= sum;
        return {
          fixture_id: f.id,
          gameweek: f.event,
          kickoff_time: f.kickoffTime,
          home_team: teamById.get(f.teamH)?.shortName || f.teamHShort,
          away_team: teamById.get(f.teamA)?.shortName || f.teamAShort,
          expected_home_goals: lambdaH,
          expected_away_goals: lambdaA,
          expected_total_goals: Number((lambdaH + lambdaA).toFixed(2)),
          p_home: Number(pH.toFixed(4)),
          p_draw: Number(pD.toFixed(4)),
          p_away: Number(pA.toFixed(4)),
          home_cs_prob: Number(Math.exp(-lambdaA).toFixed(4)),
          away_cs_prob: Number(Math.exp(-lambdaH).toFixed(4)),
          model_version: MODEL_VERSIONS.matchOracleMarket,
        };
      });
      res.json({
        ok: true,
        data: { gameweek: gwFilter, matches },
        meta: {
          contract_version: 'v1',
          source: bootstrap.source,
          cache_tier: 'PUBLIC_DATA_CACHE',
          data_status: bootstrap.dataFreshness?.officialFplReachable ? 'OFFICIAL_CONFIRMED' : 'STALE',
          generated_at: new Date().toISOString(),
          data_cutoff: bootstrap.fetchedAt,
          stale: !bootstrap.dataFreshness?.officialFplReachable,
          model_version: MODEL_VERSIONS.matchOracleMarket,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: {
          code: 'MATCH_PROBS_FAILED',
          message: err instanceof Error ? err.message : 'Failed to compute match probabilities',
          retryable: true,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  app.get('/api/players/predictions', async (req, res) => {
    try {
      const { bootstrap } = await getBootstrap(false);
      const posFilter = String(req.query.pos || '').toUpperCase();
      const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 60));
      const rows = bootstrap.players
        .filter((p) => (!posFilter || ['GKP', 'DEF', 'MID', 'FWD'].includes(posFilter) ? (!posFilter || p.pos === posFilter) : true))
        .map((p) => ({
          player_id: p.id,
          web_name: p.webName,
          club: p.club,
          pos: p.pos,
          price: p.price,
          gameweek: bootstrap.nextGw,
          model_version: MODEL_VERSIONS.playerPrediction,
          generated_at: bootstrap.fetchedAt,
          data_cutoff: bootstrap.fetchedAt,
          expected_points: Number((p.prediction?.calibratedXp ?? p.epNext ?? 0).toFixed(2)),
          horizon_3_xp: Number((p.prediction?.horizon3Xp ?? 0).toFixed(2)),
          horizon_5_xp: Number((p.prediction?.horizon5Xp ?? 0).toFixed(2)),
          expected_minutes: Number((p.prediction?.minutes?.expectedMinutes ?? 0).toFixed(1)),
          confidence: Number(((p.prediction?.reliabilityScore ?? 60) / 100).toFixed(2)),
          prediction_status: p.prediction ? 'VALID' : 'DEGRADED',
        }))
        .sort((a, b) => b.expected_points - a.expected_points || a.player_id - b.player_id)
        .slice(0, limit);

      res.json({
        ok: true,
        data: { gameweek: bootstrap.nextGw, count: rows.length, predictions: rows },
        meta: {
          contract_version: 'v1',
          source: bootstrap.source,
          cache_tier: 'PUBLIC_DATA_CACHE',
          data_status: bootstrap.dataFreshness?.officialFplReachable ? 'OFFICIAL_CONFIRMED' : 'STALE',
          generated_at: new Date().toISOString(),
          data_cutoff: bootstrap.fetchedAt,
          stale: !bootstrap.dataFreshness?.officialFplReachable,
          model_version: MODEL_VERSIONS.playerPrediction,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: {
          code: 'PLAYER_PREDICTIONS_FAILED',
          message: err instanceof Error ? err.message : 'Failed to load player predictions',
          retryable: true,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  // 3) Engine 3 — Live Event & Points Center
  app.get('/api/live/fixtures', async (_req, res) => {
    try {
      const { bootstrap } = await getBootstrap(false);
      const espnMatches = bootstrap.espnMatches || [];
      const liveMatches = espnMatches.filter((m) => m.normalizedStatus === 'live');
      const status: DataStatus = liveMatches.length > 0 ? 'LIVE_ESTIMATED' : 'OFFICIAL_CONFIRMED';
      res.json({
        ok: true,
        data: {
          gameweek: bootstrap.currentGw,
          liveCount: liveMatches.length,
          fixtures: espnMatches,
          ledgerMetrics: sharedLiveEventLedger.getMetrics(),
        },
        meta: {
          contract_version: 'v1',
          source: liveMatches.length > 0 ? 'espn-live' : bootstrap.source,
          cache_tier: 'LIVE_DATA_CACHE',
          data_status: status,
          generated_at: new Date().toISOString(),
          data_cutoff: bootstrap.fetchedAt,
          stale: false,
          model_version: MODEL_VERSIONS.liveScoring,
        },
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: {
          code: 'LIVE_FIXTURES_FAILED',
          message: err instanceof Error ? err.message : 'Failed to load live fixtures',
          retryable: true,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  app.get('/api/live/entry/:entryId', async (req, res) => {
    const entryId = Number(req.params.entryId);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({
        ok: false,
        error: { code: 'INVALID_ENTRY_ID', message: 'Invalid FPL entry ID', retryable: false, timestamp: new Date().toISOString() },
      });
      return;
    }
    try {
      const { bootstrap } = await getBootstrap(false);
      const gw = bootstrap.currentGw;
      const acctKey = buildAccountCacheKey(entryId, `live:gw:${gw}`);
      const cached = sharedDataCache.get<ApiEnvelope<unknown>>('ACCOUNT_DATA_CACHE', acctKey);
      if (cached.hit && cached.value && req.query.refresh !== '1') {
        res.json(cached.value);
        return;
      }

      const [liveRes, picksRes] = await Promise.all([
        fetchOfficialFplJson<{ elements?: Array<{ id: number; stats?: Record<string, unknown> }> }>(`/event/${gw}/live/`),
        fetchOfficialFplJson<{ active_chip?: string | null; picks?: Array<Record<string, unknown>> }>(`/entry/${entryId}/event/${gw}/picks/`),
      ]);

      if (!liveRes.ok || !picksRes.ok) {
        res.status(503).json({
          ok: false,
          error: {
            code: 'LIVE_ENTRY_UNAVAILABLE',
            message: 'Live official FPL data is currently unreachable from this server IP. Use the embedded Android WebView or Companion Sync for live points.',
            retryable: true,
            timestamp: new Date().toISOString(),
          },
        });
        return;
      }

      const posById = new Map(bootstrap.players.map((p) => [p.id, p.pos]));
      for (const el of liveRes.data.elements || []) {
        const pos = posById.get(el.id);
        const st = el.stats || {};
        if (!pos) continue;
        sharedLiveEventLedger.ingest({
          event_id: `fpl-gw${gw}`,
          player_id: el.id,
          fixture_id: gw,
          gameweek: gw,
          operation: 'updated',
          revision: Math.floor(Date.now() / 1000),
          event_timestamp: new Date().toISOString(),
          received_at: new Date().toISOString(),
          status: 'OFFICIAL_CONFIRMED',
          pos,
          stats: {
            minutes: Number(st.minutes || 0),
            goalsScored: Number(st.goals_scored || 0),
            assists: Number(st.assists || 0),
            cleanSheets: Number(st.clean_sheets || 0),
            goalsConceded: Number(st.goals_conceded || 0),
            bonusProvisional: Number(st.bonus || 0),
            bonusConfirmed: Number(st.minutes || 0) >= 0 ? Number(st.bonus || 0) : null,
            defensiveContribution: Number(st.defensive_contribution || 0),
            saves: Number(st.saves || 0),
            ownGoals: Number(st.own_goals || 0),
            penaltiesSaved: Number(st.penalties_saved || 0),
            penaltiesMissed: Number(st.penalties_missed || 0),
            yellowCards: Number(st.yellow_cards || 0),
            redCards: Number(st.red_cards || 0),
          },
        });
      }

      const rawPicks = Array.isArray(picksRes.data.picks) ? picksRes.data.picks : [];
      const starterIds = rawPicks.filter((p) => Number(p.position) <= 11).map((p) => Number(p.element));
      const benchIds = rawPicks.filter((p) => Number(p.position) > 11).map((p) => Number(p.element));
      const captainId = Number(rawPicks.find((p) => p.is_captain)?.element || starterIds[0] || 0);
      const viceCaptainId = Number(rawPicks.find((p) => p.is_vice_captain)?.element || starterIds[1] || 0);

      const scored = sharedLiveEventLedger.scoreSquad({
        gameweek: gw,
        starterIds,
        benchIds,
        posById,
        captainId,
        viceCaptainId,
        tripleCaptain: picksRes.data.active_chip === '3xc',
        benchBoost: picksRes.data.active_chip === 'bboost',
      });

      const envelope: ApiEnvelope<typeof scored> = {
        ok: true,
        data: scored,
        meta: {
          contract_version: 'v1',
          source: 'official-fpl-live',
          cache_tier: 'ACCOUNT_DATA_CACHE',
          data_status: scored.dataStatus,
          generated_at: new Date().toISOString(),
          data_cutoff: new Date().toISOString(),
          stale: false,
          model_version: MODEL_VERSIONS.liveScoring,
        },
      };
      sharedDataCache.set('ACCOUNT_DATA_CACHE', acctKey, envelope, { ttlMs: 45_000 });
      res.json(envelope);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: {
          code: 'LIVE_ENTRY_FAILED',
          message: err instanceof Error ? err.message : 'Failed to score live entry',
          retryable: true,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  // 4) Engine 4 — Rival Intelligence & League Comparison
  app.get('/api/leagues/:leagueId/rivals', async (req, res) => {
    const leagueId = Number(req.params.leagueId);
    if (!Number.isInteger(leagueId) || leagueId <= 0) {
      res.status(400).json({
        ok: false,
        error: { code: 'INVALID_LEAGUE_ID', message: 'Invalid FPL league ID', retryable: false, timestamp: new Date().toISOString() },
      });
      return;
    }
    try {
      const { bootstrap } = await getBootstrap(false);
      const playerById = new Map(bootstrap.players.map((p) => [p.id, p]));
      const standRes = await fetchOfficialFplJson<{
        standings?: { results?: Array<Record<string, unknown>> };
        league?: { name?: string };
      }>(`/leagues-classic/${leagueId}/standings/`);

      if (!standRes.ok || !Array.isArray(standRes.data.standings?.results)) {
        const empty = analyzeLeagueRivals({
          leagueId,
          managers: [],
          playerById,
          dataStatus: 'UNAVAILABLE',
          unavailableNote: 'خادم FPL الرسمي يقيّد الوصول إلى جداول الدوريات من عنوان السحابة حالياً. افتح المتصفح الحي داخل التطبيق لجلب فرق المنافسين مباشرة دون أي بيانات مصطنعة.',
        });
        res.status(503).json({
          ok: false,
          data: empty,
          error: {
            code: 'LEAGUE_DATA_UNAVAILABLE',
            message: empty.unavailableNote || 'League standings unavailable',
            retryable: true,
            timestamp: new Date().toISOString(),
          },
        });
        return;
      }

      const topEntries = standRes.data.standings.results.slice(0, 12);
      const gw = bootstrap.currentGw;
      const managers: RivalManagerSquadInput[] = [];
      for (const r of topEntries) {
        const eid = Number(r.entry || 0);
        if (!eid) continue;
        const picksRes = await fetchOfficialFplJson<{ active_chip?: string | null; picks?: Array<Record<string, unknown>> }>(
          `/entry/${eid}/event/${gw}/picks/`
        );
        const picks = picksRes.ok && Array.isArray(picksRes.data.picks) ? picksRes.data.picks : [];
        managers.push({
          entryId: eid,
          managerName: String(r.player_name || `Manager #${eid}`),
          teamName: String(r.entry_name || `Team #${eid}`),
          totalPoints: Number(r.total || 0),
          eventPoints: Number(r.event_total || 0),
          rank: Number(r.rank || 0),
          starterIds: picks.filter((p) => Number(p.position) <= 11).map((p) => Number(p.element)),
          benchIds: picks.filter((p) => Number(p.position) > 11).map((p) => Number(p.element)),
          captainId: Number(picks.find((p) => p.is_captain)?.element || 0),
          viceCaptainId: Number(picks.find((p) => p.is_vice_captain)?.element || 0),
          tripleCaptain: picksRes.ok && picksRes.data.active_chip === '3xc',
          benchBoost: picksRes.ok && picksRes.data.active_chip === 'bboost',
        });
      }

      const remainingIds = new Set(
        bootstrap.players
          .filter((p) => {
            const fx = bootstrap.fixtures.find((f) => f.event === gw && (f.teamH === p.teamId || f.teamA === p.teamId));
            return fx ? !fx.finished : false;
          })
          .map((p) => p.id)
      );

      const analysis = analyzeLeagueRivals({
        leagueId,
        managers,
        playerById,
        remainingPlayerIds: remainingIds,
        expectedManagersCount: topEntries.length,
        dataStatus: 'OFFICIAL_CONFIRMED',
      });
      res.json({
        ok: true,
        data: analysis,
        meta: {
          contract_version: 'v1',
          source: 'official-fpl',
          cache_tier: 'LIVE_DATA_CACHE',
          data_status: 'OFFICIAL_CONFIRMED',
          generated_at: new Date().toISOString(),
          data_cutoff: new Date().toISOString(),
          stale: false,
          model_version: MODEL_VERSIONS.rivalIntelligence,
        },
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: {
          code: 'RIVALS_FAILED',
          message: err instanceof Error ? err.message : 'Failed to load league rivals',
          retryable: true,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  app.get('/api/leagues/:leagueId/compare/:entryId', async (req, res) => {
    const leagueId = Number(req.params.leagueId);
    const rivalEntryId = Number(req.params.entryId);
    const userEntryId = Number(req.query.userEntryId || 0);
    if (!Number.isInteger(leagueId) || leagueId <= 0 || !Number.isInteger(rivalEntryId) || rivalEntryId <= 0 || !Number.isInteger(userEntryId) || userEntryId <= 0) {
      res.status(400).json({
        ok: false,
        error: {
          code: 'INVALID_COMPARE_PARAMS',
          message: 'Required positive integer leagueId, entryId, and query userEntryId',
          retryable: false,
          timestamp: new Date().toISOString(),
        },
      });
      return;
    }
    try {
      const { bootstrap } = await getBootstrap(false);
      const gw = bootstrap.currentGw;
      const loadMgr = async (eid: number): Promise<RivalManagerSquadInput | null> => {
        const [eRes, pRes] = await Promise.all([
          fetchOfficialFplJson<Record<string, unknown>>(`/entry/${eid}/`),
          fetchOfficialFplJson<{ active_chip?: string | null; picks?: Array<Record<string, unknown>> }>(`/entry/${eid}/event/${gw}/picks/`),
        ]);
        if (!eRes.ok || !pRes.ok || !Array.isArray(pRes.data.picks)) return null;
        return {
          entryId: eid,
          managerName: `${eRes.data.player_first_name || ''} ${eRes.data.player_last_name || ''}`.trim() || `Manager #${eid}`,
          teamName: String(eRes.data.name || `Team #${eid}`),
          totalPoints: Number(eRes.data.summary_overall_points || 0),
          eventPoints: Number(eRes.data.summary_event_points || 0),
          rank: Number(eRes.data.summary_overall_rank || 0),
          starterIds: pRes.data.picks.filter((p) => Number(p.position) <= 11).map((p) => Number(p.element)),
          benchIds: pRes.data.picks.filter((p) => Number(p.position) > 11).map((p) => Number(p.element)),
          captainId: Number(pRes.data.picks.find((p) => p.is_captain)?.element || 0),
          viceCaptainId: Number(pRes.data.picks.find((p) => p.is_vice_captain)?.element || 0),
          tripleCaptain: pRes.data.active_chip === '3xc',
          benchBoost: pRes.data.active_chip === 'bboost',
        };
      };

      const [userMgr, rivalMgr] = await Promise.all([loadMgr(userEntryId), loadMgr(rivalEntryId)]);
      if (!userMgr || !rivalMgr) {
        res.status(503).json({
          ok: false,
          error: {
            code: 'COMPARE_DATA_UNAVAILABLE',
            message: 'Unable to fetch official squads for comparison from cloud IP.',
            retryable: true,
            timestamp: new Date().toISOString(),
          },
        });
        return;
      }
      const playerById = new Map(bootstrap.players.map((p) => [p.id, p]));
      const remainingIds = new Set(
        bootstrap.players
          .filter((p) => {
            const fx = bootstrap.fixtures.find((f) => f.event === gw && (f.teamH === p.teamId || f.teamA === p.teamId));
            return fx ? !fx.finished : false;
          })
          .map((p) => p.id)
      );
      const comparison = compareUserVsRival({
        leagueId,
        user: userMgr,
        rival: rivalMgr,
        playerById,
        remainingPlayerIds: remainingIds,
      });
      res.json({
        ok: true,
        data: comparison,
        meta: {
          contract_version: 'v1',
          source: 'official-fpl',
          cache_tier: 'ACCOUNT_DATA_CACHE',
          data_status: 'OFFICIAL_CONFIRMED',
          generated_at: new Date().toISOString(),
          data_cutoff: new Date().toISOString(),
          stale: false,
          model_version: MODEL_VERSIONS.rivalIntelligence,
        },
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: {
          code: 'COMPARE_FAILED',
          message: err instanceof Error ? err.message : 'Failed to compare managers',
          retryable: true,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  // 5) Engine 5 — Standardized Breakout Alias (delegates directly to existing breakoutEngine)
  app.get('/api/breakout', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      if (force || !breakoutCache || Date.now() >= breakoutCache.expiresAt) {
        const { bootstrap, dataset } = await getBootstrap(false);
        const report = buildBreakoutReport({
          teams: bootstrap.teams,
          players: bootstrap.players,
          fixtures: bootstrap.fixtures,
          matchesByGw: dataset.matchesByGw,
          pmsByGw: dataset.pmsByGw,
          gwPlayerStatsByGw: dataset.gwPlayerStatsByGw,
          teamByCode: dataset.teamByCode,
          targetGw: bootstrap.nextGw,
          latestCompletedGw: dataset.latestCompletedGw,
        });
        breakoutCache = { expiresAt: Date.now() + 300_000, report };
      }
      res.json({
        ok: true,
        data: breakoutCache.report,
        meta: {
          contract_version: 'v1',
          source: 'fpl-core-insights+prediction-engine',
          cache_tier: 'PUBLIC_DATA_CACHE',
          data_status: 'OFFICIAL_CONFIRMED',
          generated_at: new Date().toISOString(),
          data_cutoff: breakoutCache.report.generatedAt,
          stale: false,
          model_version: MODEL_VERSIONS.breakout,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: {
          code: 'BREAKOUT_FAILED',
          message: err instanceof Error ? err.message : 'Breakout engine failed',
          retryable: true,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  // 6) Engine 6 — Expert Intelligence & Traceable News
  app.get('/api/intelligence/news', async (req, res) => {
    try {
      const { bootstrap } = await getBootstrap(false);
      const validIds = new Set(bootstrap.players.map((p) => p.id));
      const rawNews = buildOfficialFplNewsItems(
        bootstrap.players,
        bootstrap.dataFreshness?.officialFplReachable ? 'Official FPL API' : 'FPL Core Insights (Snapshot)',
        bootstrap.fetchedAt
      );
      const validated = validateAndNormalizeNews(rawNews, validIds);
      const resolved = resolveWinningNewsByPlayer(validated.accepted);
      const playerById = new Map(bootstrap.players.map((p) => [p.id, p]));
      const playerIdFilter = req.query.playerId ? Number(req.query.playerId) : null;

      const items = Array.from(resolved.values())
        .filter((entry) => !playerIdFilter || entry.winning.player_id === playerIdFilter)
        .map((entry) => {
          const p = playerById.get(entry.winning.player_id);
          return {
            ...entry.winning,
            player_name: p?.webName || `#${entry.winning.player_id}`,
            club: p?.club || 'EPL',
            pos: p?.pos || 'MID',
            has_conflict: entry.hasConflict,
            sources_count: entry.allSources.length,
          };
        })
        .slice(0, 80);

      res.json({
        ok: true,
        data: {
          items,
          stats: {
            totalAccepted: validated.accepted.length,
            rejected: validated.rejected.length,
            duplicatesRemoved: validated.duplicatesRemoved,
            expiredRemoved: validated.expiredRemoved,
          },
        },
        meta: {
          contract_version: 'v1',
          source: bootstrap.source,
          cache_tier: 'LIVE_DATA_CACHE',
          data_status: bootstrap.dataFreshness?.officialFplReachable ? 'OFFICIAL_CONFIRMED' : 'STALE',
          generated_at: new Date().toISOString(),
          data_cutoff: bootstrap.fetchedAt,
          stale: !bootstrap.dataFreshness?.officialFplReachable,
          model_version: MODEL_VERSIONS.expertIntelligence,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: {
          code: 'NEWS_INTEL_FAILED',
          message: err instanceof Error ? err.message : 'Failed to load expert intelligence',
          retryable: true,
          timestamp: new Date().toISOString(),
        },
      });
    }
  });

  // Expose 4-tier cache health snapshot
  app.get('/api/cache/health', (_req, res) => {
    res.json({ ok: true, data: sharedDataCache.getHealthSnapshot(), timestamp: new Date().toISOString() });
  });

  const distDir = path.join(__dirname, 'dist');
  const useProd = process.env.NODE_ENV === 'production';

  if (useProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FPL EDGE server running on http://0.0.0.0:${PORT}`);
    // Warm bootstrap & all 5 external data sources proactively after server bind
    getBootstrap(false).catch((err) => {
      console.warn('Initial background warmup failed:', err instanceof Error ? err.message : err);
    });
  });
}

if (process.env.FPL_NO_LISTEN !== '1') {
  createServer().catch((err) => {
    console.error('Server boot failed:', err);
    process.exit(1);
  });
}
