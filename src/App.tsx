import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Home,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type {
  BootstrapPayload,
  FormationString,
  ManagerBundle,
  ManagerPick,
  OptimalSquadResult,
  Player,
  PositionCode,
  RankMode,
  SquadUpgradePlan,
} from './types/fpl';
import {
  FORMATIONS,
  buildDefaultEliteSquad,
  calcPlayerXp,
  computeRankThreats,
  findBestTransfers,
  getModeRankScore,
  solveOptimalXI,
} from './utils/fplEngine';
import {
  auth,
  deleteCloudFplAccount,
  ensureCloudUserProfile,
  loadCloudFplAccounts,
  onAuthStateChanged,
  sanitizeAccountId,
  saveCloudFplAccount,
  setCloudActiveAccountId,
  signInWithGoogleAccount,
  signOutAccount,
  type FplAccountState,
  type User,
} from './firebase';
import { MyTeamView } from './components/DashboardAndTeamViews';
import { TodayView } from './components/TodayView';
import { ScoutView } from './components/ScoutView';
import { FixturesView } from './components/FixturesView';
import { PlayerModal } from './components/PlayerModal';
import { AuthSettingsModal } from './components/AuthSettingsModal';
import { ConflictResolutionModal } from './components/ConflictResolutionModal';
import type { VerifiedAccountProfile } from './auth/auth.contract';
import { apiFetch } from './utils/apiClient';
import {
  FPL_URLS,
  detectAndApplyLowPowerFallback,
  getFplNativeSessionState,
  openFplEmbeddedWebView,
  subscribeFplNativeActionResult,
  subscribeFplNativeBundle,
  subscribeFplSessionChanges,
  type FplLineupPickInput,
} from './utils/fplBridge';
import { PredictionsView } from './components/PredictionsView';
import type { EngineSection } from './components/IntelligenceCenterPanel';
import { LoginGatePage } from './components/LoginGatePage';
import { APP_NAME, IS_DEV_VARIANT } from './config/appVariant';

const LOCAL_STORAGE_KEY = 'fpl_edge_accounts_v2';
const SESSION_KEY = 'fpl_edge_signed_in_v1';

// Single Source of Truth Navigation Tree (4 routes ONLY)
export type AppRoute = 'today' | 'team' | 'predictions' | 'scout' | 'fixtures';

const ROUTE_PATHS: Record<AppRoute, string> = {
  today: '/today',
  team: '/team',
  predictions: '/predictions',
  scout: '/scout',
  fixtures: '/fixtures',
};

const LEGACY_REDIRECTS: Record<string, AppRoute> = {
  '/': 'today',
  '/today': 'today',
  '/dashboard': 'today',
  '/home': 'today',
  '/history': 'predictions',
  '/predictions': 'predictions',
  '/season': 'today',
  '/backtest': 'today',
  '/data-health': 'today',
  '/team': 'team',
  '/squad': 'team',
  '/optimizer': 'team',
  '/transfers': 'team',
  '/wildcard': 'team',
  '/scout': 'scout',
  '/players': 'scout',
  '/compare': 'scout',
  '/breakout': 'scout',
  '/explore': 'scout',
  '/fixtures': 'fixtures',
  '/oracle': 'predictions',
  '/matches': 'fixtures',
  '/table': 'fixtures',
  '/analytics': 'fixtures',
};

function resolveRouteFromPathname(pathname: string): { route: AppRoute; redirected: boolean } {
  const clean = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  const mapped = LEGACY_REDIRECTS[clean];
  if (mapped) {
    return { route: mapped, redirected: clean !== ROUTE_PATHS[mapped] };
  }
  return { route: 'today', redirected: true };
}

interface SourcesSummary {
  lastSyncedAt: string;
  primarySource: string;
  officialFplReachable: boolean;
  reachableProviders: number;
  totalProviders: number;
  providers: Array<{
    provider: string;
    status: string;
    endpointsActive: number;
    endpointsTotal: number;
    lastError: string | null;
  }>;
}

interface StoredLocalWorkspace {
  activeAccountId: string;
  accounts: FplAccountState[];
}

interface PendingConflictState {
  expectedAccountId: number | null;
  returnedProfile: VerifiedAccountProfile;
  alreadyExistsLocally: boolean;
  bundle?: ManagerBundle;
}

/** Turns raw technical errors (e.g. HTTP_500) into a short Arabic message for the user. */
function friendlyBootError(err: unknown): string {
  const raw = err instanceof Error ? err.message : '';
  const httpMatch = raw.match(/^HTTP_(\d{3})$/);
  if (httpMatch) {
    const code = Number(httpMatch[1]);
    if (code === 404) return 'لم يُعثر على الخادم. تأكد من عنوان الخادم في الإعدادات ثم أعد المحاولة.';
    if (code === 429) return 'عدد الطلبات كبير الآن. انتظر قليلاً ثم أعد المحاولة.';
    if (code >= 500) return 'الخادم مشغول أو متوقف مؤقتاً. أعد المحاولة بعد دقيقة.';
    return 'تعذر جلب البيانات من الخادم. أعد المحاولة، وإن تكرر الخطأ افتح إعدادات الخادم.';
  }
  if (/failed to fetch|networkerror|load failed/i.test(raw)) {
    return 'لا يوجد اتصال بالخادم. تأكد من الإنترنت أو من عنوان الخادم في الإعدادات.';
  }
  return 'تعذر تحميل بيانات الموسم. أعد المحاولة، وإن تكرر الخطأ افتح إعدادات الخادم.';
}

function inferFormationFromStarters(starters: Player[]): FormationString | null {
  if (starters.length !== 11) return null;
  const gkp = starters.filter((p) => p.pos === 'GKP').length;
  const def = starters.filter((p) => p.pos === 'DEF').length;
  const mid = starters.filter((p) => p.pos === 'MID').length;
  const fwd = starters.filter((p) => p.pos === 'FWD').length;
  if (gkp !== 1) return null;
  const candidate = `${def}-${mid}-${fwd}` as FormationString;
  return candidate in FORMATIONS ? candidate : null;
}

function makeDefaultAccount(
  bootstrap: BootstrapPayload,
  overrides?: Partial<FplAccountState>
): FplAccountState {
  const defSquad = buildDefaultEliteSquad(bootstrap.players);
  const starters =
    defSquad?.starters || bootstrap.players.slice(0, 11).map((p) => p.id);
  const bench =
    defSquad?.bench || bootstrap.players.slice(11, 15).map((p) => p.id);
  const captainId = defSquad?.captainId || starters[0] || 0;
  const viceCaptainId = defSquad?.viceCaptainId || starters[1] || starters[0] || 0;

  return {
    id: overrides?.id || 'primary',
    label: overrides?.label || 'فريقي الأساسي',
    entryId: overrides?.entryId ?? 0,
    managerName: overrides?.managerName ?? 'تشكيلة FPL EDGE',
    formation: overrides?.formation || defSquad?.formation || '3-4-3',
    rankMode: overrides?.rankMode || 'balanced',
    bank: overrides?.bank ?? defSquad?.bank ?? 0.5,
    freeTransfers: overrides?.freeTransfers ?? 1,
    captainId: overrides?.captainId || captainId,
    viceCaptainId: overrides?.viceCaptainId || viceCaptainId,
    starterIds: overrides?.starterIds?.length === 11 ? overrides.starterIds : starters,
    benchIds: overrides?.benchIds?.length === 4 ? overrides.benchIds : bench,
    watchlist: overrides?.watchlist || [],
    compareIds:
      overrides?.compareIds && overrides.compareIds.length > 0
        ? overrides.compareIds
        : starters.slice(8, 11),
  };
}

function validateAndRepairAccount(
  acc: FplAccountState,
  bootstrap: BootstrapPayload,
  playerById: Map<number, Player>
): FplAccountState {
  const safeStarters = Array.isArray(acc?.starterIds) ? acc.starterIds : [];
  const safeBench = Array.isArray(acc?.benchIds) ? acc.benchIds : [];
  const safeWatchlist = Array.isArray(acc?.watchlist)
    ? acc.watchlist.filter((id) => playerById.has(id)).slice(0, 60)
    : [];
  const safeCompareIds = Array.isArray(acc?.compareIds)
    ? acc.compareIds.filter((id) => playerById.has(id)).slice(0, 4)
    : [];

  const validStarters = safeStarters.filter((id) => playerById.has(id));
  const validBench = safeBench.filter((id) => playerById.has(id));
  if (validStarters.length !== 11 || validBench.length !== 4) {
    return makeDefaultAccount(bootstrap, {
      id: acc?.id || 'primary',
      label: acc?.label || 'فريقي الأساسي',
      entryId: typeof acc?.entryId === 'number' ? acc.entryId : 0,
      managerName: acc?.managerName || 'تشكيلة FPL EDGE',
      rankMode: acc?.rankMode || 'balanced',
      watchlist: safeWatchlist,
      compareIds: safeCompareIds,
    });
  }
  const starterPlayers = validStarters.map((id) => playerById.get(id)!);
  const inferred = inferFormationFromStarters(starterPlayers);
  const capOk = validStarters.includes(acc.captainId)
    ? acc.captainId
    : validStarters[0];
  const viceOk =
    validStarters.includes(acc.viceCaptainId) && acc.viceCaptainId !== capOk
      ? acc.viceCaptainId
      : validStarters.find((id) => id !== capOk) || capOk;

  return {
    ...acc,
    formation: inferred || acc.formation,
    starterIds: validStarters,
    benchIds: validBench,
    captainId: capOk,
    viceCaptainId: viceOk,
    watchlist: safeWatchlist,
    compareIds: safeCompareIds,
  };
}

function loadLocalWorkspace(bootstrap: BootstrapPayload, playerById: Map<number, Player>): StoredLocalWorkspace {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredLocalWorkspace;
      if (Array.isArray(parsed?.accounts) && parsed.accounts.length > 0) {
        const repaired = parsed.accounts.map((a) =>
          validateAndRepairAccount(a, bootstrap, playerById)
        );
        const activeId = repaired.some((a) => a.id === parsed.activeAccountId)
          ? parsed.activeAccountId
          : repaired[0].id;
        return { activeAccountId: activeId, accounts: repaired };
      }
    }
  } catch {
    // Fallback to clean default
  }
  const initial = makeDefaultAccount(bootstrap);
  return { activeAccountId: initial.id, accounts: [initial] };
}

