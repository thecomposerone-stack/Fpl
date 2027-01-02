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
  ShotEvent,
} from '../types/fpl';

const STORAGE_SERVER_URL_KEY = 'fpl_edge_server_url';
const STORAGE_SNAPSHOTS_KEY = 'fpl_edge_apk_snapshots_v1';
const CORE_INSIGHTS_RAW_BASE =
  'https://raw.githubusercontent.com/olbauday/FPL-Core-Insights/main/data/2026-2027';
const standaloneShotsByGwCache = new Map<number, Map<number, ShotEvent[]>>();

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

async function fetchViaNativeOrDirect(targetUrl: string, init?: RequestInit): Promise<Response> {
  if (isAndroidApkRuntime()) {
    return fetch(`/__proxy?url=${encodeURIComponent(targetUrl)}`, init);
  }
  return fetch(targetUrl, init);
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
      `https://fantasy.premierleague.com/api/entry/${entryId}/`,
      { cache: 'no-store' }
    );
    if (!entryRes.ok) return null;
    const d = (await entryRes.json()) as Record<string, unknown>;
    const picksGw = nVal(d.current_event, cachedBootstrapRef?.currentGw || 1);

    const [histRes, picksRes] = await Promise.all([
      fetchViaNativeOrDirect(
        `https://fantasy.premierleague.com/api/entry/${entryId}/history/`,
        { cache: 'no-store' }
      ),
      fetchViaNativeOrDirect(
        `https://fantasy.premierleague.com/api/entry/${entryId}/event/${picksGw}/picks/`,
        { cache: 'no-store' }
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

function parseSimpleCsv(text: string): Array<Record<string, string>> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };
  const headers = parseLine(lines[0]).map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseLine(lines[i]);
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      rec[headers[c]] = (cols[c] ?? '').trim();
    }
    rows.push(rec);
  }
  return rows;
}

async function fetchCoreShotsForGw(gw: number): Promise<Map<number, ShotEvent[]>> {
  const cached = standaloneShotsByGwCache.get(gw);
  if (cached) return cached;
  try {
    const url = `${CORE_INSIGHTS_RAW_BASE}/By%20Gameweek/GW${gw}/shots.csv`;
    const res = await fetchViaNativeOrDirect(url);
    if (!res.ok) return new Map();
    const txt = await res.text();
    if (!txt || txt.length < 20) return new Map();
    const byPlayer = new Map<number, ShotEvent[]>();
    const rows = parseSimpleCsv(txt);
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
      standaloneShotsByGwCache.set(gw, byPlayer);
    }
    return byPlayer;
  } catch {
    return new Map();
  }
}

async function fetchCoreShotsForPlayer(playerId: number): Promise<ShotEvent[]> {
  const maxGw = Math.max(1, Math.min(38, (cachedBootstrapRef?.currentGw || 17) - 1));
  const startGw = Math.max(1, maxGw - 7);
  const gws: number[] = [];
  for (let gw = startGw; gw <= maxGw; gw++) {
    gws.push(gw);
  }
  const maps = await Promise.all(gws.map((gw) => fetchCoreShotsForGw(gw)));
  const out: ShotEvent[] = [];
  for (const m of maps) {
    const list = m.get(playerId);
    if (list) out.push(...list);
  }
  return out;
}

interface StandaloneSquadSnapshot {
  entryId: number;
  gw: number;
  source: 'locked_pre_deadline' | 'walk_forward_reconstructed';
  savedAt: string;
  formation: string;
  predictedTotalXp: number;
  actualTotalPoints: number | null;
  diffPoints: number | null;
  captainId: number;
  captainName: string;
  captainPredictedXp: number;
  captainActualPoints: number | null;
  players: Array<{
    id: number;
    webName: string;
    club: string;
    pos: 'GKP' | 'DEF' | 'MID' | 'FWD';
    isStarter: boolean;
    isCaptain: boolean;
    isViceCaptain: boolean;
    multiplier: number;
    predictedXp: number;
    actualPoints: number | null;
  }>;
}

