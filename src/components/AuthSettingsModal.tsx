import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  CloudOff,
  Copy,
  ExternalLink,
  Globe,
  LogIn,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  WifiOff,
  X,
} from 'lucide-react';
import type { ManagerBundle } from '../types/fpl';
import type { FplAccountState, User } from '../firebase';
import {
  apiFetch,
  buildQaDiagnosticReport,
  getConfiguredServerUrl,
  isAndroidApkRuntime,
  normalizeServerUrl,
  setConfiguredServerUrl,
} from '../utils/apiClient';
import { openFplEmbeddedWebView, type FplLineupPickInput } from '../utils/fplBridge';
import { FplBrowserPanel } from './FplBrowserPanel';

type ModalSection = 'account' | 'browser' | 'server' | 'accuracy';

interface BacktestLite {
  evaluatedGws?: number[];
  totalOutOfSampleRows?: number;
  models?: Array<{
    modelKey: string;
    label: string;
    mae: number;
    spearman: number;
    optimalXiAvgActualPts?: number;
    captainTop1AvgPts?: number;
  }>;
}

interface OracleAccuracyLite {
  activeModel?: {
    modelVersion?: string;
    testSummary?: {
      overallAccuracy?: number;
      selectiveAccuracy?: number;
      coveragePct?: number;
      rps?: number;
    };
  };
}

import { Segmented } from './Segmented';
import { getThemeChoice, setThemeChoice, type ThemeChoice } from '../utils/theme';

