import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../utils/apiClient';

interface BootstrapCI {
  mean: number;
  ciLow: number;
  ciHigh: number;
  stdErr: number;
  n: number;
  significantPositive: boolean;
  significantNegative: boolean;
}

interface PhaseVerdict {
  phase: string;
  title: string;
  accepted: boolean;
  reason: string;
  primaryMetricName: string;
  baselineValue: number;
  candidateValue: number;
  delta: number;
  ci95: BootstrapCI;
}

interface LeaderboardRow {
  key: string;
  label: string;
  avgSeasonPts: number;
  avgGwPts: number;
  avgGwStdDev: number;
  avgMaxDrawdown: number;
  avgHitsCost: number;
  avgTransfers: number;
  avgCaptainBonusPts: number;
  avgRegretVsHindsight: number;
  vsOfficialXpCi: BootstrapCI;
}

interface SeasonMcDistribution {
  label: string;
  trials: number;
  seed: number;
  currentPoints: number;
  remainingGws: number;
  mean: number;
  median: number;
  stdDev: number;
  q05: number;
  q25: number;
  q50: number;
  q75: number;
  q95: number;
  avgMaxDrawdown: number;
  histogram: Array<{ bucket: string; prob: number }>;
  rankProbabilitiesAvailable: false;
  rankUnavailableReason: string;
}

interface SeasonDecisionReport {
  generatedAt: string;
  seed: number;
  dataSource: string;
  seasonsEvaluated: string[];
  totalEvaluatedGws: number;
  unavailableOrUntestedSources: string[];
  phaseVerdicts: PhaseVerdict[];
  leaderboard: LeaderboardRow[];
  seasonBreakdown: Array<{
    season: string;
    evaluatedGws: number;
    minutesMaeV2: { b0_30: number; b30_60: number; b60p: number; overall: number };
    minutesMaeNaive: { b0_30: number; b30_60: number; b60p: number; overall: number };
    predMaeBase: number;
    predMaeTactical: number;
    predMaeOfficialXp: number;
    captainBonusAvg: { erg: number; highestOwnership: number; highestOfficialXp: number; highestForm: number };
    chipSimple: { totalChipGainPts: number; tcGain: number; bbGain: number; fhGain: number };
    chipOpt: { totalChipGainPts: number; tcGain: number; bbGain: number; fhGain: number };
    policies: Record<string, { totalSeasonPts: number; avgGwPts: number; gwStdDev: number; maxDrawdown: number }>;
  }>;
  monteCarloSensitivity: {
    conservative: SeasonMcDistribution;
    baseline: SeasonMcDistribution;
    aggressive: SeasonMcDistribution;
  };
}

