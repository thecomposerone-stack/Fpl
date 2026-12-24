import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Eye,
  GitCompare,
  Info,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type {
  DataHealthReport,
  EspnMatchSummary,
  FixtureFusionRecord,
  NormalizedMatchStatus,
} from '../types/fpl';
import { apiFetch } from '../utils/apiClient';

const STATUS_META: Record<
  NormalizedMatchStatus,
  { label: string; textClass: string; borderClass: string }
> = {
  scheduled: {
    label: 'مجدولة (Scheduled)',
    textClass: 'text-[var(--muted)]',
    borderClass: 'border-[var(--line)]',
  },
  live: {
    label: 'مباشر (Live)',
    textClass: 'text-[var(--accent)]',
    borderClass: 'border-[var(--accent)]/45',
  },
  finished: {
    label: 'منتهية (Finished)',
    textClass: 'text-[var(--blue)]',
    borderClass: 'border-[var(--blue)]/40',
  },
  postponed: {
    label: 'مؤجلة (Postponed)',
    textClass: 'text-[var(--amber)]',
    borderClass: 'border-[var(--amber)]/45',
  },
  cancelled: {
    label: 'ملغاة (Cancelled)',
    textClass: 'text-[var(--red)]',
    borderClass: 'border-[var(--red)]/45',
  },
};

const PROVIDER_STATUS_META: Record<string, { label: string; cls: string }> = {
  healthy: { label: 'نشط ومطابق', cls: 'text-[var(--accent)]' },
  degraded: { label: 'متذبذب / Fallback', cls: 'text-[var(--amber)]' },
  rate_limited: { label: 'تقييد معدل (429)', cls: 'text-[var(--red)]' },
  unavailable: { label: 'غير متاح (محجوب)', cls: 'text-[var(--red)]' },
  idle: { label: 'في الانتظار', cls: 'text-[var(--muted)]' },
};

const DISCREPANCY_LABELS: Record<string, string> = {
  SCORE_MISMATCH: 'تعارض النتيجة',
  STATUS_MISMATCH: 'تعارض الحالة',
  KICKOFF_DRIFT: 'فارق التوقيت (>15د)',
  MISSING_PRIMARY: 'غير موجود بالأولي',
  MISSING_ESPN: 'مفقود في ESPN',
  DUPLICATE_ESPN_EVENT: 'تكرار حدث ESPN',
  MISSING_CORE_EVENTS: 'أحداث Core ناقصة',
};

