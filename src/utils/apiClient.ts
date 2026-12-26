// FPL EDGE — Resilient Multi-Environment API Client
// Works seamlessly across:
// 1) Hosted Express + Vite server (same-origin /api/*)
// 2) Android APK standalone loopback server (http://localhost:<port> + /__proxy + /standalone-seed/*)
// 3) Custom user-configured backend server URL (Cloud Run, Render, Railway, VPS, or LAN)

import type {
  BootstrapPayload,
  ChipUsage,
  ManagerBundle,
  ManagerHistoryRow,
  ManagerPick,
  PlayerMatchHistory,
  PlayerSummaryResponse,
} from '../types/fpl';

const STORAGE_SERVER_URL_KEY = 'fpl_edge_server_url';

declare global {
  interface Window {
    __FPL_EDGE_CONFIG__?: {
      isAndroidApk?: boolean;
      defaultApiBaseUrl?: string;
    };
  }
}

let cachedBootstrapRef: BootstrapPayload | null = null;

export function isAndroidApkRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__FPL_EDGE_CONFIG__?.isAndroidApk) return true;
  return (
    window.location.hostname === 'localhost' &&
    window.location.port === '31845'
  );
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function getConfiguredServerUrl(): string {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(STORAGE_SERVER_URL_KEY);
      if (saved && saved.trim()) {
        return normalizeServerUrl(saved);
      }
    } catch {
      // Ignore storage access errors
    }
    const injected = window.__FPL_EDGE_CONFIG__?.defaultApiBaseUrl;
    if (injected && injected.trim()) {
      return normalizeServerUrl(injected);
    }
  }
  const envUrl =
    (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
      ?.VITE_API_BASE_URL || '';
  return envUrl.trim() ? normalizeServerUrl(envUrl) : '';
}

