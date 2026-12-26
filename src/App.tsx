import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Flame,
  History,
  KeyRound,
  LayoutDashboard,
  Link2,
  LogIn,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Target,
  UploadCloud,
  Users,
  Wand2,
} from 'lucide-react';
import type {
  BootstrapPayload,
  FormationString,
  ManagerBundle,
  ManagerPick,
  OptimalSquadResult,
  Player,
  RankMode,
  SquadUpgradePlan,
  TabId,
} from './types/fpl';
import {
  FORMATIONS,
  RANK_MODE_LABELS,
  buildDefaultEliteSquad,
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
  reloadCurrentUser,
  resendVerificationEmail,
  sanitizeAccountId,
  saveCloudFplAccount,
  setCloudActiveAccountId,
  signInWithGoogleAccount,
  signOutAccount,
  testFirestoreConnection,
  type FplAccountState,
  type User,
} from './firebase';
import {
  DashboardView,
  MyTeamView,
  PlayerExplorerView,
  TransfersView,
} from './components/DashboardAndTeamViews';
import {
  AnalyticsView,
  ComparisonView,
  ConnectAccountModal,
  HistoryView,
  OptimizerView,
} from './components/ResearchAndOptimizerViews';
import { BreakoutEngineView } from './components/BreakoutEngineView';
import { BacktestView } from './components/BacktestView';
import { SeasonDecisionView } from './components/SeasonDecisionView';
import { EplOracleView } from './components/EplOracleView';
import { DataHealthView } from './components/DataHealthView';
import { PlayerModal } from './components/PlayerModal';
import { AuthAccountModal } from './components/AuthAccountModal';
import { ServerSettingsModal } from './components/ServerSettingsModal';
import { FirstVisitGuide, GlossaryModal } from './components/UxHelpers';
import { DeadlineCountdown } from './components/DeadlineCountdown';
import { UpsideDrawer } from './components/UpsideDrawer';
import { LoginGatePage } from './components/LoginGatePage';
import { apiFetch } from './utils/apiClient';
import { APP_COPY, IS_DEV_VARIANT } from './config/appVariant';

