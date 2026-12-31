import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Globe,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  Upload,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type { ManagerBundle } from '../types/fpl';
import { apiFetch, isAndroidApkRuntime } from '../utils/apiClient';
import {
  FPL_URLS,
  hasNativeFplBridge,
  requestNativeApplyLineup,
  requestNativeFplLogin,
  requestNativeLiveSquadSync,
  type FplLineupPickInput,
} from '../utils/fplBridge';

interface ConnectionProbeState {
  loading: boolean;
  directReachable: boolean;
  statusCode: number | null;
  reason: string;
  checkedAt: number | null;
}

interface ApiBrowserResponse {
  ok: boolean;
  status: number;
  latencyMs: number;
  url: string;
  serverHeader?: string;
  contentType?: string;
  blocked?: boolean;
  truncated?: boolean;
  previewText: string;
  message?: string;
}

interface CompanionSessionState {
  token: string;
  mode: 'sync' | 'apply_lineup';
  bookmarklet: string;
  expiresAt: number;
  status: 'waiting' | 'ready' | 'applied' | 'cancelled' | 'expired';
  message?: string;
}

const DEFAULT_API_SHORTCUTS = (entryId: number | null, gw: number) => [
  { label: 'فريقي', url: FPL_URLS.myTeam, kind: 'page' as const },
  { label: 'التبديلات', url: FPL_URLS.transfers, kind: 'page' as const },
  { label: 'Bootstrap API', url: 'https://fantasy.premierleague.com/api/bootstrap-static/', kind: 'api' as const },
  { label: 'Fixtures API', url: 'https://fantasy.premierleague.com/api/fixtures/', kind: 'api' as const },
  ...(entryId && entryId > 0
    ? [
        {
          label: `فريق #${entryId}`,
          url: `https://fantasy.premierleague.com/api/entry/${entryId}/`,
          kind: 'api' as const,
        },
        {
          label: `تشكيلة GW${gw}`,
          url: `https://fantasy.premierleague.com/api/entry/${entryId}/event/${Math.max(1, gw)}/picks/`,
          kind: 'api' as const,
        },
      ]
    : []),
];

function isFplApiUrl(url: string): boolean {
  return /^https:\/\/fantasy\.premierleague\.com\/api\//i.test(url.trim());
}

function normalizeBrowserInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return FPL_URLS.myTeam;
  if (trimmed.startsWith('/')) return `https://fantasy.premierleague.com${trimmed}`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function formatJsonPreview(raw: string): string {
  if (!raw) return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2).slice(0, 12000);
  } catch {
    return raw.slice(0, 12000);
  }
}