function buildAccountFromBundle(
  acc: FplAccountState,
  bundle: ManagerBundle,
  playerById: Map<number, Player>
): FplAccountState | null {
  const sortedPicks = [...bundle.picks].sort((a, b) => a.position - b.position);
  const nextStarters = sortedPicks
    .filter((p) => p.position <= 11 && playerById.has(p.element))
    .map((p) => p.element);
  const nextBench = sortedPicks
    .filter((p) => p.position > 11 && playerById.has(p.element))
    .map((p) => p.element);
  if (nextStarters.length !== 11 || nextBench.length !== 4) return null;

  const starterPlayers = nextStarters.map((id) => playerById.get(id)!);
  const inferredFormation = inferFormationFromStarters(starterPlayers) || '3-4-3';
  const capPick = sortedPicks.find((p) => p.isCaptain);
  const vicePick = sortedPicks.find((p) => p.isViceCaptain);

  return {
    ...acc,
    entryId: bundle.profile.id,
    managerName: bundle.profile.name || bundle.profile.playerName,
    label:
      acc.label === 'فريقي الأساسي'
        ? bundle.profile.name || acc.label
        : acc.label,
    formation: inferredFormation,
    starterIds: nextStarters,
    benchIds: nextBench,
    bank: bundle.profile.lastDeadlineBank,
    freeTransfers: bundle.freeTransfersEstimate,
    captainId: capPick?.element || nextStarters[0],
    viceCaptainId: vicePick?.element || nextStarters[1] || nextStarters[0],
  };
}