function readLocalSnapshots(): Record<string, StandaloneSquadSnapshot[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_SNAPSHOTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalSnapshots(store: Record<string, StandaloneSquadSnapshot[]>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_SNAPSHOTS_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

async function reconcileSnapshots(entryId: number): Promise<void> {
  const store = readLocalSnapshots();
  const records = store[String(entryId)] || [];
  let changed = false;
  for (const r of records) {
    const finished = cachedBootstrapRef?.events.some((e) => e.id === r.gw && e.finished);
    if (!finished || r.actualTotalPoints !== null) continue;
    try {
      const base = 'https://fantasy.premierleague.com/api';
      const [liveRes, picksRes] = await Promise.all([
        fetchViaNativeOrDirect(`${base}/event/${r.gw}/live/`),
        fetchViaNativeOrDirect(`${base}/entry/${entryId}/event/${r.gw}/picks/`),
      ]);
      if (!liveRes.ok || !picksRes.ok) continue;
      const live = (await liveRes.json()) as { elements?: Array<{ id: number; stats?: { total_points?: number } }> };
      const picks = (await picksRes.json()) as { entry_history?: { points?: number } };
      const points = new Map((live.elements || []).map((e) => [e.id, nVal(e.stats?.total_points)]));
      for (const pl of r.players) pl.actualPoints = points.get(pl.id) ?? null;
      r.actualTotalPoints = optNum(picks.entry_history?.points);
      if (r.actualTotalPoints !== null) r.diffPoints = round2(r.actualTotalPoints - r.predictedTotalXp);
      const cap = r.players.find((pl) => pl.isCaptain);
      r.captainActualPoints = cap && cap.actualPoints !== null ? cap.actualPoints * 2 : null;
      changed = true;
    } catch {
      // try again next time the page is opened
    }
  }
  if (changed) writeLocalSnapshots(store);
}

function buildStandaloneModelHistory(entryId: number) {
  const store = readLocalSnapshots();
  const records = [...(store[String(entryId)] || [])].sort((a, b) => b.gw - a.gw);
  const evaluated = records.filter((r) => r.actualTotalPoints !== null);
  const n = evaluated.length;
  const avgPred = n > 0 ? evaluated.reduce((s, r) => s + r.predictedTotalXp, 0) / n : 0;
  const avgAct = n > 0 ? evaluated.reduce((s, r) => s + (r.actualTotalPoints || 0), 0) / n : 0;
  const mae =
    n > 0
      ? evaluated.reduce((s, r) => s + Math.abs((r.actualTotalPoints || 0) - r.predictedTotalXp), 0) /
        n
      : 0;
  const capEval = evaluated.filter((r) => r.captainActualPoints !== null);
  const cn = capEval.length;
  const capPred = cn > 0 ? capEval.reduce((s, r) => s + r.captainPredictedXp, 0) / cn : 0;
  const capAct = cn > 0 ? capEval.reduce((s, r) => s + (r.captainActualPoints || 0), 0) / cn : 0;

  return {
    entryId,
    summary: {
      evaluatedGws: n,
      avgPredictedXp: round2(avgPred),
      avgActualPoints: round2(avgAct),
      mae: round2(mae),
      captainAvgPredicted: round2(capPred),
      captainAvgActual: round2(capAct),
      lockedSnapshotsCount: records.filter((r) => r.source === 'locked_pre_deadline').length,
    },
    gameweeks: records,
  };
}

function saveStandaloneSnapshot(
  entryId: number,
  body: Record<string, unknown>
): StandaloneSquadSnapshot {
  const gw = nVal(body.gw, cachedBootstrapRef?.nextGw || 18);
  const formation = String(body.formation || '3-4-3');
  const starterIds = Array.isArray(body.starterIds) ? body.starterIds.map((x) => nVal(x)) : [];
  const benchIds = Array.isArray(body.benchIds) ? body.benchIds.map((x) => nVal(x)) : [];
  const captainId = nVal(body.captainId, starterIds[0] || 0);
  const viceCaptainId = nVal(body.viceCaptainId, starterIds[1] || 0);

  const byId = new Map((cachedBootstrapRef?.players || []).map((p) => [p.id, p]));
  const allIds = [...starterIds.slice(0, 11), ...benchIds.slice(0, 4)];
  const players = allIds.map((id, idx) => {
    const p = byId.get(id);
    const isStarter = idx < 11;
    const isCaptain = id === captainId;
    const isViceCaptain = id === viceCaptainId;
    const multiplier = isStarter ? (isCaptain ? 2 : 1) : 0;
    const predictedXp = round2(nVal(p?.prediction?.calibratedXp ?? p?.epNext, 0));
    return {
      id,
      webName: p?.webName || `#${id}`,
      club: p?.club || 'EPL',
      pos: (p?.pos || 'MID') as 'GKP' | 'DEF' | 'MID' | 'FWD',
      isStarter,
      isCaptain,
      isViceCaptain,
      multiplier,
      predictedXp,
      actualPoints: null,
    };
  });

  const predictedTotalXp = round2(
    players.reduce((sum, p) => sum + p.predictedXp * p.multiplier, 0)
  );
  const capPlayer = players.find((p) => p.isCaptain);
  const record: StandaloneSquadSnapshot = {
    entryId,
    gw,
    source: 'locked_pre_deadline',
    savedAt: new Date().toISOString(),
    formation,
    predictedTotalXp,
    actualTotalPoints: null,
    diffPoints: null,
    captainId,
    captainName: capPlayer?.webName || '—',
    captainPredictedXp: capPlayer ? round2(capPlayer.predictedXp * 2) : 0,
    captainActualPoints: null,
    players,
  };

  const store = readLocalSnapshots();
  const key = String(entryId);
  const existing = Array.isArray(store[key]) ? store[key] : [];
  const idx = existing.findIndex((r) => r.gw === gw);
  if (idx >= 0) {
    existing[idx] = record;
  } else {
    existing.push(record);
  }
  store[key] = existing;
  writeLocalSnapshots(store);
  return record;
}

async function fetchDirectPlayerSummary(
  playerId: number
): Promise<PlayerSummaryResponse | null> {
  const cachedPlayer = cachedBootstrapRef?.players.find((p) => p.id === playerId);
  const teamShortById = new Map(
    (cachedBootstrapRef?.teams || []).map((t) => [t.id, t.shortName])
  );

  const shotsPromise = fetchCoreShotsForPlayer(playerId);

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

      const shots = await shotsPromise;

      return {
        playerId,
        source: 'official-fpl',
        fetchedAt: new Date().toISOString(),
        history,
        fixtures: cachedPlayer?.upcomingFixtures || [],
        upcomingForecasts: cachedPlayer?.prediction?.upcomingForecasts,
        shots,
        granular: null,
        historyPast,
      };
    }
  } catch {
    // Fall through to cached summary below
  }

  const shots = await shotsPromise;
  if (cachedPlayer) {
    return {
      playerId,
      source: cachedBootstrapRef?.source || 'fpl-core-insights',
      fetchedAt: new Date().toISOString(),
      history: [],
      fixtures: cachedPlayer.upcomingFixtures || [],
      upcomingForecasts: cachedPlayer.prediction?.upcomingForecasts,
      shots,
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

  // Injuries and live scores come straight from the bootstrap data, so they work without a server
  if (clean === '/api/intelligence/news' || clean === '/api/live/fixtures') {
    if (!cachedBootstrapRef) {
      const seed = await fetchSeedJson<BootstrapPayload>('bootstrap.json');
      if (!seed) return null;
      cachedBootstrapRef = await hydrateBootstrapWithLiveOverlay(seed);
    }
    const boot = cachedBootstrapRef;
    const meta = {
      source: 'FPL',
      data_status: 'STALE',
      generated_at: boot.fetchedAt,
      data_cutoff: boot.fetchedAt,
      stale: true,
    };
    if (clean === '/api/live/fixtures') {
      const fixtures = boot.espnMatches || [];
      return makeJsonResponse({
        ok: true,
        data: {
          gameweek: boot.currentGw,
          liveCount: fixtures.filter((m) => m.normalizedStatus === 'live').length,
          fixtures,
          ledgerMetrics: { activeEvents: 0, duplicatesIgnored: 0, correctionsApplied: 0 },
        },
        meta,
      });
    }
    const items = boot.players
      .filter((p) => p.news?.trim())
      .sort((a, b) => b.selectedByPercent - a.selectedByPercent)
      .slice(0, 80)
      .map((p) => ({
        news_id: `fpl-${p.id}`,
        player_id: p.id,
        player_name: p.webName,
        club: p.club,
        pos: p.pos,
        source_name: 'FPL',
        published_at: boot.fetchedAt,
        information_type: 'AVAILABILITY',
        confidence: 1,
        verification_status: 'OFFICIAL',
        summary: p.news,
        availability_pct: p.chanceOfPlaying,
        has_conflict: false,
      }));
    return makeJsonResponse({ ok: true, data: { items }, meta });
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
          'https://www.thesportsdb.com/api/v1/json/123/lookuptable.php?l=4328&s=2026-2027'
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

  const entryModelHistMatch = clean.match(/^\/api\/fpl\/entry\/(\d+)\/model-history$/);
  if (entryModelHistMatch) {
    await reconcileSnapshots(Number(entryModelHistMatch[1]));
    return makeJsonResponse(buildStandaloneModelHistory(Number(entryModelHistMatch[1])));
  }

  const entrySnapshotMatch = clean.match(/^\/api\/fpl\/entry\/(\d+)\/snapshot$/);
  if (entrySnapshotMatch && (_init?.method || 'GET').toUpperCase() === 'POST') {
    let parsedBody: Record<string, unknown> = {};
    if (typeof _init?.body === 'string') {
      try {
        parsedBody = JSON.parse(_init.body) as Record<string, unknown>;
      } catch {
        parsedBody = {};
      }
    }
    const record = saveStandaloneSnapshot(Number(entrySnapshotMatch[1]), parsedBody);
    return makeJsonResponse({ ok: true, record });
  }

  const entryMatch = clean.match(/^\/api\/fpl\/entry\/(\d+)$/);
  if (entryMatch) {
    const bundle = await fetchDirectEntryBundle(Number(entryMatch[1]));
    if (bundle) return makeJsonResponse(bundle);
  }

  if (clean === '/api/oracle/overview') {
    const seed = await fetchSeedJson<unknown>('oracle-overview.json');
    if (seed) return makeJsonResponse(seed);
  }

  if (clean === '/api/oracle/analytics') {
    const seed = await fetchSeedJson<unknown>('oracle-analytics.json');
    if (seed) return makeJsonResponse(seed);
  }

  if (clean === '/api/oracle/history') {
    const seed = await fetchSeedJson<{
      totalMatched?: number;
      items?: Array<{
        prediction?: {
          season?: string;
          gw?: number;
          modelVersion?: string;
          homeTeamName?: string;
          awayTeamName?: string;
        };
        evaluation?: { status?: string };
      }>;
      availableSeasons?: string[];
      availableGws?: number[];
      availableModels?: string[];
    }>('oracle-history.json');
    if (seed && Array.isArray(seed.items)) {
      const qs = new URLSearchParams(path.includes('?') ? path.split('?')[1] : '');
      const season = qs.get('season') || '';
      const gw = qs.get('gw') ? Number(qs.get('gw')) : null;
      const modelVersion = qs.get('modelVersion') || '';
      const status = qs.get('status') || '';
      const search = (qs.get('search') || '').trim().toLowerCase();
      const limit = Math.max(1, Math.min(400, Number(qs.get('limit')) || 120));

      const filtered = seed.items.filter((it) => {
        const p = it.prediction;
        const e = it.evaluation;
        if (season && p?.season !== season) return false;
        if (gw && p?.gw !== gw) return false;
        if (modelVersion && p?.modelVersion !== modelVersion) return false;
        if (status && status !== 'ALL' && e?.status !== status) return false;
        if (search) {
          const hay = `${p?.homeTeamName || ''} ${p?.awayTeamName || ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

      return makeJsonResponse({
        totalMatched: filtered.length,
        items: filtered.slice(0, limit),
        availableSeasons: seed.availableSeasons || [],
        availableGws: seed.availableGws || [],
        availableModels: seed.availableModels || [],
      });
    }
  }

  if (clean === '/api/oracle/sync') {
    return makeJsonResponse({ ok: true, standalone: true });
  }

  if (clean === '/api/oracle/rollback') {
    return makeJsonResponse(
      { ok: false, error: 'يتطلب خادماً متصلاً لتغيير النسخة الفعّالة.' },
      400
    );
  }

  if (clean === '/api/season-decision/report') {
    const seed = await fetchSeedJson<unknown>('season-decision.json');
    if (seed) return makeJsonResponse(seed);
  }

  if (clean === '/api/fpl/human-vs-model/evaluate') {
    return makeJsonResponse({ comparisons: [] });
  }

  return null;
}

const STORAGE_ROUTE_CACHE_PREFIX = 'fpl_edge_cache_v1_';
const STORAGE_DIAG_KEY = 'fpl_edge_diag_v1';
const CACHEABLE_PATHS = new Set([
  '/api/fpl/bootstrap',
  '/api/fpl/breakout',
  '/api/oracle/overview',
  '/api/season-decision/report',
  '/api/fpl/backtest',
]);

interface DiagState {
  lastSyncedAt: string | null;
  lastError: string | null;
  cacheHits: number;
}

function readDiagState(): DiagState {
  try {
    const raw = window.localStorage.getItem(STORAGE_DIAG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DiagState>;
      return {
        lastSyncedAt: parsed.lastSyncedAt || null,
        lastError: parsed.lastError || null,
        cacheHits: Number(parsed.cacheHits) || 0,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { lastSyncedAt: null, lastError: null, cacheHits: 0 };
}

function updateDiagState(patch: Partial<DiagState>) {
  if (typeof window === 'undefined') return;
  try {
    const next = { ...readDiagState(), ...patch };
    window.localStorage.setItem(STORAGE_DIAG_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

function saveRouteCache(cleanPath: string, payload: unknown) {
  if (typeof window === 'undefined' || !CACHEABLE_PATHS.has(cleanPath)) return;
  try {
    const entry = {
      savedAt: new Date().toISOString(),
      payload,
    };
    window.localStorage.setItem(
      STORAGE_ROUTE_CACHE_PREFIX + cleanPath,
      JSON.stringify(entry)
    );
  } catch {
    // ignore storage quota errors gracefully on small devices
  }
}

function readRouteCache(cleanPath: string): { savedAt: string; payload: unknown } | null {
  if (typeof window === 'undefined' || !CACHEABLE_PATHS.has(cleanPath)) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_ROUTE_CACHE_PREFIX + cleanPath);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: string; payload?: unknown };
    if (parsed && parsed.payload !== undefined) {
      return { savedAt: parsed.savedAt || '', payload: parsed.payload };
    }
  } catch {
    // ignore corrupted cache
  }
  return null;
}

export function buildQaDiagnosticReport(params: {
  sessionConnected: boolean;
  entryId: number | null;
  activeRoute: string;
  providersSummary: string;
  lowPowerMode: boolean;
}): string {
  const diag = readDiagState();
  const cachedCount = Array.from(CACHEABLE_PATHS).filter((p) => Boolean(readRouteCache(p))).length;
  const lines = [
    '=== FPL Edge QA Diagnostic Report ===',
    `Timestamp: ${new Date().toISOString()}`,
    `Runtime: ${isAndroidApkRuntime() ? 'Android APK (Embedded WebView)' : 'Web'}`,
    `Route: ${params.activeRoute}`,
    `FPL Session: ${params.sessionConnected ? 'متصل بحساب FPL' : 'وضع الضيف'}`,
    `Entry ID: ${params.entryId && params.entryId > 0 ? `#${params.entryId}` : 'غير مربوط'}`,
    `Providers: ${params.providersSummary}`,
    `Last Data Update: ${diag.lastSyncedAt || 'غير متاح'}`,
    `Last Error: ${diag.lastError || 'لا يوجد'}`,
    `Offline Cache Ready: ${cachedCount}/${CACHEABLE_PATHS.size} (hits: ${diag.cacheHits})`,
    `Low-Power Fallback: ${params.lowPowerMode ? 'ON (No Blur)' : 'OFF (Glass Active)'}`,
    `Server URL: ${getConfiguredServerUrl() || 'Default / Auto'}`,
  ];
  return lines.join('\n');
}

export async function apiFetch(
  path: string,
  init?: RequestInit
): Promise<Response> {
  const resolved = resolveApiUrl(path);
  const cleanPath = path.split('?')[0];
  const hasRemoteBase = Boolean(getConfiguredServerUrl());
  const timeoutMs = hasRemoteBase ? 9000 : isAndroidApkRuntime() ? 4000 : 30000;

  const forceRefresh = path.includes('refresh=1');
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    const mergedSignal = init?.signal || controller.signal;
    const res = await fetch(resolved, {
      ...init,
      ...(forceRefresh ? { cache: 'no-store' as RequestCache } : {}),
      signal: mergedSignal,
    });
    window.clearTimeout(timer);

    // If Cloud server got IP-blocked by FPL on /entry/:id, try direct phone IP inside APK
    const entryMatch = cleanPath.match(/^\/api\/fpl\/entry\/(\d+)$/);
    if (!res.ok && entryMatch && isAndroidApkRuntime()) {
      const directBundle = await fetchDirectEntryBundle(Number(entryMatch[1]));
      if (directBundle) {
        updateDiagState({ lastSyncedAt: new Date().toISOString(), lastError: null });
        return makeJsonResponse(directBundle);
      }
    }

    if (res.ok) {
      if (cleanPath === '/api/fpl/bootstrap' || CACHEABLE_PATHS.has(cleanPath)) {
        const cloned = res.clone();
        cloned
          .json()
          .then((payload: unknown) => {
            if (cleanPath === '/api/fpl/bootstrap') {
              cachedBootstrapRef = payload as BootstrapPayload;
            }
            saveRouteCache(cleanPath, payload);
            updateDiagState({ lastSyncedAt: new Date().toISOString(), lastError: null });
          })
          .catch(() => {});
      }
      return res;
    }

    updateDiagState({ lastError: `${cleanPath} -> HTTP_${res.status}` });

    // Try cached data on weak network before standalone fallback
    const cached = readRouteCache(cleanPath);
    if (cached) {
      updateDiagState({ cacheHits: readDiagState().cacheHits + 1 });
      return makeJsonResponse(cached.payload);
    }

    // If backend returned 404/5xx (e.g. standalone APK loopback or unpublished preview URL), fall back
    const fallback = await handleStandaloneFallback(path, init);
    if (fallback) return fallback;
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    updateDiagState({ lastError: `${cleanPath} -> ${msg}` });

    const cached = readRouteCache(cleanPath);
    if (cached) {
      updateDiagState({ cacheHits: readDiagState().cacheHits + 1 });
      return makeJsonResponse(cached.payload);
    }

    const fallback = await handleStandaloneFallback(path, init);
    if (fallback) return fallback;
    throw err;
  }
}
