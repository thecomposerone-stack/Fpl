import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  Database,
  History,
  RefreshCw,
  Search,
  ShieldCheck,
  Target,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../utils/apiClient';
import { InfoHint } from './UxHelpers';
import type {
  MatchPredictionWithEvaluation,
  OracleAnalyticsReport,
  OracleModelConfig,
  Outcome1X2,
  PredictionEvalStatus,
} from '../../match-oracle/contracts';

interface OracleOverviewResponse {
  activeModel: OracleModelConfig | null;
  registeredModels: OracleModelConfig[];
  migrations: Array<{ id: string; name: string; appliedAt: string }>;
  dataVersions: Array<{
    versionId: string;
    datasetHash: string;
    totalMatches: number;
    finishedMatches: number;
    upcomingMatches: number;
  }>;
  upcomingPredictions: MatchPredictionWithEvaluation[];
  recentSettled: MatchPredictionWithEvaluation[];
  analyticsSummary: OracleAnalyticsReport;
  backtestReport: {
    validationComparison: Array<{
      modelId: string;
      label: string;
      matches: number;
      overall1X2Accuracy: number;
      exactScoreAccuracy: number;
      rps: number;
      logLoss: number;
      brier: number;
      ece: number;
    }>;
    bivariateDecision: { adopted: boolean; reason: string };
    ensembleDecision: { adopted: boolean; reason: string };
    testSummary: {
      seasons: string[];
      matches: number;
      overall1X2Accuracy: number;
      selective1X2Accuracy: number;
      coveragePct: number;
      exactScoreAccuracy: number;
      rps: number;
      logLoss: number;
      brier: number;
      ece: number;
      perSeason: Array<{
        season: string;
        matches: number;
        picked: number;
        coveragePct: number;
        overall1X2Accuracy: number;
        selective1X2Accuracy: number;
        exactScoreAccuracy: number;
        rps: number;
        logLoss: number;
      }>;
    };
    testVsBaselines: Array<{
      modelId: string;
      label: string;
      matches: number;
      overall1X2Accuracy: number;
      selective1X2Accuracy: number | null;
      coveragePct: number | null;
      rps: number;
      logLoss: number;
      brier: number;
      ece: number;
      rpsCi95: { mean: number; ciLow: number; ciHigh: number };
      vsSimpleDixonColesDeltaRps: number | null;
      vsSimpleDixonColesCi95: { mean: number; ciLow: number; ciHigh: number } | null;
    }>;
    liveSummary: {
      season: string;
      finishedMatches: number;
      picked: number;
      coveragePct: number;
      overall1X2Accuracy: number;
      selective1X2Accuracy: number;
      exactScoreAccuracy: number;
      rps: number;
      logLoss: number;
    } | null;
  };
}

interface OracleHistoryResponse {
  totalMatched: number;
  items: MatchPredictionWithEvaluation[];
  availableSeasons: string[];
  availableGws: number[];
  availableModels: string[];
}

function outcomeLabel(
  outcome: Outcome1X2,
  homeName: string,
  awayName: string
): string {
  if (outcome === 'H') return `فوز ${homeName}`;
  if (outcome === 'A') return `فوز ${awayName}`;
  return 'تعادل الفريقين';
}

function shortOutcomeCode(outcome: Outcome1X2): string {
  if (outcome === 'H') return 'فوز صاحب الأرض';
  if (outcome === 'A') return 'فوز الضيف';
  return 'تعادل';
}

function StatusLabel({ status }: { status: PredictionEvalStatus }) {
  if (status === 'CORRECT') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#00E68C]">
        <CheckCircle2 size={12} />
        توقع صحيح
      </span>
    );
  }
  if (status === 'WRONG') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FF5C72]">
        <XCircle size={12} />
        توقع غير موفق
      </span>
    );
  }
  if (status === 'NO_BET') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#F59E0B]">
        تجاوز / غير موصى به
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4EA8FF]">
      قبل انطلاق المباراة
    </span>
  );
}

