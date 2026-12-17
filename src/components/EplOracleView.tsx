import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  CheckCircle2,
  Database,
  History,
  RefreshCw,
  Search,
  ShieldCheck,
  Target,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../utils/apiClient';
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
  if (outcome === 'H') return homeName;
  if (outcome === 'A') return awayName;
  return 'Draw';
}

function StatusLabel({ status }: { status: PredictionEvalStatus }) {
  if (status === 'CORRECT') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#00E68C]">
        <CheckCircle2 size={12} />
        CORRECT
      </span>
    );
  }
  if (status === 'WRONG') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FF5C72]">
        <XCircle size={12} />
        WRONG
      </span>
    );
  }
  if (status === 'NO_BET') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#F59E0B]">
        NO BET
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4EA8FF]">
      PENDING
    </span>
  );
}

function PredictionCard({
  item,
}: {
  item: MatchPredictionWithEvaluation;
}) {
  const { prediction: p, evaluation: ev } = item;
  const isNoBet = p.selectionDecision === 'NO_BET';
  const predictedOutcomeName = outcomeLabel(
    p.predictedOutcome,
    p.homeTeamName,
    p.awayTeamName
  );

  return (
    <div className="surface-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] pb-2.5">
        <div className="text-[11px] text-[var(--muted)] num">
          {p.season} · GW{p.gw} · {p.matchDateIso.slice(0, 10)}
        </div>
        <StatusLabel status={ev.status} />
      </div>

      {/* Match Title & Core Prediction Output */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-black text-white latin">
            {p.homeTeamName} <span className="text-[var(--muted)] font-normal">vs</span>{' '}
            {p.awayTeamName}
          </div>
          <div className="text-xs text-[var(--muted)] mt-1">
            {isNoBet ? (
              <span className="text-[#F59E0B] font-bold latin">
                NO BET / LOW CONFIDENCE (Lean: {predictedOutcomeName})
              </span>
            ) : (
              <span className="text-white font-bold latin">
                Outcome:{' '}
                <span className="text-[#00E68C]">{predictedOutcomeName}</span>
              </span>
            )}
          </div>
        </div>

        <div className="text-end">
          <div className="text-[10px] text-[var(--muted)] uppercase tracking-wider">
            Prediction
          </div>
          <div className="text-2xl font-black text-white num leading-none mt-0.5">
            {p.predictedScore.homeGoals} - {p.predictedScore.awayGoals}
          </div>
          <div className="text-[11px] text-[var(--muted)] num mt-1">
            Exact Score Prob: {(p.exactScoreProb * 100).toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Separated 1X2 Probabilities & Confidence */}
      <div className="grid grid-cols-4 gap-2 border-t border-[var(--line)] pt-3 text-center">
        <div className="surface-sub py-2 px-1">
          <div className="text-[10px] text-[var(--muted)]">Home</div>
          <div className="text-xs font-bold text-white num">
            {(p.probs1X2.h * 100).toFixed(1)}%
          </div>
        </div>
        <div className="surface-sub py-2 px-1">
          <div className="text-[10px] text-[var(--muted)]">Draw</div>
          <div className="text-xs font-bold text-white num">
            {(p.probs1X2.d * 100).toFixed(1)}%
          </div>
        </div>
        <div className="surface-sub py-2 px-1">
          <div className="text-[10px] text-[var(--muted)]">Away</div>
          <div className="text-xs font-bold text-white num">
            {(p.probs1X2.a * 100).toFixed(1)}%
          </div>
        </div>
        <div className="surface-sub py-2 px-1">
          <div className="text-[10px] text-[var(--muted)]">Confidence</div>
          <div
            className={`text-xs font-black num ${
              isNoBet ? 'text-[#F59E0B]' : 'text-[#00E68C]'
            }`}
          >
            {p.confidence.toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Top Scorelines + Quality/Uncertainty Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)] pt-1">
        <div className="num">
          Top Scores:{' '}
          {p.topScorelines
            .slice(0, 3)
            .map((s) => `${s.homeGoals}-${s.awayGoals} (${(s.prob * 100).toFixed(0)}%)`)
            .join(' · ')}
        </div>
        {ev.actualHomeGoals !== null && ev.actualAwayGoals !== null ? (
          <div className="font-bold text-white num">
            Actual: {ev.actualHomeGoals} - {ev.actualAwayGoals}
          </div>
        ) : (
          <div className="num">
            Agrmt {(p.modelAgreement * 100).toFixed(0)}% · Qual{' '}
            {(p.dataQualityScore * 100).toFixed(0)}%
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
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات EPL Oracle');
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
          جاري تحميل منظومة EPL Oracle من قاعدة البيانات...
        </div>
      </div>
    );
  }

  if (error || !overview) {
    return (
      <div className="surface-card p-8 text-center space-y-3">
        <div className="text-sm font-bold text-[#FF5C72]">
          {error || 'تعذر تحميل بيانات EPL Oracle'}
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
      {/* Top Bar Contract: Breadcrumb + Model Status + Primary Action */}
      <div className="surface-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[11px] text-[var(--muted)] latin">
            EPL Oracle / {overview.activeModel?.modelVersion || 'v2.0.0'}
          </div>
          <h1 className="text-lg sm:text-xl font-black text-white mt-0.5">
            منظومة توقعات الدوري الإنجليزي الممتاز (EPL Oracle)
          </h1>
          <div className="text-xs text-[var(--muted)] mt-0.5 num">
            اختبار تاريخي مستقل (5 مواسم · {bt.testSummary.matches} مباراة): دقة انتقائية{' '}
            <span className="text-[#00E68C] font-bold">
              {bt.testSummary.selective1X2Accuracy}%
            </span>{' '}
            بتغطية{' '}
            <span className="text-white font-bold">{bt.testSummary.coveragePct}%</span> · RPS{' '}
            <span className="text-white font-bold">{bt.testSummary.rps}</span>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 p-1 rounded-xl border border-[var(--line)] bg-[#070B14]/70">
            <button
              onClick={() => setSubTab('predictions')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap ${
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
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap ${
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
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap ${
                subTab === 'analytics'
                  ? 'bg-[var(--accent)] text-[#03150e]'
                  : 'text-[var(--muted)] hover:text-white'
              }`}
            >
              <BarChart3 size={13} />
              التحليلات والاختبار
            </button>
          </div>

          <button
            onClick={handleSyncFixtures}
            disabled={syncing}
            className="btn-ghost px-3 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={13} className={syncing ? 'animate-spin text-[var(--accent)]' : ''} />
            تحديث وتسوية المباريات
          </button>
        </div>
      </div>

      {/* Sub-view 1: Predictions */}
      {subTab === 'predictions' && (
        <div className="space-y-5">
          {/* Upcoming Pre-Kickoff Frozen Predictions */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-black text-white">
                المباريات القادمة (توقعات محفوظة ومقفلة قبل الانطلاق)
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
                  اضغط على "تحديث وتسوية المباريات" لجلب جدول الجولة القادمة وتوليد التوقعات المقفلة قبل انطلاق المباريات.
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
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-black text-white">
                أحدث المباريات المُسوّاة (التوقع المحفوظ مقابل النتيجة الفعلية)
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
          <div className="surface-card p-3.5 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[180px]">
              <Search
                size={14}
                className="absolute top-1/2 -translate-y-1/2 start-3 text-[var(--muted)]"
              />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث باسم النادي..."
                className="input-dark w-full ps-8 pe-3 py-1.5 text-xs"
              />
            </div>

            <select
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value)}
              className="input-dark px-2.5 py-1.5 text-xs num"
            >
              <option value="">كل المواسم</option>
              {(history?.availableSeasons || []).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={gwFilter}
              onChange={(e) => setGwFilter(e.target.value)}
              className="input-dark px-2.5 py-1.5 text-xs num"
            >
              <option value="">كل الجولات</option>
              {(history?.availableGws || []).map((g) => (
                <option key={g} value={String(g)}>
                  GW {g}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as PredictionEvalStatus | 'ALL')
              }
              className="input-dark px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">كل الحالات</option>
              <option value="CORRECT">CORRECT</option>
              <option value="WRONG">WRONG</option>
              <option value="NO_BET">NO BET</option>
              <option value="PENDING">PENDING</option>
            </select>

            <select
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
              className="input-dark px-2.5 py-1.5 text-xs latin"
            >
              {(history?.availableModels || []).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          {/* Match History Table */}
          <div className="surface-card overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between text-xs">
              <span className="font-bold text-white">
                سجل التوقعات التاريخي والحالي
              </span>
              <span className="text-[var(--muted)] num">
                إجمالي المطابق: {history?.totalMatched ?? 0}
              </span>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الموسم / الجولة</th>
                    <th>المباراة</th>
                    <th>النتيجة المتوقعة</th>
                    <th>احتمال النتيجة الدقيقة</th>
                    <th>احتمالات 1X2 (H/D/A)</th>
                    <th>القرار والثقة</th>
                    <th>النتيجة الفعلية</th>
                    <th>الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {(history?.items || []).map(({ prediction: p, evaluation: ev }) => (
                    <tr key={p.predictionId}>
                      <td className="num text-xs text-[var(--muted)] whitespace-nowrap">
                        {p.season} · GW{p.gw}
                      </td>
                      <td className="font-bold text-white latin whitespace-nowrap">
                        {p.homeTeamName} vs {p.awayTeamName}
                      </td>
                      <td className="num font-black text-white">
                        {p.predictedScore.homeGoals} - {p.predictedScore.awayGoals}
                      </td>
                      <td className="num text-[var(--muted)]">
                        {(p.exactScoreProb * 100).toFixed(1)}%
                      </td>
                      <td className="num text-xs text-slate-300 whitespace-nowrap">
                        {(p.probs1X2.h * 100).toFixed(0)}% / {(p.probs1X2.d * 100).toFixed(0)}% /{' '}
                        {(p.probs1X2.a * 100).toFixed(0)}%
                      </td>
                      <td className="num text-xs whitespace-nowrap">
                        {p.selectionDecision === 'NO_BET' ? (
                          <span className="text-[#F59E0B] font-bold">
                            NO BET ({p.confidence.toFixed(0)}%)
                          </span>
                        ) : (
                          <span className="text-[#00E68C] font-bold">
                            {p.predictedOutcome} ({p.confidence.toFixed(0)}%)
                          </span>
                        )}
                      </td>
                      <td className="num font-bold text-white">
                        {ev.actualHomeGoals !== null && ev.actualAwayGoals !== null
                          ? `${ev.actualHomeGoals} - ${ev.actualAwayGoals}`
                          : '—'}
                      </td>
                      <td>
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

      {/* Sub-view 3: Analytics, Historical Backtest & Model Registry */}
      {subTab === 'analytics' && (
        <div className="space-y-5">
          {/* Analytics Scope Filters */}
          <div className="surface-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="text-xs font-bold text-white">
              تصفية المقاييس المخزنة في قاعدة البيانات
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={seasonFilter}
                onChange={(e) => setSeasonFilter(e.target.value)}
                className="input-dark px-2.5 py-1.5 text-xs num"
              >
                <option value="">كل المواسم المخزنة</option>
                {activeAnalytics.bySeason.map((s) => (
                  <option key={s.season} value={s.season}>
                    {s.season}
                  </option>
                ))}
              </select>
              <select
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                className="input-dark px-2.5 py-1.5 text-xs latin"
              >
                {overview.registeredModels.map((m) => (
                  <option key={m.modelVersion} value={m.modelVersion}>
                    {m.modelVersion}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 11 Required Metrics Grid — Strict Isolation between 1X2 and Exact Score */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="surface-card p-3.5">
              <div className="text-[11px] text-[var(--muted)]">Selective 1X2 Accuracy</div>
              <div className="text-2xl font-black text-[#00E68C] num mt-1">
                {activeAnalytics.metrics.selective1X2Accuracy}%
              </div>
              <div className="text-[11px] text-[var(--muted)] num mt-1">
                من {activeAnalytics.metrics.pickedMatches} مباراة منتقاة
              </div>
            </div>
            <div className="surface-card p-3.5">
              <div className="text-[11px] text-[var(--muted)]">Target Coverage</div>
              <div className="text-2xl font-black text-white num mt-1">
                {activeAnalytics.metrics.coveragePct}%
              </div>
              <div className="text-[11px] text-[var(--muted)] num mt-1">
                NO BET: {activeAnalytics.metrics.noBetMatches}
              </div>
            </div>
            <div className="surface-card p-3.5">
              <div className="text-[11px] text-[var(--muted)]">Overall 1X2 Accuracy</div>
              <div className="text-2xl font-black text-white num mt-1">
                {activeAnalytics.metrics.overall1X2Accuracy}%
              </div>
              <div className="text-[11px] text-[var(--muted)] num mt-1">
                إجمالي المحسومة: {activeAnalytics.metrics.settledMatches}
              </div>
            </div>
            <div className="surface-card p-3.5 border-[#4EA8FF]/30">
              <div className="text-[11px] text-[#4EA8FF]">
                Exact Score Accuracy (معزول)
              </div>
              <div className="text-2xl font-black text-white num mt-1">
                {activeAnalytics.metrics.exactScoreAccuracy}%
              </div>
              <div className="text-[11px] text-[var(--muted)] num mt-1">
                منفصل تماماً عن دقة 1X2
              </div>
            </div>
            <div className="surface-card p-3.5">
              <div className="text-[11px] text-[var(--muted)]">RPS / Log Loss / ECE</div>
              <div className="text-lg font-black text-white num mt-1">
                {activeAnalytics.metrics.rps}
              </div>
              <div className="text-[11px] text-[var(--muted)] num mt-1">
                LL {activeAnalytics.metrics.logLoss} · Brier {activeAnalytics.metrics.brierScore} · ECE{' '}
                {activeAnalytics.metrics.ece}
              </div>
            </div>
          </div>

          {/* Home / Draw / Away Accuracy Breakdown */}
          <div className="surface-card p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="surface-sub p-3 flex items-center justify-between">
              <span className="text-[var(--muted)]">Home Win Accuracy (Picked / All)</span>
              <span className="font-black text-white num">
                {activeAnalytics.metrics.homeWinAccuracyPicked}% /{' '}
                {activeAnalytics.metrics.homeWinAccuracyAll}%
              </span>
            </div>
            <div className="surface-sub p-3 flex items-center justify-between">
              <span className="text-[var(--muted)]">Draw Accuracy (Picked / All)</span>
              <span className="font-black text-white num">
                {activeAnalytics.metrics.drawAccuracyPicked}% /{' '}
                {activeAnalytics.metrics.drawAccuracyAll}%
              </span>
            </div>
            <div className="surface-sub p-3 flex items-center justify-between">
              <span className="text-[var(--muted)]">Away Win Accuracy (Picked / All)</span>
              <span className="font-black text-white num">
                {activeAnalytics.metrics.awayWinAccuracyPicked}% /{' '}
                {activeAnalytics.metrics.awayWinAccuracyAll}%
              </span>
            </div>
          </div>

          {/* 5-Season Independent Out-of-Sample Test Table */}
          <div className="surface-card overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-black text-white">
                نتائج الاختبار التاريخي المستقل عبر 5 مواسم (2021-22 إلى 2025-26) + الموسم الحي
              </div>
              <div className="text-xs text-[var(--muted)] num">
                نموذج مجمد بعد Validation (2018-21) بدون أي إعادة ضبط على Test
              </div>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الموسم</th>
                    <th>المباريات</th>
                    <th>المنتقاة</th>
                    <th>Coverage</th>
                    <th>Selective 1X2</th>
                    <th>Overall 1X2</th>
                    <th>Exact Score</th>
                    <th>RPS</th>
                    <th>Log Loss</th>
                  </tr>
                </thead>
                <tbody>
                  {bt.testSummary.perSeason.map((s) => (
                    <tr key={s.season}>
                      <td className="num font-bold text-white">{s.season}</td>
                      <td className="num">{s.matches}</td>
                      <td className="num">{s.picked}</td>
                      <td className="num">{s.coveragePct}%</td>
                      <td className="num font-bold text-[#00E68C]">
                        {s.selective1X2Accuracy}%
                      </td>
                      <td className="num">{s.overall1X2Accuracy}%</td>
                      <td className="num text-[#4EA8FF]">{s.exactScoreAccuracy}%</td>
                      <td className="num">{s.rps}</td>
                      <td className="num">{s.logLoss}</td>
                    </tr>
                  ))}
                  {bt.liveSummary && (
                    <tr>
                      <td className="num font-bold text-[#FFC24B]">
                        {bt.liveSummary.season} (Live)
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
                      <td className="num">{bt.liveSummary.rps}</td>
                      <td className="num">{bt.liveSummary.logLoss}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Head-to-Head vs Phase 1 Baselines */}
          <div className="surface-card overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-black text-white">
                المقارنة المنهجية مع خطوط الأساس (1,900 مباراة اختبار مستقلة)
              </div>
              <div className="text-xs text-[var(--muted)]">
                {bt.bivariateDecision.reason} | {bt.ensembleDecision.reason}
              </div>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>النموذج</th>
                    <th>RPS (95% CI)</th>
                    <th>Log Loss</th>
                    <th>Brier</th>
                    <th>ECE</th>
                    <th>Overall 1X2</th>
                    <th>Selective 1X2 (Cov)</th>
                  </tr>
                </thead>
                <tbody>
                  {bt.testVsBaselines.map((row) => (
                    <tr key={row.modelId}>
                      <td className="font-bold text-white latin">{row.label}</td>
                      <td className="num">
                        {row.rps}{' '}
                        <span className="text-[11px] text-[var(--muted)]">
                          [{row.rpsCi95.ciLow}, {row.rpsCi95.ciHigh}]
                        </span>
                      </td>
                      <td className="num">{row.logLoss}</td>
                      <td className="num">{row.brier}</td>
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
            <div className="surface-card p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-black text-white">
                <ArrowLeftRight size={15} className="text-[var(--accent)]" />
                سجل نسخ النماذج (Version Registry & Rollback)
              </div>
              <div className="space-y-2">
                {overview.registeredModels.map((m) => {
                  const isActive = overview.activeModel?.modelVersion === m.modelVersion;
                  return (
                    <div
                      key={m.modelVersion}
                      className="surface-sub p-3 flex items-center justify-between gap-2"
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
                          ACTIVE
                        </span>
                      ) : (
                        <button
                          onClick={() => handleRollback(m.modelVersion)}
                          className="btn-ghost px-3 py-1.5 text-[11px] font-bold shrink-0"
                        >
                          تفعيل / Rollback
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="surface-card p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-black text-white">
                <Database size={15} className="text-[#4EA8FF]" />
                إصدارات البيانات والهجرات (Migrations & Data Lineage)
              </div>
              <div className="space-y-2 text-xs">
                {overview.dataVersions.map((dv) => (
                  <div key={dv.versionId} className="surface-sub p-3 num">
                    <div className="font-bold text-white">{dv.versionId}</div>
                    <div className="text-[11px] text-[var(--muted)] mt-0.5">
                      Matches: {dv.totalMatches} (Finished: {dv.finishedMatches}) · SHA-256:{' '}
                      {dv.datasetHash.slice(0, 16)}...
                    </div>
                  </div>
                ))}
                <div className="surface-sub p-3 num text-[11px] text-[var(--muted)]">
                  Applied Schema Migrations:{' '}
                  {overview.migrations.map((mg) => mg.id).join(', ')}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
