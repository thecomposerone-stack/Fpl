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
        <p className="text-sm">جاري تحميل تقرير التحقق الإحصائي لـ 6 مواسم...</p>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="surface-card p-6 border border-rose-500/30 text-rose-200 flex items-center justify-between gap-4">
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
      <div className="surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-5 h-5 text-[#00E68C]" />
              <h2 className="text-lg font-extrabold text-white">
                استخبارات قرار الموسم (6 مواسم تاريخية · خالي من التسرب الزمني)
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              المصدر: <span className="text-slate-200 font-semibold">{report.dataSource}</span> · البذرة العشوائية:{' '}
              <span className="num text-[#00E68C]">{report.seed}</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="surface-sub px-3 py-2 text-center">
              <div className="text-[10px] text-slate-400">الجولات المختبرة</div>
              <div className="num text-base font-bold text-white">{report.totalEvaluatedGws}</div>
            </div>
            <div className="surface-sub px-3 py-2 text-center">
              <div className="text-[10px] text-slate-400">المراحل المقبولة (CI&gt;0)</div>
              <div className="num text-base font-bold text-[#00E68C]">
                {acceptedCount} / {report.phaseVerdicts.length}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Phase Verdicts */}
      <div className="surface-card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#FFC24B]" />
            أحكام المراحل (فاصل ثقة 95% Bootstrap — يُرفض أي مكوّن يشمل فاصله الصفر)
          </h3>
        </div>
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
                    <CheckCircle2 className="w-3.5 h-3.5" /> مقبول
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-400">
                    <XCircle className="w-3.5 h-3.5" /> مرفوض افتراضياً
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
                CI95%: [{v.ci95.ciLow}, {v.ci95.ciHigh}]
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">{v.reason}</p>
            </div>
          ))}
        </div>
      </div>

      {/* 6-Season Average Policy Leaderboard */}
      <div className="surface-card p-5 space-y-3">
        <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[#4EA8FF]" />
          مقارنة السياسات (متوسط 6 مواسم بنفس قواعد الانتقالات والميزانية تماماً)
        </h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>السياسة</th>
                <th>متوسط نقاط الموسم</th>
                <th>نقاط/جولة</th>
                <th>الانحراف SD</th>
                <th>أقصى سحب DD</th>
                <th>متوسط بونص القائد</th>
                <th>الندم مقابل المثالي</th>
                <th>فارق GW vs Official xP (CI95%)</th>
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
      <div className="surface-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-white">
              محاكاة مونت كارلو للموسم (10,000 تجربة · تحليل الحساسية)
            </h3>
            <p className="text-[11px] text-slate-400">
              {activeMc.rankUnavailableReason}
            </p>
          </div>
          <div className="flex gap-1.5">
            {(['conservative', 'baseline', 'aggressive'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setMcRegime(r)}
                className={`btn-ghost px-3 py-1.5 text-xs ${mcRegime === r ? 'active' : ''}`}
              >
                {r === 'conservative' ? 'متحفّظ' : r === 'baseline' ? 'أساسي' : 'هجومي'}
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
            <div className="text-[10px] text-slate-400">الوسيط (Q50)</div>
            <div className="num text-base font-bold text-white">{activeMc.median}</div>
          </div>
          <div className="surface-sub p-2.5">
            <div className="text-[10px] text-slate-400">النطاق 90% (Q05–Q95)</div>
            <div className="num text-xs font-bold text-slate-200 mt-1">
              {activeMc.q05} – {activeMc.q95}
            </div>
          </div>
          <div className="surface-sub p-2.5">
            <div className="text-[10px] text-slate-400">الانحراف المعياري</div>
            <div className="num text-base font-bold text-[#4EA8FF]">{activeMc.stdDev}</div>
          </div>
          <div className="surface-sub p-2.5">
            <div className="text-[10px] text-slate-400">متوسط أقصى سحب</div>
            <div className="num text-base font-bold text-amber-300">{activeMc.avgMaxDrawdown}</div>
          </div>
        </div>

        <div className="grid grid-cols-12 gap-1.5 items-end h-28 pt-2">
          {activeMc.histogram.map((b) => (
            <div key={b.bucket} className="flex flex-col items-center gap-1 h-full justify-end">
              <div
                className="w-full rounded-t bg-[#00E68C]/75 transition-all"
                style={{ height: `${Math.max(4, Math.round((b.prob / maxHistProb) * 100))}%` }}
                title={`${b.bucket}: ${(b.prob * 100).toFixed(1)}%`}
              />
              <span className="num text-[9px] text-slate-400 truncate w-full text-center">
                {b.bucket.split('–')[0]}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Untested / Missing Sources Notice */}
      <div className="surface-card p-5 space-y-2 border border-amber-500/20">
        <h3 className="text-xs font-extrabold text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          ملاحظات الأمانة العلمية والمصادر غير المتوفرة أو المستبعدة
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