function PredictionCard({ item }: { item: MatchPredictionWithEvaluation }) {
  const { prediction: p, evaluation: ev } = item;
  const isNoBet = p.selectionDecision === 'NO_BET';
  const predictedOutcomeName = outcomeLabel(
    p.predictedOutcome,
    p.homeTeamName,
    p.awayTeamName
  );

  return (
    <div className="surface-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-2.5">
        <div className="text-[11px] text-[var(--muted)] num">
          {p.season} · الجولة {p.gw} · <span dir="ltr" className="bidi-isolate">{p.matchDateIso.slice(0, 10)}</span>
        </div>
        <StatusLabel status={ev.status} />
      </div>

      {/* Match Title & Core Prediction Output */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-black text-white break-words">
            <span className="latin">{p.homeTeamName}</span>{' '}
            <span className="text-[var(--muted)] font-normal mx-1">ضد</span>{' '}
            <span className="latin">{p.awayTeamName}</span>
          </div>
          <div className="text-xs text-[var(--muted)] mt-1.5 leading-relaxed">
            {isNoBet ? (
              <span className="text-[#F59E0B] font-bold">
                حذر: ثقة منخفضة (أفضلية طفيفة لـ{predictedOutcomeName})
                <InfoHint
                  title="حذر: ثقة منخفضة"
                  text="حظوظ الفريقين متقاربة جداً في هذه المباراة، لذا يوصى بتجاوزها وعدم الاعتماد على ترجيح قاطع."
                />
              </span>
            ) : (
              <span className="text-white font-bold">
                الترجيح:{' '}
                <span className="text-[#00E68C]">{predictedOutcomeName}</span>
              </span>
            )}
          </div>
        </div>

        <div className="text-end shrink-0">
          <div className="text-[10px] text-[var(--muted)]">النتيجة المتوقعة</div>
          <div dir="ltr" className="text-2xl font-black text-white num leading-none mt-0.5">
            {p.predictedScore.homeGoals} - {p.predictedScore.awayGoals}
          </div>
          <div className="text-[11px] text-[var(--muted)] num mt-1">
            احتمال النتيجة: {(p.exactScoreProb * 100).toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Separated 1X2 Probabilities & Confidence */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-t border-[var(--line)] pt-3 text-center">
        <div className="surface-sub py-2 px-1.5">
          <div className="text-[10px] text-[var(--muted)]">فوز صاحب الأرض</div>
          <div className="text-xs font-bold text-white num">
            {(p.probs1X2.h * 100).toFixed(1)}%
          </div>
        </div>
        <div className="surface-sub py-2 px-1.5">
          <div className="text-[10px] text-[var(--muted)]">تعادل</div>
          <div className="text-xs font-bold text-white num">
            {(p.probs1X2.d * 100).toFixed(1)}%
          </div>
        </div>
        <div className="surface-sub py-2 px-1.5">
          <div className="text-[10px] text-[var(--muted)]">فوز الضيف</div>
          <div className="text-xs font-bold text-white num">
            {(p.probs1X2.a * 100).toFixed(1)}%
          </div>
        </div>
        <div className="surface-sub py-2 px-1.5">
          <div className="text-[10px] text-[var(--muted)] inline-flex items-center justify-center">
            درجة الثقة
            <InfoHint
              title="درجة الثقة"
              text="ثقة النموذج في توقع الفائز أو التعادل (1X2)، وهي منفصلة عن احتمال تحقق النتيجة الرقمية الدقيقة."
            />
          </div>
          <div
            className={`text-xs font-black num ${
              isNoBet ? 'text-[#F59E0B]' : 'text-[#00E68C]'
            }`}
          >
            {p.confidence.toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Top Scorelines + Quality/Agreement Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)] pt-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span>أبرز النتائج:</span>
          {p.topScorelines.slice(0, 3).map((s, idx) => (
            <span key={idx} dir="ltr" className="num text-slate-300 bg-white/[0.04] px-1.5 py-0.5 rounded">
              {s.homeGoals}-{s.awayGoals} ({(s.prob * 100).toFixed(0)}%)
            </span>
          ))}
        </div>
        {ev.actualHomeGoals !== null && ev.actualAwayGoals !== null ? (
          <div className="font-bold text-white">
            النتيجة الفعلية:{' '}
            <span dir="ltr" className="num">
              {ev.actualHomeGoals} - {ev.actualAwayGoals}
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="inline-flex items-center">
              توافق النماذج <span className="num text-white font-bold ms-1">{(p.modelAgreement * 100).toFixed(0)}%</span>
              <InfoHint
                title="توافق النماذج (Agrmt)"
                text="درجة اتفاق النماذج الرياضية المختلفة على نفس النتيجة المرجحة."
              />
            </span>
            <span>·</span>
            <span className="inline-flex items-center">
              جودة التوقع <span className="num text-white font-bold ms-1">{(p.dataQualityScore * 100).toFixed(0)}%</span>
              <InfoHint
                title="جودة التوقع (Qual)"
                text="مدى اكتمال وجاهزية بيانات الفريقين قبل انطلاق المباراة."
              />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function EplOracleView() {
  const [subTab, setSubTab] = useState<'predictions' | 'history' | 'analytics'>(
    'predictions'
  );
  const [overview, setOverview] = useState<OracleOverviewResponse | null>(null);
  const [history, setHistory] = useState<OracleHistoryResponse | null>(null);
  const [analytics, setAnalytics] = useState<OracleAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // History & Analytics Filters
  const [seasonFilter, setSeasonFilter] = useState<string>('');
  const [gwFilter, setGwFilter] = useState<string>('');
  const [modelFilter, setModelFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<PredictionEvalStatus | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/oracle/overview');
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const json = (await res.json()) as OracleOverviewResponse;
      setOverview(json);
      if (json.activeModel && !modelFilter) {
        setModelFilter(json.activeModel.modelVersion);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات توقعات الدوري');
    } finally {
      setLoading(false);
    }
  }, [modelFilter]);

  const loadHistory = useCallback(async () => {
    const qs = new URLSearchParams();
    if (seasonFilter) qs.set('season', seasonFilter);
    if (gwFilter) qs.set('gw', gwFilter);
    if (modelFilter) qs.set('modelVersion', modelFilter);
    if (statusFilter) qs.set('status', statusFilter);
    if (searchQuery.trim()) qs.set('search', searchQuery.trim());
    qs.set('limit', '120');

    const res = await apiFetch(`/api/oracle/history?${qs.toString()}`);
    if (res.ok) {
      setHistory((await res.json()) as OracleHistoryResponse);
    }
  }, [seasonFilter, gwFilter, modelFilter, statusFilter, searchQuery]);

  const loadAnalytics = useCallback(async () => {
    const qs = new URLSearchParams();
    if (seasonFilter) qs.set('season', seasonFilter);
    if (gwFilter) qs.set('gw', gwFilter);
    if (modelFilter) qs.set('modelVersion', modelFilter);

    const res = await apiFetch(`/api/oracle/analytics?${qs.toString()}`);
    if (res.ok) {
      setAnalytics((await res.json()) as OracleAnalyticsReport);
    }
  }, [seasonFilter, gwFilter, modelFilter]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (subTab === 'history') {
      loadHistory();
    } else if (subTab === 'analytics') {
      loadAnalytics();
    }
  }, [subTab, loadHistory, loadAnalytics]);

  const handleSyncFixtures = async () => {
    setSyncing(true);
    try {
      await apiFetch('/api/oracle/sync', { method: 'POST' });
      await loadOverview();
      if (subTab === 'history') await loadHistory();
      if (subTab === 'analytics') await loadAnalytics();
    } finally {
      setSyncing(false);
    }
  };

  const handleRollback = async (version: string) => {
    const res = await apiFetch('/api/oracle/rollback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelVersion: version }),
    });
    if (res.ok) {
      setModelFilter(version);
      await loadOverview();
      if (subTab === 'analytics') await loadAnalytics();
      if (subTab === 'history') await loadHistory();
    }
  };

  if (loading && !overview) {
    return (
      <div className="surface-card p-8 text-center space-y-3">
        <RefreshCw size={22} className="animate-spin text-[var(--accent)] mx-auto" />
        <div className="text-sm font-bold text-white">
          جاري تحميل توقعات الدوري الإنجليزي...
        </div>
      </div>
    );
  }

  if (error || !overview) {
    return (
      <div className="surface-card p-8 text-center space-y-3">
        <div className="text-sm font-bold text-[#FF5C72]">
          {error || 'تعذر تحميل توقعات الدوري'}
        </div>
        <button onClick={loadOverview} className="btn-accent px-4 py-2 text-xs">
          إعادة المحاولة
        </button>
      </div>
    );
  }

  const bt = overview.backtestReport;
  const activeAnalytics = analytics || overview.analyticsSummary;

  return (
    <div className="space-y-5">
      {/* Top Bar Contract: Clear Purpose + Sub-navigation without overflow */}
      <div className="surface-card p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
        <div className="space-y-1">
          <div className="text-[11px] text-[var(--muted)]">
            محرك توقعات الدوري الإنجليزي · الإصدار{' '}
            <span className="num text-white">{overview.activeModel?.modelVersion || 'v2.0.0'}</span>
          </div>
          <h1 className="text-lg sm:text-xl font-black text-white">
            توقعات نتائج مباريات الدوري الإنجليزي
          </h1>
          <div className="text-xs text-[var(--muted)] leading-relaxed">
            اختبار مستقل على 5 مواسم ({bt.testSummary.matches} مباراة): دقة التوقعات الموثوقة{' '}
            <span className="text-[#00E68C] font-bold num">
              {bt.testSummary.selective1X2Accuracy}%
            </span>{' '}
            عند اختيار{' '}
            <span className="text-white font-bold num">{bt.testSummary.coveragePct}%</span> من
            المباريات الواضحة.
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="grid grid-cols-3 sm:flex items-center gap-1 p-1 rounded-xl border border-[var(--line)] bg-[#070B14]/70 w-full sm:w-auto">
            <button
              onClick={() => setSubTab('predictions')}
              className={`px-2.5 sm:px-3 min-h-[38px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                subTab === 'predictions'
                  ? 'bg-[var(--accent)] text-[#03150e]'
                  : 'text-[var(--muted)] hover:text-white'
              }`}
            >
              <Target size={13} />
              التوقعات
            </button>
            <button
              onClick={() => setSubTab('history')}
              className={`px-2.5 sm:px-3 min-h-[38px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                subTab === 'history'
                  ? 'bg-[var(--accent)] text-[#03150e]'
                  : 'text-[var(--muted)] hover:text-white'
              }`}
            >
              <History size={13} />
              سجل المباريات
            </button>
            <button
              onClick={() => setSubTab('analytics')}
              className={`px-2.5 sm:px-3 min-h-[38px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                subTab === 'analytics'
                  ? 'bg-[var(--accent)] text-[#03150e]'
                  : 'text-[var(--muted)] hover:text-white'
              }`}
            >
              <BarChart3 size={13} />
              الدقة والاختبار
            </button>
          </div>

          <button
            onClick={handleSyncFixtures}
            disabled={syncing}
            className="btn-ghost px-3 min-h-[40px] text-xs font-bold inline-flex items-center justify-center gap-1.5 w-full sm:w-auto"
          >
            <RefreshCw size={13} className={syncing ? 'animate-spin text-[var(--accent)]' : ''} />
            تحديث ومطابقة النتائج
          </button>
        </div>
      </div>

      {/* Sub-view 1: Predictions */}
      {subTab === 'predictions' && (
        <div className="space-y-5">
          {/* Quick visual reading hint */}
          <div className="surface-sub px-4 py-2.5 text-xs text-slate-300 leading-relaxed">
            يعرض كل كارت النتيجة الرقمية الأقرب واحتمال الفوز أو التعادل. عندما تتقارب حظوظ الفريقين يوضح النظام أن المباراة متكافئة بدل التخمين.
          </div>

          {/* Upcoming Pre-Kickoff Frozen Predictions */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-black text-white">
                المباريات القادمة (توقعات مقفلة قبل البداية)
              </h2>
              <span className="text-xs text-[var(--muted)] num">
                {overview.upcomingPredictions.length} مباراة مجدولة
              </span>
            </div>

            {overview.upcomingPredictions.length === 0 ? (
              <div className="surface-card p-6 text-center space-y-2">
                <div className="text-sm font-bold text-white">
                  لا توجد مباريات قادمة معلّقة حالياً
                </div>
                <p className="text-xs text-[var(--muted)]">
                  اضغط على "تحديث ومطابقة النتائج" لجلب جدول الجولة القادمة وتوليد التوقعات المقفلة قبل انطلاق المباريات.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {overview.upcomingPredictions.map((item) => (
                  <PredictionCard key={item.prediction.predictionId} item={item} />
                ))}
              </div>
            )}
          </section>

          {/* Latest Settled Predictions */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-black text-white">
                أحدث المباريات المنتهية (التوقع مقابل النتيجة الفعلية)
              </h2>
              <button
                onClick={() => setSubTab('history')}
                className="text-xs font-bold text-[var(--accent)] hover:underline"
              >
                عرض السجل الكامل ←
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {overview.recentSettled.slice(0, 9).map((item) => (
                <PredictionCard key={item.prediction.predictionId} item={item} />
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Sub-view 2: Match History */}
      {subTab === 'history' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="surface-card p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-0 sm:col-span-2 lg:min-w-[180px]">
              <Search
                size={14}
                className="absolute top-1/2 -translate-y-1/2 start-3 text-[var(--muted)]"
              />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث باسم النادي..."
                className="input-dark w-full ps-8 pe-3 min-h-[40px] text-xs"
              />
            </div>

            <select
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value)}
              className="input-dark px-2.5 min-h-[40px] text-xs num"
            >
              <option value="">كل المواسم</option>
              {(history?.availableSeasons || []).map((s) => (
                <option key={s} value={s}>
                  موسم {s}
                </option>
              ))}
            </select>

            <select
              value={gwFilter}
              onChange={(e) => setGwFilter(e.target.value)}
              className="input-dark px-2.5 min-h-[40px] text-xs num"
            >
              <option value="">كل الجولات</option>
              {(history?.availableGws || []).map((g) => (
                <option key={g} value={String(g)}>
                  الجولة {g}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as PredictionEvalStatus | 'ALL')
              }
              className="input-dark px-2.5 min-h-[40px] text-xs"
            >
              <option value="ALL">كل الحالات</option>
              <option value="CORRECT">توقعات صحيحة</option>
              <option value="WRONG">توقعات غير موفقة</option>
              <option value="NO_BET">تجاوز / غير موصى به</option>
              <option value="PENDING">قبل الانطلاق</option>
            </select>

            <select
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
              className="input-dark px-2.5 min-h-[40px] text-xs latin"
            >
              {(history?.availableModels || []).map((m) => (
                <option key={m} value={m}>
                  الإصدار: {m}
                </option>
              ))}
            </select>
          </div>

          {/* Match History Container */}
          <div className="surface-card overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-white">سجل التوقعات والنتائج الفعلية</span>
              <span className="text-[var(--muted)] num">
                إجمالي المطابق: {history?.totalMatched ?? 0}
              </span>
            </div>

            {/* Mobile Card List (Zero Horizontal Scroll) */}
            <div className="md:hidden divide-y divide-[var(--line)]">
              {(history?.items || []).map(({ prediction: p, evaluation: ev }) => (
                <div key={p.predictionId} className="p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--muted)] num">
                      {p.season} · الجولة {p.gw}
                    </span>
                    <StatusLabel status={ev.status} />
                  </div>
                  <div className="text-sm font-bold text-white">
                    <span className="latin">{p.homeTeamName}</span>{' '}
                    <span className="text-[var(--muted)] font-normal mx-1">ضد</span>{' '}
                    <span className="latin">{p.awayTeamName}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="surface-sub py-1.5 px-1">
                      <div className="text-[10px] text-[var(--muted)]">المتوقع</div>
                      <div dir="ltr" className="num text-sm font-black text-white">
                        {p.predictedScore.homeGoals} - {p.predictedScore.awayGoals}
                      </div>
                    </div>
                    <div className="surface-sub py-1.5 px-1">
                      <div className="text-[10px] text-[var(--muted)]">الفعلي</div>
                      <div dir="ltr" className="num text-sm font-black text-white">
                        {ev.actualHomeGoals !== null && ev.actualAwayGoals !== null
                          ? `${ev.actualHomeGoals} - ${ev.actualAwayGoals}`
                          : '—'}
                      </div>
                    </div>
                    <div className="surface-sub py-1.5 px-1">
                      <div className="text-[10px] text-[var(--muted)]">الثقة</div>
                      <div
                        className={`num text-xs font-bold ${
                          p.selectionDecision === 'NO_BET'
                            ? 'text-[#F59E0B]'
                            : 'text-[#00E68C]'
                        }`}
                      >
                        {p.confidence.toFixed(0)}%
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--muted)]">
                    <span>
                      {p.selectionDecision === 'NO_BET'
                        ? 'حذر: ثقة منخفضة'
                        : shortOutcomeCode(p.predictedOutcome)}
                    </span>
                    <span className="num">
                      صاحب الأرض {(p.probs1X2.h * 100).toFixed(0)}% · تعادل{' '}
                      {(p.probs1X2.d * 100).toFixed(0)}% · الضيف{' '}
                      {(p.probs1X2.a * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>
              ))}
              {(!history || history.items.length === 0) && (
                <div className="text-center py-8 text-xs text-[var(--muted)]">
                  لا توجد مباريات مطابقة للفلتر المحدد.
                </div>
              )}
            </div>

            {/* Desktop Table (Sticky First Match Column + Horizontal Scroll) */}
            <div className="hidden md:block table-wrap">
              <table>
                <thead>
                  <tr>
                    <th className="sticky start-0 bg-[#0D1424] z-10 min-w-[210px]">المباراة</th>
                    <th>الموسم والجولة</th>
                    <th>النتيجة المتوقعة</th>
                    <th>احتمال النتيجة الحرفية</th>
                    <th>فوز صاحب الأرض / تعادل / الضيف</th>
                    <th>القرار والثقة</th>
                    <th>النتيجة الفعلية</th>
                    <th>التقييم</th>
                  </tr>
                </thead>
                <tbody>
                  {(history?.items || []).map(({ prediction: p, evaluation: ev }) => (
                    <tr key={p.predictionId}>
                      <td className="sticky start-0 bg-[#0D1424] z-10 font-bold text-white whitespace-nowrap">
                        <span className="latin">{p.homeTeamName}</span>{' '}
                        <span className="text-[var(--muted)] font-normal mx-1">ضد</span>{' '}
                        <span className="latin">{p.awayTeamName}</span>
                      </td>
                      <td className="num text-xs text-[var(--muted)] whitespace-nowrap">
                        {p.season} · الجولة {p.gw}
                      </td>
                      <td dir="ltr" className="num font-black text-white whitespace-nowrap text-center">
                        {p.predictedScore.homeGoals} - {p.predictedScore.awayGoals}
                      </td>
                      <td className="num text-[var(--muted)] whitespace-nowrap">
                        {(p.exactScoreProb * 100).toFixed(1)}%
                      </td>
                      <td className="num text-xs text-slate-300 whitespace-nowrap">
                        {(p.probs1X2.h * 100).toFixed(0)}% / {(p.probs1X2.d * 100).toFixed(0)}% /{' '}
                        {(p.probs1X2.a * 100).toFixed(0)}%
                      </td>
                      <td className="num text-xs whitespace-nowrap">
                        {p.selectionDecision === 'NO_BET' ? (
                          <span className="text-[#F59E0B] font-bold">
                            حذر: ثقة منخفضة ({p.confidence.toFixed(0)}%)
                          </span>
                        ) : (
                          <span className="text-[#00E68C] font-bold">
                            {shortOutcomeCode(p.predictedOutcome)} ({p.confidence.toFixed(0)}%)
                          </span>
                        )}
                      </td>
                      <td dir="ltr" className="num font-bold text-white whitespace-nowrap text-center">
                        {ev.actualHomeGoals !== null && ev.actualAwayGoals !== null
                          ? `${ev.actualHomeGoals} - ${ev.actualAwayGoals}`
                          : '—'}
                      </td>
                      <td className="whitespace-nowrap">
                        <StatusLabel status={ev.status} />
                      </td>
                    </tr>
                  ))}
                  {(!history || history.items.length === 0) && (
                    <tr>
                      <td colSpan={8} className="text-center py-8 text-[var(--muted)]">
                        لا توجد مباريات مطابقة للفلتر المحدد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Sub-view 3: Analytics, Historical Backtest & Advanced Details */}
      {subTab === 'analytics' && (
        <div className="space-y-5">
          {/* Analytics Scope Filters */}
          <div className="surface-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="text-xs font-bold text-white">
              تصفية نتائج الدقة حسب الموسم أو نسخة المحرك
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={seasonFilter}
                onChange={(e) => setSeasonFilter(e.target.value)}
                className="input-dark px-2.5 min-h-[38px] text-xs num"
              >
                <option value="">كل المواسم المحفوظة</option>
                {activeAnalytics.bySeason.map((s) => (
                  <option key={s.season} value={s.season}>
                    موسم {s.season}
                  </option>
                ))}
              </select>
              <select
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                className="input-dark px-2.5 min-h-[38px] text-xs latin"
              >
                {overview.registeredModels.map((m) => (
                  <option key={m.modelVersion} value={m.modelVersion}>
                    الإصدار: {m.modelVersion}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Core Human-Friendly Metrics Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="surface-card p-4">
              <div className="text-xs font-bold text-white">دقة التوقعات الموثوقة</div>
              <div className="text-[11px] text-[var(--muted)] mt-0.5">
                نسبة الصواب في المباريات ذات الثقة العالية فقط
              </div>
              <div className="text-2xl font-black text-[#00E68C] num mt-2">
                {activeAnalytics.metrics.selective1X2Accuracy}%
              </div>
              <div className="text-[11px] text-[var(--muted)] num mt-1">
                من {activeAnalytics.metrics.pickedMatches} مباراة تم حسمها
              </div>
            </div>

            <div className="surface-card p-4">
              <div className="text-xs font-bold text-white">نسبة المباريات المحسومة</div>
              <div className="text-[11px] text-[var(--muted)] mt-0.5">
                نسبة المباريات الواضحة التي رجّح فيها النظام طرفاً
              </div>
              <div className="text-2xl font-black text-white num mt-2">
                {activeAnalytics.metrics.coveragePct}%
              </div>
              <div className="text-[11px] text-[var(--muted)] num mt-1">
                مباريات متكافئة تم تجنبها: {activeAnalytics.metrics.noBetMatches}
              </div>
            </div>

            <div className="surface-card p-4">
              <div className="text-xs font-bold text-white">الدقة على كل المباريات</div>
              <div className="text-[11px] text-[var(--muted)] mt-0.5">
                لو حُسبت جميع المباريات بما فيها المتكافئة
              </div>
              <div className="text-2xl font-black text-white num mt-2">
                {activeAnalytics.metrics.overall1X2Accuracy}%
              </div>
              <div className="text-[11px] text-[var(--muted)] num mt-1">
                إجمالي المباريات المحسومة: {activeAnalytics.metrics.settledMatches}
              </div>
            </div>

            <div className="surface-card p-4 border-[#4EA8FF]/30">
              <div className="text-xs font-bold text-[#4EA8FF]">
                دقة النتيجة الحرفية (الأهداف الدقيقة)
              </div>
              <div className="text-[11px] text-[var(--muted)] mt-0.5">
                مقياس مستقل لتطابق النتيجة الرقمية تماماً (مثل 2-1)
              </div>
              <div className="text-2xl font-black text-white num mt-2">
                {activeAnalytics.metrics.exactScoreAccuracy}%
              </div>
              <div className="text-[11px] text-[var(--muted)] mt-1">
                منفصل عن دقة الفوز والتعادل
              </div>
            </div>
          </div>

          {/* Home / Draw / Away Accuracy Breakdown */}
          <div className="surface-card p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="surface-sub p-3 flex items-center justify-between gap-2">
              <span className="text-[var(--muted)]">دقة توقع فوز صاحب الأرض (الموثوقة / الكل)</span>
              <span className="font-black text-white num shrink-0">
                {activeAnalytics.metrics.homeWinAccuracyPicked}% /{' '}
                {activeAnalytics.metrics.homeWinAccuracyAll}%
              </span>
            </div>
            <div className="surface-sub p-3 flex items-center justify-between gap-2">
              <span className="text-[var(--muted)]">دقة توقع التعادل (الموثوقة / الكل)</span>
              <span className="font-black text-white num shrink-0">
                {activeAnalytics.metrics.drawAccuracyPicked}% /{' '}
                {activeAnalytics.metrics.drawAccuracyAll}%
              </span>
            </div>
            <div className="surface-sub p-3 flex items-center justify-between gap-2">
              <span className="text-[var(--muted)]">دقة توقع فوز الضيف (الموثوقة / الكل)</span>
              <span className="font-black text-white num shrink-0">
                {activeAnalytics.metrics.awayWinAccuracyPicked}% /{' '}
                {activeAnalytics.metrics.awayWinAccuracyAll}%
              </span>
            </div>
          </div>

          {/* 5-Season Independent Out-of-Sample Test Results (Clean User View without RPS) */}
          <div className="surface-card overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-black text-white">
                الأداء التاريخي على 5 مواسم مستقلة + الموسم الحالي
              </div>
              <div className="text-xs text-[var(--muted)]">
                تم اختبار النموذج على مباريات لم يدخلها التدريب إطلاقاً
              </div>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-[var(--line)]">
              {bt.testSummary.perSeason.map((s) => (
                <div key={s.season} className="p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="num font-black text-white">موسم {s.season}</span>
                    <span className="num text-xs text-[var(--muted)]">
                      {s.picked} / {s.matches} مباراة ({s.coveragePct}%)
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="surface-sub py-1.5 px-1">
                      <div className="text-[10px] text-[var(--muted)]">الموثوقة</div>
                      <div className="num text-xs font-black text-[#00E68C]">
                        {s.selective1X2Accuracy}%
                      </div>
                    </div>
                    <div className="surface-sub py-1.5 px-1">
                      <div className="text-[10px] text-[var(--muted)]">الكلية</div>
                      <div className="num text-xs font-bold text-white">
                        {s.overall1X2Accuracy}%
                      </div>
                    </div>
                    <div className="surface-sub py-1.5 px-1">
                      <div className="text-[10px] text-[var(--muted)]">نتيجة حرفية</div>
                      <div className="num text-xs font-bold text-[#4EA8FF]">
                        {s.exactScoreAccuracy}%
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              {bt.liveSummary && (
                <div className="p-3.5 space-y-2 bg-[#FFC24B]/[0.04]">
                  <div className="flex items-center justify-between">
                    <span className="num font-black text-[#FFC24B]">
                      {bt.liveSummary.season} (الموسم الحي)
                    </span>
                    <span className="num text-xs text-[var(--muted)]">
                      {bt.liveSummary.picked} / {bt.liveSummary.finishedMatches} ({bt.liveSummary.coveragePct}%)
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="surface-sub py-1.5 px-1">
                      <div className="text-[10px] text-[var(--muted)]">الموثوقة</div>
                      <div className="num text-xs font-black text-[#00E68C]">
                        {bt.liveSummary.selective1X2Accuracy}%
                      </div>
                    </div>
                    <div className="surface-sub py-1.5 px-1">
                      <div className="text-[10px] text-[var(--muted)]">الكلية</div>
                      <div className="num text-xs font-bold text-white">
                        {bt.liveSummary.overall1X2Accuracy}%
                      </div>
                    </div>
                    <div className="surface-sub py-1.5 px-1">
                      <div className="text-[10px] text-[var(--muted)]">نتيجة حرفية</div>
                      <div className="num text-xs font-bold text-[#4EA8FF]">
                        {bt.liveSummary.exactScoreAccuracy}%
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block table-wrap">
              <table>
                <thead>
                  <tr>
                    <th className="sticky start-0 bg-[#0D1424] z-10">الموسم</th>
                    <th>المباريات</th>
                    <th>المختارة</th>
                    <th>نسبة التغطية</th>
                    <th>دقة المختارة</th>
                    <th>الدقة الكلية</th>
                    <th>نتيجة حرفية</th>
                  </tr>
                </thead>
                <tbody>
                  {bt.testSummary.perSeason.map((s) => (
                    <tr key={s.season}>
                      <td className="sticky start-0 bg-[#0D1424] z-10 num font-bold text-white">
                        {s.season}
                      </td>
                      <td className="num">{s.matches}</td>
                      <td className="num">{s.picked}</td>
                      <td className="num">{s.coveragePct}%</td>
                      <td className="num font-bold text-[#00E68C]">
                        {s.selective1X2Accuracy}%
                      </td>
                      <td className="num">{s.overall1X2Accuracy}%</td>
                      <td className="num text-[#4EA8FF]">{s.exactScoreAccuracy}%</td>
                    </tr>
                  ))}
                  {bt.liveSummary && (
                    <tr>
                      <td className="sticky start-0 bg-[#0D1424] z-10 num font-bold text-[#FFC24B]">
                        {bt.liveSummary.season} (الموسم الحي)
                      </td>
                      <td className="num">{bt.liveSummary.finishedMatches}</td>
                      <td className="num">{bt.liveSummary.picked}</td>
                      <td className="num">{bt.liveSummary.coveragePct}%</td>
                      <td className="num font-bold text-[#00E68C]">
                        {bt.liveSummary.selective1X2Accuracy}%
                      </td>
                      <td className="num">{bt.liveSummary.overall1X2Accuracy}%</td>
                      <td className="num text-[#4EA8FF]">
                        {bt.liveSummary.exactScoreAccuracy}%
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Progressive Disclosure: Advanced Technical & Statistical Diagnostics (Houses RPS) */}
          <details className="surface-card group">
            <summary className="p-4 cursor-pointer list-none flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-black text-white">
                  التفاصيل التقنية ومؤشرات المعايرة الإحصائية
                </div>
                <div className="text-xs text-[var(--muted)] mt-0.5">
                  درجة دقة التوزيع (RPS - الأقل أفضل) ومقارنة النماذج المرجعية وإدارة النسخ
                </div>
              </div>
              <ChevronDown
                size={18}
                className="text-[var(--muted)] transition-transform group-open:rotate-180 shrink-0"
              />
            </summary>

            <div className="px-4 pb-4 space-y-4 border-t border-[var(--line)] pt-4">
              {/* Calibration summary */}
              <div className="surface-sub p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-[var(--muted)] inline-flex items-center">
                  درجة دقة التوزيع (RPS - الأقل أفضل) ومقاييس المعايرة:
                  <InfoHint
                    title="درجة دقة التوزيع (RPS)"
                    text="مقياس تقني لتقييم جودة توزيع الاحتمالات مقارنة بالنتائج الفعلية. القيمة الأقرب إلى الصفر تعني دقة احتمالية أعلى."
                  />
                </span>
                <span dir="ltr" className="num font-bold text-white">
                  RPS {activeAnalytics.metrics.rps} · Log Loss {activeAnalytics.metrics.logLoss} ·
                  Brier {activeAnalytics.metrics.brierScore} · ECE {activeAnalytics.metrics.ece}
                </span>
              </div>

              {/* Per-season technical RPS summary */}
              <div className="flex flex-wrap gap-2">
                {bt.testSummary.perSeason.map((s) => (
                  <div key={s.season} className="surface-sub px-3 py-1.5 text-[11px] num">
                    <span className="text-[var(--muted)]">موسم {s.season}:</span>{' '}
                    <span className="text-white font-bold">RPS {s.rps}</span>
                  </div>
                ))}
                {bt.liveSummary && (
                  <div className="surface-sub px-3 py-1.5 text-[11px] num">
                    <span className="text-[#FFC24B]">الحي {bt.liveSummary.season}:</span>{' '}
                    <span className="text-white font-bold">RPS {bt.liveSummary.rps}</span>
                  </div>
                )}
              </div>

              {/* Baselines comparison cards (mobile) + table (desktop) */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-white">
                  مقارنة مع النماذج المرجعية ({bt.bivariateDecision.reason} | {bt.ensembleDecision.reason})
                </div>

                <div className="md:hidden space-y-2">
                  {bt.testVsBaselines.map((row) => (
                    <div key={row.modelId} className="surface-sub p-3 space-y-1.5 text-xs">
                      <div className="font-bold text-white latin">{row.label}</div>
                      <div className="flex flex-wrap justify-between gap-2 num text-[11px] text-[var(--muted)]">
                        <span>الدقة الكلية: {row.overall1X2Accuracy}%</span>
                        <span>
                          الموثوقة:{' '}
                          <strong className="text-[#00E68C]">
                            {row.selective1X2Accuracy !== null
                              ? `${row.selective1X2Accuracy}% (${row.coveragePct}%)`
                              : '—'}
                          </strong>
                        </span>
                      </div>
                      <div className="num text-[11px] text-slate-300">
                        درجة دقة التوزيع (RPS - الأقل أفضل):{' '}
                        <span dir="ltr" className="bidi-isolate font-bold">
                          {row.rps} [{row.rpsCi95.ciLow}, {row.rpsCi95.ciHigh}]
                        </span>{' '}
                        · Log Loss {row.logLoss}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="hidden md:block table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th className="sticky start-0 bg-[#080D19] z-10">النموذج</th>
                        <th>درجة دقة التوزيع (RPS - الأقل أفضل)</th>
                        <th>خسارة اللوغاريتم</th>
                        <th>خطأ المعايرة</th>
                        <th>الدقة الكلية</th>
                        <th>دقة المختارة (التغطية)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bt.testVsBaselines.map((row) => (
                        <tr key={row.modelId}>
                          <td className="sticky start-0 bg-[#080D19] z-10 font-bold text-white latin">
                            {row.label}
                          </td>
                          <td dir="ltr" className="num">
                            {row.rps}{' '}
                            <span className="text-[11px] text-[var(--muted)]">
                              [{row.rpsCi95.ciLow}, {row.rpsCi95.ciHigh}]
                            </span>
                          </td>
                          <td className="num">{row.logLoss}</td>
                          <td className="num">{row.ece}</td>
                          <td className="num">{row.overall1X2Accuracy}%</td>
                          <td className="num font-bold text-[#00E68C]">
                            {row.selective1X2Accuracy !== null
                              ? `${row.selective1X2Accuracy}% (${row.coveragePct}%)`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Model Version Registry & Rollback + DB Migrations */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="surface-sub p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-black text-white">
                    <ArrowLeftRight size={14} className="text-[var(--accent)]" />
                    نسخ المحرك وإمكانية التراجع
                  </div>
                  <div className="space-y-2">
                    {overview.registeredModels.map((m) => {
                      const isActive = overview.activeModel?.modelVersion === m.modelVersion;
                      return (
                        <div
                          key={m.modelVersion}
                          className="rounded-xl border border-[var(--line)] bg-[#070B14]/60 p-3 flex items-center justify-between gap-2"
                        >
                          <div>
                            <div className="text-xs font-bold text-white latin">
                              {m.modelVersion}
                            </div>
                            <div className="text-[11px] text-[var(--muted)] mt-0.5">
                              {m.description}
                            </div>
                          </div>
                          {isActive ? (
                            <span className="text-[11px] font-black text-[#00E68C] inline-flex items-center gap-1 shrink-0">
                              <ShieldCheck size={13} />
                              مفعّل
                            </span>
                          ) : (
                            <button
                              onClick={() => handleRollback(m.modelVersion)}
                              className="btn-ghost px-3 py-1.5 text-[11px] font-bold shrink-0"
                            >
                              تفعيل هذا الإصدار
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="surface-sub p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-black text-white">
                    <Database size={14} className="text-[#4EA8FF]" />
                    لقطات البيانات وسلامة التخزين
                  </div>
                  <div className="space-y-2 text-xs">
                    {overview.dataVersions.map((dv) => (
                      <div
                        key={dv.versionId}
                        className="rounded-xl border border-[var(--line)] bg-[#070B14]/60 p-3 num"
                      >
                        <div className="font-bold text-white">{dv.versionId}</div>
                        <div className="text-[11px] text-[var(--muted)] mt-0.5 break-all">
                          المباريات: {dv.totalMatches} (المنتهية: {dv.finishedMatches}) · البصمة:{' '}
                          {dv.datasetHash.slice(0, 16)}...
                        </div>
                      </div>
                    ))}
                    <div className="rounded-xl border border-[var(--line)] bg-[#070B14]/60 p-3 num text-[11px] text-[var(--muted)]">
                      تحديثات قاعدة البيانات المطبقة:{' '}
                      {overview.migrations.map((mg) => mg.id).join(', ')}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