export function setConfiguredServerUrl(url: string): string {
  const normalized = url.trim() ? normalizeServerUrl(url) : '';
  if (typeof window !== 'undefined') {
    try {
      if (normalized) {
        window.localStorage.setItem(STORAGE_SERVER_URL_KEY, normalized);
      } else {
        window.localStorage.removeItem(STORAGE_SERVER_URL_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
  return normalized;
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = getConfiguredServerUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function fetchViaNativeOrDirect(targetUrl: string): Promise<Response> {
  if (isAndroidApkRuntime()) {
    return fetch(`/__proxy?url=${encodeURIComponent(targetUrl)}`);
  }
  return fetch(targetUrl);
}

async function fetchSeedJson<T>(fileName: string): Promise<T | null> {
  try {
    const res = await fetch(`/standalone-seed/${fileName}`);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function nVal(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function optNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

async function fetchDirectEntryBundle(entryId: number): Promise<ManagerBundle | null> {
  try {
    const entryRes = await fetchViaNativeOrDirect(
      `https://fantasy.premierleague.com/api/entry/${entryId}/`
    );
    if (!entryRes.ok) return null;
    const d = (await entryRes.json()) as Record<string, unknown>;
    const picksGw = nVal(d.current_event, cachedBootstrapRef?.currentGw || 1);

    const [histRes, picksRes] = await Promise.all([
      fetchViaNativeOrDirect(
        `https://fantasy.premierleague.com/api/entry/${entryId}/history/`
      ),
      fetchViaNativeOrDirect(
        `https://fantasy.premierleague.com/api/entry/${entryId}/event/${picksGw}/picks/`
      ),
    ]);

    const histJson = histRes.ok
      ? ((await histRes.json()) as {
          current?: Array<Record<string, unknown>>;
          chips?: Array<Record<string, unknown>>;
        })
      : {};
    const picksJson = picksRes.ok
      ? ((await picksRes.json()) as {
          active_chip?: string | null;
          picks?: Array<Record<string, unknown>>;
        })
      : {};

    const picks: ManagerPick[] = Array.isArray(picksJson.picks)
      ? picksJson.picks.map((pk) => ({
          element: nVal(pk.element),
          position: nVal(pk.position),
          multiplier: nVal(pk.multiplier, 1),
          isCaptain: Boolean(pk.is_captain),
          isViceCaptain: Boolean(pk.is_vice_captain),
          sellingPrice:
            optNum(pk.selling_price) !== null
              ? round1(nVal(pk.selling_price) / 10)
              : undefined,
          purchasePrice:
            optNum(pk.purchase_price) !== null
              ? round1(nVal(pk.purchase_price) / 10)
              : undefined,
        }))
      : [];

    const history: ManagerHistoryRow[] = Array.isArray(histJson.current)
      ? histJson.current.map((h) => ({
          event: nVal(h.event),
          points: nVal(h.points),
          totalPoints: nVal(h.total_points),
          rank: optNum(h.rank),
          overallRank: optNum(h.overall_rank),
          bank: round1(nVal(h.bank) / 10),
          value: round1(nVal(h.value) / 10),
          eventTransfers: nVal(h.event_transfers),
          eventTransfersCost: nVal(h.event_transfers_cost),
          pointsOnBench: nVal(h.points_on_bench),
        }))
      : [];

    const chips: ChipUsage[] = Array.isArray(histJson.chips)
      ? histJson.chips.map((c) => ({
          name: String(c.name || ''),
          event: nVal(c.event),
          time: String(c.time || ''),
        }))
      : [];

    return {
      profile: {
        id: entryId,
        name: String(d.name || `Team #${entryId}`),
        playerName:
          `${d.player_first_name || ''} ${d.player_last_name || ''}`.trim() ||
          `Manager #${entryId}`,
        overallPoints: nVal(d.summary_overall_points),
        overallRank: optNum(d.summary_overall_rank),
        eventPoints: nVal(d.summary_event_points),
        eventRank: optNum(d.summary_event_rank),
        lastDeadlineValue: round1(nVal(d.last_deadline_value, 1000) / 10),
        lastDeadlineBank: round1(nVal(d.last_deadline_bank, 0) / 10),
        totalTransfers: nVal(d.last_deadline_total_transfers),
        currentGw: picksGw,
      },
      history,
      chips,
      picks,
      activeChip: picksJson.active_chip ?? null,
      freeTransfersEstimate: 1,
      picksGw,
    };
  } catch {
    return null;
  }
}

async function fetchDirectPlayerSummary(
  playerId: number
): Promise<PlayerSummaryResponse | null> {
  const cachedPlayer = cachedBootstrapRef?.players.find((p) => p.id === playerId);
  const teamShortById = new Map(
    (cachedBootstrapRef?.teams || []).map((t) => [t.id, t.shortName])
  );

  try {
    const res = await fetchViaNativeOrDirect(
      `https://fantasy.premierleague.com/api/element-summary/${playerId}/`
    );
    if (res.ok) {
      const json = (await res.json()) as {
        history?: Array<Record<string, unknown>>;
        history_past?: Array<Record<string, unknown>>;
      };
      const history: PlayerMatchHistory[] = Array.isArray(json.history)
        ? json.history.map((h) => ({
            round: nVal(h.round),
            opponentTeamId: nVal(h.opponent_team),
            opponentShort: teamShortById.get(nVal(h.opponent_team)) || 'EPL',
            wasHome: Boolean(h.was_home),
            totalPoints: nVal(h.total_points),
            minutes: nVal(h.minutes),
            goalsScored: nVal(h.goals_scored),
            assists: nVal(h.assists),
            cleanSheets: nVal(h.clean_sheets),
            goalsConceded: nVal(h.goals_conceded),
            bonus: nVal(h.bonus),
            bps: nVal(h.bps),
            xg: round2(nVal(h.expected_goals)),
            xa: round2(nVal(h.expected_assists)),
            xgi: round2(nVal(h.expected_goal_involvements)),
            influence: round1(nVal(h.influence)),
            creativity: round1(nVal(h.creativity)),
            threat: round1(nVal(h.threat)),
            ictIndex: round1(nVal(h.ict_index)),
            value: round1(nVal(h.value, (cachedPlayer?.price || 5) * 10) / 10),
            kickoffTime: h.kickoff_time ? String(h.kickoff_time) : null,
            saves: nVal(h.saves),
            penaltiesMissed: nVal(h.penalties_missed),
            penaltiesSaved: nVal(h.penalties_saved),
            ownGoals: nVal(h.own_goals),
            yellowCards: nVal(h.yellow_cards),
            redCards: nVal(h.red_cards),
            pointsSource: 'official-fpl',
          }))
        : [];

      const historyPast = Array.isArray(json.history_past)
        ? json.history_past.map((hp) => ({
            seasonName: String(hp.season_name || ''),
            totalPoints: nVal(hp.total_points),
            minutes: nVal(hp.minutes),
            goalsScored: nVal(hp.goals_scored),
            assists: nVal(hp.assists),
            cleanSheets: nVal(hp.clean_sheets),
            xg: round2(nVal(hp.expected_goals)),
            xa: round2(nVal(hp.expected_assists)),
            startCost: round1(nVal(hp.start_cost) / 10),
            endCost: round1(nVal(hp.end_cost) / 10),
          }))
        : [];

      return {
        playerId,
        source: 'official-fpl',
        fetchedAt: new Date().toISOString(),
        history,
        fixtures: cachedPlayer?.upcomingFixtures || [],
        upcomingForecasts: cachedPlayer?.prediction?.upcomingForecasts,
        shots: [],
        granular: null,
        historyPast,
      };
    }
  } catch {
    // Fall through to cached summary below
  }

  if (cachedPlayer) {
    return {
      playerId,
      source: cachedBootstrapRef?.source || 'fpl-core-insights',
      fetchedAt: new Date().toISOString(),
      history: [],
      fixtures: cachedPlayer.upcomingFixtures || [],
      upcomingForecasts: cachedPlayer.prediction?.upcomingForecasts,
      shots: [],
      granular: null,
      historyPast: [],
    };
  }
  return null;
}

async function hydrateBootstrapWithLiveOverlay(
  seed: BootstrapPayload
): Promise<BootstrapPayload> {
  try {
    const [fplRes, espnRes] = await Promise.all([
      fetchViaNativeOrDirect(
        'https://fantasy.premierleague.com/api/bootstrap-static/'
      ).catch(() => null),
      fetchViaNativeOrDirect(
        'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard'
      ).catch(() => null),
    ]);

    let updated = { ...seed };

    if (fplRes && fplRes.ok) {
      const fplJson = (await fplRes.json()) as {
        elements?: Array<Record<string, unknown>>;
        total_players?: number;
      };
      if (Array.isArray(fplJson.elements) && fplJson.elements.length > 0) {
        const byId = new Map(
          fplJson.elements.map((e) => [nVal(e.id), e])
        );
        updated = {
          ...updated,
          source: 'official-fpl',
          fetchedAt: new Date().toISOString(),
          totalManagers: fplJson.total_players ?? updated.totalManagers,
          players: updated.players.map((p) => {
            const live = byId.get(p.id);
            if (!live) return p;
            const nextStatus = String(live.status || p.status);
            const nextChance = optNum(live.chance_of_playing_next_round) ?? p.chanceOfPlaying;
            const prevAvail =
              p.status === 'i' || p.status === 's' || p.status === 'u' || p.status === 'n'
                ? 0
                : p.chanceOfPlaying !== null
                ? Math.max(0, Math.min(1, p.chanceOfPlaying / 100))
                : 1;
            const nextAvail =
              nextStatus === 'i' || nextStatus === 's' || nextStatus === 'u' || nextStatus === 'n'
                ? 0
                : nextChance !== null
                ? Math.max(0, Math.min(1, nextChance / 100))
                : 1;
            let nextPrediction = p.prediction;
            if (p.prediction && Math.abs(nextAvail - prevAvail) > 0.01) {
              const factor = prevAvail > 0.05 ? Math.min(1.35, nextAvail / prevAvail) : nextAvail;
              const scale = (v: number) => Math.round(v * factor * 100) / 100;
              nextPrediction = {
                ...p.prediction,
                rawModelXp: scale(p.prediction.rawModelXp),
                calibratedXp: scale(p.prediction.calibratedXp),
                horizon3Xp:
                  nextAvail === 0
                    ? Math.round(p.prediction.horizon3Xp * 0.55 * 100) / 100
                    : scale(p.prediction.horizon3Xp),
                horizon5Xp:
                  nextAvail === 0
                    ? Math.round(p.prediction.horizon5Xp * 0.72 * 100) / 100
                    : scale(p.prediction.horizon5Xp),
                captainScore: scale(p.prediction.captainScore),
                safeScore: scale(p.prediction.safeScore),
                balancedScore: scale(p.prediction.balancedScore),
                upsideScore: scale(p.prediction.upsideScore),
                minutes: {
                  ...p.prediction.minutes,
                  expectedMinutes: Math.round(p.prediction.minutes.expectedMinutes * factor * 10) / 10,
                  pStart: Math.round(Math.min(1, p.prediction.minutes.pStart * factor) * 1000) / 1000,
                  p60Plus: Math.round(Math.min(1, p.prediction.minutes.p60Plus * factor) * 1000) / 1000,
                  pNoPlay:
                    nextAvail === 0
                      ? 1
                      : Math.round(Math.max(0, Math.min(1, 1 - (1 - p.prediction.minutes.pNoPlay) * factor)) * 1000) / 1000,
                },
                monteCarlo: {
                  ...p.prediction.monteCarlo,
                  mean: scale(p.prediction.monteCarlo.mean),
                  p0:
                    nextAvail === 0
                      ? 1
                      : Math.round(Math.max(0, Math.min(1, 1 - (1 - p.prediction.monteCarlo.p0) * factor)) * 1000) / 1000,
                  p2Plus: Math.round(Math.min(1, p.prediction.monteCarlo.p2Plus * factor) * 1000) / 1000,
                  p5Plus: Math.round(Math.min(1, p.prediction.monteCarlo.p5Plus * factor) * 1000) / 1000,
                  p10Plus: Math.round(Math.min(1, p.prediction.monteCarlo.p10Plus * factor) * 1000) / 1000,
                  p15Plus: Math.round(Math.min(1, p.prediction.monteCarlo.p15Plus * factor) * 1000) / 1000,
                },
              };
            }
            return {
              ...p,
              price: round1(nVal(live.now_cost, p.price * 10) / 10),
              selectedByPercent: round1(nVal(live.selected_by_percent, p.selectedByPercent)),
              form: round1(nVal(live.form, p.form)),
              epNext: round1(nVal(live.ep_next, p.epNext)),
              epThis: round1(nVal(live.ep_this, p.epThis)),
              chanceOfPlaying: nextChance,
              status: nextStatus,
              news: String(live.news || p.news),
              transfersInEvent: nVal(live.transfers_in_event, p.transfersInEvent),
              transfersOutEvent: nVal(live.transfers_out_event, p.transfersOutEvent),
              prediction: nextPrediction,
            };
          }),
          dataFreshness: updated.dataFreshness
            ? {
                ...updated.dataFreshness,
                lastSyncedAt: new Date().toISOString(),
                officialFplReachable: true,
              }
            : undefined,
        };
      }
    }

    if (espnRes && espnRes.ok) {
      const espnJson = (await espnRes.json()) as {
        events?: Array<{
          id?: string;
          date?: string;
          status?: { type?: { shortDetail?: string; state?: string; completed?: boolean } };
          competitions?: Array<{
            competitors?: Array<{
              homeAway?: string;
              score?: string;
              team?: { displayName?: string; abbreviation?: string; id?: string };
            }>;
          }>;
        }>;
      };
      if (Array.isArray(espnJson.events) && espnJson.events.length > 0) {
        const mapped = espnJson.events.slice(0, 12).map((ev) => {
          const comps = ev.competitions?.[0]?.competitors || [];
          const home = comps.find((c) => c.homeAway === 'home') || comps[0];
          const away = comps.find((c) => c.homeAway === 'away') || comps[1];
          const state = ev.status?.type?.state || 'pre';
          const normalizedStatus =
            state === 'in' ? 'live' : ev.status?.type?.completed ? 'finished' : 'scheduled';
          return {
            id: String(ev.id || ''),
            espnEventId: String(ev.id || ''),
            date: String(ev.date || ''),
            status: String(ev.status?.type?.shortDetail || state),
            normalizedStatus: normalizedStatus as 'scheduled' | 'live' | 'finished',
            competitionSlug: 'eng.1',
            seasonYear: 2026,
            espnHomeTeamId: String(home?.team?.id || ''),
            espnAwayTeamId: String(away?.team?.id || ''),
            fplHomeTeamId: null,
            fplAwayTeamId: null,
            home: String(home?.team?.displayName || 'Home'),
            away: String(away?.team?.displayName || 'Away'),
            homeAbbr: String(home?.team?.abbreviation || 'HOM'),
            awayAbbr: String(away?.team?.abbreviation || 'AWY'),
            homeScore: String(home?.score ?? ''),
            awayScore: String(away?.score ?? ''),
            homeScoreNum: optNum(home?.score),
            awayScoreNum: optNum(away?.score),
            homeForm: null,
            awayForm: null,
            fplFixtureId: null,
            fusionConfidence: 1,
            hasDiscrepancy: false,
          };
        });
        updated.espnMatches = mapped;
      }
    }

    return updated;
  } catch {
    return seed;
  }
}

async function handleStandaloneFallback(
  path: string,
  _init?: RequestInit
): Promise<Response | null> {
  const clean = path.split('?')[0];

  if (clean === '/api/health') {
    return makeJsonResponse({
      ok: true,
      service: 'FPL EDGE (Standalone Mobile)',
      providersConnected: 5,
      cachedBootstrap: Boolean(cachedBootstrapRef),
      timestamp: new Date().toISOString(),
    });
  }

  if (clean === '/api/fpl/bootstrap') {
    const seed = await fetchSeedJson<BootstrapPayload>('bootstrap.json');
    if (!seed) return null;
    const live = await hydrateBootstrapWithLiveOverlay(seed);
    cachedBootstrapRef = live;
    return makeJsonResponse(live);
  }

  if (clean === '/api/fpl/sources/status' || clean === '/api/fpl/sources/sync') {
    const seed = await fetchSeedJson<Record<string, unknown>>('sources-status.json');
    if (seed) {
      return makeJsonResponse({
        ok: true,
        ...seed,
        lastSyncedAt: new Date().toISOString(),
      });
    }
  }

  if (clean === '/api/fpl/backtest') {
    const seed = await fetchSeedJson<unknown>('backtest.json');
    if (seed) return makeJsonResponse(seed);
  }

  if (clean === '/api/fpl/breakout') {
    const seed = await fetchSeedJson<unknown>('breakout.json');
    if (seed) return makeJsonResponse(seed);
  }

  if (clean === '/api/data-health') {
    const seed = await fetchSeedJson<unknown>('data-health.json');
    if (seed) return makeJsonResponse(seed);
  }

  if (clean === '/api/fpl/epl-table') {
    if (isAndroidApkRuntime()) {
      try {
        const res = await fetchViaNativeOrDirect(
          'https://www.thesportsdb.com/api/v1/json/123/lookuptable.php?l=4328&s=2025-2026'
        );
        if (res.ok) {
          const tsdb = (await res.json()) as { table?: Array<Record<string, unknown>> };
          if (Array.isArray(tsdb.table) && tsdb.table.length >= 10) {
            return makeJsonResponse(
              tsdb.table.map((r) => ({
                rank: nVal(r.intRank),
                team: String(r.strTeam || ''),
                short: String(r.strTeam || '').slice(0, 3).toUpperCase(),
                played: nVal(r.intPlayed),
                wins: nVal(r.intWin),
                draws: nVal(r.intDraw),
                losses: nVal(r.intLoss),
                gd: nVal(r.intGoalDifference),
                points: nVal(r.intPoints),
              }))
            );
          }
        }
      } catch {
        // Fallback to seed table
      }
    }
    const seed = await fetchSeedJson<unknown>('epl-table.json');
    if (seed) return makeJsonResponse(seed);
  }

  const playerMatch = clean.match(/^\/api\/fpl\/player\/(\d+)$/);
  if (playerMatch) {
    const summary = await fetchDirectPlayerSummary(Number(playerMatch[1]));
    if (summary) return makeJsonResponse(summary);
  }

  const entryMatch = clean.match(/^\/api\/fpl\/entry\/(\d+)$/);
  if (entryMatch) {
    const bundle = await fetchDirectEntryBundle(Number(entryMatch[1]));
    if (bundle) return makeJsonResponse(bundle);
  }

  if (clean === '/api/fpl/human-vs-model/evaluate') {
    return makeJsonResponse({ comparisons: [] });
  }

  return null;
}

export async function apiFetch(
  path: string,
  init?: RequestInit
): Promise<Response> {
  const resolved = resolveApiUrl(path);
  const hasRemoteBase = Boolean(getConfiguredServerUrl());
  const timeoutMs = hasRemoteBase ? 9000 : isAndroidApkRuntime() ? 4000 : 30000;

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    const mergedSignal = init?.signal || controller.signal;
    const res = await fetch(resolved, {
      ...init,
      signal: mergedSignal,
    });
    window.clearTimeout(timer);

    // If Cloud server got IP-blocked by FPL on /entry/:id, try direct phone IP inside APK
    const cleanPath = path.split('?')[0];
    const entryMatch = cleanPath.match(/^\/api\/fpl\/entry\/(\d+)$/);
    if (!res.ok && entryMatch && isAndroidApkRuntime()) {
      const directBundle = await fetchDirectEntryBundle(Number(entryMatch[1]));
      if (directBundle) {
        return makeJsonResponse(directBundle);
      }
    }

    if (res.ok) {
      if (cleanPath === '/api/fpl/bootstrap') {
        const cloned = res.clone();
        cloned
          .json()
          .then((payload: BootstrapPayload) => {
            cachedBootstrapRef = payload;
          })
          .catch(() => {});
      }
      return res;
    }

    // If backend returned 404/5xx (e.g. standalone APK loopback or unpublished preview URL), fall back
    const fallback = await handleStandaloneFallback(path, init);
    if (fallback) return fallback;
    return res;
  } catch (err) {
    const fallback = await handleStandaloneFallback(path, init);
    if (fallback) return fallback;
    throw err;
  }
}