export function NormalizedStatusTag({ status }: { status: NormalizedMatchStatus }) {
  const m = STATUS_META[status] || STATUS_META.scheduled;
  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap ${m.textClass} ${m.borderClass}`}
    >
      {m.label}
    </span>
  );
}

export function EspnMatchInspectorModal({
  eventId,
  onClose,
}: {
  eventId: string;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<EspnMatchSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subView, setSubView] = useState<'stats' | 'events' | 'players'>('stats');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    apiFetch(`/api/fpl/espn/match/${encodeURIComponent(eventId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP_${res.status}`);
        return (await res.json()) as EspnMatchSummary;
      })
      .then((d) => {
        if (active) setDetail(d);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'تعذر تحميل تفاصيل ESPN');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [eventId]);

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
      onClick={onClose}
    >
      <div
        className="surface-menu w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-[var(--line)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-[var(--muted)] num">
              ESPN Event #{eventId}
              {detail?.fplFixtureId ? ` · FPL Fixture #${detail.fplFixtureId}` : ''}
              {detail?.gw ? ` · الجولة ${detail.gw}` : ''}
            </div>
            <h3 className="text-base sm:text-lg font-black text-white truncate latin text-start" dir={detail ? 'ltr' : 'rtl'}>
              {detail
                ? `${detail.homeTeam.fplShort} (${detail.homeTeam.espnAbbr}) ${
                    detail.homeTeam.score ?? '-'
                  } - ${detail.awayTeam.score ?? '-'} ${detail.awayTeam.fplShort} (${
                    detail.awayTeam.espnAbbr
                  })`
                : 'فحص مطابقة المباراة وتفاصيل ESPN'}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="btn-ghost p-2 shrink-0"
            aria-label="إغلاق"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-xs text-[var(--muted)]">
              <RefreshCw size={20} className="mx-auto animate-spin text-[var(--accent)] mb-2" />
              جاري جلب ومطابقة إحصائيات الفرق والأحداث من ESPN و FPL Core Insights...
            </div>
          ) : error || !detail ? (
            <div className="surface-sub p-4 text-center text-xs text-[var(--red)]">
              تعذر تحميل سجل المباراة من ESPN: {error || 'بيانات غير متوفرة'}
            </div>
          ) : (
            <>
              {/* Validation & Provenance Header */}
              <div className="grid sm:grid-cols-3 gap-2.5">
                <div className="surface-sub p-3">
                  <div className="text-[11px] text-[var(--muted)]">التحقق من المسابقة والموسم</div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs font-bold">
                    {detail.validated ? (
                      <CheckCircle2 size={14} className="text-[var(--accent)]" />
                    ) : (
                      <AlertTriangle size={14} className="text-[var(--red)]" />
                    )}
                    <span className="num">
                      {detail.competitionSlug || '—'} · Season {detail.seasonYear ?? '—'}
                    </span>
                  </div>
                </div>

                <div className="surface-sub p-3">
                  <div className="text-[11px] text-[var(--muted)]">الحالة الموحّدة ومستوى الثقة</div>
                  <div className="mt-1 flex items-center gap-2">
                    <NormalizedStatusTag status={detail.normalizedStatus} />
                    <span className="text-[11px] text-[var(--muted)] num">{detail.statusDetail}</span>
                  </div>
                </div>

                <div className="surface-sub p-3">
                  <div className="text-[11px] text-[var(--muted)]">معرفات ESPN والزخم (Form)</div>
                  <div className="mt-1 text-xs num text-white">
                    #{detail.homeTeam.espnTeamId} ({detail.homeTeam.form || '—'}) vs #
                    {detail.awayTeam.espnTeamId} ({detail.awayTeam.form || '—'})
                  </div>
                </div>
              </div>

              {detail.validationWarnings.length > 0 && (
                <div className="surface-sub p-3 border-[var(--red)]/40 text-xs text-[var(--red)]">
                  تحذير تحقق: {detail.validationWarnings.join(' · ')}
                </div>
              )}

              {/* Sub-Tabs */}
              <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] pb-2.5">
                <button
                  onClick={() => setSubView('stats')}
                  className={`btn-ghost px-3 py-1.5 text-xs whitespace-nowrap shrink-0 ${
                    subView === 'stats' ? 'active' : ''
                  }`}
                >
                  مقارنة إحصائيات الفرق ({detail.teamStatsComparison.length})
                </button>
                <button
                  onClick={() => setSubView('events')}
                  className={`btn-ghost px-3 py-1.5 text-xs whitespace-nowrap shrink-0 ${
                    subView === 'events' ? 'active' : ''
                  }`}
                >
                  الأهداف والبطاقات ({detail.keyEvents.length})
                </button>
                <button
                  onClick={() => setSubView('players')}
                  className={`btn-ghost px-3 py-1.5 text-xs whitespace-nowrap shrink-0 ${
                    subView === 'players' ? 'active' : ''
                  }`}
                >
                  إحصائيات اللاعبين المدققة ({detail.validatedPlayerStats.length})
                </button>
              </div>

              {subView === 'stats' && (
                <>
                  <div className="md:hidden space-y-2">
                    {detail.teamStatsComparison.map((row) => (
                      <div key={row.metricKey} className="surface-sub p-3 space-y-1 text-xs">
                        <div className="font-bold text-white">{row.label}</div>
                        <div className="grid grid-cols-2 gap-2 num text-[11px]">
                          <div>
                            {detail.homeTeam.fplShort}: <b>{row.homePrimary ?? '—'}</b> (ESPN: {row.homeEspn ?? '—'})
                          </div>
                          <div>
                            {detail.awayTeam.fplShort}: <b>{row.awayPrimary ?? '—'}</b> (ESPN: {row.awayEspn ?? '—'})
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="hidden md:block table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>المؤشر الإحصائي</th>
                        <th className="num">{detail.homeTeam.fplShort} (Core)</th>
                        <th className="num">{detail.homeTeam.fplShort} (ESPN)</th>
                        <th className="num">{detail.awayTeam.fplShort} (Core)</th>
                        <th className="num">{detail.awayTeam.fplShort} (ESPN)</th>
                        <th className="num">الفارق (Δ)</th>
                        <th>الأولوية والمصدر</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.teamStatsComparison.map((row) => (
                        <tr key={row.metricKey}>
                          <td className="font-bold text-white">{row.label}</td>
                          <td className="num">{row.homePrimary ?? '—'}</td>
                          <td className="num text-[var(--blue)]">
                            {row.homeEspn ?? 'غير متوفر'}
                          </td>
                          <td className="num">{row.awayPrimary ?? '—'}</td>
                          <td className="num text-[var(--blue)]">
                            {row.awayEspn ?? 'غير متوفر'}
                          </td>
                          <td className="num text-xs">
                            {row.homeDelta === null && row.awayDelta === null
                              ? '—'
                              : `${row.homeDelta ?? '—'} / ${row.awayDelta ?? '—'}`}
                          </td>
                          <td className="text-[11px] text-[var(--muted)]">{row.provenance}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}

              {subView === 'events' && (
                <div className="space-y-2">
                  {detail.keyEvents.length === 0 ? (
                    <div className="surface-sub p-4 text-xs text-[var(--muted)] text-center">
                      لا تتوفر أحداث أهداف أو بطاقات مسجلة لهذه المباراة في ESPN حتى الآن.
                    </div>
                  ) : (
                    detail.keyEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="surface-sub px-3 py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="num font-bold text-[var(--accent)] w-11 shrink-0">
                            {ev.clock || '—'}
                          </span>
                          <span className="latin font-bold text-white shrink-0">
                            {ev.teamShort}
                          </span>
                          <span
                            className={`text-[11px] font-bold shrink-0 ${
                              ev.category === 'red_card'
                                ? 'text-[var(--red)]'
                                : ev.category === 'yellow_card'
                                ? 'text-[var(--amber)]'
                                : 'text-[var(--accent)]'
                            }`}
                          >
                            {ev.typeText}
                          </span>
                          <span className="text-[var(--muted)] truncate">{ev.text}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {subView === 'players' && (
                <div className="space-y-2">
                  <div className="text-[11px] text-[var(--muted)]">
                    تُعرض إحصائيات اللاعبين من ESPN بعد فحص كل حقل رقمياً (Field-level Validation)
                    ورفض القيم الشاذة أو غير المتسقة دون تعويض الحقول الغائبة بأصفار.
                  </div>
                  {detail.validatedPlayerStats.length === 0 ? (
                    <div className="surface-sub p-4 text-xs text-[var(--muted)] text-center">
                      لا تتوفر قوائم لاعبين مدققة في ESPN لهذه المباراة (قد تكون مجدولة أو بدون
                      boxscore).
                    </div>
                  ) : (
                    <>
                    <div className="md:hidden space-y-2 max-h-[280px] overflow-y-auto">
                      {detail.validatedPlayerStats.map((ps) => (
                        <div key={ps.espnAthleteId} className="surface-sub p-2.5 flex items-center justify-between gap-2 text-xs">
                          <div>
                            <div className="font-bold text-white">{ps.name}</div>
                            <div className="text-[11px] text-[var(--muted)] latin">{ps.teamShort} · {ps.position}</div>
                          </div>
                          <div className="num text-[11px] text-end">
                            <div>أهداف {ps.goals ?? '—'} · صناعة {ps.assists ?? '—'}</div>
                            <div className="text-[var(--accent)]">حقول مقبولة: {ps.validatedFields.length}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="hidden md:block table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>اللاعب</th>
                            <th>الفريق</th>
                            <th>المركز</th>
                            <th className="num">G</th>
                            <th className="num">A</th>
                            <th className="num">SH / SOT</th>
                            <th className="num">YC / RC</th>
                            <th className="num">SV / GA</th>
                            <th className="num">حقول مقبولة</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.validatedPlayerStats.map((ps) => (
                            <tr key={ps.espnAthleteId}>
                              <td className="font-bold text-white">
                                {ps.name}
                                {ps.rejectedReasons.length > 0 && (
                                  <span className="text-[10px] text-[var(--red)] ms-1.5">
                                    ({ps.rejectedReasons.join(', ')})
                                  </span>
                                )}
                              </td>
                              <td className="latin">{ps.teamShort}</td>
                              <td className="latin text-[var(--muted)]">{ps.position}</td>
                              <td className="num">{ps.goals ?? '—'}</td>
                              <td className="num">{ps.assists ?? '—'}</td>
                              <td className="num">
                                {ps.shots ?? '—'} / {ps.shotsOnTarget ?? '—'}
                              </td>
                              <td className="num">
                                {ps.yellowCards ?? '—'} / {ps.redCards ?? '—'}
                              </td>
                              <td className="num">
                                {ps.saves ?? '—'} / {ps.goalsConceded ?? '—'}
                              </td>
                              <td className="num text-[var(--accent)]">
                                {ps.validatedFields.length}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function DataHealthView({
  initialInspectEventId,
  onClearInspectEventId,
}: {
  initialInspectEventId?: string | null;
  onClearInspectEventId?: () => void;
}) {
  const [report, setReport] = useState<DataHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<'overview' | 'fusion' | 'mapping'>('fusion');
  const [fusionFilter, setFusionFilter] = useState<'all' | 'discrepancies' | 'live_finished'>(
    'all'
  );
  const [teamQuery, setTeamQuery] = useState('');
  const [inspectEventId, setInspectEventId] = useState<string | null>(
    initialInspectEventId || null
  );

  useEffect(() => {
    if (initialInspectEventId) {
      setInspectEventId(initialInspectEventId);
    }
  }, [initialInspectEventId]);

  const loadReport = useCallback(async (withSync = false) => {
    setLoading(true);
    setError(null);
    try {
      if (withSync) {
        await apiFetch('/api/fpl/sources/sync', { method: 'POST' });
      }
      const res = await apiFetch('/api/data-health');
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const data = (await res.json()) as DataHealthReport;
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل تقرير صحة البيانات');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReport(false);
  }, [loadReport]);

  const filteredFusion = useMemo(() => {
    if (!report) return [];
    let list = report.fixtureFusion;
    if (fusionFilter === 'discrepancies') {
      list = list.filter((r) => r.discrepancies.length > 0);
    } else if (fusionFilter === 'live_finished') {
      list = list.filter(
        (r) => r.resolved.status === 'live' || r.resolved.status === 'finished'
      );
    }
    const q = teamQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.homeShort.toLowerCase().includes(q) ||
          r.awayShort.toLowerCase().includes(q) ||
          (r.espnEventId || '').includes(q) ||
          String(r.fplFixtureId || '').includes(q)
      );
    }
    return list;
  }, [report, fusionFilter, teamQuery]);

  if (loading && !report) {
    return (
      <div className="surface-card p-8 text-center space-y-2">
        <RefreshCw size={22} className="mx-auto animate-spin text-[var(--accent)]" />
        <div className="text-sm font-bold text-white">
          جاري تشغيل محرك دمج المصادر والتحقق التاريخي (Official FPL · Core Insights · ESPN)...
        </div>
        <div className="text-xs text-[var(--muted)]">
          يتم الآن مطابقة 20 نادياً، فحص الجداول التاريخية، وكشف أي تعارضات أو أحداث مفقودة.
        </div>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="surface-card p-6 text-center space-y-3">
        <div className="text-sm font-bold text-[var(--red)]">
          تعذر بناء تقرير صحة البيانات والمصادر
        </div>
        <div className="text-xs text-[var(--muted)]">{error}</div>
        <button onClick={() => loadReport(true)} className="btn-accent px-4 py-2 text-xs">
          إعادة المحاولة
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Governance Banner */}
      <div className="surface-card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="text-xs text-[var(--muted)]">
              بنية البيانات متعددة المصادر · المصدر الأولي النشط:{' '}
              <span className="text-white font-bold latin">{report.primarySource}</span> · ESPN +
              TheSportsDB + OpenFootball كمصادر تحقق مستقلة
            </div>
            <h2 className="text-lg font-black text-white mt-0.5">
              لوحة صحة البيانات، تعدد المصادر الموثوقة، والتحقق التاريخي
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <a
              href="/api/project-export.zip"
              download="fpl-edge-full.zip"
              className="btn-ghost px-3.5 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download size={14} />
              تحميل المشروع كاملاً (.zip)
            </a>
            <button
              onClick={() => loadReport(true)}
              disabled={loading}
              className="btn-accent px-4 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              مزامنة وتحديث جميع المصادر (5)
            </button>
          </div>
        </div>

        <div className="surface-sub p-3 flex items-start gap-2.5 text-xs text-[var(--muted)]">
          <Info size={15} className="text-[var(--blue)] shrink-0 mt-0.5" />
          <span>{report.espnPolicyNotice}</span>
        </div>
      </div>

      {/* 4 Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="surface-card p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-[var(--muted)]">مطابقة معرفات الأندية (FPL ↔ ESPN)</div>
          <div className="num font-black text-xl sm:text-2xl text-[var(--accent)] mt-1">
            {report.mappingCoverage.mapped} / {report.mappingCoverage.total}
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1">
            {report.mappingCoverage.unmappedEspn.length === 0
              ? 'جميع أندية البريميرليغ الـ 20 مطابقة'
              : `${report.mappingCoverage.unmappedEspn.length} غير مطابق`}
          </div>
        </div>

        <div className="surface-card p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-[var(--muted)]">توافق دمج المباريات ومتوسط الثقة</div>
          <div className="num font-black text-xl sm:text-2xl text-white mt-1">
            {report.summaryMetrics.agreedMatches} / {report.summaryMetrics.totalFusionMatches}
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1 num">
            متوسط الثقة: {(report.summaryMetrics.avgConfidence * 100).toFixed(0)}% · التحقق
            التاريخي:{' '}
            {report.historicalValidation.scoreAgreementRate !== null
              ? `${report.historicalValidation.scoreAgreementRate}%`
              : '—'}
          </div>
        </div>

        <div className="surface-card p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-[var(--muted)]">التعارضات والتكرار والرفض</div>
          <div className="num font-black text-xl sm:text-2xl text-[var(--gold)] mt-1">
            {report.summaryMetrics.discrepancyMatches}
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1 num">
            مكرر: {report.summaryMetrics.duplicateEventsDetected} · مرفوض:{' '}
            {report.summaryMetrics.rejectedInvalidRecords}
          </div>
        </div>

        <div className="surface-card p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-[var(--muted)]">مراقبة الطلبات والأخطاء المسجلة</div>
          <div className="num font-black text-xl sm:text-2xl text-[var(--blue)] mt-1">
            {report.summaryMetrics.totalRequestsTracked}
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-1 num">
            إخفاقات مسجلة:{' '}
            <span
              className={
                report.summaryMetrics.totalFailedRequests > 0
                  ? 'text-[var(--amber)] font-bold'
                  : 'text-[var(--accent)]'
              }
            >
              {report.summaryMetrics.totalFailedRequests}
            </span>
          </div>
        </div>
      </div>

      {/* Multi-Provider Independent Cross-Verification (TheSportsDB + OpenFootball) */}
      {report.externalVerifications && report.externalVerifications.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {report.externalVerifications.map((ext) => {
            const agreementPct =
              ext.matchedFinishedScores > 0
                ? Math.round((ext.scoreAgreements / ext.matchedFinishedScores) * 100)
                : null;
            return (
              <div key={ext.provider} className="surface-card p-3.5 sm:p-4 space-y-1.5 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-sm text-white truncate">{ext.label}</div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                      ext.reachable
                        ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                        : 'bg-[var(--red)]/15 text-[var(--red)]'
                    }`}
                  >
                    {ext.reachable ? 'متصل ومطابق' : 'غير متصل'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-3 text-xs num text-[var(--muted)]">
                  <span>
                    سجلات مفحوصة: <b className="text-white">{ext.recordsChecked}</b>
                  </span>
                  <span>
                    تطابق النتائج:{' '}
                    <b className="text-[var(--accent)]">
                      {ext.scoreAgreements} / {ext.matchedFinishedScores}
                      {agreementPct !== null ? ` (${agreementPct}%)` : ''}
                    </b>
                  </span>
                  {ext.standingsCount > 0 && (
                    <span>
                      ترتيب الأندية: <b className="text-[var(--gold)]">{ext.standingsCount} نادياً</b>
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--muted)] leading-5">{ext.sampleNote}</p>
              </div>
            );
          })}
        </div>
      )}

      {/* Section Switcher */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setActiveSection('fusion')}
          className={`btn-ghost px-3.5 min-h-[38px] text-xs inline-flex items-center gap-1.5 ${
            activeSection === 'fusion' ? 'active' : ''
          }`}
        >
          <GitCompare size={14} />
          محرك المقارنة والدمج ({report.fixtureFusion.length})
        </button>
        <button
          onClick={() => setActiveSection('overview')}
          className={`btn-ghost px-3.5 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            activeSection === 'overview' ? 'active' : ''
          }`}
        >
          <Database size={14} />
          مراقبة النقاط وسياسة الاعتمادية ({report.providers.length})
        </button>
        <button
          onClick={() => setActiveSection('mapping')}
          className={`btn-ghost px-3.5 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            activeSection === 'mapping' ? 'active' : ''
          }`}
        >
          <ShieldCheck size={14} />
          مطابقة الأندية (20) والتحقق التاريخي
        </button>
      </div>

      {/* SECTION 1: Source Comparison & Fixture Fusion */}
      {activeSection === 'fusion' && (
        <div className="surface-card p-3.5 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0">
              <h3 className="font-bold text-sm text-white">
                سجل دمج المباريات (حفظ السجلين الخام + أولوية الحقول + كشف التعارض)
              </h3>
              <p className="text-[11px] text-[var(--muted)] mt-0.5">
                لا يتم استبدال بيانات المصدر الأولي الصالحة ببيانات ESPN ناقصة، وتُخفض الثقة عند
                أي تعارض في النتيجة أو الحالة أو التوقيت.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={teamQuery}
                onChange={(e) => setTeamQuery(e.target.value)}
                placeholder="بحث بنادٍ أو Event ID..."
                className="input-dark px-3 py-1.5 text-xs w-full sm:w-44"
              />
              <button
                onClick={() => setFusionFilter('all')}
                className={`btn-ghost px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0 ${
                  fusionFilter === 'all' ? 'active' : ''
                }`}
              >
                الكل
              </button>
              <button
                onClick={() => setFusionFilter('discrepancies')}
                className={`btn-ghost px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0 ${
                  fusionFilter === 'discrepancies' ? 'active' : ''
                }`}
              >
                التعارضات فقط ({report.summaryMetrics.discrepancyMatches})
              </button>
              <button
                onClick={() => setFusionFilter('live_finished')}
                className={`btn-ghost px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0 ${
                  fusionFilter === 'live_finished' ? 'active' : ''
                }`}
              >
                المباشر والمنتهي
              </button>
            </div>
          </div>

          <div className="md:hidden space-y-2.5">
            {filteredFusion.length === 0 ? (
              <div className="text-center py-6 text-xs text-[var(--muted)]">
                لا توجد سجلات مطابقة لهذا الفلتر حالياً.
              </div>
            ) : (
              filteredFusion.map((row: FixtureFusionRecord) => (
                <div key={row.key} className="surface-sub p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white latin">
                      {row.homeShort} ضد {row.awayShort}
                    </span>
                    <span
                      className={`num font-bold ${
                        row.confidence >= 0.9
                          ? 'text-[var(--accent)]'
                          : row.confidence >= 0.65
                          ? 'text-[var(--amber)]'
                          : 'text-[var(--red)]'
                      }`}
                    >
                      ثقة {(row.confidence * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--muted)] num">
                    <span>
                      المعتمدة: <b className="text-white">{row.resolved.homeScore ?? '-'} - {row.resolved.awayScore ?? '-'}</b>
                    </span>
                    <NormalizedStatusTag status={row.resolved.status} />
                  </div>
                  {row.espnEventId && (
                    <button
                      onClick={() => setInspectEventId(row.espnEventId)}
                      className="btn-ghost px-2.5 py-1 text-[11px] inline-flex items-center gap-1"
                    >
                      <Eye size={12} />
                      فحص التفاصيل
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="hidden md:block table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المباراة</th>
                  <th>المعرفات المحفوظة</th>
                  <th>خام الأولي (Primary)</th>
                  <th>خام ESPN (eng.1)</th>
                  <th>القيمة المعتمدة والأولوية</th>
                  <th>التعارضات المكتشفة</th>
                  <th className="num">الثقة</th>
                  <th>تفاصيل</th>
                </tr>
              </thead>
              <tbody>
                {filteredFusion.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center py-8 text-xs text-[var(--muted)]">
                      لا توجد سجلات مطابقة لهذا الفلتر حالياً.
                    </td>
                  </tr>
                ) : (
                  filteredFusion.map((row: FixtureFusionRecord) => (
                    <tr key={row.key}>
                      <td>
                        <div className="font-bold text-white latin">
                          {row.homeShort} vs {row.awayShort}
                        </div>
                        <div className="text-[11px] text-[var(--muted)] num">
                          {row.gw ? `GW${row.gw}` : '—'}
                          {row.espnRaw?.homeForm || row.espnRaw?.awayForm
                            ? ` · Form ${row.espnRaw?.homeForm || '—'}/${row.espnRaw?.awayForm || '—'}`
                            : ''}
                        </div>
                      </td>
                      <td className="num text-[11px] text-[var(--muted)]">
                        <div>FPL: {row.fplFixtureId ?? '—'}</div>
                        <div>ESPN: {row.espnEventId ?? '—'}</div>
                      </td>
                      <td className="text-xs">
                        {row.primaryRaw ? (
                          <div>
                            <div className="num font-bold text-white">
                              {row.primaryRaw.homeScore ?? '-'} - {row.primaryRaw.awayScore ?? '-'}
                            </div>
                            <div className="text-[10px] text-[var(--muted)]">
                              {row.primaryRaw.status} · {row.primaryRaw.source}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[var(--amber)] text-[11px]">غير متوفر</span>
                        )}
                      </td>
                      <td className="text-xs">
                        {row.espnRaw ? (
                          <div>
                            <div className="num font-bold text-[var(--blue)]">
                              {row.espnRaw.homeScore ?? '-'} - {row.espnRaw.awayScore ?? '-'}
                            </div>
                            <div className="text-[10px] text-[var(--muted)]">
                              {row.espnRaw.status} · {row.espnRaw.statusDetail}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[var(--amber)] text-[11px]">مفقود في ESPN</span>
                        )}
                      </td>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <span className="num font-black text-white">
                            {row.resolved.homeScore ?? '-'} - {row.resolved.awayScore ?? '-'}
                          </span>
                          <NormalizedStatusTag status={row.resolved.status} />
                        </div>
                        <div className="text-[10px] text-[var(--muted)] latin mt-0.5">
                          src: {row.resolved.scoreProvenance}
                          {row.teamStatsAvailableOnCore ? ' · Core Stats OK' : ''}
                        </div>
                      </td>
                      <td>
                        {row.discrepancies.length === 0 ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)] font-bold">
                            <CheckCircle2 size={12} />
                            تطابق تام
                          </span>
                        ) : (
                          <div className="space-y-0.5">
                            {row.discrepancies.map((d) => (
                              <div
                                key={d}
                                className="text-[11px] font-bold text-[var(--amber)] flex items-center gap-1"
                              >
                                <AlertTriangle size={11} />
                                {DISCREPANCY_LABELS[d] || d}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td
                        className={`num font-bold ${
                          row.confidence >= 0.9
                            ? 'text-[var(--accent)]'
                            : row.confidence >= 0.65
                            ? 'text-[var(--amber)]'
                            : 'text-[var(--red)]'
                        }`}
                      >
                        {(row.confidence * 100).toFixed(0)}%
                      </td>
                      <td>
                        {row.espnEventId ? (
                          <button
                            onClick={() => setInspectEventId(row.espnEventId)}
                            className="btn-ghost px-2.5 py-1 text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <Eye size={12} />
                            فحص Boxscore
                          </button>
                        ) : (
                          <span className="text-[11px] text-[var(--muted2)]">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 2: Provider Telemetry, Failure Logs & Reliability Rules */}
      {activeSection === 'overview' && (
        <div className="space-y-4">
          <div className="surface-card p-4 space-y-3">
            <h3 className="font-bold text-sm text-white">
              مراقبة توفر نقاط النهاية (Endpoint Availability & Rate-Limit Telemetry)
            </h3>
            <div className="md:hidden space-y-2">
              {report.providers.map((p) => {
                const st = PROVIDER_STATUS_META[p.status] || PROVIDER_STATUS_META.idle;
                return (
                  <div key={p.endpointKey} className="surface-sub p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{p.label}</span>
                      <span className={`font-bold ${st.cls}`}>{st.label}</span>
                    </div>
                    <div className="text-[11px] text-[var(--muted)]">{p.role}</div>
                    <div className="num text-[11px] text-slate-300">
                      ناجح {p.successCount} · فاشل {p.failureCount} · استجابة {p.avgLatencyMs ?? '—'}ms
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="hidden md:block table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>المزود ونقطة النهاية</th>
                    <th>الدور في المعمارية</th>
                    <th>الحالة</th>
                    <th className="num">ناجح / فاشل / كاش</th>
                    <th className="num">الكمون (Avg / Last)</th>
                    <th className="num">آخر HTTP</th>
                    <th>تحذيرات المخطط (Schema)</th>
                  </tr>
                </thead>
                <tbody>
                  {report.providers.map((p) => {
                    const st = PROVIDER_STATUS_META[p.status] || PROVIDER_STATUS_META.idle;
                    return (
                      <tr key={p.endpointKey}>
                        <td>
                          <div className="font-bold text-white">{p.label}</div>
                          <div className="text-[10px] text-[var(--muted)] latin truncate max-w-[260px]">
                            {p.url}
                          </div>
                        </td>
                        <td className="text-xs text-[var(--muted)]">{p.role}</td>
                        <td className={`text-xs font-bold ${st.cls}`}>{st.label}</td>
                        <td className="num text-xs">
                          <span className="text-[var(--accent)]">{p.successCount}</span> /{' '}
                          <span
                            className={
                              p.failureCount > 0 ? 'text-[var(--red)] font-bold' : 'text-white'
                            }
                          >
                            {p.failureCount}
                          </span>{' '}
                          / <span className="text-[var(--muted)]">{p.cacheHitCount}</span>
                        </td>
                        <td className="num text-xs">
                          {p.avgLatencyMs !== null ? `${p.avgLatencyMs}ms` : '—'} /{' '}
                          {p.lastLatencyMs !== null ? `${p.lastLatencyMs}ms` : '—'}
                        </td>
                        <td className="num text-xs">
                          {p.lastHttpStatus ?? '—'}
                          {p.lastError ? (
                            <div className="text-[10px] text-[var(--red)]">{p.lastError}</div>
                          ) : null}
                        </td>
                        <td className="text-[11px] text-[var(--amber)]">
                          {p.schemaWarnings.length > 0 ? p.schemaWarnings.join(' · ') : 'سليم'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="surface-card p-4 space-y-3">
            <h3 className="font-bold text-sm text-white">
              سجل الإخفاقات المسجلة (Every Failed Request Log)
            </h3>
            {report.recentFailures.length === 0 ? (
              <div className="surface-sub p-4 text-xs text-[var(--accent)] flex items-center gap-2">
                <CheckCircle2 size={15} />
                لا توجد أي طلبات فاشلة مسجلة خلال الجلسة الحالية حتى الآن.
              </div>
            ) : (
              <>
              <div className="md:hidden space-y-2">
                {report.recentFailures.map((f, idx) => (
                  <div key={`${f.timestamp}-${idx}`} className="surface-sub p-3 space-y-1 text-xs">
                    <div className="font-bold text-white latin">{f.provider} · {f.endpointKey}</div>
                    <div className="text-[11px] text-[var(--red)] num">{f.errorMessage}</div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>الوقت</th>
                      <th>المزود</th>
                      <th>الخطأ / HTTP</th>
                      <th className="num">المحاولات والكمون</th>
                      <th>الرابط</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.recentFailures.map((f, idx) => (
                      <tr key={`${f.timestamp}-${idx}`}>
                        <td className="num text-[11px] text-[var(--muted)]">
                          {new Date(f.timestamp).toLocaleTimeString('en-GB')}
                        </td>
                        <td className="latin text-xs font-bold text-white">
                          {f.provider} · {f.endpointKey}
                        </td>
                        <td className="text-xs text-[var(--red)] num">
                          {f.errorMessage} ({f.httpStatus ?? 'NET'})
                        </td>
                        <td className="num text-xs">
                          retry {f.retryAttempts} · {f.latencyMs}ms
                        </td>
                        <td className="text-[10px] text-[var(--muted)] latin truncate max-w-[260px]">
                          {f.url}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>

          <div className="surface-card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldAlert size={16} className="text-[var(--gold)]" />
              <h3 className="font-bold text-sm text-white">
                تصنيف الاعتمادية وقواعد أولوية الدمج
              </h3>
            </div>
            <div className="md:hidden space-y-2">
              {report.reliabilityClassification.map((r) => (
                <div key={r.domain} className="surface-sub p-3 space-y-1 text-xs">
                  <div className="font-bold text-white">{r.domain}</div>
                  <div className="text-[11px] text-[var(--accent)]">
                    {r.primarySource} ← {r.fusionPriority}
                  </div>
                  <div className="text-[11px] text-[var(--muted)]">{r.notes}</div>
                </div>
              ))}
            </div>
            <div className="hidden md:block table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>نطاق البيانات</th>
                    <th>المصدر الأولي</th>
                    <th>دور ESPN المعتمد</th>
                    <th>أولوية الدمج</th>
                    <th>ضوابط التطبيق</th>
                  </tr>
                </thead>
                <tbody>
                  {report.reliabilityClassification.map((r) => (
                    <tr key={r.domain}>
                      <td className="font-bold text-white">{r.domain}</td>
                      <td className="text-xs text-[var(--accent)]">{r.primarySource}</td>
                      <td className="text-xs text-[var(--blue)]">{r.espnRole}</td>
                      <td className="text-xs text-white">{r.fusionPriority}</td>
                      <td className="text-[11px] text-[var(--muted)]">{r.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: 20-Club ID Mapping & Historical Validation */}
      {activeSection === 'mapping' && (
        <div className="space-y-4">
          <div className="surface-card p-4 space-y-3">
            <h3 className="font-bold text-sm text-white">
              خط التحقق التاريخي متعدد الجولات (ESPN Team Schedules ↔ Primary Fixtures)
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="surface-sub p-3">
                <div className="text-[var(--muted)]">مباريات الجداول المفحوصة</div>
                <div className="num text-lg font-black text-white mt-0.5">
                  {report.historicalValidation.totalScheduleEventsChecked}
                </div>
              </div>
              <div className="surface-sub p-3">
                <div className="text-[var(--muted)]">المطابقة مع المصدر الأولي</div>
                <div className="num text-lg font-black text-[var(--accent)] mt-0.5">
                  {report.historicalValidation.totalMatchedToPrimary}
                </div>
              </div>
              <div className="surface-sub p-3">
                <div className="text-[var(--muted)]">معدل تطابق النتائج</div>
                <div className="num text-lg font-black text-[var(--blue)] mt-0.5">
                  {report.historicalValidation.scoreAgreementRate !== null
                    ? `${report.historicalValidation.scoreAgreementRate}%`
                    : '—'}
                </div>
              </div>
              <div className="surface-sub p-3">
                <div className="text-[var(--muted)]">أحداث مفقودة / مكررة</div>
                <div className="num text-lg font-black text-[var(--amber)] mt-0.5">
                  {report.historicalValidation.missingEventsDetected} /{' '}
                  {report.historicalValidation.duplicateEventsDetected}
                </div>
              </div>
            </div>

            <div className="md:hidden space-y-2 max-h-[260px] overflow-y-auto">
              {report.historicalValidation.sampledTeams.map((t) => (
                <div key={t.espnTeamId} className="surface-sub p-2.5 flex items-center justify-between text-xs">
                  <span className="font-bold text-white latin">{t.fplShort}</span>
                  <span className="num text-[11px] text-[var(--muted)]">
                    مطابق {t.matchedToPrimary}/{t.validSeasonEvents} · متوافق {t.scoreAgreements}
                  </span>
                </div>
              ))}
            </div>
            <div className="hidden md:block table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>النادي العيني</th>
                    <th className="num">ESPN Team ID</th>
                    <th className="num">مباريات موسم 2026</th>
                    <th className="num">مطابق للأولي</th>
                    <th className="num">منتهية متطابقة</th>
                    <th className="num">توافق النتيجة</th>
                    <th className="num">تعارض النتيجة / الحالة</th>
                    <th className="num">تكرار</th>
                  </tr>
                </thead>
                <tbody>
                  {report.historicalValidation.sampledTeams.map((t) => (
                    <tr key={t.espnTeamId}>
                      <td className="font-bold text-white latin">{t.fplShort}</td>
                      <td className="num text-[var(--muted)]">{t.espnTeamId}</td>
                      <td className="num">{t.validSeasonEvents}</td>
                      <td className="num">{t.matchedToPrimary}</td>
                      <td className="num">{t.finishedMatched}</td>
                      <td className="num text-[var(--accent)] font-bold">{t.scoreAgreements}</td>
                      <td className="num">
                        <span
                          className={
                            t.scoreDiscrepancies > 0 ? 'text-[var(--red)] font-bold' : ''
                          }
                        >
                          {t.scoreDiscrepancies}
                        </span>{' '}
                        /{' '}
                        <span
                          className={
                            t.statusDiscrepancies > 0 ? 'text-[var(--amber)] font-bold' : ''
                          }
                        >
                          {t.statusDiscrepancies}
                        </span>
                      </td>
                      <td className="num">{t.duplicateEvents}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="surface-card p-4 space-y-3">
            <h3 className="font-bold text-sm text-white">
              جدول مطابقة معرفات الأندية الـ 20 (حفظ المعرفات الأصلية لكلا المزودين)
            </h3>
            <div className="md:hidden space-y-2 max-h-[280px] overflow-y-auto">
              {report.teamMappings.map((tm) => (
                <div key={tm.fplTeamId} className="surface-sub p-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold text-white latin">{tm.fplShortName}</span>{' '}
                    <span className="text-[var(--muted)]">{tm.fplName}</span>
                  </div>
                  <span className="num text-[11px] text-[var(--accent)] shrink-0">
                    {tm.verified ? tm.espnAbbreviation : 'غير مطابق'}
                  </span>
                </div>
              ))}
            </div>
            <div className="hidden md:block table-wrap">
              <table>
                <thead>
                  <tr>
                    <th className="num">FPL ID / Code</th>
                    <th>نادي FPL</th>
                    <th className="num">ESPN Team ID</th>
                    <th>اختصار واسم ESPN الأصلي</th>
                    <th>طريقة المطابقة</th>
                    <th className="num">ترتيب / نقاط ESPN</th>
                    <th>سلسلة النتائج (Form)</th>
                  </tr>
                </thead>
                <tbody>
                  {report.teamMappings.map((tm) => (
                    <tr key={tm.fplTeamId}>
                      <td className="num text-xs text-[var(--muted)]">
                        #{tm.fplTeamId} / {tm.fplTeamCode}
                      </td>
                      <td>
                        <span className="font-bold text-white latin">{tm.fplShortName}</span>{' '}
                        <span className="text-xs text-[var(--muted)]">{tm.fplName}</span>
                      </td>
                      <td className="num text-xs text-[var(--blue)] font-bold">
                        {tm.espnTeamId || '—'}
                      </td>
                      <td>
                        {tm.verified ? (
                          <span className="text-xs text-white latin">
                            {tm.espnAbbreviation} · {tm.espnDisplayName}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-[var(--red)]">
                            <XCircle size={12} /> غير مطابق
                          </span>
                        )}
                      </td>
                      <td className="text-xs latin">
                        <span
                          className={
                            tm.mappingMethod === 'alias_map'
                              ? 'text-[var(--gold)] font-bold'
                              : tm.verified
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--red)]'
                          }
                        >
                          {tm.mappingMethod}
                        </span>
                      </td>
                      <td className="num text-xs">
                        {tm.espnStandingRank ? `#${tm.espnStandingRank} · ${tm.espnPoints} pts` : '—'}
                      </td>
                      <td className="num text-xs font-bold text-white">
                        {tm.espnForm || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {inspectEventId && (
        <EspnMatchInspectorModal
          eventId={inspectEventId}
          onClose={() => {
            setInspectEventId(null);
            onClearInspectEventId?.();
          }}
        />
      )}
    </div>
  );
}