function doesBundleDifferFromAccount(
  bundle: ManagerBundle,
  account: FplAccountState | null,
  playerById: Map<number, Player>
): boolean {
  if (!account) return false;
  const candidate = buildAccountFromBundle(account, bundle, playerById);
  if (!candidate) return false;
  const localStarters = new Set(account.starterIds);
  if (candidate.starterIds.some((id) => !localStarters.has(id))) return true;
  if (candidate.benchIds.some((id, i) => account.benchIds[i] !== id)) return true;
  if (candidate.captainId !== account.captainId) return true;
  if (candidate.viceCaptainId !== account.viceCaptainId) return true;
  if (Math.abs(candidate.bank - account.bank) >= 0.1) return true;
  return false;
}

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [sourcesStatus, setSourcesStatus] = useState<SourcesSummary | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [syncingSources, setSyncingSources] = useState(false);

  // Single Source of Truth 4-route router (/today, /team, /scout, /fixtures)
  const [route, setRoute] = useState<AppRoute>(() => {
    if (typeof window === 'undefined') return 'today';
    return resolveRouteFromPathname(window.location.pathname).route;
  });
  const [scoutPosFilter, setScoutPosFilter] = useState<PositionCode | 'ALL'>('ALL');
  const [optimizePreviewOpen, setOptimizePreviewOpen] = useState(false);
  const [predTab, setPredTab] = useState<'squad' | 'matches' | 'intel'>('squad');
  const [intelSection, setIntelSection] = useState<EngineSection>('optimizer');
  const [predNavKey, setPredNavKey] = useState(0);

  // Top bar data status popover + strictly 3 modals
  const [statusPopoverOpen, setStatusPopoverOpen] = useState(false);
  const statusPopoverRef = useRef<HTMLDivElement | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialSection, setSettingsInitialSection] = useState<'account' | 'browser' | 'server' | 'accuracy'>('account');
  const [settingsExpandJson, setSettingsExpandJson] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<PendingConflictState | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [pendingFplBundle, setPendingFplBundle] = useState<ManagerBundle | null>(null);
  const [syncingFplEntry, setSyncingFplEntry] = useState(false);
  const [planToast, setPlanToast] = useState<string | null>(null);
  const [fplConnected, setFplConnected] = useState<boolean>(() => {
    return getFplNativeSessionState().connected;
  });
  const activeAccountRef = useRef<FplAccountState | null>(null);
  const syncFplEntryRef = useRef<((entryId: number, opts?: { silent?: boolean }) => Promise<void>) | null>(null);
  const loadedBundleRef = useRef<((bundle: ManagerBundle) => void) | null>(null);

  // Automatically enable solid glass fallback on low-power devices + subscribe to embedded FPL WebView live events
  useEffect(() => {
    detectAndApplyLowPowerFallback();
    const unsubSession = subscribeFplSessionChanges((state) => {
      setFplConnected(state.connected);
      if (state.connected) {
        setPlanToast('متصل بحساب FPL — تم حفظ الجلسة محلياً.');
        window.setTimeout(() => setPlanToast(null), 3200);
      }
    });
    const unsubBundle = subscribeFplNativeBundle((rawPayload) => {
      if (!rawPayload || typeof rawPayload !== 'object') return;
      const obj = rawPayload as {
        entry?: Record<string, unknown>;
        historyPayload?: { current?: Array<Record<string, unknown>>; chips?: Array<Record<string, unknown>> };
        picksPayload?: { active_chip?: string | null; entry_history?: Record<string, unknown>; picks?: Array<Record<string, unknown>> };
        freeTransfersEstimate?: number;
      };
      const entry = obj.entry;
      const rawPicks = obj.picksPayload?.picks;
      if (!entry || !Array.isArray(rawPicks) || rawPicks.length !== 15) return;
      const entryId = Number(entry.id || 0);
      if (!Number.isInteger(entryId) || entryId <= 0) return;
      const eh = obj.picksPayload?.entry_history || {};
      const picksGw = Number(entry.current_event || eh.event || 1);
      const bankVal = Number(((Number(eh.bank ?? entry.last_deadline_bank ?? 0)) / 10).toFixed(1));
      const valVal = Number(((Number(eh.value ?? entry.last_deadline_value ?? 1000)) / 10).toFixed(1));
      const bundle: ManagerBundle = {
        profile: {
          id: entryId,
          name: String(entry.name || `Team #${entryId}`),
          playerName: `${entry.player_first_name || ''} ${entry.player_last_name || ''}`.trim() || `Manager #${entryId}`,
          overallPoints: Number(entry.summary_overall_points || 0),
          overallRank: entry.summary_overall_rank ? Number(entry.summary_overall_rank) : null,
          eventPoints: Number(entry.summary_event_points || 0),
          eventRank: entry.summary_event_rank ? Number(entry.summary_event_rank) : null,
          lastDeadlineValue: valVal,
          lastDeadlineBank: bankVal,
          totalTransfers: Number(entry.last_deadline_total_transfers || 0),
          currentGw: picksGw,
        },
        history: (obj.historyPayload?.current || []).map((h) => ({
          event: Number(h.event || 0),
          points: Number(h.points || 0),
          totalPoints: Number(h.total_points || 0),
          rank: h.rank ? Number(h.rank) : null,
          overallRank: h.overall_rank ? Number(h.overall_rank) : null,
          bank: Number(((Number(h.bank || 0)) / 10).toFixed(1)),
          value: Number(((Number(h.value || 0)) / 10).toFixed(1)),
          eventTransfers: Number(h.event_transfers || 0),
          eventTransfersCost: Number(h.event_transfers_cost || 0),
          pointsOnBench: Number(h.points_on_bench || 0),
        })),
        chips: (obj.historyPayload?.chips || []).map((c) => ({
          name: String(c.name || ''),
          event: Number(c.event || 0),
          time: String(c.time || ''),
        })),
        picks: rawPicks.map((pk, idx) => ({
          element: Number(pk.element || 0),
          position: Number(pk.position || idx + 1),
          multiplier: Number(pk.multiplier ?? (idx < 11 ? 1 : 0)),
          isCaptain: Boolean(pk.is_captain),
          isViceCaptain: Boolean(pk.is_vice_captain),
          sellingPrice: pk.selling_price ? Number((Number(pk.selling_price) / 10).toFixed(1)) : undefined,
          purchasePrice: pk.purchase_price ? Number((Number(pk.purchase_price) / 10).toFixed(1)) : undefined,
        })),
        activeChip: obj.picksPayload?.active_chip ?? null,
        freeTransfersEstimate: Math.max(1, Math.min(5, Math.round(Number(obj.freeTransfersEstimate || 1)))),
        picksGw,
      };
      setFplConnected(true);
      if (!signedInRef.current) {
        enterWithBundleRef.current?.(bundle);
        return;
      }
      loadedBundleRef.current?.(bundle);
    });
    const unsubAction = subscribeFplNativeActionResult((result) => {
      if (result?.message) {
        setPlanToast(result.message);
        window.setTimeout(() => setPlanToast(null), 3600);
      }
    });
    return () => {
      unsubSession();
      unsubBundle();
      unsubAction();
    };
  }, []);

  const [teamViewKey, setTeamViewKey] = useState(0);

  // Start page stays up until the user signs in, enters a team ID, or picks a saved team
  const [signedIn, setSignedInState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SESSION_KEY) === '1';
    } catch {
      return false;
    }
  });
  const signedInRef = useRef(signedIn);
  signedInRef.current = signedIn;
  const setSignedIn = useCallback((value: boolean) => {
    setSignedInState(value);
    try {
      if (value) localStorage.setItem(SESSION_KEY, '1');
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      // storage unavailable: ask again next time
    }
  }, []);
  const enterWithBundleRef = useRef<((bundle: ManagerBundle) => boolean) | null>(null);

  const navigateTo = useCallback((target: AppRoute, replace = false) => {
    setRoute(target);
    setStatusPopoverOpen(false);
    if (typeof window !== 'undefined') {
      const path = ROUTE_PATHS[target];
      if (window.location.pathname !== path) {
        if (replace) {
          window.history.replaceState({}, '', path);
        } else {
          window.history.pushState({}, '', path);
        }
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  // Ensure legacy paths redirect on initial mount & browser back/forward
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const initial = resolveRouteFromPathname(window.location.pathname);
    if (initial.redirected) {
      window.history.replaceState({}, '', ROUTE_PATHS[initial.route]);
      setRoute(initial.route);
    }
    const onPopState = () => {
      const resolved = resolveRouteFromPathname(window.location.pathname);
      if (resolved.redirected) {
        window.history.replaceState({}, '', ROUTE_PATHS[resolved.route]);
      }
      setRoute(resolved.route);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!statusPopoverOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (statusPopoverRef.current && !statusPopoverRef.current.contains(e.target as Node)) {
        setStatusPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [statusPopoverOpen]);

  // Firebase Multi-Account Auth & Cloud Sync State
  const [user, setUser] = useState<User | null>(null);
  const [authVerifyTick, setAuthVerifyTick] = useState(0);
  const [authLoading, setAuthLoading] = useState(true);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [accounts, setAccounts] = useState<FplAccountState[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string>('primary');
  const [managerBundlesByEntryId, setManagerBundlesByEntryId] = useState<Record<number, ManagerBundle>>({});
  const cloudSyncTimerRef = useRef<number | null>(null);
  const skipNextCloudSaveRef = useRef(false);
  const syncedUidRef = useRef<string | null>(null);

  const playerById = useMemo(
    () => new Map((bootstrap?.players || []).map((p) => [p.id, p])),
    [bootstrap]
  );

  // Initial Bootstrap + 5-Source Status + Firestore Connectivity Probe
  const loadInitialData = useCallback(async () => {
    setBootLoading(true);
    setBootError(null);
    try {
      const [bootRes, srcRes] = await Promise.all([
        apiFetch('/api/fpl/bootstrap'),
        apiFetch('/api/fpl/sources/status'),
      ]);
      if (!bootRes.ok) {
        throw new Error(`HTTP_${bootRes.status}`);
      }
      const bootJson = (await bootRes.json()) as BootstrapPayload;
      const bootMap = new Map(bootJson.players.map((p) => [p.id, p]));
      const localWs = loadLocalWorkspace(bootJson, bootMap);
      skipNextCloudSaveRef.current = true;
      setAccounts((prev) => (prev.length > 0 ? prev : localWs.accounts));
      setActiveAccountId((prev) => (prev && localWs.accounts.some((a) => a.id === prev) ? prev : localWs.activeAccountId));
      setBootstrap(bootJson);
      if (srcRes.ok) {
        const srcJson = (await srcRes.json()) as SourcesSummary;
        setSourcesStatus(srcJson);
      }
    } catch (err) {
      setBootError(friendlyBootError(err));
    } finally {
      setBootLoading(false);
    }
  }, []);

  useEffect(() => {
    // Firestore connection check handled lazily when user opens Settings/Account
    loadInitialData();
  }, [loadInitialData]);

  // Subscribe once to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthLoading(false);
      if (!firebaseUser) {
        syncedUidRef.current = null;
        setCloudSyncStatus('idle');
      }
    });
    return () => unsub();
  }, []);

  // Hydrate multi-account portfolio from Firestore once per verified signed-in user once bootstrap is ready
  useEffect(() => {
    if (!user || !user.emailVerified || !bootstrap) return;
    if (syncedUidRef.current === user.uid) return;
    let cancelled = false;
    syncedUidRef.current = user.uid;

    (async () => {
      setCloudSyncStatus('syncing');
      try {
        const currentLocal = loadLocalWorkspace(bootstrap, playerById);
        const profileMeta = await ensureCloudUserProfile(
          user,
          currentLocal.activeAccountId
        );
        const cloudAccs = await loadCloudFplAccounts(user.uid);
        if (cancelled) return;

        if (cloudAccs.length > 0) {
          const repaired = cloudAccs.map((a) =>
            validateAndRepairAccount(a, bootstrap, playerById)
          );
          const nextActiveId = repaired.some(
            (a) => a.id === profileMeta.activeAccountId
          )
            ? profileMeta.activeAccountId
            : repaired[0].id;
          skipNextCloudSaveRef.current = true;
          setAccounts(repaired);
          setActiveAccountId(nextActiveId);
          setCloudSyncStatus('synced');
        } else {
          for (const acc of currentLocal.accounts) {
            await saveCloudFplAccount(user, acc, { knownNew: true });
          }
          if (!cancelled) setCloudSyncStatus('synced');
        }
      } catch (err) {
        console.error('Failed cloud workspace sync:', err);
        if (!cancelled) {
          syncedUidRef.current = null;
          setCloudSyncStatus('error');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, authVerifyTick, bootstrap, playerById]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId) || accounts[0] || null,
    [accounts, activeAccountId]
  );
  activeAccountRef.current = activeAccount;

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setPlanToast(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setPlanToast(null), 3400);
  }, []);

  const flushSaveAccountNow = useCallback(
    async (accountOverride?: FplAccountState, customCloudSuccessMsg?: string) => {
      const target = accountOverride || activeAccountRef.current;
      if (!target) return;
      if (cloudSyncTimerRef.current) {
        window.clearTimeout(cloudSyncTimerRef.current);
        cloudSyncTimerRef.current = null;
      }
      const nextAccounts = accounts.some((a) => a.id === target.id)
        ? accounts.map((a) => (a.id === target.id ? target : a))
        : [...accounts, target];
      try {
        localStorage.setItem(
          LOCAL_STORAGE_KEY,
          JSON.stringify({ activeAccountId: target.id, accounts: nextAccounts })
        );
      } catch {
        // Ignore storage quota errors
      }

      if (!user) {
        showToast('تم حفظ التشكيلة محلياً فقط — سجّل الدخول بـ Google للمزامنة السحابية.');
        return;
      }
      if (!user.emailVerified) {
        showToast('تم الحفظ محلياً فقط — وثّق البريد الإلكتروني لتفعيل المزامنة السحابية.');
        return;
      }
      setCloudSyncStatus('syncing');
      try {
        await saveCloudFplAccount(user, target);
        setCloudSyncStatus('synced');
        showToast(customCloudSuccessMsg || 'تم حفظ التشكيلة محلياً وسحابياً بنجاح.');
      } catch {
        setCloudSyncStatus('error');
        showToast('تم الحفظ محلياً، لكن تعذرت المزامنة السحابية حالياً.');
      }
    },
    [accounts, user, showToast]
  );

  const handleForceCloudRefresh = useCallback(async () => {
    if (!user || !user.emailVerified || !bootstrap) {
      showToast('سجّل الدخول بحساب Google موثّق لتحديث البيانات من السحابة.');
      return;
    }
    setCloudSyncStatus('syncing');
    try {
      const profileMeta = await ensureCloudUserProfile(user, activeAccountId);
      const cloudAccs = await loadCloudFplAccounts(user.uid);
      if (cloudAccs.length > 0) {
        const repaired = cloudAccs.map((a) =>
          validateAndRepairAccount(a, bootstrap, playerById)
        );
        const nextActiveId = repaired.some((a) => a.id === profileMeta.activeAccountId)
          ? profileMeta.activeAccountId
          : repaired[0].id;
        skipNextCloudSaveRef.current = true;
        setAccounts(repaired);
        setActiveAccountId(nextActiveId);
        setPendingFplBundle(null);
        setCloudSyncStatus('synced');
        showToast('تم تحديث التشكيلة من السحابة بنجاح.');
      } else {
        setCloudSyncStatus('synced');
        showToast('لا توجد نسخة سحابية أحدث بعد.');
      }
    } catch {
      setCloudSyncStatus('error');
      showToast('تعذر التحديث من السحابة حالياً.');
    }
  }, [user, bootstrap, activeAccountId, playerById, showToast]);

  // Mirror accounts locally & debounce save active account to Firestore
  useEffect(() => {
    if (accounts.length === 0 || !activeAccount) return;
    try {
      localStorage.setItem(
        LOCAL_STORAGE_KEY,
        JSON.stringify({ activeAccountId, accounts })
      );
    } catch {
      // Ignore storage quota errors
    }

    if (skipNextCloudSaveRef.current) {
      skipNextCloudSaveRef.current = false;
      return;
    }

    if (!user || !user.emailVerified) return;
    if (cloudSyncTimerRef.current) {
      window.clearTimeout(cloudSyncTimerRef.current);
    }
    setCloudSyncStatus('syncing');
    cloudSyncTimerRef.current = window.setTimeout(async () => {
      try {
        await saveCloudFplAccount(user, activeAccount);
        setCloudSyncStatus('synced');
      } catch {
        setCloudSyncStatus('error');
      }
    }, 1500);

    return () => {
      if (cloudSyncTimerRef.current) {
        window.clearTimeout(cloudSyncTimerRef.current);
      }
    };
  }, [accounts, activeAccountId, activeAccount, user]);

  // Silently fetch Entry bundle when switching to an account with an Entry ID & detect newer picks
  useEffect(() => {
    if (!activeAccount || activeAccount.entryId <= 0) return;
    if (managerBundlesByEntryId[activeAccount.entryId]) return;
    let cancelled = false;
    apiFetch(`/api/fpl/entry/${activeAccount.entryId}`)
      .then(async (r) => {
        if (!r.ok) return null;
        return (await r.json()) as ManagerBundle;
      })
      .then((bundle) => {
        if (!cancelled && bundle) {
          setManagerBundlesByEntryId((prev) => ({
            ...prev,
            [bundle.profile.id]: bundle,
          }));
          if (doesBundleDifferFromAccount(bundle, activeAccountRef.current, playerById)) {
            setPendingFplBundle(bundle);
          }
        }
      })
      .catch(() => {
        // Cloud IP may be blocked by FPL; keep local picks cleanly
      });
    return () => {
      cancelled = true;
    };
  }, [activeAccount, managerBundlesByEntryId, playerById]);

  const updateActiveAccount = useCallback(
    (updater: (acc: FplAccountState) => FplAccountState) => {
      setAccounts((prev) =>
        prev.map((acc) => (acc.id === activeAccountId ? updater(acc) : acc))
      );
    },
    [activeAccountId]
  );

  // Full 5-source resync button handler
  const handleFullSync = useCallback(async () => {
    setSyncingSources(true);
    try {
      const syncRes = await apiFetch('/api/fpl/sources/sync', { method: 'POST' });
      const [bootRes, statusRes] = await Promise.all([
        apiFetch('/api/fpl/bootstrap'),
        syncRes.ok ? Promise.resolve(syncRes) : apiFetch('/api/fpl/sources/status'),
      ]);
      if (bootRes.ok) {
        const nextBoot = (await bootRes.json()) as BootstrapPayload;
        setBootstrap(nextBoot);
      }
      if (statusRes.ok) {
        const nextStatus = (await statusRes.json()) as SourcesSummary;
        setSourcesStatus(nextStatus);
      }
    } finally {
      setSyncingSources(false);
    }
  }, []);

  // Derived active squad & tactical analytics
  const rankMode: RankMode = activeAccount?.rankMode || 'balanced';
  const formation: FormationString = activeAccount?.formation || '3-4-3';
  const bank = activeAccount?.bank ?? 0.5;
  const freeTransfers = activeAccount?.freeTransfers ?? 1;
  const starterIds = activeAccount?.starterIds || [];
  const benchIds = activeAccount?.benchIds || [];
  const captainId = activeAccount?.captainId || starterIds[0] || 0;
  const viceCaptainId = activeAccount?.viceCaptainId || starterIds[1] || starterIds[0] || 0;
  const watchlist = activeAccount?.watchlist || [];
  const compareIds = activeAccount?.compareIds || [];

  const squadPlayers = useMemo(() => {
    const allIds = [...starterIds, ...benchIds];
    return allIds
      .map((id) => playerById.get(id))
      .filter((p): p is Player => Boolean(p));
  }, [starterIds, benchIds, playerById]);

  const activeManagerBundle = useMemo(() => {
    if (!activeAccount || activeAccount.entryId <= 0) return null;
    return managerBundlesByEntryId[activeAccount.entryId] || null;
  }, [activeAccount, managerBundlesByEntryId]);

  const optimalXi = useMemo(
    () => solveOptimalXI(squadPlayers, rankMode, 1),
    [squadPlayers, rankMode]
  );

  const topTransfers = useMemo(
    () =>
      bootstrap
        ? findBestTransfers(
            squadPlayers,
            bootstrap.players,
            bank,
            freeTransfers,
            rankMode,
            3
          )
        : [],
    [bootstrap, squadPlayers, bank, freeTransfers, rankMode]
  );

  const rankThreats = useMemo(
    () =>
      bootstrap
        ? computeRankThreats(squadPlayers, bootstrap.players, rankMode, bank)
        : [],
    [bootstrap, squadPlayers, rankMode, bank]
  );

  // Squad Interaction Handlers
  const handleSetFormation = useCallback(
    (nextFormation: FormationString) => {
      const req = FORMATIONS[nextFormation];
      if (!req || squadPlayers.length < 11) return;
      const sortDesc = (a: Player, b: Player) =>
        getModeRankScore(b, rankMode, 1) - getModeRankScore(a, rankMode, 1);

      const gkps = squadPlayers.filter((p) => p.pos === 'GKP').sort(sortDesc);
      const defs = squadPlayers.filter((p) => p.pos === 'DEF').sort(sortDesc);
      const mids = squadPlayers.filter((p) => p.pos === 'MID').sort(sortDesc);
      const fwds = squadPlayers.filter((p) => p.pos === 'FWD').sort(sortDesc);

      if (
        gkps.length < 1 ||
        defs.length < req.def ||
        mids.length < req.mid ||
        fwds.length < req.fwd
      ) {
        return;
      }

      const nextStarters = [
        gkps[0],
        ...defs.slice(0, req.def),
        ...mids.slice(0, req.mid),
        ...fwds.slice(0, req.fwd),
      ].map((p) => p.id);
      const starterSet = new Set(nextStarters);
      const benchGk = gkps.filter((p) => !starterSet.has(p.id));
      const benchOut = squadPlayers
        .filter((p) => !starterSet.has(p.id) && p.pos !== 'GKP')
        .sort(sortDesc);
      const nextBench = [...benchGk, ...benchOut].map((p) => p.id);

      updateActiveAccount((acc) => {
        const cap = starterSet.has(acc.captainId) ? acc.captainId : nextStarters[0];
        const vice =
          starterSet.has(acc.viceCaptainId) && acc.viceCaptainId !== cap
            ? acc.viceCaptainId
            : nextStarters.find((id) => id !== cap) || cap;
        return {
          ...acc,
          formation: nextFormation,
          starterIds: nextStarters,
          benchIds: nextBench,
          captainId: cap,
          viceCaptainId: vice,
        };
      });
    },
    [squadPlayers, rankMode, updateActiveAccount]
  );

  const handleSwapPlayers = useCallback(
    (idA: number, idB: number) => {
      if (idA === idB) return;
      const pA = playerById.get(idA);
      const pB = playerById.get(idB);
      if (!pA || !pB) return;

      const aIsStarter = starterIds.includes(idA);
      const bIsStarter = starterIds.includes(idB);

      if (aIsStarter && bIsStarter) return;

      if (!aIsStarter && !bIsStarter) {
        // Reorder bench
        const nextBench = benchIds.map((id) =>
          id === idA ? idB : id === idB ? idA : id
        );
        updateActiveAccount((acc) => ({ ...acc, benchIds: nextBench }));
        return;
      }

      // One starter, one bench
      const starterId = aIsStarter ? idA : idB;
      const benchId = aIsStarter ? idB : idA;
      const starterP = playerById.get(starterId)!;
      const benchP = playerById.get(benchId)!;

      // GKP can only swap with GKP
      if ((starterP.pos === 'GKP') !== (benchP.pos === 'GKP')) return;

      const nextStarters = starterIds.map((id) => (id === starterId ? benchId : id));
      const nextBench = benchIds.map((id) => (id === benchId ? starterId : id));
      const nextStarterPlayers = nextStarters
        .map((id) => playerById.get(id))
        .filter((p): p is Player => Boolean(p));
      const nextFormation = inferFormationFromStarters(nextStarterPlayers);
      if (!nextFormation) return;

      updateActiveAccount((acc) => {
        const cap = acc.captainId === starterId ? benchId : acc.captainId;
        const vice = acc.viceCaptainId === starterId ? benchId : acc.viceCaptainId;
        return {
          ...acc,
          formation: nextFormation,
          starterIds: nextStarters,
          benchIds: nextBench,
          captainId: cap,
          viceCaptainId: vice === cap ? nextStarters.find((id) => id !== cap) || cap : vice,
        };
      });
    },
    [starterIds, benchIds, playerById, updateActiveAccount]
  );

  const handleSetCaptain = useCallback(
    (id: number) => {
      if (!starterIds.includes(id)) return;
      updateActiveAccount((acc) => ({
        ...acc,
        captainId: id,
        viceCaptainId:
          acc.viceCaptainId === id
            ? starterIds.find((s) => s !== id) || acc.viceCaptainId
            : acc.viceCaptainId,
      }));
    },
    [starterIds, updateActiveAccount]
  );

  const handleSetViceCaptain = useCallback(
    (id: number) => {
      if (!starterIds.includes(id)) return;
      updateActiveAccount((acc) => ({
        ...acc,
        viceCaptainId: id,
        captainId:
          acc.captainId === id
            ? starterIds.find((s) => s !== id) || acc.captainId
            : acc.captainId,
      }));
    },
    [starterIds, updateActiveAccount]
  );

  const handleAutoOptimizeTeam = useCallback(() => {
    if (!optimalXi) return;
    updateActiveAccount((acc) => ({
      ...acc,
      formation: optimalXi.formation,
      starterIds: optimalXi.starters.map((p) => p.id),
      benchIds: optimalXi.bench.map((p) => p.id),
      captainId: optimalXi.captain.id,
      viceCaptainId: optimalXi.viceCaptain.id,
    }));
  }, [optimalXi, updateActiveAccount]);

  const handleResetDefaultSquad = useCallback(() => {
    if (!bootstrap) return;
    const confirmed =
      typeof window === 'undefined' ||
      window.confirm(
        'سيتم استبدال تشكيلتك الحالية بالتشكيلة المقترحة، وسيُمسح القائد والبدلاء والرصيد المحفوظ. هل تريد المتابعة؟'
      );
    if (!confirmed) return;
    const defSquad = buildDefaultEliteSquad(bootstrap.players);
    if (!defSquad) return;
    updateActiveAccount((acc) => ({
      ...acc,
      formation: defSquad.formation,
      starterIds: defSquad.starters,
      benchIds: defSquad.bench,
      captainId: defSquad.captainId,
      viceCaptainId: defSquad.viceCaptainId,
      bank: defSquad.bank,
      freeTransfers: 1,
    }));
  }, [bootstrap, updateActiveAccount]);

  const handleReplaceSquadPlayer = useCallback(
    (outId: number, inId: number, consumeFt = false) => {
      const outP = playerById.get(outId);
      const inP = playerById.get(inId);
      if (!outP || !inP || outP.pos !== inP.pos) return;
      if (starterIds.includes(inId) || benchIds.includes(inId)) return;

      updateActiveAccount((acc) => {
        const nextStarters = acc.starterIds.map((id) => (id === outId ? inId : id));
        const nextBench = acc.benchIds.map((id) => (id === outId ? inId : id));
        const nextBank = Math.max(
          0,
          Number((acc.bank + outP.price - inP.price).toFixed(1))
        );
        const cap = acc.captainId === outId ? inId : acc.captainId;
        const vice = acc.viceCaptainId === outId ? inId : acc.viceCaptainId;
        return {
          ...acc,
          starterIds: nextStarters,
          benchIds: nextBench,
          bank: nextBank,
          freeTransfers: consumeFt ? Math.max(0, acc.freeTransfers - 1) : acc.freeTransfers,
          captainId: cap,
          viceCaptainId: vice,
        };
      });
    },
    [playerById, starterIds, benchIds, updateActiveAccount]
  );

  const handleApplyOptimalLineup = useCallback(
    (res: OptimalSquadResult) => {
      updateActiveAccount((acc) => ({
        ...acc,
        formation: res.formation,
        starterIds: res.starters.map((p) => p.id),
        benchIds: res.bench.map((p) => p.id),
        captainId: res.captain.id,
        viceCaptainId: res.viceCaptain.id,
      }));
      navigateTo('team');
    },
    [updateActiveAccount]
  );

  const handleApplyUpgradePlan = useCallback(
    (plan: SquadUpgradePlan) => {
      updateActiveAccount((acc) => ({
        ...acc,
        formation: plan.resultingFormation,
        starterIds: plan.starters.map((p) => p.id),
        benchIds: plan.bench.map((p) => p.id),
        bank: plan.resultingBank,
        freeTransfers: Math.max(0, acc.freeTransfers - plan.transfers.length),
        captainId: plan.captain.id,
        viceCaptainId: plan.viceCaptain.id,
      }));
      navigateTo('team');
    },
    [updateActiveAccount]
  );

  const handleApplyWildcardSquad = useCallback(
    (res: OptimalSquadResult, budget: number) => {
      updateActiveAccount((acc) => ({
        ...acc,
        formation: res.formation,
        starterIds: res.starters.map((p) => p.id),
        benchIds: res.bench.map((p) => p.id),
        bank: Math.max(0, Number((budget - res.totalCost).toFixed(1))),
        captainId: res.captain.id,
        viceCaptainId: res.viceCaptain.id,
      }));
      navigateTo('team');
    },
    [updateActiveAccount]
  );

  const handleLoadedBundle = useCallback(
    (bundle: ManagerBundle) => {
      if (!bootstrap) return;
      setManagerBundlesByEntryId((prev) => ({
        ...prev,
        [bundle.profile.id]: bundle,
      }));
      setPendingFplBundle(null);
      const current = activeAccountRef.current;
      if (!current) return;
      const updated = buildAccountFromBundle(current, bundle, playerById);
      if (!updated) return;

      skipNextCloudSaveRef.current = true;
      setAccounts((prev) =>
        prev.map((acc) => (acc.id === current.id ? updated : acc))
      );
      void flushSaveAccountNow(updated, 'تم تطبيق أحدث تشكيلة من FPL وحفظها.');
    },
    [bootstrap, playerById, flushSaveAccountNow]
  );

  const handleSyncEntryFromFpl = useCallback(
    async (entryId: number, opts?: { silent?: boolean }) => {
      if (!entryId || entryId <= 0) {
        if (!opts?.silent) {
          setSettingsInitialSection('account');
          setSettingsExpandJson(false);
          setSettingsModalOpen(true);
        }
        return;
      }
      setSyncingFplEntry(true);
      try {
        const res = await apiFetch(`/api/fpl/entry/${entryId}?refresh=1`);
        if (!res.ok) {
          if (!opts?.silent) {
            let errCode = '';
            try {
              const errJson = (await res.json()) as { error?: string };
              errCode = errJson?.error || '';
            } catch {
              // ignore non-json body
            }
            if (errCode === 'FPL_IP_BLOCKED' || res.status === 503) {
              setSettingsInitialSection('account');
              setSettingsExpandJson(true);
              setSettingsModalOpen(true);
              showToast('خادم FPL يحجب الجلب السحابي — استخدم الاستيراد السريع عبر JSON.');
            } else {
              showToast('تعذر جلب أحدث تشكيلة من FPL حالياً.');
            }
          }
          return;
        }
        const bundle = (await res.json()) as ManagerBundle;
        setManagerBundlesByEntryId((prev) => ({
          ...prev,
          [bundle.profile.id]: bundle,
        }));
        if (opts?.silent) {
          if (doesBundleDifferFromAccount(bundle, activeAccountRef.current, playerById)) {
            setPendingFplBundle(bundle);
            showToast('توجد تعديلات أحدث في FPL — يمكنك تطبيقها من التشكيلة.');
          }
        } else {
          handleLoadedBundle(bundle);
        }
      } catch {
        if (!opts?.silent) {
          showToast('تعذر الاتصال بجلب التشكيلة من FPL.');
        }
      } finally {
        setSyncingFplEntry(false);
      }
    },
    [playerById, handleLoadedBundle, showToast]
  );
  syncFplEntryRef.current = handleSyncEntryFromFpl;

  const handleImportPicksJson = useCallback(
    (
      rawJson: string,
      bankInput: number,
      entryIdHint?: number,
      teamNameHint?: string
    ): boolean => {
      if (!bootstrap) return false;
      try {
        const parsed = JSON.parse(rawJson);
        const picksArr: Array<{
          element: number;
          position: number;
          multiplier?: number;
          is_captain?: boolean;
          isCaptain?: boolean;
          is_vice_captain?: boolean;
          isViceCaptain?: boolean;
          selling_price?: number;
          purchase_price?: number;
        }> = Array.isArray(parsed) ? parsed : parsed?.picks;

        if (!Array.isArray(picksArr) || picksArr.length < 15) return false;

        const normalizedPicks: ManagerPick[] = picksArr
          .slice(0, 15)
          .sort((a, b) => Number(a.position) - Number(b.position))
          .map((pk, idx) => ({
            element: Number(pk.element),
            position: Number(pk.position) || idx + 1,
            multiplier: Number(pk.multiplier ?? (idx < 11 ? 1 : 0)),
            isCaptain: Boolean(pk.is_captain ?? pk.isCaptain),
            isViceCaptain: Boolean(pk.is_vice_captain ?? pk.isViceCaptain),
            sellingPrice: pk.selling_price ? Number(pk.selling_price) / 10 : undefined,
            purchasePrice: pk.purchase_price ? Number(pk.purchase_price) / 10 : undefined,
          }));

        const nextStarters = normalizedPicks
          .filter((p) => p.position <= 11 && playerById.has(p.element))
          .map((p) => p.element);
        const nextBench = normalizedPicks
          .filter((p) => p.position > 11 && playerById.has(p.element))
          .map((p) => p.element);

        if (nextStarters.length !== 11 || nextBench.length !== 4) return false;

        const starterPlayers = nextStarters.map((id) => playerById.get(id)!);
        const inferredFormation = inferFormationFromStarters(starterPlayers) || '3-4-3';
        const capPick = normalizedPicks.find((p) => p.isCaptain);
        const vicePick = normalizedPicks.find((p) => p.isViceCaptain);

        const eh = parsed?.entry_history;
        const resolvedBank =
          eh && typeof eh.bank === 'number' && Number.isFinite(eh.bank)
            ? Number(
                Math.max(
                  0,
                  Number.isInteger(eh.bank) ? eh.bank / 10 : eh.bank
                ).toFixed(1)
              )
            : Number(Math.max(0, bankInput).toFixed(1));

        const resolvedEntryId =
          entryIdHint && entryIdHint > 0
            ? entryIdHint
            : activeAccount?.entryId || 0;
        const resolvedTeamName =
          teamNameHint || activeAccount?.managerName || 'تشكيلة مستوردة (JSON)';

        const current = activeAccountRef.current;
        if (current) {
          const updated: FplAccountState = {
            ...current,
            entryId: resolvedEntryId,
            managerName: resolvedTeamName,
            formation: inferredFormation,
            starterIds: nextStarters,
            benchIds: nextBench,
            bank: resolvedBank,
            captainId: capPick?.element || nextStarters[0],
            viceCaptainId: vicePick?.element || nextStarters[1] || nextStarters[0],
          };
          setPendingFplBundle(null);
          skipNextCloudSaveRef.current = true;
          setAccounts((prev) =>
            prev.map((acc) => (acc.id === current.id ? updated : acc))
          );
          void flushSaveAccountNow(updated, 'تم استيراد التشكيلة من JSON وحفظها.');
        }

        if (resolvedEntryId > 0) {
          const totalVal =
            eh && typeof eh.value === 'number'
              ? eh.value >= 500
                ? eh.value / 10
                : eh.value
              : [...starterPlayers, ...nextBench.map((id) => playerById.get(id)!)].reduce(
                  (s, p) => s + p.price,
                  0
                ) + resolvedBank;

          const syntheticBundle: ManagerBundle = {
            profile: {
              id: resolvedEntryId,
              name: resolvedTeamName,
              playerName: resolvedTeamName,
              overallPoints: Number(eh?.total_points || 0),
              overallRank: eh?.overall_rank ? Number(eh.overall_rank) : null,
              eventPoints: Number(eh?.points || 0),
              eventRank: eh?.rank ? Number(eh.rank) : null,
              lastDeadlineValue: Number(totalVal.toFixed(1)),
              lastDeadlineBank: resolvedBank,
              totalTransfers: Number(eh?.event_transfers || 0),
              currentGw: Number(eh?.event || bootstrap.currentGw),
            },
            history: [],
            chips: [],
            picks: normalizedPicks,
            activeChip: parsed?.active_chip || null,
            freeTransfersEstimate: 1,
            picksGw: Number(eh?.event || bootstrap.currentGw),
          };
          setManagerBundlesByEntryId((prev) => ({
            ...prev,
            [resolvedEntryId]: syntheticBundle,
          }));
        }

        return true;
      } catch {
        return false;
      }
    },
    [bootstrap, playerById, activeAccount, flushSaveAccountNow]
  );

  // Multi-Account Portfolio Handlers
  const handleSwitchAccountSlot = useCallback(
    (nextId: string) => {
      if (!accounts.some((a) => a.id === nextId)) return;
      skipNextCloudSaveRef.current = true;
      setPendingFplBundle(null);
      setActiveAccountId(nextId);
      if (user) {
        setCloudActiveAccountId(user, nextId).catch(() => {
          // ignore non-fatal active id sync error
        });
      }
    },
    [accounts, user]
  );

  const handleCreateAccountSlot = useCallback(
    async ({
      label,
      entryId,
      cloneCurrentSquad,
    }: {
      label: string;
      entryId: number;
      cloneCurrentSquad: boolean;
    }) => {
      if (!bootstrap) return;
      const newId = sanitizeAccountId(`acc_${Date.now().toString(36)}`);
      let newAcc =
        cloneCurrentSquad && activeAccount
          ? {
              ...activeAccount,
              id: newId,
              label,
              entryId,
              managerName: entryId > 0 ? `Entry #${entryId}` : label,
            }
          : makeDefaultAccount(bootstrap, {
              id: newId,
              label,
              entryId,
              managerName: entryId > 0 ? `Entry #${entryId}` : label,
            });

      if (entryId > 0) {
        try {
          const res = await apiFetch(`/api/fpl/entry/${entryId}`);
          if (res.ok) {
            const bundle = (await res.json()) as ManagerBundle;
            setManagerBundlesByEntryId((prev) => ({
              ...prev,
              [bundle.profile.id]: bundle,
            }));
            const sortedPicks = [...bundle.picks].sort(
              (a, b) => a.position - b.position
            );
            const starters = sortedPicks
              .filter((p) => p.position <= 11 && playerById.has(p.element))
              .map((p) => p.element);
            const bench = sortedPicks
              .filter((p) => p.position > 11 && playerById.has(p.element))
              .map((p) => p.element);
            if (starters.length === 11 && bench.length === 4) {
              const inferred =
                inferFormationFromStarters(
                  starters.map((id) => playerById.get(id)!)
                ) || '3-4-3';
              const cap = sortedPicks.find((p) => p.isCaptain)?.element;
              const vice = sortedPicks.find((p) => p.isViceCaptain)?.element;
              newAcc = {
                ...newAcc,
                managerName: bundle.profile.name,
                formation: inferred,
                starterIds: starters,
                benchIds: bench,
                bank: bundle.profile.lastDeadlineBank,
                freeTransfers: bundle.freeTransfersEstimate,
                captainId: cap || starters[0],
                viceCaptainId: vice || starters[1] || starters[0],
              };
            }
          }
        } catch {
          // Keep clean initial squad if official API is blocked on server IP
        }
      }

      skipNextCloudSaveRef.current = true;
      setAccounts((prev) => [...prev, newAcc]);
      setActiveAccountId(newId);

      if (user) {
        setCloudSyncStatus('syncing');
        try {
          await saveCloudFplAccount(user, newAcc);
          await setCloudActiveAccountId(user, newId);
          setCloudSyncStatus('synced');
        } catch {
          setCloudSyncStatus('error');
        }
      }
    },
    [bootstrap, activeAccount, playerById, user]
  );

  const handleDeleteAccountSlot = useCallback(
    async (delId: string) => {
      if (accounts.length <= 1) return;
      const remaining = accounts.filter((a) => a.id !== delId);
      const nextActive =
        activeAccountId === delId ? remaining[0].id : activeAccountId;
      skipNextCloudSaveRef.current = true;
      setAccounts(remaining);
      setActiveAccountId(nextActive);

      if (user) {
        try {
          await deleteCloudFplAccount(user.uid, delId);
          await setCloudActiveAccountId(user, nextActive);
        } catch {
          setCloudSyncStatus('error');
        }
      }
    },
    [accounts, activeAccountId, user]
  );

  const openSettings = (
    section: 'account' | 'browser' | 'server' | 'accuracy' = 'account',
    opts?: { expandJson?: boolean }
  ) => {
    setSettingsInitialSection(section);
    setSettingsExpandJson(Boolean(opts?.expandJson));
    setSettingsModalOpen(true);
    setStatusPopoverOpen(false);
  };

  // Keep a local prediction of the squad for the coming gameweek (does not touch the lineup)
  const snapshotEntryId = activeAccount?.entryId || 0;
  const snapshotKey = `${snapshotEntryId}|${bootstrap?.nextGw}|${starterIds.join()}|${benchIds.join()}|${captainId}|${viceCaptainId}`;
  useEffect(() => {
    if (!bootstrap || !activeManagerBundle || snapshotEntryId <= 0) return;
    if (starterIds.length !== 11 || benchIds.length !== 4) return;
    if (bootstrap.nextDeadline && Date.parse(bootstrap.nextDeadline) <= Date.now()) return;
    const timer = window.setTimeout(() => {
      apiFetch(`/api/fpl/entry/${snapshotEntryId}/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gw: bootstrap.nextGw,
          formation,
          starterIds,
          benchIds,
          captainId,
          viceCaptainId,
        }),
      }).catch(() => {});
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [snapshotKey, Boolean(activeManagerBundle)]);

  // Sign in with a fetched team: reuse its saved slot or create one
  const enterWithBundle = (bundle: ManagerBundle): boolean => {
    if (!bootstrap) return false;
    const picks = [...bundle.picks].sort((a, b) => a.position - b.position);
    const known = picks.filter((p) => playerById.has(p.element));
    const starters = known.filter((p) => p.position <= 11).map((p) => p.element);
    const bench = known.filter((p) => p.position > 11).map((p) => p.element);
    if (starters.length !== 11 || bench.length !== 4) return false;

    const entryId = bundle.profile.id;
    const existing = accounts.find((a) => a.entryId === entryId);
    const id = existing?.id || sanitizeAccountId(`acc_${entryId}`);
    const next: FplAccountState = {
      ...(existing || makeDefaultAccount(bootstrap, { id, label: bundle.profile.name })),
      entryId,
      managerName: bundle.profile.name,
      formation: inferFormationFromStarters(starters.map((x) => playerById.get(x)!)) || '3-4-3',
      starterIds: starters,
      benchIds: bench,
      bank: bundle.profile.lastDeadlineBank,
      freeTransfers: bundle.freeTransfersEstimate,
      captainId: picks.find((p) => p.isCaptain)?.element || starters[0],
      viceCaptainId: picks.find((p) => p.isViceCaptain)?.element || starters[1],
    };
    setManagerBundlesByEntryId((prev) => ({ ...prev, [entryId]: bundle }));
    // drop the unlinked placeholder team
    setAccounts((prev) => [...prev.filter((a) => a.id !== id && a.entryId > 0), next]);
    setActiveAccountId(id);
    setPendingFplBundle(null);
    setSignedIn(true);
    navigateTo('today', true);
    return true;
  };
  enterWithBundleRef.current = enterWithBundle;

  const handleGateEntry = async (entryId: number): Promise<string | null> => {
    const failed = 'تعذر جلب الفريق. تأكد من الرقم ومن الإنترنت وحاول تاني.';
    try {
      const res = await apiFetch(`/api/fpl/entry/${entryId}`);
      if (!res.ok) return failed;
      return enterWithBundle((await res.json()) as ManagerBundle) ? null : failed;
    } catch {
      return failed;
    }
  };

  // Loading & Error Gates (no LoginGatePage blocker — opens /today directly once loaded)
  if (bootLoading && !bootstrap) {
    return (
      <div className="min-h-screen bg-[#0B0F14] text-slate-100 grid place-items-center p-4" dir="rtl">
        <div className="bg-[#131A22] border border-white/[0.08] rounded-2xl max-w-sm w-full p-6 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-[#10B981]/15 border border-[#10B981]/35 grid place-items-center mx-auto text-[#10B981]">
            <RefreshCw size={20} className="animate-spin" />
          </div>
          <h1 className="text-base font-black text-white">{APP_NAME}</h1>
          <p className="text-xs text-[var(--muted)]">
            جارٍ تحميل بيانات الجولة والتوقعات...
          </p>
        </div>
      </div>
    );
  }

  if (bootError || !bootstrap) {
    return (
      <div className="min-h-screen bg-[#0B0F14] text-slate-100 grid place-items-center p-4" dir="rtl">
        <div className="bg-[#131A22] border border-white/[0.08] rounded-2xl max-w-sm w-full p-6 text-center space-y-4">
          <h1 className="text-base font-black text-white">تعذر تحميل بيانات الموسم</h1>
          <p className="text-xs text-[#EF4444]">{bootError || 'خطأ غير معروف'}</p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={loadInitialData}
              className="btn-accent px-5 min-h-[42px] text-xs font-black inline-flex items-center gap-2"
            >
              <RefreshCw size={14} />
              <span>إعادة المحاولة</span>
            </button>
            <button
              type="button"
              onClick={() => openSettings('server')}
              className="btn-ghost px-4 min-h-[42px] text-xs font-bold"
            >
              إعدادات الخادم
            </button>
          </div>
        </div>
        {settingsModalOpen && (
          <AuthSettingsModal
            initialSection="server"
            user={user}
            authLoading={authLoading}
            cloudSyncStatus={cloudSyncStatus}
            accounts={accounts}
            activeAccountId={activeAccount?.id || activeAccountId}
            currentEntryId={activeAccount?.entryId || null}
            initialExpandJsonImport={settingsExpandJson}
            onGoogleSignIn={async (forceSelect = true) => {
              await signInWithGoogleAccount(forceSelect);
            }}
            onGoogleSignOut={async () => {
              await signOutAccount();
            }}
            onSwitchAccountSlot={handleSwitchAccountSlot}
            onCreateAccountSlot={handleCreateAccountSlot}
            onDeleteAccountSlot={handleDeleteAccountSlot}
            onLoadedManagerBundle={handleLoadedBundle}
            onImportPicksJson={handleImportPicksJson}
            onForceCloudRefresh={handleForceCloudRefresh}
            onServerSaved={loadInitialData}
            onClose={() => setSettingsModalOpen(false)}
          />
        )}
      </div>
    );
  }

  if (!signedIn) {
    return (
      <LoginGatePage
        savedAccounts={accounts.filter((a) => a.entryId > 0)}
        message={planToast}
        onSelectAccount={(id) => {
          handleSwitchAccountSlot(id);
          setSignedIn(true);
          navigateTo('today', true);
        }}
        onEnterId={handleGateEntry}
      />
    );
  }

  const reachableProvidersCount = sourcesStatus?.reachableProviders ?? 0;
  const totalProvidersCount = sourcesStatus?.totalProviders || 5;
  const dataHealthy = reachableProvidersCount >= 3;
  const providersSummary = `${reachableProvidersCount}/${totalProvidersCount}`;

  const handleOpenFplWebView = (mode: 'connect' | 'transfers' | 'relogin' = 'connect') => {
    const targetUrl =
      mode === 'transfers'
        ? FPL_URLS.transfers
        : mode === 'relogin'
        ? FPL_URLS.login
        : FPL_URLS.myTeam;
    const { openedNative } = openFplEmbeddedWebView(targetUrl, mode);
    if (!openedNative) {
      // On Web preview (outside Android APK), open the built-in Live FPL Game Browser tab
      openSettings('browser');
    }
  };

  loadedBundleRef.current = handleLoadedBundle;

  const currentLineupPicks: FplLineupPickInput[] =
    starterIds.length === 11 && benchIds.length === 4
      ? [...starterIds, ...benchIds].map((id, idx) => ({
          element: id,
          position: idx + 1,
          is_captain: id === captainId,
          is_vice_captain: id === viceCaptainId,
        }))
      : [];

  // Current Team vs Optimized Team expected points (instant Before/After comparison in /team)
  const currentTeamXp = (() => {
    let total = 0;
    for (const id of starterIds) {
      const p = playerById.get(id);
      if (!p) continue;
      total += calcPlayerXp(p, rankMode) * (id === captainId ? 2 : 1);
    }
    return Number(total.toFixed(1));
  })();
  const optimizedTeamXp = optimalXi ? Number(optimalXi.totalXp.toFixed(1)) : currentTeamXp;
  const optimizeDeltaXp = Number((optimizedTeamXp - currentTeamXp).toFixed(1));

  const handleConfirmOptimization = () => {
    if (!optimalXi) return;
    if (!window.confirm('سيتم تغيير تشكيلتك والقائد. موافق؟')) return;
    const current = activeAccountRef.current;
    if (current) {
      const updated: FplAccountState = {
        ...current,
        formation: optimalXi.formation,
        starterIds: optimalXi.starters.map((p) => p.id),
        benchIds: optimalXi.bench.map((p) => p.id),
        captainId: optimalXi.captain.id,
        viceCaptainId: optimalXi.viceCaptain.id,
      };
      skipNextCloudSaveRef.current = true;
      setAccounts((prev) =>
        prev.map((acc) => (acc.id === current.id ? updated : acc))
      );
      setOptimizePreviewOpen(false);
      void flushSaveAccountNow(updated, 'تم تأكيد وحفظ التشكيلة المحسّنة وتعيين أفضل قائد.');
      return;
    }
    handleAutoOptimizeTeam();
    setOptimizePreviewOpen(false);
    showToast('تم تأكيد وحفظ التشكيلة المحسّنة وتعيين أفضل قائد.');
  };

  const handleQuickAddFromScout = (inId: number) => {
    const target = playerById.get(inId);
    if (!target) return;
    if (starterIds.includes(inId) || benchIds.includes(inId)) {
      navigateTo('team');
      return;
    }
    const samePos = squadPlayers
      .filter((p) => p.pos === target.pos)
      .sort((a, b) => calcPlayerXp(a, rankMode) - calcPlayerXp(b, rankMode));
    const weakest = samePos[0];
    if (weakest) {
      if (!window.confirm(`استبدال ${weakest.webName} بـ ${target.webName} في تشكيلتك؟`)) return;
      handleReplaceSquadPlayer(weakest.id, inId, false);
      showToast(`تمت إضافة ${target.webName} مكان ${weakest.webName}.`);
    }
    navigateTo('team');
  };

  const navItems: Array<{ id: AppRoute; label: string; icon: React.ReactNode }> = [
    { id: 'today', label: 'الرئيسية', icon: <Home size={18} /> },
    { id: 'team', label: 'تشكيلتي', icon: <Shield size={18} /> },
    { id: 'predictions', label: 'التوقعات', icon: <Sparkles size={18} /> },
    { id: 'scout', label: 'الاستكشاف', icon: <Search size={18} /> },
    { id: 'fixtures', label: 'المباريات', icon: <CalendarDays size={18} /> },
  ];

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex flex-col" dir="rtl">
      {/* Minimal Glass Top Bar: Data status dot (popover on click) + ONE single icon (Settings & Account) */}
      <header className="sticky top-0 z-40 glass-bar border-b pt-[var(--safe-area-inset-top)]">
        <div className="max-w-5xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-3">
          {/* Brand + Data Status Dot */}
          <div className="flex items-center gap-3 min-w-0" ref={statusPopoverRef}>
            <button
              type="button"
              onClick={() => navigateTo('today')}
              className="flex items-center gap-2 cursor-pointer shrink-0"
            >
              <span className="font-black text-base tracking-tight text-white">
                FPL <span className="text-[#10B981]">Edge</span>
              </span>
              {IS_DEV_VARIANT && (
                <span className="text-[10px] font-bold text-[#F59E0B] latin">DEV</span>
              )}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setStatusPopoverOpen((v) => !v)}
                aria-label="حالة مصادر البيانات"
                title={
                  dataHealthy
                    ? `مصادر البيانات متصلة (${providersSummary})`
                    : `تحذير: بعض المصادر غير متصلة (${providersSummary})`
                }
                className="min-w-[36px] min-h-[36px] flex items-center justify-center gap-1.5 rounded-lg hover:bg-white/[0.06] transition cursor-pointer px-1.5"
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    dataHealthy ? 'bg-[#10B981]' : 'bg-[#EF4444]'
                  }`}
                />
                <span className="text-[11px] font-bold text-[var(--muted)] tabular-nums hidden sm:inline" dir="ltr">
                  {providersSummary}
                </span>
              </button>

              {statusPopoverOpen && (
                <div className="absolute right-0 top-full mt-2 w-72 glass-menu p-3.5 z-50 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                    <span className="text-xs font-black text-white">حالة البيانات والمصادر</span>
                    <button
                      type="button"
                      onClick={() => setStatusPopoverOpen(false)}
                      aria-label="إغلاق التفاصيل"
                      className="text-[var(--muted)] hover:text-white cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  <div className="space-y-1.5 text-[11.5px]">
                    {(sourcesStatus?.providers || []).map((prov) => {
                      const ok = prov.status === 'healthy' || prov.status === 'degraded';
                      return (
                        <div key={prov.provider} className="flex items-center justify-between gap-2">
                          <span dir="ltr" className="latin text-slate-200 truncate">
                            {prov.provider}
                          </span>
                          <span
                            className={`font-bold shrink-0 ${
                              ok ? 'text-[#10B981]' : 'text-[#EF4444]'
                            }`}
                          >
                            {ok ? 'متصل' : prov.lastError || 'غير متاح'}
                          </span>
                        </div>
                      );
                    })}
                    {!sourcesStatus && (
                      <div className="text-[var(--muted)]">جارٍ قراءة حالة المزودات...</div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleFullSync}
                    disabled={syncingSources}
                    className="btn-accent w-full min-h-[38px] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw size={13} className={syncingSources ? 'animate-spin' : ''} />
                    <span>{syncingSources ? 'جارٍ التحديث...' : 'تحديث البيانات الآن'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* ONE single icon: Settings & Account */}
          <button
            type="button"
            onClick={() => openSettings('account')}
            aria-label="الإعدادات والحساب"
            className="min-w-[44px] min-h-[44px] grid place-items-center rounded-xl text-slate-200 hover:bg-white/[0.06] hover:text-white transition cursor-pointer shrink-0"
          >
            <Settings size={20} />
          </button>
        </div>
      </header>

      {/* Transient feedback banner */}
      {planToast && (
        <div className="fixed top-[calc(var(--safe-area-inset-top)+4rem)] left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#10B981] text-[#05140E] text-xs font-black shadow-lg flex items-center gap-2 whitespace-nowrap">
          <CheckCircle2 size={15} />
          <span>{planToast}</span>
        </div>
      )}

      {/* Main Content — Strictly 4 Routes */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-5 pt-4 pb-24">
        {route === 'today' && (
          <TodayView
            bootstrap={bootstrap}
            squadPlayers={squadPlayers}
            starterIds={starterIds}
            captainId={captainId}
            bank={bank}
            freeTransfers={freeTransfers}
            rankMode={rankMode}
            optimalXi={optimalXi}
            topTransfers={topTransfers}
            hasLinkedEntry={Boolean(activeAccount?.entryId)}
            fplConnected={fplConnected}
            onSelectPlayer={setSelectedPlayer}
            onSetCaptain={(id) => {
              if (!window.confirm('تعيين هذا اللاعب قائداً لتشكيلتك؟')) return;
              handleSetCaptain(id);
              showToast('تم تحديث الكابتن.');
            }}
            onGoToTeam={(triggerCompare) => {
              setOptimizePreviewOpen(Boolean(triggerCompare));
              navigateTo('team');
            }}
            onGoToScout={(pos) => {
              if (pos && ['GKP', 'DEF', 'MID', 'FWD'].includes(pos)) {
                setScoutPosFilter(pos as PositionCode);
              } else {
                setScoutPosFilter('ALL');
              }
              navigateTo('scout');
            }}
            onGoToFixtures={() => navigateTo('fixtures')}
            onConnectFplAccount={() => handleOpenFplWebView(fplConnected ? 'relogin' : 'connect')}
            onApplyTransfersInFpl={() => handleOpenFplWebView('transfers')}
            onOpenEngine={(engine) => {
              setIntelSection(engine);
              setPredTab('intel');
              setPredNavKey((k) => k + 1);
              navigateTo('predictions');
            }}
          />
        )}

        {route === 'team' && (
          <div className="space-y-4">
            {/* Compact action row */}
            <section className="surface-card p-2.5 space-y-2">
              <div className="grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => setOptimizePreviewOpen((v) => !v)}
                  className="btn-accent min-h-[38px] px-1 text-[11px] font-black inline-flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Wand2 size={13} />
                  <span>تحسين</span>
                  {optimalXi && optimizeDeltaXp > 0.1 && (
                    <span dir="ltr" className="num bidi-isolate">+{optimizeDeltaXp.toFixed(1)}</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSyncEntryFromFpl(activeAccount?.entryId || 0)}
                  disabled={syncingFplEntry}
                  className="btn-ghost min-h-[38px] px-1 text-[11px] font-bold whitespace-nowrap"
                >
                  {syncingFplEntry ? 'جارٍ...' : 'مزامنة'}
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenFplWebView('transfers')}
                  className="btn-ghost min-h-[38px] px-1 text-[11px] font-bold whitespace-nowrap"
                >
                  التبديلات
                </button>
                <button
                  type="button"
                  onClick={() => void flushSaveAccountNow()}
                  className="btn-ghost min-h-[38px] px-1 text-[11px] font-bold whitespace-nowrap"
                >
                  حفظ
                </button>
              </div>

              {pendingFplBundle && activeAccount && pendingFplBundle.profile.id === activeAccount.entryId && (
                <div className="bg-[#F59E0B]/10 border border-[#F59E0B]/35 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 text-xs text-[#FCD34D] min-w-0">
                    <AlertCircle size={15} className="shrink-0" />
                    <span className="font-bold">
                      توجد تشكيلة أحدث من FPL (#{pendingFplBundle.profile.id}) تختلف عن التشكيلة المحلية.
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleLoadedBundle(pendingFplBundle)}
                      className="btn-accent px-3.5 min-h-[36px] text-xs font-black whitespace-nowrap"
                    >
                      تطبيق تشكيلة FPL
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingFplBundle(null)}
                      className="btn-ghost px-3 min-h-[36px] text-xs font-bold whitespace-nowrap"
                    >
                      تجاهل
                    </button>
                  </div>
                </div>
              )}

              {optimizePreviewOpen && optimalXi && (
                <div className="bg-[#0B0F14] border border-[#10B981]/35 rounded-xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-black text-[#10B981]">
                      <Sparkles size={14} />
                      <span>مقارنة فورية قبل / بعد التحسين</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOptimizePreviewOpen(false)}
                      className="text-xs text-[var(--muted)] hover:text-white cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-[#131A22] rounded-lg p-2">
                      <div className="text-[10.5px] text-[var(--muted)]">قبل</div>
                      <div dir="ltr" className="num font-bold text-base text-slate-200 tabular-nums">
                        {currentTeamXp.toFixed(1)}
                      </div>
                    </div>
                    <div className="bg-[#131A22] rounded-lg p-2">
                      <div className="text-[10.5px] text-[var(--muted)]">بعد</div>
                      <div dir="ltr" className="num font-black text-base text-[#10B981] tabular-nums">
                        {optimizedTeamXp.toFixed(1)}
                      </div>
                    </div>
                    <div className="bg-[#131A22] rounded-lg p-2">
                      <div className="text-[10.5px] text-[var(--muted)]">الفرق</div>
                      <div
                        dir="ltr"
                        className={`num font-black text-base tabular-nums ${
                          optimizeDeltaXp >= 0 ? 'text-[#F59E0B]' : 'text-[#EF4444]'
                        }`}
                      >
                        {optimizeDeltaXp >= 0 ? '+': ''}
                        {optimizeDeltaXp.toFixed(1)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                    <span>
                      التشكيلة المقترحة:{' '}
                      <strong className="text-white latin" dir="ltr">
                        {optimalXi.formation}
                      </strong>
                      <span className="mx-1.5 text-white/20">·</span>
                      القائد:{' '}
                      <strong className="text-[#F59E0B] latin" dir="ltr">
                        {optimalXi.captain.webName}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={handleConfirmOptimization}
                      className="btn-accent min-h-[40px] px-4 text-xs font-black"
                    >
                      تأكيد وحفظ التشكيلة
                    </button>
                  </div>
                </div>
              )}
            </section>

            <MyTeamView
              key={teamViewKey}
              linked={fplConnected || Boolean(activeAccount?.entryId)}
              bootstrap={bootstrap}
              squadPlayers={squadPlayers}
              starterIds={starterIds}
              benchIds={benchIds}
              captainId={captainId}
              viceCaptainId={viceCaptainId}
              formation={formation}
              bank={bank}
              freeTransfers={freeTransfers}
              rankMode={rankMode}
              manager={activeManagerBundle}
              rankThreats={rankThreats}
              onSetFormation={handleSetFormation}
              onSwapPlayers={handleSwapPlayers}
              onSetCaptain={handleSetCaptain}
              onSetViceCaptain={handleSetViceCaptain}
              onSelectPlayer={setSelectedPlayer}
              onAutoOptimizeTeam={handleConfirmOptimization}
              onResetDefaultSquad={handleResetDefaultSquad}
              onOpenConnectModal={() => openSettings('account')}
              onReplaceSquadPlayer={(outId, inId) =>
                handleReplaceSquadPlayer(outId, inId, false)
              }
              onSimulateThreatSwap={() => {
                setOptimizePreviewOpen(true);
                navigateTo('team');
              }}
              aiRecommendedSquad={optimalXi}
              onApplyAiRecommended={handleConfirmOptimization}
            />
          </div>
        )}

        {route === 'predictions' && (
          <PredictionsView
            key={predNavKey}
            initialTab={predTab}
            initialEngine={intelSection}
            onGoToTeam={() => navigateTo('team')}
            onGoToScout={() => navigateTo('scout')}
            bootstrap={bootstrap}
            manager={activeManagerBundle}
            activeEntryId={activeAccount?.entryId || 0}
            squadStarterIds={starterIds}
            squadBenchIds={benchIds}
            captainId={captainId}
            viceCaptainId={viceCaptainId}
            formation={formation}
            onOpenConnectModal={() => openSettings('account')}
          />
        )}

        {route === 'scout' && (
          <ScoutView
            bootstrap={bootstrap}
            squadIds={[...starterIds, ...benchIds]}
            rankMode={rankMode}
            initialPosFilter={scoutPosFilter}
            onSelectPlayer={setSelectedPlayer}
            onAddToTeam={handleQuickAddFromScout}
          />
        )}

        {route === 'fixtures' && <FixturesView bootstrap={bootstrap} />}
      </main>

      {/* Fixed Glass Bottom Navigation — EXACTLY 4 Routes */}
      <nav
        aria-label="التنقل الرئيسي"
        className="fixed bottom-0 inset-x-0 z-40 glass-bar border-t pb-[var(--safe-area-inset-bottom)]"
      >
        <div className="max-w-5xl mx-auto grid grid-cols-5 h-16">
          {navItems.map((item) => {
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  // tapping "my team" again always returns to the user's own squad
                  if (item.id === 'team') setTeamViewKey((k) => k + 1);
                  navigateTo(item.id);
                }}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-bold transition cursor-pointer min-h-[44px] ${
                  active ? 'text-[#10B981]' : 'text-[var(--muted)] hover:text-slate-200'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* STRICTLY 3 MODALS: 1) PlayerModal (merged w/ Upside) 2) ConflictResolutionModal 3) AuthSettingsModal */}
      {selectedPlayer && (
        <PlayerModal
          player={selectedPlayer}
          rankMode={rankMode}
          isWatchlisted={watchlist.includes(selectedPlayer.id)}
          onToggleWatchlist={(id) =>
            updateActiveAccount((acc) => ({
              ...acc,
              watchlist: acc.watchlist.includes(id)
                ? acc.watchlist.filter((x) => x !== id)
                : [id, ...acc.watchlist].slice(0, 60),
            }))
          }
          onAddCompare={(id) => {
            updateActiveAccount((acc) => ({
              ...acc,
              compareIds: acc.compareIds.includes(id)
                ? acc.compareIds
                : [...acc.compareIds, id].slice(-4),
            }));
            setSelectedPlayer(null);
            navigateTo('scout');
          }}
          onSimulateTransferOut={() => {
            setSelectedPlayer(null);
            setOptimizePreviewOpen(true);
            navigateTo('team');
          }}
          onSimulateTransferIn={(inId) => {
            setSelectedPlayer(null);
            handleQuickAddFromScout(inId);
          }}
          onClose={() => setSelectedPlayer(null)}
        />
      )}

      {pendingConflict && (
        <ConflictResolutionModal
          expectedAccountId={pendingConflict.expectedAccountId}
          returnedProfile={pendingConflict.returnedProfile}
          alreadyExistsLocally={pendingConflict.alreadyExistsLocally}
          busy={conflictBusy}
          onResolveAsNew={async () => {
            setConflictBusy(true);
            try {
              if (pendingConflict.bundle) {
                handleLoadedBundle(pendingConflict.bundle);
              }
              setPendingConflict(null);
            } finally {
              setConflictBusy(false);
            }
          }}
          onCancel={() => setPendingConflict(null)}
        />
      )}

      {settingsModalOpen && (
        <AuthSettingsModal
          initialSection={settingsInitialSection}
          user={user}
          authLoading={authLoading}
          cloudSyncStatus={cloudSyncStatus}
          accounts={accounts}
          activeAccountId={activeAccount?.id || activeAccountId}
          currentEntryId={activeAccount?.entryId || null}
          currentGw={bootstrap.currentGw}
          initialExpandJsonImport={settingsExpandJson}
          fplConnected={fplConnected}
          activeRoute={ROUTE_PATHS[route]}
          providersSummary={providersSummary}
          currentLineupPicks={currentLineupPicks}
          onOpenFplWebView={(mode) => {
            setSettingsModalOpen(false);
            handleOpenFplWebView(mode);
          }}
          onGoogleSignIn={async (forceSelect = true) => {
            await signInWithGoogleAccount(forceSelect);
          }}
          onGoogleSignOut={async () => {
            await signOutAccount();
          }}
          onSwitchUser={() => {
            setSettingsModalOpen(false);
            setSignedIn(false);
          }}
          onSwitchAccountSlot={handleSwitchAccountSlot}
          onCreateAccountSlot={handleCreateAccountSlot}
          onDeleteAccountSlot={handleDeleteAccountSlot}
          onLoadedManagerBundle={handleLoadedBundle}
          onImportPicksJson={handleImportPicksJson}
          onForceCloudRefresh={handleForceCloudRefresh}
          onServerSaved={loadInitialData}
          onClose={() => setSettingsModalOpen(false)}
        />
      )}
    </div>
  );
}