export function FplBrowserPanel({
  currentEntryId,
  currentGw = 1,
  fplConnected = false,
  currentLineupPicks = [],
  onOpenNativeWebView,
  onLoadedManagerBundle,
  onImportPicksJson,
}: {
  currentEntryId: number | null;
  currentGw?: number;
  fplConnected?: boolean;
  currentLineupPicks?: FplLineupPickInput[];
  onOpenNativeWebView?: (url: string, mode: 'connect' | 'transfers' | 'relogin' | 'browse') => void;
  onLoadedManagerBundle: (bundle: ManagerBundle) => void;
  onImportPicksJson?: (
    rawJson: string,
    bankInput: number,
    entryIdHint?: number,
    teamNameHint?: string
  ) => boolean;
}) {
  const isNative = hasNativeFplBridge();
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [confirmApplyArm, setConfirmApplyArm] = useState(false);
  const isApk = isAndroidApkRuntime();

  const [probe, setProbe] = useState<ConnectionProbeState>({
    loading: true,
    directReachable: false,
    statusCode: null,
    reason: 'جارٍ فحص الاتصال الحي بخادم FPL...',
    checkedAt: null,
  });

  // Mini-browser history stack
  const initialUrl = currentEntryId && currentEntryId > 0
    ? `https://fantasy.premierleague.com/api/entry/${currentEntryId}/event/${Math.max(1, currentGw)}/picks/`
    : 'https://fantasy.premierleague.com/api/bootstrap-static/';
  const [history, setHistory] = useState<string[]>([initialUrl]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [addressInput, setAddressInput] = useState(initialUrl);
  const currentUrl = history[historyIdx] || initialUrl;

  const [apiBusy, setApiBusy] = useState(false);
  const [apiResp, setApiResp] = useState<ApiBrowserResponse | null>(null);
  const [appliedApiNotice, setAppliedApiNotice] = useState<string | null>(null);

  // Zero-Cookie Live Companion Bridge state
  const [companion, setCompanion] = useState<CompanionSessionState | null>(null);
  const [companionBusy, setCompanionBusy] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const pollTimerRef = useRef<number | null>(null);

  const runLiveProbe = useCallback(async () => {
    setProbe((prev) => ({ ...prev, loading: true }));
    try {
      const res = await apiFetch('/api/fpl/connection-status');
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const json = (await res.json()) as {
        directReachable?: boolean;
        statusCode?: number | null;
        reason?: string;
        checkedAt?: number;
      };
      setProbe({
        loading: false,
        directReachable: Boolean(json.directReachable),
        statusCode: json.statusCode ?? null,
        reason: json.reason || 'تم الفحص.',
        checkedAt: json.checkedAt || Date.now(),
      });
    } catch {
      setProbe({
        loading: false,
        directReachable: false,
        statusCode: null,
        reason: 'تعذر فحص حالة الاتصال من الخادم.',
        checkedAt: Date.now(),
      });
    }
  }, []);

  useEffect(() => {
    void runLiveProbe();
  }, [runLiveProbe]);

  const executeFetchUrl = useCallback(async (targetUrl: string) => {
    const clean = normalizeBrowserInput(targetUrl);
    if (!isFplApiUrl(clean)) {
      setApiResp(null);
      return;
    }
    setApiBusy(true);
    setAppliedApiNotice(null);
    const started = Date.now();
    try {
      if (isApk) {
        // Direct from phone's residential IP via Android loopback proxy!
        const res = await fetch(`/__proxy?url=${encodeURIComponent(clean)}`, { cache: 'no-store' });
        const text = await res.text();
        setApiResp({
          ok: res.ok,
          status: res.status,
          latencyMs: Date.now() - started,
          url: clean,
          contentType: res.headers.get('content-type') || '',
          blocked: res.status === 403 || res.status === 429,
          truncated: text.length > 120_000,
          previewText: text.slice(0, 120_000),
        });
      } else {
        const res = await apiFetch(`/api/fpl/browser/fetch?url=${encodeURIComponent(clean)}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as ApiBrowserResponse;
        setApiResp({
          ok: Boolean(data.ok),
          status: Number(data.status || res.status),
          latencyMs: Number(data.latencyMs || Date.now() - started),
          url: data.url || clean,
          serverHeader: data.serverHeader,
          contentType: data.contentType,
          blocked: Boolean(data.blocked),
          truncated: Boolean(data.truncated),
          previewText: data.previewText || '',
          message: data.message,
        });
      }
    } catch (err) {
      setApiResp({
        ok: false,
        status: 0,
        latencyMs: Date.now() - started,
        url: clean,
        blocked: false,
        previewText: '',
        message: err instanceof Error ? err.message : 'تعذر تنفيذ الطلب.',
      });
    } finally {
      setApiBusy(false);
    }
  }, [isApk]);

  useEffect(() => {
    if (isFplApiUrl(initialUrl)) {
      void executeFetchUrl(initialUrl);
    }
  }, [initialUrl, executeFetchUrl]);

  const navigateTo = useCallback(
    (rawUrl: string) => {
      const normalized = normalizeBrowserInput(rawUrl);
      if (!/^https:\/\/fantasy\.premierleague\.com(\/|$)/i.test(normalized)) {
        setApiResp({
          ok: false,
          status: 403,
          latencyMs: 0,
          url: normalized,
          blocked: false,
          previewText: '',
          message: 'مسموح فقط بالتصفح داخل نطاق fantasy.premierleague.com.',
        });
        return;
      }
      setAddressInput(normalized);
      setHistory((prev) => {
        const next = [...prev.slice(0, historyIdx + 1), normalized];
        setHistoryIdx(next.length - 1);
        return next;
      });
      if (isFplApiUrl(normalized)) {
        void executeFetchUrl(normalized);
      } else {
        setApiResp(null);
      }
    },
    [historyIdx, executeFetchUrl]
  );

  const goBack = () => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    const nextUrl = history[nextIdx];
    setHistoryIdx(nextIdx);
    setAddressInput(nextUrl);
    if (isFplApiUrl(nextUrl)) void executeFetchUrl(nextUrl);
    else setApiResp(null);
  };

  const goForward = () => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    const nextUrl = history[nextIdx];
    setHistoryIdx(nextIdx);
    setAddressInput(nextUrl);
    if (isFplApiUrl(nextUrl)) void executeFetchUrl(nextUrl);
    else setApiResp(null);
  };

  // Start a Zero-Cookie Live Companion session on Web
  const startCompanionSession = async (mode: 'sync' | 'apply_lineup') => {
    setCompanionBusy(true);
    try {
      const bodyPayload =
        mode === 'apply_lineup'
          ? { mode: 'apply_lineup', picks: currentLineupPicks }
          : { mode: 'sync' };
      const res = await apiFetch('/api/fpl/companion/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'FPL-Edge',
        },
        body: JSON.stringify(bodyPayload),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        token?: string;
        bookmarklet?: string;
        expiresInSeconds?: number;
        message?: string;
      };
      if (!res.ok || !json.token || !json.bookmarklet) {
        setCompanion({
          token: '',
          mode,
          bookmarklet: '',
          expiresAt: Date.now(),
          status: 'cancelled',
          message: json.message || 'تعذر إنشاء جلسة الربط الحي.',
        });
        return;
      }
      const ttl = (json.expiresInSeconds || 600) * 1000;
      setCompanion({
        token: json.token,
        mode,
        bookmarklet: json.bookmarklet,
        expiresAt: Date.now() + ttl,
        status: 'waiting',
      });
      setSecondsLeft(Math.round(ttl / 1000));
    } catch {
      setCompanion({
        token: '',
        mode,
        bookmarklet: '',
        expiresAt: Date.now(),
        status: 'cancelled',
        message: 'تعذر الاتصال بالخادم لإنشاء جلسة المزامنة.',
      });
    } finally {
      setCompanionBusy(false);
    }
  };

  // Poll live companion token every 2.5s while waiting
  useEffect(() => {
    if (!companion || companion.status !== 'waiting' || !companion.token) {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    const token = companion.token;
    const poll = async () => {
      const remaining = Math.max(0, Math.round((companion.expiresAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        setCompanion((prev) => (prev ? { ...prev, status: 'expired' } : null));
        return;
      }
      try {
        const res = await apiFetch(`/api/fpl/companion/pull/${token}`, {
          headers: { 'X-Requested-With': 'FPL-Edge' },
          cache: 'no-store',
        });
        if (res.status === 404) {
          setCompanion((prev) => (prev ? { ...prev, status: 'expired' } : null));
          return;
        }
        const data = (await res.json()) as {
          status?: 'waiting' | 'ready' | 'applied' | 'cancelled' | 'expired';
          bundle?: ManagerBundle;
          appliedResult?: { ok: boolean; message: string };
        };
        if (data.status === 'ready' && data.bundle) {
          onLoadedManagerBundle(data.bundle);
          setCompanion((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'ready',
                  message: `تم السحب الحي وتحديث فريقك #${data.bundle!.profile.id} بنجاح.`,
                }
              : null
          );
        } else if (data.status === 'applied') {
          setCompanion((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'applied',
                  message: data.appliedResult?.message || 'تم رفع التشكيلة مباشرة إلى خادم FPL.',
                }
              : null
          );
        } else if (data.status === 'cancelled') {
          setCompanion((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'cancelled',
                  message: data.appliedResult?.message || 'تم إلغاء العملية.',
                }
              : null
          );
        }
      } catch {
        // Keep polling transiently
      }
    };

    void poll();
    pollTimerRef.current = window.setInterval(() => void poll(), 2500);
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [companion?.token, companion?.status, companion?.expiresAt, onLoadedManagerBundle]);

  const handleCopyBookmarklet = async () => {
    if (!companion?.bookmarklet) return;
    try {
      await navigator.clipboard.writeText(companion.bookmarklet);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 2400);
    } catch {
      // ignore clipboard refusal
    }
  };

  const canApplyApiPicks =
    Boolean(apiResp?.ok && apiResp.previewText && /"picks"\s*:\s*\[/.test(apiResp.previewText)) &&
    Boolean(onImportPicksJson);

  const handleApplyPicksFromApi = () => {
    if (!apiResp?.previewText || !onImportPicksJson) return;
    const matchEntry = apiResp.url.match(/\/entry\/(\d+)\//);
    const idHint = matchEntry ? Number(matchEntry[1]) : currentEntryId || undefined;
    const ok = onImportPicksJson(apiResp.previewText, 0, idHint);
    setAppliedApiNotice(
      ok
        ? 'تم تطبيق هذه التشكيلة الحية مباشرة على فريقك.'
        : 'الرد لا يحتوي على 15 لاعباً صالحين للاستيراد.'
    );
  };

  const shortcuts = DEFAULT_API_SHORTCUTS(currentEntryId, currentGw);
  const canApplyLineup = currentLineupPicks.length === 15;

  const liveBadgeOk = isNative || probe.directReachable;
  const liveBadgeText = isNative
    ? fplConnected
      ? 'اتصال حي متصل (WebView الهاتف)'
      : 'جاهز للاتصال الحي (WebView الهاتف)'
    : probe.loading
    ? 'جارٍ فحص خادم FPL...'
    : probe.directReachable
    ? 'اتصال حي مباشر بخادم FPL'
    : `السحابة مقيّدة (${probe.statusCode ?? '—'}) · الجسر الحي جاهز`;

  return (
    <div className="space-y-3" dir="rtl">
      {/* Live Game Server Status Strip */}
      <div
        className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2 ${
          liveBadgeOk
            ? 'bg-[#10B981]/10 border-[#10B981]/30'
            : 'bg-[#F59E0B]/10 border-[#F59E0B]/30'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {liveBadgeOk ? (
            <Wifi size={15} className="text-[#10B981] shrink-0" />
          ) : (
            <WifiOff size={15} className="text-[#F59E0B] shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-xs font-black text-white">{liveBadgeText}</div>
            <div className="text-[11px] text-[var(--muted)] truncate">
              {isNative
                ? 'المتصفح المدمج يستخدم عنوان جهازك مباشرة لتجاوز حجب السحابة.'
                : probe.reason}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void runLiveProbe()}
          disabled={probe.loading}
          className="btn-ghost px-2.5 min-h-[34px] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
        >
          <RefreshCw size={12} className={probe.loading ? 'animate-spin' : ''} />
          <span>فحص الاتصال</span>
        </button>
      </div>

      {/* Primary Live Browser Action Cards */}
      {isNative ? (
        <div className="surface-sub p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-black text-white">
            <Globe size={14} className="text-[#10B981]" />
            <span>متصفح FPL المدمج (اتصال حي مباشر)</span>
          </div>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (requestNativeFplLogin(loginEmail.trim(), loginPassword)) setLoginPassword('');
            }}
          >
            <input
              type="email"
              dir="ltr"
              required
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="البريد الإلكتروني في FPL"
              className="input-dark w-full px-2.5 min-h-[40px] text-xs"
            />
            <input
              type="password"
              dir="ltr"
              required
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              placeholder="كلمة السر"
              className="input-dark w-full px-2.5 min-h-[40px] text-xs"
            />
            <button type="submit" className="btn-accent w-full min-h-[40px] text-xs font-black">
              دخول وسحب التشكيلة
            </button>
            <p className="text-[11px] text-[var(--muted)]">
              كلمة السر بتمشي لصفحة FPL الرسمية فقط، وما بنحفظها.
            </p>
          </form>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() =>
                onOpenNativeWebView?.(
                  isFplApiUrl(currentUrl) ? FPL_URLS.myTeam : currentUrl,
                  fplConnected ? 'browse' : 'connect'
                )
              }
              className="btn-accent min-h-[40px] px-3 text-xs font-black inline-flex items-center justify-center gap-1.5"
            >
              <Globe size={14} />
              <span>فتح المتصفح الحي</span>
            </button>
            <button
              type="button"
              onClick={() => requestNativeLiveSquadSync()}
              className="btn-ghost min-h-[40px] px-3 text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              <RefreshCw size={13} className="text-[#10B981]" />
              <span>سحب التشكيلة الحية</span>
            </button>
            <button
              type="button"
              disabled={!canApplyLineup}
              onClick={() => {
                if (!confirmApplyArm) {
                  setConfirmApplyArm(true);
                  window.setTimeout(() => setConfirmApplyArm(false), 4500);
                  return;
                }
                setConfirmApplyArm(false);
                requestNativeApplyLineup(currentLineupPicks);
              }}
              className={`min-h-[40px] px-3 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 ${
                confirmApplyArm ? 'btn-accent' : 'btn-ghost'
              }`}
            >
              <Upload size={13} className={confirmApplyArm ? '' : 'text-[#F59E0B]'} />
              <span>{confirmApplyArm ? 'اضغط مجدداً للتأكيد' : 'رفع التشكيلة الآن'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="surface-sub p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-black text-white">
              <ShieldCheck size={14} className="text-[#10B981]" />
              <span>اتصال حي مباشر بحسابك في FPL (بدون كلمات مرور)</span>
            </div>
            <a
              href={FPL_URLS.myTeam}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-bold text-[#10B981] inline-flex items-center gap-1 hover:underline shrink-0"
            >
              <span>فتح FPL</span>
              <ExternalLink size={11} />
            </a>
          </div>

          <p className="text-[11px] text-[var(--muted)] leading-relaxed">
            بما أن خادم السحابة مقيّد من FPL، يعمل الجسر الحي مباشرة من متصفحك الشخصي بضغطة موافقة واحدة لإرسال تشكيلتك الحية أو رفع التعديلات إلى خادم اللعبة فوراً.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={companionBusy}
              onClick={() => void startCompanionSession('sync')}
              className="btn-accent min-h-[40px] px-3 text-xs font-black inline-flex items-center justify-center gap-1.5"
            >
              <RefreshCw size={13} className={companionBusy ? 'animate-spin' : ''} />
              <span>سحب التشكيلة الحية الآن</span>
            </button>
            <button
              type="button"
              disabled={companionBusy || !canApplyLineup}
              onClick={() => void startCompanionSession('apply_lineup')}
              className="btn-ghost min-h-[40px] px-3 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Upload size={13} className="text-[#F59E0B]" />
              <span>رفع التشكيلة الحالية لـ FPL</span>
            </button>
          </div>

          {companion && (
            <div className="bg-[#0B0F14]/90 border border-white/[0.08] rounded-xl p-3 space-y-2.5 text-xs">
              {companion.status === 'waiting' && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-[#10B981] inline-flex items-center gap-1.5">
                      <RefreshCw size={12} className="animate-spin" />
                      <span>بانتظار موافقتك في تبويب FPL...</span>
                    </span>
                    <span className="num text-[11px] text-[var(--muted)] tabular-nums" dir="ltr">
                      {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
                    </span>
                  </div>
                  <ol className="text-[11px] text-slate-300 space-y-1 list-decimal list-inside leading-relaxed">
                    <li>انسخ أداة المزامنة الحية بالأسفل (أو اسحب زرها لشريط المفضلة).</li>
                    <li>
                      افتح{' '}
                      <a
                        href={FPL_URLS.myTeam}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#10B981] font-bold underline"
                      >
                        fantasy.premierleague.com
                      </a>{' '}
                      وأنت مسجّل دخول.
                    </li>
                    <li>شغّل الأداة واضغط <strong>موافق وتنفيذ الآن</strong> لتصل البيانات فوراً.</li>
                  </ol>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleCopyBookmarklet()}
                      className="btn-accent px-3 min-h-[34px] text-[11px] font-black inline-flex items-center gap-1.5"
                    >
                      {copiedScript ? <ClipboardCheck size={12} /> : <Copy size={12} />}
                      <span>{copiedScript ? 'تم نسخ الأداة' : 'نسخ أداة المزامنة'}</span>
                    </button>
                    <a
                      href={companion.bookmarklet}
                      onClick={(e) => e.preventDefault()}
                      className="btn-ghost px-3 min-h-[34px] text-[11px] font-bold inline-flex items-center gap-1"
                      title="اسحب هذا الزر إلى شريط المفضلة في متصفحك"
                    >
                      <span>FPL Edge Live</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => setCompanion(null)}
                      className="text-[11px] text-[var(--muted)] hover:text-white mr-auto cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>
                </>
              )}

              {(companion.status === 'ready' || companion.status === 'applied') && (
                <div className="flex items-center gap-2 text-[#10B981] font-bold">
                  <CheckCircle2 size={15} className="shrink-0" />
                  <span>{companion.message}</span>
                </div>
              )}

              {(companion.status === 'cancelled' || companion.status === 'expired') && (
                <div className="flex items-center justify-between gap-2 text-[#EF4444]">
                  <span className="inline-flex items-center gap-1.5 font-bold">
                    <XCircle size={14} className="shrink-0" />
                    <span>{companion.message || 'انتهت صلاحية الجلسة. أنشئ جلسة جديدة.'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setCompanion(null)}
                    className="text-[11px] text-slate-300 underline cursor-pointer"
                  >
                    إغلاق
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Simple Integrated Browser Chrome + Address Bar */}
      <div className="surface-sub overflow-hidden">
        <div className="p-2 bg-[#0B0F14]/80 border-b border-white/[0.08] flex items-center gap-1.5">
          <button
            type="button"
            onClick={goBack}
            disabled={historyIdx <= 0}
            aria-label="رجوع"
            className="w-8 h-8 grid place-items-center rounded-lg text-slate-300 hover:bg-white/[0.07] disabled:opacity-30 cursor-pointer shrink-0"
          >
            <ArrowRight size={14} />
          </button>
          <button
            type="button"
            onClick={goForward}
            disabled={historyIdx >= history.length - 1}
            aria-label="تقدم"
            className="w-8 h-8 grid place-items-center rounded-lg text-slate-300 hover:bg-white/[0.07] disabled:opacity-30 cursor-pointer shrink-0"
          >
            <ArrowLeft size={14} />
          </button>
          <form
            className="flex-1 flex items-center gap-1.5 min-w-0"
            onSubmit={(e) => {
              e.preventDefault();
              navigateTo(addressInput);
            }}
          >
            <input
              type="text"
              dir="ltr"
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              placeholder="https://fantasy.premierleague.com/api/..."
              className="input-dark flex-1 px-2.5 min-h-[34px] text-[11px] latin font-mono min-w-0"
            />
            <button
              type="submit"
              disabled={apiBusy}
              className="btn-accent px-2.5 min-h-[34px] text-[11px] font-black inline-flex items-center gap-1 shrink-0"
            >
              <Send size={11} />
              <span>انتقال</span>
            </button>
          </form>
        </div>

        {/* Shortcuts Strip */}
        <div className="px-2.5 py-2 border-b border-white/[0.06] flex items-center gap-1.5 overflow-x-auto">
          {shortcuts.map((sc) => {
            const active = currentUrl === sc.url;
            return (
              <button
                key={sc.url}
                type="button"
                onClick={() => {
                  if (isNative && sc.kind === 'page') {
                    onOpenNativeWebView?.(sc.url, 'browse');
                  } else {
                    navigateTo(sc.url);
                  }
                }}
                className={`px-2.5 min-h-[28px] rounded-lg text-[11px] font-bold whitespace-nowrap border transition cursor-pointer shrink-0 ${
                  active
                    ? 'bg-[#10B981]/15 border-[#10B981]/45 text-[#10B981]'
                    : 'bg-[#0B0F14]/60 border-white/[0.08] text-slate-300 hover:text-white'
                }`}
              >
                {sc.label}
              </button>
            );
          })}
        </div>

        {/* Browser Viewport: Live API JSON Response OR Page Launcher */}
        <div className="p-3 space-y-2.5">
          {isFplApiUrl(currentUrl) ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2">
                  <Terminal size={13} className="text-[#10B981]" />
                  <span className="font-bold text-slate-200">مستكشف خادم اللعبة (حي)</span>
                  {apiResp && (
                    <span
                      dir="ltr"
                      className={`px-2 py-0.5 rounded-md font-black tabular-nums ${
                        apiResp.ok
                          ? 'bg-[#10B981]/15 text-[#10B981]'
                          : apiResp.blocked
                          ? 'bg-[#F59E0B]/15 text-[#F59E0B]'
                          : 'bg-[#EF4444]/15 text-[#EF4444]'
                      }`}
                    >
                      HTTP {apiResp.status || 'ERR'} · {apiResp.latencyMs}ms
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {canApplyApiPicks && (
                    <button
                      type="button"
                      onClick={handleApplyPicksFromApi}
                      className="btn-accent px-2.5 min-h-[30px] text-[11px] font-black"
                    >
                      تطبيق هذه التشكيلة
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void executeFetchUrl(currentUrl)}
                    disabled={apiBusy}
                    className="btn-ghost px-2 min-h-[30px] text-[11px] inline-flex items-center gap-1"
                  >
                    <RefreshCw size={11} className={apiBusy ? 'animate-spin' : ''} />
                    <span>تحديث</span>
                  </button>
                </div>
              </div>

              {appliedApiNotice && (
                <div className="text-[11px] font-bold text-[#10B981]">{appliedApiNotice}</div>
              )}

              {apiBusy ? (
                <div className="py-8 text-center text-xs text-[var(--muted)]">
                  جارٍ الاتصال الحي بـ fantasy.premierleague.com...
                </div>
              ) : apiResp?.ok ? (
                <pre
                  dir="ltr"
                  className="bg-[#06090D] border border-white/[0.08] rounded-xl p-3 text-[10.5px] leading-relaxed text-[#A7F3D0] font-mono overflow-auto max-h-64 whitespace-pre-wrap break-all"
                >
                  {formatJsonPreview(apiResp.previewText)}
                  {apiResp.truncated ? '\n... (تم اختصار المعاينة)' : ''}
                </pre>
              ) : (
                <div className="bg-[#06090D] border border-[#F59E0B]/25 rounded-xl p-3 space-y-2 text-[11.5px]">
                  <div className="font-bold text-[#FCD34D]">
                    {apiResp?.blocked
                      ? 'خادم FPL أرجع حجب CDN (403/429) لطلبات السحابة.'
                      : apiResp?.message || 'تعذر قراءة الرد من خادم FPL.'}
                  </div>
                  <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                    لجلب البيانات الحية الآن دون حجب، استخدم زر{' '}
                    <strong className="text-white">
                      {isNative ? 'سحب التشكيلة الحية' : 'سحب التشكيلة الحية الآن'}
                    </strong>{' '}
                    أعلاه أو افتح الرابط مباشرة في متصفحك:
                  </p>
                  <a
                    href={currentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    dir="ltr"
                    className="inline-flex items-center gap-1.5 text-[11px] text-[#10B981] font-bold underline latin break-all"
                  >
                    <span>{currentUrl}</span>
                    <ExternalLink size={11} className="shrink-0" />
                  </a>
                </div>
              )}
            </>
          ) : (
            <div className="bg-[#06090D] border border-white/[0.08] rounded-xl p-4 text-center space-y-2.5">
              <Globe size={22} className="text-[#10B981] mx-auto" />
              <div className="text-xs font-black text-white" dir="ltr">
                {currentUrl}
              </div>
              <p className="text-[11px] text-[var(--muted)] max-w-md mx-auto leading-relaxed">
                {isNative
                  ? 'يمكنك فتح هذه الصفحة مباشرة داخل متصفح Android WebView المدمج مع حفظ الجلسة والكوكيز.'
                  : 'يمنع موقع fantasy.premierleague.com التضمين داخل إطار (iframe). افتحه في تبويب آمن أو استخدم الجسر الحي أعلاه لسحب التشكيلة تلقائياً.'}
              </p>
              {isNative ? (
                <button
                  type="button"
                  onClick={() => onOpenNativeWebView?.(currentUrl, 'browse')}
                  className="btn-accent px-4 min-h-[38px] text-xs font-black inline-flex items-center gap-1.5"
                >
                  <Globe size={13} />
                  <span>فتح داخل متصفح التطبيق</span>
                </button>
              ) : (
                <a
                  href={currentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-accent px-4 min-h-[38px] text-xs font-black inline-flex items-center gap-1.5"
                >
                  <ExternalLink size={13} />
                  <span>فتح الصفحة الرسمية</span>
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