const LOCAL_STORAGE_KEY = 'fpl_edge_accounts_v2';
const ONBOARDING_DISMISS_KEY = 'fpl_edge_onboarding_dismissed_v1';
const ENTERED_ONCE_KEY = 'fpl_edge_entered_once_v1';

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

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [sourcesStatus, setSourcesStatus] = useState<SourcesSummary | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [syncingSources, setSyncingSources] = useState(false);

  // Navigation & Sub-tabs
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [dashboardSubTab, setDashboardSubTab] = useState<'overview' | 'history'>('overview');
  const [playersSubTab, setPlayersSubTab] = useState<'explorer' | 'compare'>('explorer');
  const [optimizerSubTab, setOptimizerSubTab] = useState<'upgrades' | 'transfers' | 'wildcard'>('upgrades');
  const [analyticsSubTab, setAnalyticsSubTab] = useState<'analytics' | 'backtest' | 'data-health'>('analytics');
  const [inspectEspnEventId, setInspectEspnEventId] = useState<string | null>(null);

  // Navigation & Account Dropdowns + Modals
  const [navMenuOpen, setNavMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const navMenuRef = useRef<HTMLDivElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [upsideDrawerOpen, setUpsideDrawerOpen] = useState(false);
  const [planToast, setPlanToast] = useState<string | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ONBOARDING_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [simOutId, setSimOutId] = useState<number | null>(null);
  const [simInId, setSimInId] = useState<number | null>(null);
  // First-time / reopened login & official game-server connection gate
  const [showLoginGate, setShowLoginGate] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ENTERED_ONCE_KEY) !== '1';
    } catch {
      return false;
    }
  });
  // Optional FPL live session bridge — STRICTLY in React memory (never persisted or logged)
  const [fplLiveSession, setFplLiveSession] = useState<{
    cookie: string;
    entryId: number;
    playerName: string;
  } | null>(null);
  const [pushingLineup, setPushingLineup] = useState(false);

  useEffect(() => {
    if (!navMenuOpen && !accountMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        navMenuOpen &&
        navMenuRef.current &&
        !navMenuRef.current.contains(e.target as Node)
      ) {
        setNavMenuOpen(false);
      }
      if (
        accountMenuOpen &&
        accountMenuRef.current &&
        !accountMenuRef.current.contains(e.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNavMenuOpen(false);
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [navMenuOpen, accountMenuOpen]);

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
    testFirestoreConnection();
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

  // Silently fetch Entry bundle when switching to an account with an Entry ID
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
        }
      })
      .catch(() => {
        // Cloud IP may be blocked by FPL; keep local picks cleanly
      });
    return () => {
      cancelled = true;
    };
  }, [activeAccount, managerBundlesByEntryId]);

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
      setActiveTab('team');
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
      setActiveTab('team');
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
      setActiveTab('team');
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
      const sortedPicks = [...bundle.picks].sort((a, b) => a.position - b.position);
      const nextStarters = sortedPicks
        .filter((p) => p.position <= 11 && playerById.has(p.element))
        .map((p) => p.element);
      const nextBench = sortedPicks
        .filter((p) => p.position > 11 && playerById.has(p.element))
        .map((p) => p.element);
      if (nextStarters.length !== 11 || nextBench.length !== 4) return;

      const starterPlayers = nextStarters.map((id) => playerById.get(id)!);
      const inferredFormation = inferFormationFromStarters(starterPlayers) || '3-4-3';
      const capPick = sortedPicks.find((p) => p.isCaptain);
      const vicePick = sortedPicks.find((p) => p.isViceCaptain);

      updateActiveAccount((acc) => ({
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
      }));
    },
    [bootstrap, playerById, updateActiveAccount]
  );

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

        updateActiveAccount((acc) => ({
          ...acc,
          entryId: resolvedEntryId,
          managerName: resolvedTeamName,
          formation: inferredFormation,
          starterIds: nextStarters,
          benchIds: nextBench,
          bank: resolvedBank,
          captainId: capPick?.element || nextStarters[0],
          viceCaptainId: vicePick?.element || nextStarters[1] || nextStarters[0],
        }));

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
    [bootstrap, playerById, activeAccount, updateActiveAccount]
  );

  // Multi-Account Portfolio Handlers
  const handleSwitchAccountSlot = useCallback(
    (nextId: string) => {
      if (!accounts.some((a) => a.id === nextId)) return;
      skipNextCloudSaveRef.current = true;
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

  // Loading & Error Gates
  if (bootLoading && !bootstrap) {
    return (
      <div className="min-h-screen bg-[#0B0F14] text-slate-100 grid place-items-center p-4" dir="rtl">
        <div className="surface-card max-w-md w-full p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#10B981]/15 border border-[#10B981]/35 grid place-items-center mx-auto text-[#10B981]">
            <RefreshCw size={22} className="animate-spin" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-black text-white">{APP_COPY.loadingTitle}</h1>
            <p className="text-xs text-[var(--muted)]">
              نجمع بيانات المباريات واللاعبين من خمسة مصادر ونحسب توقعات النقاط. قد يستغرق هذا دقيقة...
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (bootError || !bootstrap) {
    return (
      <div className="min-h-screen bg-[#0B0F14] text-slate-100 grid place-items-center p-4" dir="rtl">
        <div className="surface-card max-w-md w-full p-6 text-center space-y-4">
          <h1 className="text-lg font-black text-white">تعذر الاتصال ببيانات الموسم</h1>
          <p className="text-xs text-[var(--red)]">{bootError || 'خطأ غير معروف'}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={loadInitialData}
              className="btn-accent px-5 py-2.5 text-xs inline-flex items-center gap-2"
            >
              <RefreshCw size={14} />
              إعادة المحاولة
            </button>
            <button
              onClick={() => setServerModalOpen(true)}
              className="btn-ghost px-4 py-2.5 text-xs inline-flex items-center gap-2"
            >
              <Server size={14} />
              إعدادات الخادم
            </button>
          </div>
        </div>
        {serverModalOpen && (
          <ServerSettingsModal
            onSaved={loadInitialData}
            onClose={() => setServerModalOpen(false)}
          />
        )}
      </div>
    );
  }

  // Strictly 5 primary segmented rail tabs (per design specification)
  type RailId = 'dashboard' | 'team' | 'oracle' | 'analytics' | 'history';
  const railTabs: Array<{ id: RailId; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: 'القيادة', icon: <LayoutDashboard size={15} /> },
    { id: 'team', label: 'التشكيلة', icon: <Briefcase size={15} /> },
    { id: 'oracle', label: 'التوقعات', icon: <Target size={15} /> },
    { id: 'analytics', label: 'التحليلات', icon: <BarChart3 size={15} /> },
    { id: 'history', label: 'السجل', icon: <History size={15} /> },
  ];

  const activeRailId: RailId =
    activeTab === 'dashboard'
      ? dashboardSubTab === 'history'
        ? 'history'
        : 'dashboard'
      : activeTab === 'team'
      ? 'team'
      : activeTab === 'oracle'
      ? 'oracle'
      : 'analytics';

  const handleSelectRailTab = (id: RailId) => {
    setNavMenuOpen(false);
    setAccountMenuOpen(false);
    if (id === 'dashboard') {
      setDashboardSubTab('overview');
      setActiveTab('dashboard');
    } else if (id === 'history') {
      setDashboardSubTab('history');
      setActiveTab('dashboard');
    } else {
      setActiveTab(id);
    }
  };

  const extraToolItems: Array<{ id: TabId; label: string; desc: string; icon: React.ReactNode }> = [
    { id: 'players', label: 'اللاعبون والمقارنة', desc: 'استكشاف ومراقبة اللاعبين', icon: <Search size={14} /> },
    { id: 'optimizer', label: 'بناء التشكيلة المثالية', desc: 'الانتقالات وخطط التطوير', icon: <Wand2 size={14} /> },
    { id: 'breakout', label: 'مرصد التألق', desc: 'اللاعبون المرشحون للانفجار', icon: <Flame size={14} /> },
    { id: 'season', label: 'قرار الموسم', desc: 'تقييم الاستراتيجيات والرقائق', icon: <Sparkles size={14} /> },
  ];

  const isToolSection =
    activeTab === 'analytics' ||
    activeTab === 'players' ||
    activeTab === 'optimizer' ||
    activeTab === 'breakout' ||
    activeTab === 'season';

  const reachableProvidersCount = sourcesStatus?.reachableProviders ?? 0;
  const totalProvidersCount = sourcesStatus?.totalProviders || 5;

  const handleEnterApp = () => {
    setShowLoginGate(false);
    try {
      localStorage.setItem(ENTERED_ONCE_KEY, '1');
    } catch {
      // ignore storage limits
    }
  };

  const handleApplyOptimalWithFeedback = () => {
    handleAutoOptimizeTeam();
    setPlanToast('تم تطبيق الخطة المقترحة وتعيين القائد على تشكيلتك.');
    window.setTimeout(() => setPlanToast(null), 3200);
  };

  const handlePushLiveLineup = async () => {
    if (!fplLiveSession || !activeAccount?.entryId) return;
    if (fplLiveSession.entryId !== activeAccount.entryId) {
      setPlanToast('الجلسة الحية لا تطابق رقم الفريق الحالي.');
      window.setTimeout(() => setPlanToast(null), 3600);
      return;
    }
    if (starterIds.length !== 11 || benchIds.length !== 4) {
      setPlanToast('تأكد من اكتمال 11 لاعباً أساسياً و4 بدلاء.');
      window.setTimeout(() => setPlanToast(null), 3600);
      return;
    }
    setPushingLineup(true);
    try {
      const picks = [
        ...starterIds.map((id, idx) => ({
          element: id,
          position: idx + 1,
          is_captain: id === captainId,
          is_vice_captain: id === viceCaptainId,
        })),
        ...benchIds.map((id, idx) => ({
          element: id,
          position: 12 + idx,
          is_captain: false,
          is_vice_captain: false,
        })),
      ];
      const res = await apiFetch(`/api/fpl/live/lineup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'FPL-EDGE',
          'X-FPL-Session': fplLiveSession.cookie,
        },
        body: JSON.stringify({
          entryId: fplLiveSession.entryId,
          picks,
          chip: null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({} as { message?: string; error?: string }));
        throw new Error(err.message || err.error || 'تعذر حفظ التشكيلة على خادم FPL.');
      }
      setPlanToast('تم رفع التشكيلة والشارة بنجاح إلى خادم اللعبة الرسمي.');
      window.setTimeout(() => setPlanToast(null), 4000);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'تعذر الاتصال بخادم اللعبة.';
      setPlanToast(msg);
      window.setTimeout(() => setPlanToast(null), 4500);
    } finally {
      setPushingLineup(false);
    }
  };

  if (showLoginGate) {
    return (
      <LoginGatePage
        bootstrap={bootstrap}
        user={user}
        currentEntryId={activeAccount?.entryId || 0}
        fplSessionActive={Boolean(fplLiveSession)}
        fplSessionName={fplLiveSession?.playerName || null}
        onGoogleSignIn={async (forceSelect = true) => {
          await signInWithGoogleAccount(forceSelect);
        }}
        onLoadedBundle={(bundle) => {
          handleLoadedBundle(bundle);
          handleEnterApp();
        }}
        onFplSessionVerified={(info) => {
          setFplLiveSession(info);
          setPlanToast(`تم تفعيل الجلسة الحية للفريق #${info.entryId}.`);
          window.setTimeout(() => setPlanToast(null), 3500);
        }}
        onFplSessionClear={() => {
          setFplLiveSession(null);
          setPlanToast('تم إنهاء الجلسة الحية ومسحها من الذاكرة.');
          window.setTimeout(() => setPlanToast(null), 3000);
        }}
        onImportPicksJson={(rawJson, bankInput, entryIdHint, teamNameHint) => {
          const ok = handleImportPicksJson(rawJson, bankInput, entryIdHint, teamNameHint);
          if (ok) handleEnterApp();
          return ok;
        }}
        onContinueAsGuest={handleEnterApp}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex flex-col" dir="rtl">
      {/* Compact Single-Row Sticky Context Bar */}
      <header className="sticky top-0 z-50 bg-[#0B0F14] border-b border-white/[0.08]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-13 flex items-center justify-between gap-2 sm:gap-4">
          {/* Start Cluster: Brand + Single Source of Truth Season/GW */}
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <button
              type="button"
              onClick={() => handleSelectRailTab('dashboard')}
              className="flex items-center gap-2 text-start shrink-0 min-h-[44px] cursor-pointer"
            >
              <span className="w-8 h-8 rounded-lg bg-[#10B981]/15 border border-[#10B981]/35 grid place-items-center text-[#10B981] shrink-0">
                <Sparkles size={16} />
              </span>
              <span className="font-black text-sm sm:text-base tracking-tight text-white latin whitespace-nowrap">
                FPL <span className="text-[var(--accent)]">edge</span>
                {IS_DEV_VARIANT ? (
                  <span className="ms-1 text-[10px] font-bold text-[var(--muted)] align-middle">
                    dev
                  </span>
                ) : null}
              </span>
            </button>

            <span className="h-4 w-px bg-white/[0.12] shrink-0 hidden sm:block" aria-hidden="true" />

            {/* Season & GW Context — Single Source of Truth */}
            <div className="hidden md:flex items-center gap-2 text-xs text-[var(--muted)] whitespace-nowrap shrink-0">
              <span dir="ltr" className="num bidi-isolate text-slate-200 font-semibold">
                {bootstrap.seasonLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span dir="ltr" className="num bidi-isolate text-white font-bold">
                GW{bootstrap.currentGw} → GW{bootstrap.nextGw}
              </span>
            </div>
          </div>

          {/* Center/End: Compact GW (mobile) + Live Amber Countdown + Team/Account Button */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <span
              dir="ltr"
              className="md:hidden px-2 py-1 rounded-lg bg-[#111827] border border-white/[0.08] text-[10.5px] font-bold text-slate-200 num bidi-isolate whitespace-nowrap"
              title={`الجولة الحالية ${bootstrap.currentGw} والقادمة ${bootstrap.nextGw}`}
            >
              GW{bootstrap.currentGw}→{bootstrap.nextGw}
            </span>
            <div className="hidden sm:flex items-center">
              <DeadlineCountdown deadline={bootstrap.nextDeadline} compact />
            </div>

            <div className="relative" ref={accountMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setNavMenuOpen(false);
                  setAccountMenuOpen((prev) => !prev);
                }}
                aria-expanded={accountMenuOpen}
                aria-haspopup="menu"
                className={`min-h-[44px] px-3 sm:px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer ${
                  accountMenuOpen
                    ? 'border-[#10B981]/60 bg-[#10B981]/15 text-white'
                    : activeAccount?.entryId
                    ? 'border-white/[0.12] bg-[#111827] text-white hover:border-[#10B981]/50'
                    : 'border-[#10B981]/45 bg-[#111827] text-[#34D399] hover:border-[#10B981]'
                }`}
              >
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Account'}
                    className="w-5 h-5 rounded-full object-cover shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : activeAccount?.entryId ? (
                  <Users size={14} className="text-[#10B981] shrink-0" />
                ) : (
                  <Link2 size={14} className="text-[#10B981] shrink-0" />
                )}
                <span className="max-w-[96px] sm:max-w-[140px] truncate inline-flex items-center gap-1.5">
                  {fplLiveSession && (
                    <span
                      className="w-2 h-2 rounded-full bg-[#10B981] shrink-0"
                      title="جلسة حية مفعّلة في الذاكرة"
                    />
                  )}
                  {activeAccount?.entryId ? (
                    <span dir="ltr" className="num bidi-isolate">
                      #{activeAccount.entryId}
                    </span>
                  ) : user ? (
                    activeAccount?.label || user.displayName || 'حسابي'
                  ) : (
                    'ربط الفريق'
                  )}
                </span>
                <ChevronDown
                  size={14}
                  className={`text-[var(--muted)] shrink-0 transition-transform ${
                    accountMenuOpen ? 'rotate-180 text-[#10B981]' : ''
                  }`}
                />
              </button>

              {accountMenuOpen && (
                <div
                  role="menu"
                  aria-label="إدارة الفريق والحساب والإعدادات"
                  className="fixed sm:absolute top-[60px] sm:top-full inset-x-3 sm:inset-x-auto sm:end-0 sm:mt-2 sm:w-[320px] surface-menu p-3 z-[60] space-y-3 max-h-[calc(100vh-80px)] overflow-y-auto"
                >
                  {/* Season / GW + Mobile Countdown */}
                  <div className="md:hidden rounded-xl border border-white/[0.08] bg-[#131A22] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span dir="ltr" className="num bidi-isolate font-bold text-white">
                      GW{bootstrap.currentGw} → GW{bootstrap.nextGw}
                    </span>
                    <DeadlineCountdown deadline={bootstrap.nextDeadline} compact />
                  </div>

                  {/* Account Summary */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#131A22] p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {user
                          ? user.displayName || user.email || 'حساب Google متصل'
                          : 'زائر محلي'}
                      </div>
                      <div className="text-[11px] text-[var(--muted)] mt-0.5">
                        {activeAccount?.entryId ? (
                          <>
                            الفريق:{' '}
                            <span dir="ltr" className="num bidi-isolate text-slate-200 font-bold">
                              #{activeAccount.entryId}
                            </span>
                          </>
                        ) : (
                          'لم يتم ربط رقم فريق بعد'
                        )}
                      </div>
                    </div>
                    {user && (
                      <span
                        className={`text-[10.5px] font-bold shrink-0 ${
                          user.emailVerified ? 'text-[#10B981]' : 'text-[#F59E0B]'
                        }`}
                      >
                        {user.emailVerified ? 'متصل' : 'بانتظار التفعيل'}
                      </span>
                    )}
                  </div>

                  {/* Email Verification Strip (for new Email/Password accounts) */}
                  {user && !user.emailVerified && (
                    <div className="rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 p-2.5 space-y-2 text-[11px]">
                      <div className="text-[#F59E0B] font-bold leading-4">
                        فعّل بريدك الإلكتروني لتشغيل المزامنة السحابية الدائمة.
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await resendVerificationEmail();
                              setPlanToast('تم إعادة إرسال رابط التفعيل إلى بريدك.');
                              window.setTimeout(() => setPlanToast(null), 3500);
                            } catch {
                              setPlanToast('تعذر إرسال الرابط حالياً. انتظر قليلاً.');
                              window.setTimeout(() => setPlanToast(null), 3500);
                            }
                          }}
                          className="flex-1 min-h-[34px] rounded-lg border border-[#F59E0B]/40 bg-[#0B0F14] font-bold text-[#F59E0B] cursor-pointer"
                        >
                          إعادة إرسال
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const updated = await reloadCurrentUser().catch(() => null);
                            if (updated?.emailVerified) {
                              setUser(updated);
                              setAuthVerifyTick((t) => t + 1);
                              syncedUidRef.current = null;
                              setPlanToast('تم تفعيل البريد وتشغيل المزامنة السحابية.');
                            } else {
                              setPlanToast('لم يتم تأكيد البريد بعد — اضغط الرابط في رسالتك.');
                            }
                            window.setTimeout(() => setPlanToast(null), 3500);
                          }}
                          className="flex-1 min-h-[34px] rounded-lg bg-[#10B981] font-bold text-[#05140E] cursor-pointer"
                        >
                          تحققت الآن
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Active Live Session Banner (In-Memory Only) */}
                  {fplLiveSession && (
                    <div className="rounded-xl border border-[#10B981]/35 bg-[#10B981]/10 p-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0 text-[11px]">
                        <div className="font-bold text-[#34D399] inline-flex items-center gap-1">
                          <ShieldCheck size={13} />
                          <span>جلسة حية مفعّلة</span>
                        </div>
                        <div className="text-slate-300 truncate mt-0.5">
                          <span dir="ltr" className="num bidi-isolate">#{fplLiveSession.entryId}</span>
                          {fplLiveSession.playerName ? ` · ${fplLiveSession.playerName}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setFplLiveSession(null);
                          setPlanToast('تم إنهاء الجلسة الحية ومسحها من الذاكرة.');
                          window.setTimeout(() => setPlanToast(null), 3000);
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-white/[0.12] bg-[#0B0F14] text-[10.5px] font-bold text-slate-200 hover:text-white shrink-0 cursor-pointer"
                      >
                        إنهاء
                      </button>
                    </div>
                  )}

                  {/* Quick Actions */}
                  <div className="grid grid-cols-1 gap-1.5">
                    {fplLiveSession && fplLiveSession.entryId === activeAccount?.entryId && (
                      <button
                        type="button"
                        disabled={pushingLineup}
                        onClick={() => {
                          setAccountMenuOpen(false);
                          void handlePushLiveLineup();
                        }}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[#10B981] hover:bg-[#0EA571] disabled:opacity-60 text-xs font-black text-[#05140E] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2">
                          <UploadCloud size={14} />
                          {pushingLineup ? 'جارٍ الحفظ...' : 'حفظ التشكيلة على خادم FPL'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setShowLoginGate(true);
                      }}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#131A22] hover:bg-white/[0.06] border border-[#10B981]/30 text-xs font-bold text-white flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <KeyRound size={14} className="text-[#10B981]" />
                        صفحة الدخول
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        handleSelectRailTab('history');
                      }}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#131A22] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-bold text-white flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <History size={14} className="text-[#10B981]" />
                        توقعات تشكيلتي (السجل)
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setConnectModalOpen(true);
                      }}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#131A22] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-bold text-white flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Link2 size={14} className="text-[#10B981]" />
                        {activeAccount?.entryId ? 'تبديل أو تحديث الفريق' : 'ربط فريقي برقم الفريق'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setAuthModalOpen(true);
                      }}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#131A22] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-bold text-white flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        {user ? (
                          <Users size={14} className="text-[#10B981]" />
                        ) : (
                          <LogIn size={14} className="text-[var(--blue)]" />
                        )}
                        {user ? 'إدارة الحسابات السحابية' : 'تسجيل الدخول عبر Google'}
                      </span>
                      <span dir="ltr" className="text-[11px] text-[var(--muted)] num bidi-isolate">
                        {accounts.length}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setGlossaryOpen(true);
                      }}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#131A22] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-bold text-white flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <BookOpen size={14} className="text-[#10B981]" />
                        دليل المصطلحات
                      </span>
                    </button>
                  </div>

                  {/* Additional Analytical Tools */}
                  <div className="border-t border-white/[0.08] pt-2.5 space-y-1">
                    <div className="text-[11px] font-bold text-[var(--muted)] px-1 pb-0.5">
                      أدوات إضافية
                    </div>
                    {extraToolItems.map((tool) => (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          setActiveTab(tool.id);
                        }}
                        className={`w-full min-h-[44px] px-3 rounded-xl text-start flex items-center gap-2.5 text-xs transition cursor-pointer ${
                          activeTab === tool.id
                            ? 'bg-[#10B981]/15 text-[#34D399] font-bold'
                            : 'text-slate-200 hover:bg-white/[0.05]'
                        }`}
                      >
                        <span className="text-[#10B981] shrink-0">{tool.icon}</span>
                        <span className="min-w-0">
                          <span className="block font-bold">{tool.label}</span>
                          <span className="block text-[10.5px] text-[var(--muted)]">
                            {tool.desc}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Play Style Selector */}
                  <div className="border-t border-white/[0.08] pt-2.5 space-y-1.5">
                    <div className="text-[11px] font-bold text-[var(--muted)]">أسلوب الترشيح</div>
                    <div className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-white/[0.08] bg-[#0B0F14]">
                      {(['safe', 'balanced', 'upside'] as RankMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() =>
                            updateActiveAccount((acc) => ({ ...acc, rankMode: mode }))
                          }
                          className={`min-h-[38px] rounded-lg text-[11px] font-bold transition cursor-pointer ${
                            rankMode === mode
                              ? 'bg-[#10B981] text-[#05140E]'
                              : 'text-[var(--muted)] hover:text-white'
                          }`}
                        >
                          {RANK_MODE_LABELS[mode].label.split(' ')[0]}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Data Providers Sync */}
                  <div className="border-t border-white/[0.08] pt-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                      <Activity
                        size={13}
                        className={syncingSources ? 'animate-spin text-[var(--blue)]' : 'text-[#10B981]'}
                      />
                      <span>المصادر:</span>
                      <span dir="ltr" className="font-bold text-white num bidi-isolate">
                        {reachableProvidersCount}/{totalProvidersCount}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleFullSync()}
                      disabled={syncingSources}
                      className="btn-ghost px-3 min-h-[38px] text-[11px] font-bold inline-flex items-center gap-1.5"
                    >
                      <RefreshCw size={12} className={syncingSources ? 'animate-spin' : ''} />
                      <span>تحديث</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Fixed Bottom Navigation Bar — 5 Primary Tabs, Zero Horizontal Scroll */}
      <nav
        aria-label="التنقل الرئيسي"
        className="fixed bottom-0 inset-x-0 z-50 bg-[#0B0F14] border-t border-white/[0.08]"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="max-w-[720px] mx-auto grid grid-cols-5 h-[58px]">
          {railTabs.map((tab) => {
            const isActive = activeRailId === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectRailTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition cursor-pointer ${
                  isActive ? 'text-[#10B981]' : 'text-[var(--muted)] hover:text-white'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-3 h-[2px] rounded-b bg-[#10B981]"
                  />
                )}
                <span className="shrink-0">{tab.icon}</span>
                <span className="truncate max-w-full px-1">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Subtle Plan Applied Toast */}
      {planToast && (
        <div
          role="status"
          className="fixed bottom-[72px] left-1/2 -translate-x-1/2 z-[80] bg-[#111827] border border-[#10B981]/50 text-white px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap"
        >
          <CheckCircle2 size={15} className="text-[#10B981]" />
          <span>{planToast}</span>
        </div>
      )}

      {/* Dark Backdrop Scrim When Dropdown Menus Are Open */}
      {(navMenuOpen || accountMenuOpen) && (
        <div
          aria-hidden="true"
          onClick={() => {
            setNavMenuOpen(false);
            setAccountMenuOpen(false);
          }}
          className="fixed inset-0 bg-black/70 z-40"
        />
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 pt-3 sm:pt-4 pb-[76px]">
        {/* Compact Labeled Dropdown for the Analytics / Tools Cluster */}
        {isToolSection && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)] w-full sm:w-auto">
              <BarChart3 size={14} className="text-[#10B981] shrink-0" />
              <span className="whitespace-nowrap shrink-0">القسم التحليلي:</span>
              <select
                aria-label="القسم التحليلي"
                value={activeTab}
                onChange={(e) => setActiveTab(e.target.value as TabId)}
                className="input-dark px-3 text-xs font-bold text-white flex-1 sm:min-w-[220px]"
              >
                <option value="analytics">المؤشرات والمصادر والخرائط الحرارية</option>
                <option value="players">اللاعبون والمقارنة</option>
                <option value="optimizer">المُحسِّن والانتقالات</option>
                <option value="breakout">مرصد التألق</option>
                <option value="season">قرار الموسم</option>
              </select>
            </label>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <DashboardView
            bootstrap={bootstrap}
            manager={activeManagerBundle}
            squadPlayers={squadPlayers}
            optimalXi={optimalXi}
            topTransfers={topTransfers}
            rankThreats={rankThreats}
            rankMode={rankMode}
            bank={bank}
            freeTransfers={freeTransfers}
            subTab={dashboardSubTab}
            onSetSubTab={setDashboardSubTab}
            historySlot={
              <HistoryView
                bootstrap={bootstrap}
                manager={activeManagerBundle}
                activeEntryId={activeAccount?.entryId || undefined}
                squadStarterIds={starterIds}
                squadBenchIds={benchIds}
                captainId={captainId}
                viceCaptainId={viceCaptainId}
                formation={formation}
                onOpenConnectModal={() => setConnectModalOpen(true)}
              />
            }
            onNavigate={setActiveTab}
            onOpenTransferSim={(outId, inId) => {
              setSimOutId(outId);
              setSimInId(inId);
              setOptimizerSubTab('transfers');
              setActiveTab('optimizer');
            }}
            onInspectEspnMatch={(eventId) => {
              setInspectEspnEventId(eventId);
              setAnalyticsSubTab('data-health');
              setActiveTab('analytics');
            }}
            onOpenDataHealth={() => {
              setAnalyticsSubTab('data-health');
              setActiveTab('analytics');
            }}
            onSelectPlayer={setSelectedPlayer}
            onOpenConnectModal={() => setConnectModalOpen(true)}
            onApplyOptimalPlan={handleApplyOptimalWithFeedback}
            onOpenUpsideDrawer={() => setUpsideDrawerOpen(true)}
          />
        )}

        {!onboardingDismissed && activeTab === 'dashboard' && dashboardSubTab === 'overview' && (
          <div className="mt-4">
            <FirstVisitGuide
              hasEntryId={Boolean(activeAccount?.entryId)}
              onNavigate={setActiveTab}
              onOpenConnect={() => setConnectModalOpen(true)}
              onOpenGlossary={() => setGlossaryOpen(true)}
              onDismiss={() => {
                setOnboardingDismissed(true);
                try {
                  localStorage.setItem(ONBOARDING_DISMISS_KEY, '1');
                } catch {
                  // ignore storage limits
                }
              }}
            />
          </div>
        )}

        {activeTab === 'team' && (
          <MyTeamView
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
            onAutoOptimizeTeam={handleAutoOptimizeTeam}
            onResetDefaultSquad={handleResetDefaultSquad}
            onOpenConnectModal={() => setConnectModalOpen(true)}
            onReplaceSquadPlayer={(outId, inId) =>
              handleReplaceSquadPlayer(outId, inId, false)
            }
            onSimulateThreatSwap={(outId, inId) => {
              setSimOutId(outId);
              setSimInId(inId);
              setOptimizerSubTab('transfers');
              setActiveTab('optimizer');
            }}
            aiRecommendedSquad={optimalXi}
            onApplyAiRecommended={
              optimalXi ? () => handleApplyOptimalLineup(optimalXi) : undefined
            }
          />
        )}

        {activeTab === 'players' && (
          <PlayerExplorerView
            bootstrap={bootstrap}
            rankMode={rankMode}
            watchlist={watchlist}
            compareIds={compareIds}
            subTab={playersSubTab}
            onSetSubTab={setPlayersSubTab}
            compareSlot={
              <ComparisonView
                bootstrap={bootstrap}
                compareIds={compareIds}
                rankMode={rankMode}
                onAddCompare={(id) =>
                  updateActiveAccount((acc) => ({
                    ...acc,
                    compareIds: acc.compareIds.includes(id)
                      ? acc.compareIds
                      : [...acc.compareIds, id].slice(-4),
                  }))
                }
                onRemoveCompare={(id) =>
                  updateActiveAccount((acc) => ({
                    ...acc,
                    compareIds: acc.compareIds.filter((x) => x !== id),
                  }))
                }
                onSelectPlayer={setSelectedPlayer}
              />
            }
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
              setPlayersSubTab('compare');
            }}
            onSelectPlayer={setSelectedPlayer}
          />
        )}

        {activeTab === 'optimizer' && (
          <OptimizerView
            bootstrap={bootstrap}
            squadPlayers={squadPlayers}
            starterIds={starterIds}
            bank={bank}
            freeTransfers={freeTransfers}
            rankMode={rankMode}
            subTab={optimizerSubTab}
            onSetSubTab={setOptimizerSubTab}
            onSetFreeTransfers={(ft) =>
              updateActiveAccount((acc) => ({
                ...acc,
                freeTransfers: Math.max(0, Math.min(5, Math.round(ft))),
              }))
            }
            transfersSlot={
              <TransfersView
                bootstrap={bootstrap}
                squadPlayers={squadPlayers}
                bank={bank}
                freeTransfers={freeTransfers}
                rankMode={rankMode}
                simOutId={simOutId}
                simInId={simInId}
                onSetSimOut={setSimOutId}
                onSetSimIn={setSimInId}
                onSetFreeTransfers={(ft) =>
                  updateActiveAccount((acc) => ({
                    ...acc,
                    freeTransfers: Math.max(0, Math.min(5, Math.round(ft))),
                  }))
                }
                onApplyTransfer={(outId, inId) => {
                  handleReplaceSquadPlayer(outId, inId, true);
                  setActiveTab('team');
                }}
                onSelectPlayer={setSelectedPlayer}
              />
            }
            onApplyOptimalLineup={handleApplyOptimalLineup}
            onApplyUpgradePlan={handleApplyUpgradePlan}
            onApplyWildcardSquad={handleApplyWildcardSquad}
            onSelectPlayer={setSelectedPlayer}
          />
        )}

        {activeTab === 'breakout' && (
          <BreakoutEngineView
            bootstrap={bootstrap}
            onSelectPlayer={setSelectedPlayer}
            onSimulateTransferIn={(inId) => {
              const target = playerById.get(inId);
              if (target) {
                const samePos = squadPlayers
                  .filter((p) => p.pos === target.pos)
                  .sort(
                    (a, b) =>
                      getModeRankScore(a, rankMode, 3) -
                      getModeRankScore(b, rankMode, 3)
                  );
                setSimOutId(samePos[0]?.id ?? null);
              }
              setSimInId(inId);
              setOptimizerSubTab('transfers');
              setActiveTab('optimizer');
            }}
          />
        )}

        {activeTab === 'season' && <SeasonDecisionView />}

        {activeTab === 'oracle' && <EplOracleView />}

        {activeTab === 'analytics' && (
          <AnalyticsView
            bootstrap={bootstrap}
            rankMode={rankMode}
            subTab={analyticsSubTab}
            onSetSubTab={setAnalyticsSubTab}
            backtestSlot={
              <BacktestView
                bootstrap={bootstrap}
                user={user}
                activeAccountId={activeAccount?.id || activeAccountId}
                activeAccountLabel={activeAccount?.label || 'فريقي الأساسي'}
                starterIds={starterIds}
                benchIds={benchIds}
                captainId={captainId}
                viceCaptainId={viceCaptainId}
                optimalXi={optimalXi}
              />
            }
            dataHealthSlot={
              <DataHealthView
                initialInspectEventId={inspectEspnEventId}
                onClearInspectEventId={() => setInspectEspnEventId(null)}
              />
            }
            onSelectPlayer={setSelectedPlayer}
          />
        )}
      </main>

      {/* Modals */}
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
            setPlayersSubTab('compare');
            setActiveTab('players');
          }}
          onSimulateTransferOut={(outId) => {
            const outP = playerById.get(outId);
            setSimOutId(outId);
            if (outP && simInId) {
              const inP = playerById.get(simInId);
              if (!inP || inP.pos !== outP.pos) {
                setSimInId(null);
              }
            }
            setSelectedPlayer(null);
            setOptimizerSubTab('transfers');
            setActiveTab('optimizer');
          }}
          onSimulateTransferIn={(inId) => {
            const p = playerById.get(inId);
            if (p) {
              const samePos = squadPlayers
                .filter((s) => s.pos === p.pos)
                .sort(
                  (a, b) =>
                    getModeRankScore(a, rankMode, 3) -
                    getModeRankScore(b, rankMode, 3)
                );
              setSimOutId(samePos[0]?.id ?? null);
            }
            setSimInId(inId);
            setSelectedPlayer(null);
            setOptimizerSubTab('transfers');
            setActiveTab('optimizer');
          }}
          onClose={() => setSelectedPlayer(null)}
        />
      )}

      {connectModalOpen && (
        <ConnectAccountModal
          bootstrap={bootstrap}
          currentEntryId={activeAccount?.entryId || null}
          onLoadedBundle={handleLoadedBundle}
          onImportPicksJson={handleImportPicksJson}
          onClose={() => setConnectModalOpen(false)}
        />
      )}

      {authModalOpen && (
        <AuthAccountModal
          user={user}
          authLoading={authLoading}
          cloudSyncStatus={cloudSyncStatus}
          accounts={accounts}
          activeAccountId={activeAccount?.id || activeAccountId}
          onGoogleSignIn={async (forceSelect = true) => {
            await signInWithGoogleAccount(forceSelect);
          }}
          onGoogleSignOut={async () => {
            setFplLiveSession(null);
            await signOutAccount();
          }}
          onSwitchAccountSlot={handleSwitchAccountSlot}
          onCreateAccountSlot={handleCreateAccountSlot}
          onDeleteAccountSlot={handleDeleteAccountSlot}
          onOpenConnectEntryModal={() => setConnectModalOpen(true)}
          onOpenServerSettings={() => {
            setAuthModalOpen(false);
            setServerModalOpen(true);
          }}
          onClose={() => setAuthModalOpen(false)}
        />
      )}

      {serverModalOpen && (
        <ServerSettingsModal
          onSaved={loadInitialData}
          onClose={() => setServerModalOpen(false)}
        />
      )}

      {glossaryOpen && <GlossaryModal onClose={() => setGlossaryOpen(false)} />}

      <UpsideDrawer
        open={upsideDrawerOpen}
        onClose={() => setUpsideDrawerOpen(false)}
        bootstrap={bootstrap}
        manager={activeManagerBundle}
        squadPlayers={squadPlayers}
        optimalXi={optimalXi}
        rankMode={rankMode}
        syncingSources={syncingSources}
        onSync={handleFullSync}
        onOpenHistory={() => {
          setDashboardSubTab('history');
          setActiveTab('dashboard');
        }}
        onSelectPlayer={setSelectedPlayer}
      />
    </div>
  );
}
