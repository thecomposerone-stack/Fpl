// FPL EDGE — Walk-Forward Backtest View
import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  FlaskConical,
  Lock,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type { BacktestReport, CalibrationBin } from '../types/fpl';

function CalibrationCurveChart({
  bins,
  title,
}: {
  bins: CalibrationBin[];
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

  return (
    <div className="surface-card p-3.5 sm:p-4 min-w-0">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="font-bold text-sm">{title}</h3>
        <span className="text-[11px] text-[var(--muted)] latin">Diagonal = Perfect Calibration</span>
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

          {/* Empirical Calibration Polyline */}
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

export function BacktestView() {
  const [report, setReport] = useState<BacktestReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [curveMode, setCurveMode] = useState<'5plus' | '2plus'>('5plus');

  const fetchBacktest = () => {
    setLoading(true);
    setError(null);
    fetch('/api/fpl/backtest')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP_' + r.status))))
      .then((data: BacktestReport) => setReport(data))
      .catch((err) => setError(err instanceof Error ? err.message : 'فشل التحقق التاريخي'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchBacktest();
  }, []);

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
          </div>
          <p className="text-xs text-[var(--muted)] leading-5">
            {report.leakageGuarantee}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="surface-sub px-3 py-1.5 text-xs num font-bold text-[var(--accent)]">
            GW{report.evaluatedGws[0]} → GW{report.evaluatedGws[report.evaluatedGws.length - 1]} ({report.totalOutOfSampleRows.toLocaleString()} تقييم)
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
            Raw Model: {rawRow?.mae.toFixed(3)}
          </div>
        </div>

        <div className="surface-card p-3.5 min-w-0">
          <div className="text-[11px] text-[var(--muted)]">ارتباط الترتيب Spearman ρ</div>
          <div className="flex items-baseline gap-2 mt-1 num">
            <span className="text-xl font-black text-[var(--gold)]">{calRow?.spearman.toFixed(3)}</span>
            <span className="text-xs text-[var(--muted)]">vs {epRow?.spearman.toFixed(3)}</span>
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1 num">
            Pearson r: {calRow?.pearson.toFixed(3)}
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
          <div className="text-[11px] text-[var(--muted)]">أوزان الدمج المُتعلّمة (Ridge OOS)</div>
          <div className="text-sm font-black text-[var(--blue)] mt-1 num">
            {report.learnedWeights.wRawModel.toFixed(2)}×Model + {report.learnedWeights.wOfficialEp.toFixed(2)}×EP
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1 num">
            Bias {report.learnedWeights.bias >= 0 ? '+' : ''}{report.learnedWeights.bias.toFixed(3)} · {report.learnedWeights.trainedSamples.toLocaleString()} عينة
          </div>
        </div>
      </div>

      {/* Main Model Leaderboard Table */}
      <div className="surface-card overflow-hidden min-w-0">
        <div className="p-3.5 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <ShieldCheck size={16} className="text-[var(--accent)]" />
            مقارنة شاملة مع التوقعات الرسمية وخطوط الأساس (Walk-Forward OOS)
          </h3>
          <span className="text-[11px] text-[var(--muted)]">
            أقل MAE/RMSE/Brier أفضل · أعلى Spearman/Captain/XI أفضل
          </span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>النموذج</th>
                <th className="num">MAE</th>
                <th className="num">RMSE</th>
                <th className="num">Bias</th>
                <th className="num">Spearman ρ</th>
                <th className="num">Brier 2+</th>
                <th className="num">Brier 5+</th>
                <th className="num">Brier 10+</th>
                <th className="num">LogLoss 5+</th>
                <th className="num">كابتن #1</th>
                <th className="num">XI الفعلي</th>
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
                  <td className="num">{m.logLoss5Plus.toFixed(4)}</td>
                  <td className="num font-bold text-[var(--gold)]">{m.captainTop1AvgPts.toFixed(1)}</td>
                  <td className="num font-bold text-white">{m.optimalXiAvgActualPts.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Calibration Curve + Position Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="space-y-2">
          <div className="flex gap-1.5">
            <button
              onClick={() => setCurveMode('5plus')}
              className={`btn-ghost px-3 py-1 text-xs ${curveMode === '5plus' ? 'active' : ''}`}
            >
              معايرة احتمال 5+ نقاط
            </button>
            <button
              onClick={() => setCurveMode('2plus')}
              className={`btn-ghost px-3 py-1 text-xs ${curveMode === '2plus' ? 'active' : ''}`}
            >
              معايرة احتمال 2+ نقاط
            </button>
          </div>
          <CalibrationCurveChart
            bins={curveMode === '5plus' ? report.calibrationCurve5Plus : report.calibrationCurve2Plus}
            title={
              curveMode === '5plus'
                ? 'منحنى المعايرة الاحتمالية: P(Points ≥ 5)'
                : 'منحنى المعايرة الاحتمالية: P(Points ≥ 2)'
            }
          />
        </div>

        <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-3">
          <h3 className="font-bold text-sm">التفصيل حسب المركز والأفق الزمني · By Position &amp; Horizon</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المركز</th>
                  <th className="num">عينات</th>
                  <th className="num">MAE (نحن)</th>
                  <th className="num">MAE (ep_next)</th>
                  <th className="num">Spearman (نحن)</th>
                  <th className="num">متوسط متوقع / فعلي</th>
                </tr>
              </thead>
              <tbody>
                {report.byPosition.map((row) => (
                  <tr key={row.pos}>
                    <td className="latin font-bold text-white">{row.pos}</td>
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
              <div className="text-[11px] text-[var(--muted)]">أفق 3 جولات متتالية (3GW Rolling)</div>
              <div className="num font-bold text-white mt-0.5">
                MAE <span className="text-[var(--accent)]">{report.horizon3GwMetrics.ourMae.toFixed(3)}</span> vs{' '}
                {report.horizon3GwMetrics.epMae.toFixed(3)} (ρ {report.horizon3GwMetrics.ourSpearman.toFixed(3)})
              </div>
            </div>
            <div className="surface-sub p-2.5">
              <div className="text-[11px] text-[var(--muted)]">جولات DGW / BGW الخاصة</div>
              <div className="num font-bold text-white mt-0.5">
                DGW ({report.dgwBgwMetrics.dgwSamples}): MAE {report.dgwBgwMetrics.dgwOurMae.toFixed(2)} · BGW (
                {report.dgwBgwMetrics.bgwSamples}): MAE {report.dgwBgwMetrics.bgwOurMae.toFixed(2)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Breakdown by Minutes Bucket & Ownership Tier */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="surface-card p-3.5 sm:p-4 min-w-0">
          <h3 className="font-bold text-sm mb-2.5">دقة نموذج الدقائق والنقاط حسب فئة الدقائق المتوقعة</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>فئة الدقائق</th>
                  <th className="num">عينات</th>
                  <th className="num">MAE الدقائق</th>
                  <th className="num">متوقع / فعلي</th>
                  <th className="num">MAE النقاط (نحن / EP)</th>
                </tr>
              </thead>
              <tbody>
                {report.byExpectedMinutes.map((b) => (
                  <tr key={b.bucket}>
                    <td className="font-bold text-white text-xs">{b.bucket}</td>
                    <td className="num text-[var(--muted)]">{b.samples}</td>
                    <td className="num text-[var(--blue)] font-bold">{b.minutesMae.toFixed(1)}&apos;</td>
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
          <div className="table-wrap mb-3">
            <table>
              <thead>
                <tr>
                  <th>فئة الملكية</th>
                  <th className="num">عينات</th>
                  <th className="num">MAE (نحن)</th>
                  <th className="num">MAE (ep_next)</th>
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
          <h3 className="font-bold text-sm">سجل الدقة جولة بجولة · Per-Gameweek Out-of-Sample Log</h3>
        </div>
        <div className="table-wrap max-h-[260px] overflow-y-auto">
          <table>
            <thead>
              <tr>
                <th>GW</th>
                <th className="num">لاعبون</th>
                <th className="num">MAE (نحن)</th>
                <th className="num">MAE (ep_next)</th>
                <th className="num">Spearman (نحن)</th>
                <th className="num">Spearman (EP)</th>
                <th className="num">كابتن #1 (نحن / EP)</th>
                <th className="num">أفضل XI (نحن / EP)</th>
              </tr>
            </thead>
            <tbody>
              {[...report.byGameweek].reverse().map((g) => (
                <tr key={g.gw}>
                  <td className="num font-bold text-white">
                    GW{g.gw}{' '}
                    {g.isDgwGw && (
                      <span className="text-[10px] text-[var(--gold)] ms-1">DGW</span>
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

      {/* Continuous Post-GW Error Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-2.5">
          <h3 className="font-bold text-sm">
            التشخيص المستمر للأخطاء بعد الجولة GW{report.diagnostics.latestEvaluatedGw}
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
            أكبر الفجوات المسجلة في GW{report.diagnostics.latestEvaluatedGw} (Largest Residuals)
          </h3>
          <div className="table-wrap max-h-[240px] overflow-y-auto">
            <table>
              <thead>
                <tr>
                  <th>اللاعب</th>
                  <th className="num">متوقع / EP</th>
                  <th className="num">فعلي</th>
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
                    GW{snap.gw} · {snap.playerCount} لاعباً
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
