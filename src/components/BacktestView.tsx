// FPL EDGE — Walk-Forward Backtest View
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  FlaskConical,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import {
  deleteCloudHumanPick,
  loadCloudHumanPicks,
  saveCloudHumanPick,
  type User,
} from '../firebase';
import { calcPlayerXp } from '../utils/fplEngine';
import { apiFetch } from '../utils/apiClient';
import { posLabelAr } from './UxHelpers';
import type {
  BacktestReport,
  BootstrapPayload,
  CalibrationBin,
  HumanPredictionLock,
  HumanVsModelGwComparison,
  OptimalSquadResult,
} from '../types/fpl';

const HUMAN_PICKS_STORAGE_KEY = 'fpl_edge_human_picks_v1';

function CalibrationCurveChart({
  bins,
  compareBins,
  compareLabel,
  title,
}: {
  bins: CalibrationBin[];
  compareBins?: CalibrationBin[];
  compareLabel?: string;
  title: string;
}) {
  const width = 420;
  const height = 210;
  const padL = 40;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const toX = (p: number) => padL + p * plotW;
  const toY = (p: number) => padT + (1 - p) * plotH;

  const pointsStr = bins
    .map((b) => `${toX(b.predictedMeanProb).toFixed(1)},${toY(b.actualHitRate).toFixed(1)}`)
    .join(' ');

  const comparePointsStr = (compareBins || [])
    .map((b) => `${toX(b.predictedMeanProb).toFixed(1)},${toY(b.actualHitRate).toFixed(1)}`)
    .join(' ');

  return (
    <div className="surface-card p-3.5 sm:p-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h3 className="font-bold text-sm">{title}</h3>
        <div className="flex items-center gap-3 text-[10.5px] text-[var(--muted)]">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-[#00E68C] inline-block" /> المنحنى المختار
          </span>
          {compareBins && compareBins.length > 1 && (
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-0.5 bg-[#F59E0B] inline-block" /> {compareLabel || 'Raw'}
            </span>
          )}
        </div>
      </div>
      {bins.length === 0 ? (
        <div className="h-[190px] grid place-items-center text-xs text-[var(--muted)]">
          لا توجد عينات كافية لرسم منحنى المعايرة.
        </div>
      ) : (
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto max-h-[230px]">
          {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
            <g key={tick}>
              <line
                x1={padL}
                y1={toY(tick)}
                x2={width - padR}
                y2={toY(tick)}
                stroke="rgba(255,255,255,0.08)"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 6}
                y={toY(tick) + 3}
                textAnchor="end"
                fill="#8B99B8"
                fontSize="9"
                className="num"
              >
                {Math.round(tick * 100)}%
              </text>
              <text
                x={toX(tick)}
                y={height - 8}
                textAnchor="middle"
                fill="#8B99B8"
                fontSize="9"
                className="num"
              >
                {Math.round(tick * 100)}%
              </text>
            </g>
          ))}

          {/* Perfect Calibration Diagonal */}
          <line
            x1={toX(0)}
            y1={toY(0)}
            x2={toX(1)}
            y2={toY(1)}
            stroke="#64748B"
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />

          {/* Optional Raw Uncalibrated Comparison Curve */}
          {compareBins && compareBins.length > 1 && (
            <polyline
              fill="none"
              stroke="#F59E0B"
              strokeWidth="1.6"
              strokeDasharray="4 3"
              opacity={0.75}
              points={comparePointsStr}
            />
          )}

          {/* Primary Calibration Polyline */}
          {bins.length > 1 && (
            <polyline
              fill="none"
              stroke="#00E68C"
              strokeWidth="2.4"
              points={pointsStr}
            />
          )}

          {bins.map((b) => (
            <g key={b.binLabel}>
              <circle
                cx={toX(b.predictedMeanProb)}
                cy={toY(b.actualHitRate)}
                r={Math.max(3.5, Math.min(7.5, Math.sqrt(b.count) * 0.28))}
                fill="#00E68C"
                stroke="#0A0F1E"
                strokeWidth="1.5"
              />
              <title>
                {`${b.binLabel}: متوقع ${(b.predictedMeanProb * 100).toFixed(1)}% · فعلي ${(b.actualHitRate * 100).toFixed(1)}% (n=${b.count})`}
              </title>
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

export function BacktestView({
  bootstrap = null,
  user = null,
  activeAccountId = 'primary',
  activeAccountLabel = 'فريقي الأساسي',
  starterIds = [],
  benchIds = [],
  captainId = 0,
  viceCaptainId = 0,
  optimalXi = null,
}: {
  bootstrap?: BootstrapPayload | null;
  user?: User | null;
  activeAccountId?: string;
  activeAccountLabel?: string;
  starterIds?: number[];
  benchIds?: number[];
  captainId?: number;
  viceCaptainId?: number;
  optimalXi?: OptimalSquadResult | null;
}) {
  const [report, setReport] = useState<BacktestReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [curveMode, setCurveMode] = useState<'5plus' | '5plus_raw' | '2plus'>('5plus');

  const [humanLocks, setHumanLocks] = useState<HumanPredictionLock[]>(() => {
    try {
      const raw = localStorage.getItem(HUMAN_PICKS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as HumanPredictionLock[]) : [];
    } catch {
      return [];
    }
  });
  const [comparisons, setComparisons] = useState<HumanVsModelGwComparison[]>([]);
  const [evaluatingHuman, setEvaluatingHuman] = useState(false);
  const [humanNote, setHumanNote] = useState('');
  const [savingPick, setSavingPick] = useState(false);

  const fetchBacktest = () => {
    setLoading(true);
    setError(null);
    apiFetch('/api/fpl/backtest')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP_' + r.status))))
      .then((data: BacktestReport) => setReport(data))
      .catch((err) => setError(err instanceof Error ? err.message : 'فشل التحقق التاريخي'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchBacktest();
  }, []);

  // Persist locks locally whenever changed
  useEffect(() => {
    try {
      localStorage.setItem(HUMAN_PICKS_STORAGE_KEY, JSON.stringify(humanLocks));
    } catch {
      // Ignore quota issues
    }
  }, [humanLocks]);

  // Merge cloud Human Picks when authenticated
  useEffect(() => {
    if (!user?.uid) return;
    let cancelled = false;
    loadCloudHumanPicks(user.uid)
      .then((cloudLocks) => {
        if (cancelled || cloudLocks.length === 0) return;
        setHumanLocks((prev) => {
          const byKey = new Map<string, HumanPredictionLock>();
          for (const lk of prev) byKey.set(`${lk.gw}:${lk.accountId}`, lk);
          for (const lk of cloudLocks) byKey.set(`${lk.gw}:${lk.accountId}`, lk);
          return [...byKey.values()].sort((a, b) => b.gw - a.gw);
        });
      })
      .catch(() => {
        // Keep local picks cleanly if offline or unverified
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  // Evaluate locked picks against realized GW stats via backend endpoint
  const evaluateLocks = useCallback(async (locksToEval: HumanPredictionLock[]) => {
    if (locksToEval.length === 0) {
      setComparisons([]);
      return;
    }
    setEvaluatingHuman(true);
    try {
      const res = await apiFetch('/api/fpl/human-vs-model/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locks: locksToEval }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { comparisons?: HumanVsModelGwComparison[] };
      if (Array.isArray(data.comparisons)) {
        setComparisons(data.comparisons);
      }
    } finally {
      setEvaluatingHuman(false);
    }
  }, []);

  useEffect(() => {
    evaluateLocks(humanLocks);
  }, [humanLocks, evaluateLocks]);

  const playerMap = useMemo(
    () => new Map((bootstrap?.players || []).map((p) => [p.id, p])),
    [bootstrap?.players]
  );

  const humanXiExpectedXp = useMemo(() => {
    if (!bootstrap || starterIds.length === 0) return 0;
    const sum = starterIds.reduce((s, id) => {
      const p = playerMap.get(id);
      return s + (p ? calcPlayerXp(p) : 0);
    }, 0);
    const capP = playerMap.get(captainId);
    return Number((sum + (capP ? calcPlayerXp(capP) : 0)).toFixed(1));
  }, [bootstrap, starterIds, captainId, playerMap]);

  const handleLockCurrentWeek = async () => {
    if (!bootstrap || starterIds.length !== 11 || benchIds.length !== 4 || !optimalXi) return;
    setSavingPick(true);
    try {
      const lock: HumanPredictionLock = {
        gw: bootstrap.nextGw,
        accountId: activeAccountId || 'primary',
        accountLabel: activeAccountLabel || 'فريقي الأساسي',
        captainId,
        viceCaptainId,
        starterIds: [...starterIds],
        benchIds: [...benchIds],
        notes: humanNote.trim().slice(0, 300),
        lockedAt: new Date().toISOString(),
        modelCaptainId: optimalXi.captain.id,
        modelXiIds: optimalXi.starters.map((p) => p.id),
        modelXiExpectedXp: optimalXi.totalXp,
        humanXiExpectedXp,
      };
      setHumanLocks((prev) => {
        const filtered = prev.filter(
          (lk) => !(lk.gw === lock.gw && lk.accountId === lock.accountId)
        );
        return [lock, ...filtered].sort((a, b) => b.gw - a.gw);
      });
      setHumanNote('');
      if (user) {
        await saveCloudHumanPick(user, lock).catch(() => {});
      }
    } finally {
      setSavingPick(false);
    }
  };

  const handleDeleteLock = async (gw: number, accId: string) => {
    setHumanLocks((prev) => prev.filter((lk) => !(lk.gw === gw && lk.accountId === accId)));
    if (user?.uid) {
      await deleteCloudHumanPick(user.uid, gw, accId).catch(() => {});
    }
  };

  if (loading) {
    return (
      <div className="surface-card p-8 text-center space-y-2">
        <Activity className="mx-auto text-[var(--accent)] animate-spin" size={24} />
        <div className="text-sm font-bold text-white">
          جاري تشغيل الاختبار التاريخي المتدحرج (Leak-Free Walk-Forward Backtest)...
        </div>
        <div className="text-xs text-[var(--muted)]">
          محاكاة كل جولة مكتملة باستخدام بيانات ما قبل الجولة فقط ومقارنتها مع ep_next و 4 نماذج مرجعية
        </div>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="surface-card p-6 text-center space-y-3">
        <div className="text-sm font-bold text-[var(--red)]">
          تعذر تحميل تقرير التحقق التاريخي ({error || 'خطأ'})
        </div>
        <button onClick={fetchBacktest} className="btn-accent px-4 py-2 text-xs inline-flex items-center gap-1.5">
          <RefreshCw size={14} />
          إعادة التشغيل
        </button>
      </div>
    );
  }

  const calRow = report.models.find((m) => m.modelKey === 'calibrated');
  const rawRow = report.models.find((m) => m.modelKey === 'raw_model');
  const epRow = report.models.find((m) => m.modelKey === 'official_ep');
  const bestMae = Math.min(...report.models.map((m) => m.mae));
  const bestRmse = Math.min(...report.models.map((m) => m.rmse));
  const bestSpear = Math.max(...report.models.map((m) => m.spearman));
  const bestBrier5 = Math.min(...report.models.map((m) => m.brier5Plus));

  const humanCaptainNamePreview = playerMap.get(captainId)?.webName || `#${captainId}`;
  const modelCaptainNamePreview = optimalXi?.captain?.webName || '—';

  return (
    <div className="space-y-4">
      {/* Header & Temporal Integrity Guarantee */}
      <div className="surface-card p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <FlaskConical size={18} className="text-[var(--accent)] shrink-0" />
            <h2 className="text-base sm:text-lg font-black text-white">
              محرك الاختبار التاريخي الخارجي · Out-of-Sample Walk-Forward Backtest
            </h2>
            {report.leakageAudit && (
              <span
                className={`px-2 py-0.5 rounded text-[10.5px] font-black num inline-flex items-center gap-1 ${
                  report.leakageAudit.passed
                    ? 'bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/30'
                    : 'bg-[var(--red)]/15 text-[var(--red)] border border-[var(--red)]/30'
                }`}
              >
                <ShieldCheck size={12} />
                {report.leakageAudit.passed ? 'ZERO-LEAKAGE AUDIT PASSED' : 'LEAKAGE ALERT'}
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--muted)] leading-5">
            {report.leakageGuarantee}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="surface-sub px-3 py-1.5 text-xs num font-bold text-[var(--accent)]">
            الجولة {report.evaluatedGws[0]} إلى {report.evaluatedGws[report.evaluatedGws.length - 1]} ({report.totalOutOfSampleRows.toLocaleString()} تقييم)
          </span>
          <button
            onClick={fetchBacktest}
            className="btn-ghost px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCw size={13} />
            تحديث
          </button>
        </div>
      </div>

      {/* Top KPI Comparison Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="surface-card p-3.5 min-w-0">
          <div className="text-[11px] text-[var(--muted)]">MAE (النموذج المعاير vs ep_next)</div>
          <div className="flex items-baseline gap-2 mt-1 num">
            <span className="text-xl font-black text-[var(--accent)]">{calRow?.mae.toFixed(3)}</span>
            <span className="text-xs text-[var(--muted)]">vs {epRow?.mae.toFixed(3)}</span>
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1 num">
            Raw Model: {rawRow?.mae.toFixed(3)} (Bias {rawRow?.bias.toFixed(3)})
          </div>
        </div>

        <div className="surface-card p-3.5 min-w-0">
          <div className="text-[11px] text-[var(--muted)]">ارتباط الترتيب Spearman ρ</div>
          <div className="flex items-baseline gap-2 mt-1 num">
            <span className="text-xl font-black text-[var(--gold)]">{calRow?.spearman.toFixed(3)}</span>
            <span className="text-xs text-[var(--muted)]">vs {epRow?.spearman.toFixed(3)}</span>
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1 num">
            كابتن #1: {calRow?.captainTop1AvgPts.toFixed(2)} vs EP {epRow?.captainTop1AvgPts.toFixed(2)}
          </div>
        </div>

        <div className="surface-card p-3.5 min-w-0">
          <div className="text-[11px] text-[var(--muted)]">دقة التوزيع Brier (5+ pts)</div>
          <div className="flex items-baseline gap-2 mt-1 num">
            <span className="text-xl font-black text-white">{calRow?.brier5Plus.toFixed(4)}</span>
            <span className="text-xs text-[var(--muted)]">vs {epRow?.brier5Plus.toFixed(4)}</span>
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1 num">
            LogLoss 5+: {calRow?.logLoss5Plus.toFixed(4)}
          </div>
        </div>

        <div className="surface-card p-3.5 min-w-0">
          <div className="text-[11px] text-[var(--muted)]">أوزان الدمج المستقلة (EP ≤ 32%)</div>
          <div className="text-sm font-black text-[var(--blue)] mt-1 num">
            {report.learnedWeights.wRawModel.toFixed(2)}×Model + {report.learnedWeights.wOfficialEp.toFixed(2)}×EP
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1 num">
            Bias {report.learnedWeights.bias >= 0 ? '+' : ''}{report.learnedWeights.bias.toFixed(3)} · {report.learnedWeights.trainedSamples.toLocaleString()} عينة
          </div>
        </div>
      </div>

      {/* Zero-Leakage Audit Matrix + Breakout OOS Verification Summary */}
      {(report.leakageAudit || report.breakoutOosSummary) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {report.leakageAudit && (
            <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-sm flex items-center gap-1.5">
                  <ShieldCheck size={16} className="text-[var(--accent)]" />
                  فحص منع التسرب الزمني التلقائي · Automated Zero-Leakage Audit
                </h3>
                <span className="text-[11px] font-bold num text-[var(--accent)]">
                  {report.leakageAudit.checks.reduce((s, c) => s + c.violations, 0)} خروقات
                </span>
              </div>
              <div className="space-y-1.5">
                {report.leakageAudit.checks.map((chk) => (
                  <div
                    key={chk.key}
                    className="surface-sub px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{chk.label}</div>
                      <div className="text-[10.5px] text-[var(--muted)] truncate">{chk.details}</div>
                    </div>
                    <span
                      className={`shrink-0 num text-[11px] font-black px-2 py-0.5 rounded ${
                        chk.passed
                          ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                          : 'bg-[var(--red)]/15 text-[var(--red)]'
                      }`}
                    >
                      {chk.passed ? 'PASS (0)' : `FAIL (${chk.violations})`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {report.breakoutOosSummary && (
            <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-sm flex items-center gap-1.5">
                  <Sparkles size={16} className="text-[var(--gold)]" />
                  تحقق محرك الانفجارات خارج العينة · Breakout Engine OOS Validation
                </h3>
                <span className="text-[11px] num text-[var(--muted)]">
                  الجولة {report.breakoutOosSummary.evaluatedGws[0]} إلى الجولة{' '}
                  {report.breakoutOosSummary.evaluatedGws[
                    report.breakoutOosSummary.evaluatedGws.length - 1
                  ]}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="surface-sub p-2.5">
                  <div className="text-[10.5px] text-[var(--muted)]">متوسط أفضل 20 Breakout</div>
                  <div className="num font-black text-lg text-[var(--accent)] mt-0.5">
                    {report.breakoutOosSummary.top20AvgPts.toFixed(2)} pts
                  </div>
                  <div className="text-[10.5px] text-[var(--muted)] num">
                    مقابل {report.breakoutOosSummary.leagueStarterAvgPts.toFixed(2)} للأساسيين
                  </div>
                </div>
                <div className="surface-sub p-2.5">
                  <div className="text-[10.5px] text-[var(--muted)]">مضاعف التفوق (Uplift)</div>
                  <div className="num font-black text-lg text-[var(--gold)] mt-0.5">
                    {report.breakoutOosSummary.upliftMultiplier.toFixed(2)}×
                  </div>
                  <div className="text-[10.5px] text-[var(--muted)] num">
                    نسبة 5+ (Top 10): {report.breakoutOosSummary.top10HitRate5PlusPct.toFixed(1)}%
                  </div>
                </div>
                <div className="surface-sub p-2.5 col-span-2 sm:col-span-1">
                  <div className="text-[10.5px] text-[var(--muted)]">معدل الانفجار 10+ نقاط</div>
                  <div className="num font-black text-lg text-white mt-0.5">
                    {report.breakoutOosSummary.top20Haul10RatePct.toFixed(1)}%
                  </div>
                  <div className="text-[10.5px] text-[var(--muted)] num">
                    خط الأساس: {report.breakoutOosSummary.baselineHaul10RatePct.toFixed(1)}%
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[var(--muted)] leading-5">
                تحقق زمني صارم لقوة مطابقة السمات البدنية والبيانات الحركية لـ Opta مع هشاشة الخصوم قبل انطلاق كل جولة.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Main Model Leaderboard Table */}
      <div className="surface-card overflow-hidden min-w-0">
        <div className="p-3.5 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <ShieldCheck size={16} className="text-[var(--accent)]" />
            مقارنة شاملة مع التوقعات الرسمية وخطوط الأساس
          </h3>
          <span className="text-[11px] text-[var(--muted)]">
            انخفاض الخطأ أفضل · وارتفاع جودة ترتيب اللاعبين ونقاط التشكيلة أفضل
          </span>
        </div>
        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-[var(--line)]">
          {report.models.map((m) => (
            <div key={m.modelKey} className="p-3.5 space-y-2">
              <div className="font-bold text-xs text-white">{m.label}</div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="surface-sub py-1.5 px-1">
                  <div className="text-[10px] text-[var(--muted)]">متوسط الخطأ</div>
                  <div className={`num text-xs font-bold ${m.mae === bestMae ? 'text-[var(--accent)]' : 'text-white'}`}>
                    {m.mae.toFixed(3)}
                  </div>
                </div>
                <div className="surface-sub py-1.5 px-1">
                  <div className="text-[10px] text-[var(--muted)]">دقة الترتيب</div>
                  <div className={`num text-xs font-bold ${m.spearman === bestSpear ? 'text-[var(--gold)]' : 'text-white'}`}>
                    {m.spearman.toFixed(3)}
                  </div>
                </div>
                <div className="surface-sub py-1.5 px-1">
                  <div className="text-[10px] text-[var(--muted)]">نقاط أفضل تشكيلة</div>
                  <div className="num text-xs font-bold text-white">{m.optimalXiAvgActualPts.toFixed(1)}</div>
                </div>
              </div>
              <div className="flex flex-wrap justify-between gap-2 text-[11px] text-[var(--muted)] num">
                <span>متوسط الكابتن: {m.captainTop1AvgPts.toFixed(2)} نقطة</span>
                <span>معايرة 5+: {m.brier5Plus.toFixed(4)}</span>
              </div>
            </div>
          ))}
        </div>
        {/* Desktop Table */}
        <div className="hidden md:block table-wrap">
          <table>
            <thead>
              <tr>
                <th>النموذج</th>
                <th className="num">متوسط الخطأ</th>
                <th className="num">انحراف الخطأ</th>
                <th className="num">التحيز</th>
                <th className="num">دقة الترتيب</th>
                <th className="num">خطأ 2+</th>
                <th className="num">خطأ 5+</th>
                <th className="num">خطأ 10+</th>
                <th className="num">كابتن #1</th>
                <th className="num">متوسط التشكيلة</th>
              </tr>
            </thead>
            <tbody>
              {report.models.map((m) => (
                <tr key={m.modelKey}>
                  <td className="font-bold text-white text-xs">{m.label}</td>
                  <td className={`num font-bold ${m.mae === bestMae ? 'text-[var(--accent)]' : ''}`}>
                    {m.mae.toFixed(3)}
                  </td>
                  <td className={`num ${m.rmse === bestRmse ? 'text-[var(--accent)] font-bold' : ''}`}>
                    {m.rmse.toFixed(3)}
                  </td>
                  <td className="num text-[var(--muted)]">
                    {m.bias >= 0 ? `+${m.bias.toFixed(2)}` : m.bias.toFixed(2)}
                  </td>
                  <td className={`num font-bold ${m.spearman === bestSpear ? 'text-[var(--gold)]' : ''}`}>
                    {m.spearman.toFixed(3)}
                  </td>
                  <td className="num">{m.brier2Plus.toFixed(4)}</td>
                  <td className={`num font-bold ${m.brier5Plus === bestBrier5 ? 'text-[var(--accent)]' : ''}`}>
                    {m.brier5Plus.toFixed(4)}
                  </td>
                  <td className="num">{m.brier10Plus.toFixed(4)}</td>
                  <td className="num font-bold text-[var(--gold)]">{m.captainTop1AvgPts.toFixed(2)}</td>
                  <td className="num font-bold text-white">{m.optimalXiAvgActualPts.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Calibration Curve (PAVA vs Raw Toggle) + Position Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setCurveMode('5plus')}
                className={`btn-ghost px-3 py-1 text-xs ${curveMode === '5plus' ? 'active' : ''}`}
              >
                5+ PAVA (المعاير)
              </button>
              {report.calibrationCurve5PlusRaw && (
                <button
                  onClick={() => setCurveMode('5plus_raw')}
                  className={`btn-ghost px-3 py-1 text-xs ${curveMode === '5plus_raw' ? 'active' : ''}`}
                >
                  5+ Raw (قبل المعايرة)
                </button>
              )}
              <button
                onClick={() => setCurveMode('2plus')}
                className={`btn-ghost px-3 py-1 text-xs ${curveMode === '2plus' ? 'active' : ''}`}
              >
                2+ المعاير
              </button>
            </div>
            {report.probabilityCalibrationMethod && (
              <span className="text-[10.5px] text-[var(--muted)] latin truncate">
                {report.probabilityCalibrationMethod}
              </span>
            )}
          </div>
          <CalibrationCurveChart
            bins={
              curveMode === '5plus'
                ? report.calibrationCurve5Plus
                : curveMode === '5plus_raw' && report.calibrationCurve5PlusRaw
                ? report.calibrationCurve5PlusRaw
                : report.calibrationCurve2Plus
            }
            compareBins={curveMode === '5plus' ? report.calibrationCurve5PlusRaw : undefined}
            compareLabel="Raw قبل PAVA"
            title={
              curveMode === '5plus'
                ? 'منحنى المعايرة (PAVA Isotonic): P(Points ≥ 5)'
                : curveMode === '5plus_raw'
                ? 'منحنى الاحتمال الخام (Uncalibrated): P(Points ≥ 5)'
                : 'منحنى المعايرة الاحتمالية: P(Points ≥ 2)'
            }
          />
        </div>

        <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-3">
          <h3 className="font-bold text-sm">التفصيل حسب المركز والأفق الزمني</h3>
          <div className="md:hidden space-y-2">
            {report.byPosition.map((row) => (
              <div key={row.pos} className="surface-sub p-2.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-white">{posLabelAr(row.pos)}</span>
                  <span className="text-[11px] text-[var(--muted)] ms-2 num">({row.samples} عينة)</span>
                </div>
                <div className="num text-end">
                  <span className={`font-bold ${row.ourMae <= row.epMae ? 'text-[var(--accent)]' : 'text-[var(--amber)]'}`}>
                    خطأنا {row.ourMae.toFixed(3)}
                  </span>
                  <span className="text-[var(--muted)]"> vs الرسمي {row.epMae.toFixed(3)}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المركز</th>
                  <th className="num">العينات</th>
                  <th className="num">خطأنا</th>
                  <th className="num">خطأ الرسمي</th>
                  <th className="num">دقة الترتيب</th>
                  <th className="num">متوقع / فعلي</th>
                </tr>
              </thead>
              <tbody>
                {report.byPosition.map((row) => (
                  <tr key={row.pos}>
                    <td className="font-bold text-white">{posLabelAr(row.pos)}</td>
                    <td className="num text-[var(--muted)]">{row.samples}</td>
                    <td
                      className={`num font-bold ${
                        row.ourMae <= row.epMae ? 'text-[var(--accent)]' : 'text-[var(--amber)]'
                      }`}
                    >
                      {row.ourMae.toFixed(3)}
                    </td>
                    <td className="num">{row.epMae.toFixed(3)}</td>
                    <td className="num font-bold text-[var(--gold)]">{row.ourSpearman.toFixed(3)}</td>
                    <td className="num text-xs">
                      {row.ourMeanPred.toFixed(2)} / {row.actualMean.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="surface-sub p-2.5">
              <div className="text-[11px] text-[var(--muted)]">أفق 3 جولات متتالية</div>
              <div className="num font-bold text-white mt-0.5">
                خطأنا <span className="text-[var(--accent)]">{report.horizon3GwMetrics.ourMae.toFixed(3)}</span> مقابل{' '}
                {report.horizon3GwMetrics.epMae.toFixed(3)}
              </div>
            </div>
            <div className="surface-sub p-2.5">
              <div className="text-[11px] text-[var(--muted)]">الجولات المزدوجة والفارغة</div>
              <div className="num font-bold text-white mt-0.5">
                مزدوجة ({report.dgwBgwMetrics.dgwSamples}): {report.dgwBgwMetrics.dgwOurMae.toFixed(2)} · فارغة ({report.dgwBgwMetrics.bgwSamples}): {report.dgwBgwMetrics.bgwOurMae.toFixed(2)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Breakdown by Minutes Bucket & Ownership Tier */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="surface-card p-3.5 sm:p-4 min-w-0">
          <h3 className="font-bold text-sm mb-2.5">دقة نموذج الدقائق والنقاط حسب وقت اللعب</h3>
          <div className="md:hidden space-y-2">
            {report.byExpectedMinutes.map((b) => (
              <div key={b.bucket} className="surface-sub p-2.5 space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="font-bold text-white">{b.bucket}</span>
                  <span className="num text-[var(--blue)] font-bold">خطأ الدقائق: {b.minutesMae.toFixed(1)}د</span>
                </div>
                <div className="flex justify-between text-[11px] text-[var(--muted)] num">
                  <span>متوقع {b.meanPredMin.toFixed(0)}د / فعلي {b.meanActualMin.toFixed(0)}د</span>
                  <span>نقاط: <b className="text-[var(--accent)]">{b.ourMae.toFixed(2)}</b> vs {b.epMae.toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block table-wrap">
            <table>
              <thead>
                <tr>
                  <th>فئة الدقائق</th>
                  <th className="num">العينات</th>
                  <th className="num">خطأ الدقائق</th>
                  <th className="num">متوقع / فعلي</th>
                  <th className="num">خطأ النقاط (نحن / الرسمي)</th>
                </tr>
              </thead>
              <tbody>
                {report.byExpectedMinutes.map((b) => (
                  <tr key={b.bucket}>
                    <td className="font-bold text-white text-xs">{b.bucket}</td>
                    <td className="num text-[var(--muted)]">{b.samples}</td>
                    <td className="num text-[var(--blue)] font-bold">{b.minutesMae.toFixed(2)}&apos;</td>
                    <td className="num text-xs">
                      {b.meanPredMin.toFixed(0)}&apos; / {b.meanActualMin.toFixed(0)}&apos;
                    </td>
                    <td className="num text-xs">
                      <b className="text-[var(--accent)]">{b.ourMae.toFixed(3)}</b> / {b.epMae.toFixed(3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="surface-card p-3.5 sm:p-4 min-w-0">
          <h3 className="font-bold text-sm mb-2.5">تقييم الأداء حسب الملكية وتطور الإصدارات</h3>
          <div className="md:hidden space-y-2 mb-3">
            {report.byOwnershipTier.map((t) => (
              <div key={t.tier} className="surface-sub p-2.5 flex items-center justify-between text-xs">
                <span className="font-bold text-white">{t.tier}</span>
                <span className="num">
                  <b className="text-[var(--accent)]">{t.ourMae.toFixed(3)}</b> vs {t.epMae.toFixed(3)}
                </span>
              </div>
            ))}
          </div>
          <div className="hidden md:block table-wrap mb-3">
            <table>
              <thead>
                <tr>
                  <th>فئة الملكية</th>
                  <th className="num">العينات</th>
                  <th className="num">خطأنا</th>
                  <th className="num">خطأ الرسمي</th>
                </tr>
              </thead>
              <tbody>
                {report.byOwnershipTier.map((t) => (
                  <tr key={t.tier}>
                    <td className="font-bold text-white text-xs">{t.tier}</td>
                    <td className="num text-[var(--muted)]">{t.samples}</td>
                    <td className="num font-bold text-[var(--accent)]">{t.ourMae.toFixed(3)}</td>
                    <td className="num">{t.epMae.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="text-xs font-bold text-[var(--gold)] mb-1.5 flex items-center gap-1.5">
            <TrendingUp size={14} />
            مقارنة تطور نسخ النموذج (Model Version Audit)
          </div>
          <div className="space-y-1.5">
            {report.diagnostics.versionComparison.map((v) => (
              <div key={v.version} className="surface-sub p-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-bold text-white latin">{v.version}</div>
                  <div className="text-[10.5px] text-[var(--muted)] truncate">{v.description}</div>
                </div>
                <div className="num text-end shrink-0">
                  <span className="text-[var(--accent)] font-bold">MAE {v.mae.toFixed(3)}</span> ·{' '}
                  <span className="text-[var(--gold)]">ρ {v.spearman.toFixed(3)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Per-Gameweek Out-of-Sample History */}
      <div className="surface-card overflow-hidden min-w-0">
        <div className="p-3.5 border-b border-[var(--line)]">
          <h3 className="font-bold text-sm">سجل الدقة جولة بجولة</h3>
        </div>
        <div className="md:hidden divide-y divide-[var(--line)] max-h-[280px] overflow-y-auto">
          {[...report.byGameweek].reverse().map((g) => (
            <div key={g.gw} className="p-3 flex items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-bold text-white">
                  الجولة {g.gw} {g.isDgwGw ? '· مزدوجة' : ''}
                </div>
                <div className="num text-[11px] text-[var(--muted)]">
                  الخطأ: {g.ourMae.toFixed(2)} vs {g.epMae.toFixed(2)}
                </div>
              </div>
              <div className="num text-end">
                <div className="font-bold text-[var(--accent)]">
                  أفضل تشكيلة: {g.ourXiPts.toFixed(0)} / {g.epXiPts.toFixed(0)}
                </div>
                <div className="text-[11px] text-[var(--muted)]">
                  القائد: {g.ourCaptainPts} / {g.epCaptainPts}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="hidden md:block table-wrap max-h-[260px] overflow-y-auto">
          <table>
            <thead>
              <tr>
                <th>الجولة</th>
                <th className="num">اللاعبون</th>
                <th className="num">خطأنا</th>
                <th className="num">خطأ الرسمي</th>
                <th className="num">ترتيبنا</th>
                <th className="num">ترتيب الرسمي</th>
                <th className="num">كابتن #1 (نحن / الرسمي)</th>
                <th className="num">أفضل تشكيلة (نحن / الرسمي)</th>
              </tr>
            </thead>
            <tbody>
              {[...report.byGameweek].reverse().map((g) => (
                <tr key={g.gw}>
                  <td className="num font-bold text-white">
                    الجولة {g.gw}{' '}
                    {g.isDgwGw && (
                      <span className="text-[10px] text-[var(--gold)] ms-1">مزدوجة</span>
                    )}
                  </td>
                  <td className="num text-[var(--muted)]">{g.samples}</td>
                  <td
                    className={`num font-bold ${
                      g.ourMae <= g.epMae ? 'text-[var(--accent)]' : 'text-[var(--amber)]'
                    }`}
                  >
                    {g.ourMae.toFixed(3)}
                  </td>
                  <td className="num">{g.epMae.toFixed(3)}</td>
                  <td className="num font-bold text-[var(--gold)]">{g.ourSpearman.toFixed(3)}</td>
                  <td className="num text-[var(--muted)]">{g.epSpearman.toFixed(3)}</td>
                  <td className="num">
                    <b className="text-[var(--accent)]">{g.ourCaptainPts}</b> / {g.epCaptainPts}
                  </td>
                  <td className="num">
                    <b className="text-white">{g.ourXiPts.toFixed(0)}</b> / {g.epXiPts.toFixed(0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Human vs Model Live Decision Tracking */}
      <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <UserCheck size={16} className="text-[var(--blue)]" />
              مبارزة القرار: اختياراتك مقابل النموذج · Human vs Model Tracking
            </h3>
            <p className="text-[11px] text-[var(--muted)] mt-0.5">
              ثبّت تشكيلتك وقائدك قبل الجولة القادمة لمقارنة نقاطك الفعلية مع توصية النموذج {user ? '(محفوظ سحابياً بحسابك)' : '(محفوظ محلياً)'}
            </p>
          </div>
          {evaluatingHuman && (
            <span className="text-[11px] text-[var(--muted)]">جاري التقييم...</span>
          )}
        </div>

        {bootstrap && optimalXi && starterIds.length === 11 && benchIds.length === 4 && (
          <div className="surface-sub p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  الجولة المستهدفة: <b className="num text-white">الجولة {bootstrap.nextGw}</b>
                </span>
                <span>
                  قائدك: <b className="text-[var(--accent)]">{humanCaptainNamePreview}</b> (
                  <span className="num">{humanXiExpectedXp} نقطة متوقعة</span>)
                </span>
                <span>
                  قائد النموذج: <b className="text-[var(--gold)]">{modelCaptainNamePreview}</b> (
                  <span className="num">{optimalXi.totalXp} نقطة متوقعة</span>)
                </span>
              </div>
              <span className="text-[11px] text-[var(--muted)]">{activeAccountLabel}</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={humanNote}
                onChange={(e) => setHumanNote(e.target.value)}
                maxLength={250}
                placeholder="ملاحظة تكتيكية اختيارية لقرار الجولة (مثال: فضّلت كابتن هالاند على ساكا)..."
                className="flex-1 bg-black/30 border border-[var(--line)] rounded-lg px-3 py-1.5 text-xs text-white placeholder:text-[var(--muted2)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                onClick={handleLockCurrentWeek}
                disabled={savingPick}
                className="btn-accent px-4 py-1.5 text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Lock size={13} />
                {savingPick ? 'جاري التثبيت...' : `تثبيت قرار الجولة ${bootstrap.nextGw}`}
              </button>
            </div>
          </div>
        )}

        {humanLocks.length === 0 ? (
          <div className="surface-sub p-3 text-xs text-[var(--muted)]">
            لم تثبّت أي جولة للمقارنة بعد — اضغط &quot;تثبيت قرار الجولة {bootstrap?.nextGw ?? report.diagnostics.latestEvaluatedGw + 1}&quot; لتبدأ تتبع أدائك الفعلي أمام النموذج.
          </div>
        ) : (
          <>
            <div className="md:hidden space-y-2.5">
              {humanLocks.map((lk) => {
                const cmp = comparisons.find((c) => c.gw === lk.gw);
                return (
                  <div key={`${lk.gw}-${lk.accountId}`} className="surface-sub p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="num font-bold text-white">الجولة {lk.gw}</span>
                      <div className="flex items-center gap-2">
                        {cmp?.status === 'evaluated' ? (
                          <span className="text-[var(--accent)] font-bold">مُقيّم</span>
                        ) : (
                          <span className="text-[var(--amber)]">بانتظار النتائج</span>
                        )}
                        <button
                          onClick={() => handleDeleteLock(lk.gw, lk.accountId)}
                          className="btn-ghost p-1 text-[var(--muted)] hover:text-[var(--red)]"
                          aria-label="حذف"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <div>
                      قائدك: <b className="text-white">{cmp?.humanCaptainName || playerMap.get(lk.captainId)?.webName}</b> · النموذج:{' '}
                      <b className="text-[var(--gold)]">{cmp?.modelCaptainName || playerMap.get(lk.modelCaptainId)?.webName}</b>
                    </div>
                    <div className="flex justify-between num text-[11px] text-[var(--muted)]">
                      <span>
                        {cmp?.status === 'evaluated'
                          ? `النقاط: ${cmp.humanXiActualPts} / ${cmp.modelXiActualPts}`
                          : `المتوقع: ${lk.humanXiExpectedXp} / ${lk.modelXiExpectedXp}`}
                      </span>
                      {cmp?.deltaPts !== null && cmp?.deltaPts !== undefined && (
                        <span className={cmp.deltaPts >= 0 ? 'text-[var(--accent)] font-bold' : 'text-[var(--red)] font-bold'}>
                          الفارق: {cmp.deltaPts >= 0 ? `+${cmp.deltaPts}` : cmp.deltaPts}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="hidden md:block table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الجولة</th>
                    <th>الحالة</th>
                    <th>قائدك مقابل النموذج</th>
                    <th className="num">نقاط القائد</th>
                    <th className="num">التشكيلة (أنت / النموذج)</th>
                    <th className="num">الفارق</th>
                    <th>ملاحظة</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {humanLocks.map((lk) => {
                    const cmp = comparisons.find((c) => c.gw === lk.gw);
                    return (
                      <tr key={`${lk.gw}-${lk.accountId}`}>
                        <td className="num font-bold text-white">الجولة {lk.gw}</td>
                        <td className="text-xs">
                          {cmp?.status === 'evaluated' ? (
                            <span className="text-[var(--accent)] font-bold">مُقيّم</span>
                          ) : (
                            <span className="text-[var(--amber)]">بانتظار النتائج</span>
                          )}
                        </td>
                        <td className="text-xs">
                          <b className="text-white">
                            {cmp?.humanCaptainName || playerMap.get(lk.captainId)?.webName || `#${lk.captainId}`}
                          </b>{' '}
                          <span className="text-[var(--muted)]">مقابل</span>{' '}
                          <b className="text-[var(--gold)]">
                            {cmp?.modelCaptainName || playerMap.get(lk.modelCaptainId)?.webName || `#${lk.modelCaptainId}`}
                          </b>
                        </td>
                        <td className="num text-xs">
                          {cmp?.status === 'evaluated'
                            ? `${cmp.humanCaptainPts} / ${cmp.modelCaptainPts}`
                            : '—'}
                        </td>
                        <td className="num text-xs">
                          {cmp?.status === 'evaluated'
                            ? `${cmp.humanXiActualPts} / ${cmp.modelXiActualPts}`
                            : `متوقع ${lk.humanXiExpectedXp} / ${lk.modelXiExpectedXp}`}
                        </td>
                        <td
                          className={`num font-black text-xs ${
                            cmp?.deltaPts === null || cmp?.deltaPts === undefined
                              ? 'text-[var(--muted)]'
                              : cmp.deltaPts >= 0
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--red)]'
                          }`}
                        >
                          {cmp?.deltaPts !== null && cmp?.deltaPts !== undefined
                            ? `${cmp.deltaPts >= 0 ? '+' : ''}${cmp.deltaPts}`
                            : '—'}
                        </td>
                        <td className="text-[11px] text-[var(--muted)] max-w-[180px] truncate">
                          {lk.notes || '—'}
                        </td>
                        <td className="text-end">
                          <button
                            onClick={() => handleDeleteLock(lk.gw, lk.accountId)}
                            className="btn-ghost p-1 text-[var(--muted)] hover:text-[var(--red)]"
                            title="حذف السجل"
                            aria-label="حذف"
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Continuous Post-GW Error Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-2.5">
          <h3 className="font-bold text-sm">
            التشخيص المستمر للأخطاء بعد الجولة {report.diagnostics.latestEvaluatedGw}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            <div className="surface-sub p-2.5">
              <div className="text-[10.5px] text-[var(--muted)]">متوسط الدقائق (متوقع/فعلي)</div>
              <div className="num font-bold text-white mt-0.5">
                {report.diagnostics.componentBiasSummary.meanPredMin}&apos; /{' '}
                {report.diagnostics.componentBiasSummary.meanActualMin}&apos;
              </div>
            </div>
            <div className="surface-sub p-2.5">
              <div className="text-[10.5px] text-[var(--muted)]">متوسط النقاط (متوقع/فعلي)</div>
              <div className="num font-bold text-white mt-0.5">
                {report.diagnostics.componentBiasSummary.meanPredXp} /{' '}
                {report.diagnostics.componentBiasSummary.meanActualPts}
              </div>
            </div>
            <div className="surface-sub p-2.5">
              <div className="text-[10.5px] text-[var(--muted)]">ميل المعايرة Slope</div>
              <div className="num font-bold text-[var(--accent)] mt-0.5">
                {report.diagnostics.componentBiasSummary.calibrationSlope.toFixed(3)}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            {report.diagnostics.errorSourceBreakdown.map((es) => (
              <div key={es.source} className="surface-sub p-2.5 flex items-center justify-between text-xs">
                <span className="font-bold text-white">{es.label}</span>
                <span className="num text-[var(--muted)]">
                  {es.count} حالة · MAE <b className="text-[var(--amber)]">{es.meanAbsError.toFixed(2)}</b>
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-2.5">
          <h3 className="font-bold text-sm">
            أكبر الفجوات المسجلة في الجولة {report.diagnostics.latestEvaluatedGw}
          </h3>
          <div className="md:hidden space-y-2 max-h-[260px] overflow-y-auto">
            {report.diagnostics.largestErrors.map((e) => (
              <div key={e.playerId} className="surface-sub p-2.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold text-white">
                    {e.webName} <span className="latin text-[var(--muted)]">({e.club})</span>
                  </div>
                  <div className="text-[11px] text-[var(--amber)]">
                    {e.errorSource === 'minutes_miss'
                      ? 'مفاجأة دقائق'
                      : e.errorSource === 'attacking_variance'
                      ? 'تفاوت هجومي'
                      : e.errorSource === 'clean_sheet_swing'
                      ? 'شباك نظيفة'
                      : 'بونص/دفاع'}
                  </div>
                </div>
                <div className="num text-end">
                  <div className="font-black text-[var(--gold)]">فعلي {e.actualPts}</div>
                  <div className="text-[11px] text-[var(--muted)]">متوقع {e.predictedXp.toFixed(1)}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block table-wrap max-h-[240px] overflow-y-auto">
            <table>
              <thead>
                <tr>
                  <th>اللاعب</th>
                  <th className="num">متوقع / الرسمي</th>
                  <th className="num">الفعلي</th>
                  <th className="num">الدقائق</th>
                  <th>السبب المصنّف</th>
                </tr>
              </thead>
              <tbody>
                {report.diagnostics.largestErrors.map((e) => (
                  <tr key={e.playerId}>
                    <td className="font-bold text-white text-xs">
                      {e.webName} <span className="latin text-[var(--muted)]">({e.club})</span>
                    </td>
                    <td className="num text-xs">
                      {e.predictedXp.toFixed(1)} / {e.officialEp.toFixed(1)}
                    </td>
                    <td className="num font-black text-[var(--gold)]">{e.actualPts}</td>
                    <td className="num text-xs text-[var(--muted)]">
                      {e.predictedMin.toFixed(0)}&apos; → {e.actualMin}&apos;
                    </td>
                    <td className="text-[11px] text-[var(--amber)]">
                      {e.errorSource === 'minutes_miss'
                        ? 'مفاجأة دقائق'
                        : e.errorSource === 'attacking_variance'
                        ? 'انفجار/إهدار هجومي'
                        : e.errorSource === 'clean_sheet_swing'
                        ? 'شباك نظيفة'
                        : 'بونص/دفاع'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Immutable Pre-Deadline Snapshot Vault */}
      <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <Lock size={15} className="text-[var(--accent)]" />
            أرشيف التوقعات المحفوظة قبل الموعد النهائي · Immutable Pre-Deadline Snapshots
          </h3>
          <span className="text-[11px] text-[var(--muted)]">لا يُعدل أي سجل تاريخي بعد الحفظ</span>
        </div>

        {report.snapshots.length === 0 ? (
          <div className="surface-sub p-3 text-xs text-[var(--muted)]">
            لم تُحفظ لقطات ما قبل الجولة بعد — يتم إنشاء لقطة تلقائياً عند أول تحميل للجولة القادمة.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {report.snapshots.map((snap) => (
              <div key={snap.fileName} className="surface-sub p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-white flex items-center gap-1.5 num">
                    <CheckCircle2 size={14} className="text-[var(--accent)]" />
                    الجولة {snap.gw} · {snap.playerCount} لاعباً
                  </span>
                  <span className="num text-[10.5px] text-[var(--muted)]">
                    {snap.lockedAt.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {snap.topProjected.map((tp) => (
                    <span
                      key={tp.playerId}
                      className="px-2 py-0.5 rounded bg-black/30 text-[11px] num text-white"
                    >
                      {tp.webName}: <b className="text-[var(--accent)]">{tp.calibratedXp}</b>
                    </span>
                  ))}
                </div>
                <div className="text-[10.5px] text-[var(--muted)] num">
                  المصدر: <span className="latin">{snap.source}</span>
                  {snap.realizedAvgError !== null && snap.realizedAvgError !== undefined
                    ? ` · MAE الفعلي المحقق: ${snap.realizedAvgError.toFixed(3)}`
                    : ' · بانتظار انتهاء الجولة للمطابقة'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