export const SeasonDecisionView: React.FC = () => {
  const [report, setReport] = useState<SeasonDecisionReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mcRegime, setMcRegime] = useState<'conservative' | 'baseline' | 'aggressive'>('baseline');

  const loadReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/season-decision/report');
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const data = (await res.json()) as SeasonDecisionReport;
      setReport(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر تحميل تقرير قرار الموسم');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, []);

  if (loading) {
    return (
      <div className="surface-card p-10 text-center text-slate-300 flex flex-col items-center gap-3">
        <RefreshCw className="w-6 h-6 animate-spin text-[#00E68C]" />
        <p className="text-sm">جاري تحميل تقرير التحقق لـ 6 مواسم...</p>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="surface-card p-6 border border-rose-500/30 text-rose-200 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <div>
            <div className="font-bold text-sm">تعذر تحميل تقرير قرار الموسم</div>
            <div className="text-xs opacity-80">{error || 'التقرير غير موجود'}</div>
          </div>
        </div>
        <button onClick={loadReport} className="btn-ghost px-3 py-1.5 text-xs">
          إعادة المحاولة
        </button>
      </div>
    );
  }

  const activeMc = report.monteCarloSensitivity[mcRegime];
  const maxHistProb = Math.max(0.01, ...activeMc.histogram.map((h) => h.prob));
  const acceptedCount = report.phaseVerdicts.filter((v) => v.accepted).length;

  return (
    <div className="space-y-5">
      {/* Header Summary */}
      <div className="surface-card p-4 sm:p-5">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-5 h-5 text-[#00E68C] shrink-0" />
              <h2 className="text-base sm:text-lg font-extrabold text-white">
                تقييم قرارات الموسم (مقارنة 6 مواسم تاريخية دون تسرب زمني)
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              المصدر: <span className="text-slate-200 font-semibold">{report.dataSource}</span>
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-center">
            <div className="surface-sub px-3 py-2 text-center">
              <div className="text-[10px] text-slate-400">الجولات المختبرة</div>
              <div className="num text-base font-bold text-white">{report.totalEvaluatedGws}</div>
            </div>
            <div className="surface-sub px-3 py-2 text-center">
              <div className="text-[10px] text-slate-400">تحسينات مثبتة علمياً</div>
              <div className="num text-base font-bold text-[#00E68C]">
                {acceptedCount} من {report.phaseVerdicts.length}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Phase Verdicts */}
      <div className="surface-card p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[#FFC24B] shrink-0" />
          أي تحسينات نجحت فعلاً؟ (يُعتمد التحسين فقط إذا ثبت تفوقه بثقة 95%)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {report.phaseVerdicts.map((v) => (
            <div
              key={v.phase}
              className={`surface-sub p-4 border ${
                v.accepted ? 'border-emerald-500/35' : 'border-amber-500/25'
              } flex flex-col gap-2`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-300">{v.phase}</span>
                {v.accepted ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#00E68C]">
                    <CheckCircle2 className="w-3.5 h-3.5" /> مُعتمد
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-400">
                    <XCircle className="w-3.5 h-3.5" /> مستبعد افتراضياً
                  </span>
                )}
              </div>
              <div className="text-xs font-bold text-white">{v.title}</div>
              <div className="text-[11px] text-slate-400">{v.primaryMetricName}</div>
              <div className="flex items-center justify-between num text-xs bg-black/25 rounded-lg px-2.5 py-1.5">
                <span className="text-slate-400">{v.baselineValue}</span>
                <span className="text-slate-500">→</span>
                <span className="font-bold text-white">{v.candidateValue}</span>
                <span className={v.delta > 0 ? 'text-[#00E68C] font-bold' : 'text-rose-400 font-bold'}>
                  {v.delta > 0 ? '+' : ''}
                  {v.delta}
                </span>
              </div>
              <div className="num text-[10.5px] text-slate-400">
                نطاق الثقة 95%: [{v.ci95.ciLow}, {v.ci95.ciHigh}]
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">{v.reason}</p>
            </div>
          ))}
        </div>
      </div>

      {/* 6-Season Average Policy Leaderboard (Mobile Cards + Desktop Table) */}
      <div className="surface-card p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[#4EA8FF] shrink-0" />
          مقارنة استراتيجيات اللعب (متوسط 6 مواسم بنفس القواعد والميزانية)
        </h3>

        {/* Mobile Cards */}
        <div className="md:hidden space-y-2.5">
          {report.leaderboard.map((row) => (
            <div key={row.key} className="surface-sub p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-white">{row.label}</div>
                <div className="num text-sm font-black text-[#00E68C] shrink-0">
                  {row.avgSeasonPts} نقطة
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-black/25 py-1.5 px-1">
                  <div className="text-[10px] text-slate-400">متوسط/جولة</div>
                  <div className="num text-xs font-bold text-white">{row.avgGwPts}</div>
                </div>
                <div className="rounded-lg bg-black/25 py-1.5 px-1">
                  <div className="text-[10px] text-slate-400">تذبذب النقاط</div>
                  <div className="num text-xs font-bold text-slate-200">{row.avgGwStdDev}</div>
                </div>
                <div className="rounded-lg bg-black/25 py-1.5 px-1">
                  <div className="text-[10px] text-slate-400">مكسب القائد</div>
                  <div className="num text-xs font-bold text-[#4EA8FF]">{row.avgCaptainBonusPts}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-400 num">
                <span>أكبر تراجع: {row.avgMaxDrawdown}</span>
                <span
                  className={
                    row.vsOfficialXpCi.significantPositive
                      ? 'text-[#00E68C] font-bold'
                      : row.vsOfficialXpCi.significantNegative
                      ? 'text-rose-400'
                      : 'text-slate-400'
                  }
                >
                  الفارق عن الأساس: {row.vsOfficialXpCi.mean > 0 ? '+' : ''}
                  {row.vsOfficialXpCi.mean}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block table-wrap">
          <table>
            <thead>
              <tr>
                <th>الاستراتيجية</th>
                <th>متوسط نقاط الموسم</th>
                <th>متوسط كل جولة</th>
                <th>تذبذب الجولات</th>
                <th>أكبر تراجع</th>
                <th>مكسب القائد</th>
                <th>الفارق عن التشكيلة المثالية</th>
                <th>الفارق مقابل التوقع الرسمي (ثقة 95%)</th>
              </tr>
            </thead>
            <tbody>
              {report.leaderboard.map((row) => (
                <tr key={row.key}>
                  <td className="font-semibold text-white text-xs">{row.label}</td>
                  <td className="num font-bold text-[#00E68C]">{row.avgSeasonPts}</td>
                  <td className="num">{row.avgGwPts}</td>
                  <td className="num text-slate-300">{row.avgGwStdDev}</td>
                  <td className="num text-amber-300">{row.avgMaxDrawdown}</td>
                  <td className="num">{row.avgCaptainBonusPts}</td>
                  <td className="num text-slate-400">{row.avgRegretVsHindsight}</td>
                  <td className="num text-[11px]">
                    <span
                      className={
                        row.vsOfficialXpCi.significantPositive
                          ? 'text-[#00E68C] font-bold'
                          : row.vsOfficialXpCi.significantNegative
                          ? 'text-rose-400'
                          : 'text-slate-400'
                      }
                    >
                      {row.vsOfficialXpCi.mean > 0 ? '+' : ''}
                      {row.vsOfficialXpCi.mean} [{row.vsOfficialXpCi.ciLow}, {row.vsOfficialXpCi.ciHigh}]
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Phase 6: 10,000-Trial Monte Carlo Sensitivity */}
      <div className="surface-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-white">
              محاكاة مونت كارلو لنهاية الموسم (10,000 سيناريو محتمل)
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {activeMc.rankUnavailableReason}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['conservative', 'baseline', 'aggressive'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setMcRegime(r)}
                className={`btn-ghost px-3 min-h-[38px] text-xs font-bold ${mcRegime === r ? 'active' : ''}`}
              >
                {r === 'conservative' ? 'أسلوب متحفظ' : r === 'baseline' ? 'أسلوب متوازن' : 'أسلوب هجومي'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
          <div className="surface-sub p-2.5">
            <div className="text-[10px] text-slate-400">المتوسط المتوقع</div>
            <div className="num text-base font-bold text-[#00E68C]">{activeMc.mean}</div>
          </div>
          <div className="surface-sub p-2.5">
            <div className="text-[10px] text-slate-400">الوسيط (الأكثر شيوعاً)</div>
            <div className="num text-base font-bold text-white">{activeMc.median}</div>
          </div>
          <div className="surface-sub p-2.5 col-span-2 sm:col-span-1">
            <div className="text-[10px] text-slate-400">النطاق المرجح بنسبة 90%</div>
            <div className="num text-xs font-bold text-slate-200 mt-1">
              {activeMc.q05} – {activeMc.q95}
            </div>
          </div>
          <div className="surface-sub p-2.5">
            <div className="text-[10px] text-slate-400">درجة التذبذب</div>
            <div className="num text-base font-bold text-[#4EA8FF]">{activeMc.stdDev}</div>
          </div>
          <div className="surface-sub p-2.5">
            <div className="text-[10px] text-slate-400">متوسط أكبر تراجع</div>
            <div className="num text-base font-bold text-amber-300">{activeMc.avgMaxDrawdown}</div>
          </div>
        </div>

        <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-12 gap-2 items-end pt-2">
          {activeMc.histogram.map((b) => (
            <div key={b.bucket} className="flex flex-col items-center gap-1 justify-end">
              <div className="w-full h-20 flex items-end">
                <div
                  className="w-full rounded-t bg-[#00E68C]/75 transition-all"
                  style={{ height: `${Math.max(6, Math.round((b.prob / maxHistProb) * 100))}%` }}
                  title={`${b.bucket}: ${(b.prob * 100).toFixed(1)}%`}
                />
              </div>
              <span className="num text-[10px] text-slate-400 truncate w-full text-center">
                {b.bucket.split('–')[0]}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Untested / Missing Sources Notice */}
      <div className="surface-card p-4 sm:p-5 space-y-2 border border-amber-500/20">
        <h3 className="text-xs font-extrabold text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          ملاحظات المصادر وحدود البيانات المتاحة
        </h3>
        <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
          {report.unavailableOrUntestedSources.map((note, idx) => (
            <li key={idx} className="leading-relaxed">
              {note}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