export function AuthSettingsModal({
  initialSection = 'account',
  user,
  authLoading,
  cloudSyncStatus,
  accounts,
  activeAccountId,
  currentEntryId,
  currentGw = 1,
  initialExpandJsonImport = false,
  fplConnected = false,
  activeRoute = '/today',
  providersSummary = '—',
  currentLineupPicks = [],
  onOpenFplWebView,
  onGoogleSignIn,
  onGoogleSignOut,
  onSwitchAccountSlot,
  onCreateAccountSlot,
  onDeleteAccountSlot,
  onLoadedManagerBundle,
  onImportPicksJson,
  onForceCloudRefresh,
  onServerSaved,
  onClose,
  onSwitchUser,
}: {
  onSwitchUser?: () => void;
  initialSection?: ModalSection;
  user: User | null;
  authLoading: boolean;
  cloudSyncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  accounts: FplAccountState[];
  activeAccountId: string;
  currentEntryId: number | null;
  currentGw?: number;
  initialExpandJsonImport?: boolean;
  fplConnected?: boolean;
  activeRoute?: string;
  providersSummary?: string;
  currentLineupPicks?: FplLineupPickInput[];
  onOpenFplWebView?: (mode: 'connect' | 'transfers' | 'relogin') => void;
  onGoogleSignIn: (forceSelect?: boolean) => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onSwitchAccountSlot: (accountId: string) => void;
  onCreateAccountSlot: (params: {
    label: string;
    entryId: number;
    cloneCurrentSquad: boolean;
  }) => Promise<void>;
  onDeleteAccountSlot: (accountId: string) => Promise<void>;
  onLoadedManagerBundle: (bundle: ManagerBundle) => void;
  onImportPicksJson?: (
    rawJson: string,
    bankInput: number,
    entryIdHint?: number,
    teamNameHint?: string
  ) => boolean;
  onForceCloudRefresh?: () => Promise<void> | void;
  onServerSaved: () => void;
  onClose: () => void;
}) {
  const [section, setSection] = useState<ModalSection>(initialSection);
  const [copiedDiag, setCopiedDiag] = useState(false);

  // Auth & Accounts state
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [cloudRefreshing, setCloudRefreshing] = useState(false);
  const [entryInput, setEntryInput] = useState(currentEntryId ? String(currentEntryId) : '');
  const [entryBusy, setEntryBusy] = useState(false);
  const [entryMsg, setEntryMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [theme, setTheme] = useState<ThemeChoice>(getThemeChoice);
  const [showJsonImport, setShowJsonImport] = useState(Boolean(initialExpandJsonImport));
  const [jsonInput, setJsonInput] = useState('');
  const [jsonBankInput, setJsonBankInput] = useState('0.0');
  const [copiedPicksUrl, setCopiedPicksUrl] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newEntryId, setNewEntryId] = useState('');
  const [creatingSlot, setCreatingSlot] = useState(false);

  // Server state
  const [urlInput, setUrlInput] = useState(getConfiguredServerUrl());
  const [testing, setTesting] = useState(false);
  const [serverMsg, setServerMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Model Accuracy Summary state (moved from BacktestView)
  const [backtest, setBacktest] = useState<BacktestLite | null>(null);
  const [oracleAcc, setOracleAcc] = useState<OracleAccuracyLite | null>(null);
  const [accLoading, setAccLoading] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (initialExpandJsonImport) {
      setShowJsonImport(true);
    }
  }, [initialExpandJsonImport]);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (section !== 'accuracy' || backtest || oracleAcc) return;
    let cancelled = false;
    setAccLoading(true);
    Promise.all([
      apiFetch('/api/fpl/backtest').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      apiFetch('/api/oracle/overview').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
      .then(([bt, or]) => {
        if (!cancelled) {
          setBacktest(bt as BacktestLite | null);
          setOracleAcc(or as OracleAccuracyLite | null);
        }
      })
      .finally(() => {
        if (!cancelled) setAccLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [section, backtest, oracleAcc]);

  const handleLogin = async (forceSelect: boolean) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await onGoogleSignIn(forceSelect);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تسجيل الدخول.';
      setAuthError(
        msg.includes('popup-closed-by-user')
          ? 'تم إغلاق نافذة تسجيل الدخول قبل الإتمام.'
          : msg.includes('popup-blocked')
          ? 'المتصفح منع النافذة المنبثقة. اسمح بالنوافذ المنبثقة ثم أعد المحاولة.'
          : `تعذر تسجيل الدخول: ${msg}`
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await onGoogleSignOut();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'تعذر تسجيل الخروج.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleConnectEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = Number(entryInput.trim());
    if (!Number.isInteger(id) || id <= 0) {
      setEntryMsg({ ok: false, text: 'أدخل رقم معرّف FPL صحيح (أرقام فقط).' });
      return;
    }
    setEntryBusy(true);
    setEntryMsg(null);
    try {
      const res = await apiFetch(`/api/fpl/entry/${id}?refresh=1`);
      const data = await res.json();
      if (!res.ok) {
        if (data?.error === 'FPL_IP_BLOCKED' || res.status === 503) {
          setShowJsonImport(true);
        }
        setEntryMsg({ ok: false, text: data?.message || 'تعذر جلب الفريق من FPL حالياً.' });
        return;
      }
      onLoadedManagerBundle(data as ManagerBundle);
      setEntryMsg({ ok: true, text: `تم ربط الفريق #${id} وتحديث التشكيلة بنجاح.` });
    } catch {
      setEntryMsg({ ok: false, text: 'تعذر الاتصال بالخادم لجلب بيانات الفريق.' });
    } finally {
      setEntryBusy(false);
    }
  };

  const parsedEntryIdForHint = Number(entryInput.trim()) || currentEntryId || 0;
  const picksUrlHint =
    parsedEntryIdForHint > 0
      ? `https://fantasy.premierleague.com/api/entry/${parsedEntryIdForHint}/event/${Math.max(1, currentGw)}/picks/`
      : 'https://fantasy.premierleague.com/api/entry/YOUR_ID/event/' + Math.max(1, currentGw) + '/picks/';

  const handleCopyPicksUrl = async () => {
    try {
      await navigator.clipboard.writeText(picksUrlHint);
      setCopiedPicksUrl(true);
      window.setTimeout(() => setCopiedPicksUrl(false), 2200);
    } catch {
      setEntryMsg({ ok: false, text: 'انسخ الرابط الظاهر أعلاه يدوياً.' });
    }
  };

  const handleImportJsonSubmit = () => {
    if (!onImportPicksJson) return;
    if (!jsonInput.trim()) {
      setEntryMsg({ ok: false, text: 'الصق محتوى JSON الخاص بالتشكيلة أولاً.' });
      return;
    }
    const idHint = Number(entryInput.trim()) > 0 ? Number(entryInput.trim()) : undefined;
    const bankVal = Number(jsonBankInput);
    const ok = onImportPicksJson(
      jsonInput.trim(),
      Number.isFinite(bankVal) && bankVal >= 0 ? bankVal : 0,
      idHint
    );
    if (ok) {
      setEntryMsg({ ok: true, text: 'تم استيراد التشكيلة من JSON وحفظها بنجاح.' });
      setJsonInput('');
      setShowJsonImport(false);
    } else {
      setEntryMsg({
        ok: false,
        text: 'صيغة JSON غير صالحة أو لا تحتوي على 15 لاعباً (11 أساسي + 4 دكة).',
      });
    }
  };

  const handleCloudRefresh = async () => {
    if (!onForceCloudRefresh) return;
    setCloudRefreshing(true);
    try {
      await onForceCloudRefresh();
    } finally {
      setCloudRefreshing(false);
    }
  };

  const handleCreateSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim() || `فريق #${accounts.length + 1}`;
    const entryNum = Math.max(0, Math.round(Number(newEntryId.trim()) || 0));
    setCreatingSlot(true);
    try {
      await onCreateAccountSlot({ label, entryId: entryNum, cloneCurrentSquad: false });
      setNewLabel('');
      setNewEntryId('');
    } finally {
      setCreatingSlot(false);
    }
  };

  const testServerConnection = async () => {
    const normalized = urlInput.trim() ? normalizeServerUrl(urlInput) : '';
    setTesting(true);
    setServerMsg(null);
    try {
      const target = normalized ? `${normalized}/api/health` : '/api/health';
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 7000);
      const res = await fetch(target, { signal: controller.signal });
      window.clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        ok?: boolean;
        service?: string;
        providersConnected?: number;
      };
      setServerMsg({
        ok: Boolean(json?.ok),
        text: `متصل بنجاح (${json.service || 'FPL EDGE'} · ${json.providersConnected ?? 5} مصادر)`,
      });
    } catch (err) {
      setServerMsg({
        ok: false,
        text:
          err instanceof Error
            ? `تعذر الوصول للخادم (${err.message}). سيعمل التطبيق بالوضع المستقل.`
            : 'تعذر الوصول للخادم.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveServer = (e: React.FormEvent) => {
    e.preventDefault();
    setConfiguredServerUrl(urlInput);
    onServerSaved();
    onClose();
  };

  const calibratedModel =
    backtest?.models?.find((m) => m.modelKey === 'calibrated') || backtest?.models?.[0] || null;
  const oracleTest = oracleAcc?.activeModel?.testSummary || null;

  const handleCopyDiagnostic = async () => {
    const lowPowerMode =
      typeof document !== 'undefined' && document.documentElement.dataset.lowPower === 'true';
    const report = buildQaDiagnosticReport({
      sessionConnected: fplConnected,
      entryId: currentEntryId,
      activeRoute,
      providersSummary,
      lowPowerMode,
    });
    try {
      await navigator.clipboard.writeText(report);
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 2600);
    } catch {
      setServerMsg({ ok: true, text: 'تم تجهيز التقرير (تعذر النسخ التلقائي).' });
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/72 backdrop-blur-[6px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="الإعدادات والحساب ودقة النموذج"
    >
      <div
        className={`w-full ${section === 'browser' ? 'sm:max-w-2xl' : 'sm:max-w-xl'} max-h-[92vh] glass-modal rounded-b-none sm:rounded-[22px] flex flex-col overflow-hidden transition-all`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-ink/[0.08] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-black text-ink">الإعدادات والحساب</h2>
            <p className="text-[11px] text-muted">
              الحساب والمظهر وخيارات متقدمة
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="btn-ghost min-w-[40px] min-h-[40px] grid place-items-center"
          >
            <X size={17} />
          </button>
        </div>

        {/* Section Switcher */}
        <div className="flex border-b border-ink/[0.08] bg-bg/70">
          {(
            [
              { id: 'account', label: 'الحساب', icon: <UserCheck size={14} /> },
              { id: 'browser', label: 'موقع FPL', icon: <Globe size={14} /> },
              { id: 'server', label: 'متقدم', icon: <Server size={14} /> },
              { id: 'accuracy', label: 'دقة التوقع', icon: <BarChart3 size={14} /> },
            ] as const
          ).filter((tab) => tab.id !== 'browser' || !isAndroidApkRuntime()).map((tab) => {
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`flex-1 min-h-[44px] text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 border-b-2 transition cursor-pointer whitespace-nowrap px-1 ${
                  active
                    ? 'border-accent text-accent'
                    : 'border-transparent text-muted hover:text-ink'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {section === 'browser' && (
            <FplBrowserPanel
              currentEntryId={currentEntryId}
              currentGw={currentGw}
              fplConnected={fplConnected}
              currentLineupPicks={currentLineupPicks}
              onOpenNativeWebView={(url, mode) => {
                openFplEmbeddedWebView(url, mode);
              }}
              onLoadedManagerBundle={onLoadedManagerBundle}
              onImportPicksJson={onImportPicksJson}
            />
          )}

          {section === 'account' && (
            <>
              <div className="space-y-1.5">
                <div className="text-xs font-black text-ink">المظهر</div>
                <Segmented
                  value={theme}
                  onChange={(t) => {
                    setTheme(t);
                    setThemeChoice(t);
                  }}
                  options={[
                    ['auto', 'حسب الوقت'],
                    ['light', 'نهاري'],
                    ['dark', 'ليلي'],
                  ]}
                />
              </div>
              {onSwitchUser && (
                <button type="button" onClick={onSwitchUser} className="btn-accent w-full text-xs font-black">
                  تبديل الحساب
                </button>
              )}
              {/* Embedded FPL WebView Session Status + 1-Tap Reconnect */}
              <div className="surface-sub p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {fplConnected ? (
                    <UserCheck size={17} className="text-accent shrink-0" />
                  ) : (
                    <UserX size={17} className="text-muted shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-black text-ink">
                      {fplConnected ? 'متصل بحساب FPL' : 'غير متصل بحساب FPL'}
                    </div>
                    <div className="text-[11px] text-muted">
                      {fplConnected
                        ? 'الجلسة محفوظة محلياً داخل WebView التطبيق'
                        : 'سجّل الدخول داخل التطبيق دون فقدان مسودتك المحلية'}
                    </div>
                  </div>
                </div>
                {onOpenFplWebView && (
                  <button
                    type="button"
                    onClick={() => onOpenFplWebView(fplConnected ? 'relogin' : 'connect')}
                    className="btn-ghost px-3 min-h-[38px] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink size={13} className="text-accent" />
                    <span>{fplConnected ? 'إعادة فتح الجلسة' : 'ربط حساب FPL'}</span>
                  </button>
                )}
              </div>

              {/* Link FPL Entry ID + Inline JSON Quick-Import Fallback */}
              <div className="surface-sub p-3.5 space-y-2.5">

                {entryMsg && (
                  <div
                    className={`text-[11.5px] font-bold leading-relaxed ${
                      entryMsg.ok ? 'text-accent' : 'text-danger'
                    }`}
                  >
                    {entryMsg.text}
                  </div>
                )}

                {onImportPicksJson && (
                  <div className="pt-2 border-t border-ink/[0.06] space-y-2.5">
                    <button
                      type="button"
                      onClick={() => setShowJsonImport((v) => !v)}
                      className="text-[11.5px] font-bold text-accent hover:underline cursor-pointer"
                    >
                      {showJsonImport
                        ? 'إخفاء الاستيراد السريع عبر JSON'
                        : 'استيراد سريع عبر نسخ JSON من المتصفح (بديل عند حجب FPL)'}
                    </button>

                    {showJsonImport && (
                      <div className="space-y-2.5 bg-bg/80 border border-ink/[0.07] rounded-xl p-3">
                        <p className="text-[11px] text-muted leading-relaxed">
                          افتح هذا الرابط في متصفحك وانسخ النتيجة بالكامل ثم الصقها هنا لتحميل أحدث تشكيلة فوراً:
                        </p>
                        <div className="flex items-center gap-1.5">
                          <code
                            dir="ltr"
                            className="flex-1 text-[10.5px] text-ink bg-sub border border-ink/[0.07] rounded-lg px-2.5 py-2 truncate latin"
                          >
                            {picksUrlHint}
                          </code>
                          <button
                            type="button"
                            onClick={handleCopyPicksUrl}
                            className="btn-ghost px-2.5 min-h-[34px] text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                          >
                            {copiedPicksUrl ? <ClipboardCheck size={12} className="text-accent" /> : <Copy size={12} />}
                            <span>{copiedPicksUrl ? 'نُسخ' : 'نسخ'}</span>
                          </button>
                        </div>

                        <textarea
                          dir="ltr"
                          rows={4}
                          value={jsonInput}
                          onChange={(e) => setJsonInput(e.target.value)}
                          placeholder='{"active_chip": null, "entry_history": {"bank": 5}, "picks": [...]}'
                          className="input-dark w-full p-2.5 text-[11px] latin font-mono resize-y"
                        />

                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1.5 text-[11px] text-muted">
                            <span>البنك (£m):</span>
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              dir="ltr"
                              value={jsonBankInput}
                              onChange={(e) => setJsonBankInput(e.target.value)}
                              className="input-dark w-20 px-2 min-h-[36px] text-xs latin"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={handleImportJsonSubmit}
                            className="btn-accent px-4 min-h-[36px] text-xs font-black mr-auto whitespace-nowrap"
                          >
                            استيراد التشكيلة فوراً
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Google / Firebase Sync */}
              <div className="bg-sub border border-ink/[0.08] rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-black text-ink">
                    {user ? (
                      <Cloud size={14} className="text-accent" />
                    ) : (
                      <CloudOff size={14} className="text-muted" />
                    )}
                    <span>المزامنة السحابية (Google)</span>
                  </div>
                  {user && (
                    <span className="text-[11px] font-bold text-accent">
                      {cloudSyncStatus === 'syncing'
                        ? 'جارٍ الحفظ...'
                        : cloudSyncStatus === 'error'
                        ? 'خطأ مزامنة'
                        : 'متصل'}
                    </span>
                  )}
                </div>

                {user ? (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-ink truncate">
                          {user.displayName || user.email}
                        </div>
                        <div className="text-[11px] text-muted truncate" dir="ltr">
                          {user.email}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {onForceCloudRefresh && (
                          <button
                            type="button"
                            disabled={cloudRefreshing}
                            onClick={handleCloudRefresh}
                            className="btn-ghost px-2.5 min-h-[36px] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <RefreshCw size={12} className={cloudRefreshing ? 'animate-spin text-accent' : 'text-accent'} />
                            <span>تحديث من السحابة</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={handleSignOut}
                          className="btn-ghost px-3 min-h-[36px] text-xs inline-flex items-center gap-1.5 text-danger"
                        >
                          <LogOut size={13} />
                          <span>خروج</span>
                        </button>
                      </div>
                    </div>
                    {!user.emailVerified && (
                      <p className="text-[11px] text-warn leading-relaxed">
                        البريد الإلكتروني غير مُوثّق بعد — تُحفظ التعديلات محلياً فقط حتى يتم التوثيق.
                      </p>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={authBusy || authLoading}
                    onClick={() => handleLogin(true)}
                    className="btn-ghost w-full min-h-[42px] text-xs font-bold inline-flex items-center justify-center gap-2"
                  >
                    <LogIn size={14} className="text-accent" />
                    <span>تسجيل الدخول بـ Google لحفظ فرقك سحابياً</span>
                  </button>
                )}

                {authError && (
                  <p className="text-[11.5px] text-danger leading-relaxed">{authError}</p>
                )}
              </div>

              {/* Account Slots */}
              <div className="bg-sub border border-ink/[0.08] rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-ink">
                    الفرق المحفوظة ({accounts.length})
                  </span>
                  <ShieldCheck size={14} className="text-accent" />
                </div>

                <div className="space-y-1.5">
                  {accounts.map((acc) => {
                    const active = acc.id === activeAccountId;
                    return (
                      <div
                        key={acc.id}
                        className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 border text-xs ${
                          active
                            ? 'bg-accent/10 border-accent/35'
                            : 'bg-bg border-ink/[0.06]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSwitchAccountSlot(acc.id)}
                          className="flex-1 text-start min-w-0 cursor-pointer"
                        >
                          <div className="font-bold text-ink truncate">{acc.label}</div>
                          <div className="text-[10.5px] text-muted num" dir="ltr">
                            {acc.entryId > 0 ? `#${acc.entryId}` : 'محلي'} · {acc.formation}
                          </div>
                        </button>
                        {accounts.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onDeleteAccountSlot(acc.id)}
                            aria-label="حذف الحساب"
                            className="w-8 h-8 grid place-items-center text-muted hover:text-danger cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

              </div>
            </>
          )}

          {section === 'server' && (
            <form onSubmit={handleSaveServer} className="space-y-3">
              <div className="bg-sub border border-ink/[0.08] rounded-xl p-3.5 space-y-2.5">
                <p className="text-xs text-muted leading-relaxed">
                  {isAndroidApkRuntime()
                    ? 'التطبيق يعمل مدمجاً على الهاتف مع جسر اتصال مباشر للـ APIs و Firebase.'
                    : 'اترك الحقل فارغاً لاستخدام الخادم الافتراضي الحالي أو أدخل رابط خادم مخصص.'}
                </p>
                <div className="flex gap-2">
                  <input
                    type="url"
                    dir="ltr"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://your-fpl-edge-server.example.com"
                    className="input-dark flex-1 px-3 min-h-[42px] text-xs latin"
                  />
                  <button
                    type="button"
                    onClick={testServerConnection}
                    disabled={testing}
                    className="btn-ghost px-3 min-h-[42px] text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
                    <span>فحص</span>
                  </button>
                </div>

                {serverMsg && (
                  <div
                    className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
                      serverMsg.ok
                        ? 'bg-accent/10 border-accent/35 text-accent'
                        : 'bg-warn/10 border-warn/35 text-warn'
                    }`}
                  >
                    {serverMsg.ok ? <CheckCircle2 size={14} /> : <WifiOff size={14} />}
                    <span>{serverMsg.text}</span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('');
                    setConfiguredServerUrl('');
                    onServerSaved();
                    onClose();
                  }}
                  className="btn-ghost px-3.5 min-h-[42px] text-xs"
                >
                  الوضع الافتراضي
                </button>
                <button type="submit" className="btn-accent px-5 min-h-[42px] text-xs font-black">
                  حفظ وتحديث
                </button>
              </div>

              {/* QA Diagnostic Report Copy Action */}
              <div className="surface-sub p-3.5 flex flex-wrap items-center justify-between gap-2.5">
                <div>
                  <div className="text-xs font-black text-ink">تقرير التشخيص (QA)</div>
                  <div className="text-[11px] text-muted">
                    ينسخ حالة الجلسة، آخر تحديث، آخر خطأ، وحالة التخزين المؤقت
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyDiagnostic}
                  className="btn-ghost px-3.5 min-h-[40px] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {copiedDiag ? (
                    <>
                      <ClipboardCheck size={14} className="text-accent" />
                      <span className="text-accent">تم النسخ</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} />
                      <span>نسخ تقرير التشخيص</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {section === 'accuracy' && (
            <div className="space-y-3">
              {accLoading ? (
                <div className="p-8 text-center text-xs text-muted">
                  جارٍ تحميل ملخص دقة النموذج...
                </div>
              ) : (
                <>
                  {/* FPL Points Prediction Accuracy (from BacktestView) */}
                  <div className="bg-sub border border-ink/[0.08] rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-black text-ink">
                        ملخص دقة توقعات اللاعبين (Backtest)
                      </h3>
                      {backtest?.evaluatedGws && (
                        <span className="text-[11px] text-muted tabular-nums">
                          {backtest.evaluatedGws.length} جولة ·{' '}
                          {backtest.totalOutOfSampleRows?.toLocaleString() ?? 0} عيّنة
                        </span>
                      )}
                    </div>

                    {calibratedModel ? (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                        <div className="bg-bg border border-ink/[0.06] rounded-lg p-2.5">
                          <div className="text-[10.5px] text-muted">خطأ MAE</div>
                          <div dir="ltr" className="num font-black text-base text-ink mt-0.5 tabular-nums">
                            {calibratedModel.mae.toFixed(2)}
                          </div>
                        </div>
                        <div className="bg-bg border border-ink/[0.06] rounded-lg p-2.5">
                          <div className="text-[10.5px] text-muted">ارتباط Spearman</div>
                          <div dir="ltr" className="num font-black text-base text-accent mt-0.5 tabular-nums">
                            {calibratedModel.spearman.toFixed(3)}
                          </div>
                        </div>
                        <div className="bg-bg border border-ink/[0.06] rounded-lg p-2.5">
                          <div className="text-[10.5px] text-muted">متوسط التشكيلة</div>
                          <div dir="ltr" className="num font-black text-base text-warn mt-0.5 tabular-nums">
                            {calibratedModel.optimalXiAvgActualPts?.toFixed(1) ?? '—'}
                          </div>
                        </div>
                        <div className="bg-bg border border-ink/[0.06] rounded-lg p-2.5">
                          <div className="text-[10.5px] text-muted">قائد #1</div>
                          <div dir="ltr" className="num font-black text-base text-ink mt-0.5 tabular-nums">
                            {calibratedModel.captainTop1AvgPts?.toFixed(1) ?? '—'}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-muted">
                        لا توجد بيانات اختبار خلفي متاحة حالياً.
                      </p>
                    )}
                  </div>

                  {/* Match Outcome Oracle Accuracy */}
                  <div className="bg-sub border border-ink/[0.08] rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-black text-ink">دقة توقعات المباريات (1X2)</h3>
                      {oracleAcc?.activeModel?.modelVersion && (
                        <span dir="ltr" className="text-[10.5px] text-muted latin">
                          {oracleAcc.activeModel.modelVersion}
                        </span>
                      )}
                    </div>

                    {oracleTest ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-center">
                        <div className="bg-bg border border-ink/[0.06] rounded-lg p-2.5">
                          <div className="text-[10.5px] text-muted">الدقة العامة</div>
                          <div dir="ltr" className="num font-black text-base text-ink mt-0.5 tabular-nums">
                            {oracleTest.overallAccuracy !== undefined
                              ? `${(oracleTest.overallAccuracy * 100).toFixed(1)}%`
                              : '—'}
                          </div>
                        </div>
                        <div className="bg-bg border border-ink/[0.06] rounded-lg p-2.5">
                          <div className="text-[10.5px] text-muted">دقة التوقعات المختارة</div>
                          <div dir="ltr" className="num font-black text-base text-accent mt-0.5 tabular-nums">
                            {oracleTest.selectiveAccuracy !== undefined
                              ? `${(oracleTest.selectiveAccuracy * 100).toFixed(1)}%`
                              : '—'}
                          </div>
                        </div>
                        <div className="bg-bg border border-ink/[0.06] rounded-lg p-2.5">
                          <div className="text-[10.5px] text-muted">RPS</div>
                          <div dir="ltr" className="num font-black text-base text-ink mt-0.5 tabular-nums">
                            {oracleTest.rps !== undefined ? oracleTest.rps.toFixed(3) : '—'}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-muted">
                        لا توجد مقاييس دقة مباريات متاحة حالياً.
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
