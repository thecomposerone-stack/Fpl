// FPL EDGE — Breakout Engine View
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Flame,
  Gauge,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  Zap,
} from 'lucide-react';
import type {
  BootstrapPayload,
  BreakoutArchetype,
  BreakoutReport,
  Player,
  PlayerBreakoutCandidate,
  PositionCode,
  TeamTacticalProfile,
} from '../types/fpl';
import { apiFetch } from '../utils/apiClient';
import { posLabelAr } from './UxHelpers';

const ARCHETYPE_OPTIONS: Array<{ id: 'all' | BreakoutArchetype; label: string }> = [
  { id: 'all', label: 'كل الأنماط' },
  { id: 'counter_speed', label: 'صيادو التحولات والسرعة' },
  { id: 'box_poacher', label: 'قنّاصو منطقة الجزاء' },
  { id: 'aerial_setpiece', label: 'الكرات الثابتة والهوائي' },
  { id: 'halfspace_creator', label: 'صُنّاع أنصاف المساحات' },
  { id: 'defcon_destroyer', label: 'وحوش الـ DefCon' },
];

type TeamSortKey =
  | 'defVulnerabilityOverall'
  | 'defVulnerabilityTransition'
  | 'defVulnerabilityAerial'
  | 'defVulnerabilityBox'
  | 'attackSpeedTransition'
  | 'setPieceThreatIndex'
  | 'openPlayXgPer90'
  | 'xgcPer90';

function ScoreBar({
  label,
  value,
  color = 'var(--accent)',
}: {
  label: string;
  value: number;
  color?: string;
}) {
  return (
    <div className="space-y-1 min-w-0">
      <div className="flex items-center justify-between text-[11px] gap-2">
        <span className="text-[var(--muted)] truncate">{label}</span>
        <span className="num font-bold text-white shrink-0">{Math.round(value)}</span>
      </div>
      <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{ width: `${Math.min(100, Math.max(4, value))}%`, background: color }}
        />
      </div>
    </div>
  );
}

export function BreakoutEngineView({
  bootstrap,
  onSelectPlayer,
  onSimulateTransferIn,
}: {
  bootstrap: BootstrapPayload;
  onSelectPlayer: (p: Player) => void;
  onSimulateTransferIn: (playerId: number) => void;
}) {
  const [report, setReport] = useState<BreakoutReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedFixtureId, setSelectedFixtureId] = useState<number | null>(null);
  const [posFilter, setPosFilter] = useState<'ALL' | PositionCode>('ALL');
  const [archetypeFilter, setArchetypeFilter] = useState<'all' | BreakoutArchetype>('all');
  const [maxPrice, setMaxPrice] = useState<number>(16.0);
  const [differentialOnly, setDifferentialOnly] = useState(false);
  const [showHitsLog, setShowHitsLog] = useState(false);
  const [teamSort, setTeamSort] = useState<TeamSortKey>('defVulnerabilityOverall');

  const playerMap = useMemo(
    () => new Map(bootstrap.players.map((p) => [p.id, p])),
    [bootstrap.players]
  );

  const fetchBreakout = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/fpl/breakout${forceRefresh ? '?refresh=1' : ''}`);
      if (!res.ok) throw new Error('HTTP_' + res.status);
      const data = (await res.json()) as BreakoutReport;
      setReport(data);
      if (data.fixtureMatchups.length > 0) {
        setSelectedFixtureId((prev) =>
          prev && data.fixtureMatchups.some((m) => m.fixtureId === prev)
            ? prev
            : data.fixtureMatchups[0].fixtureId
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل نموذج الاختراق الرياضي');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBreakout(false);
  }, [fetchBreakout]);

  const activeFixture = useMemo(() => {
    if (!report || report.fixtureMatchups.length === 0) return null;
    return (
      report.fixtureMatchups.find((m) => m.fixtureId === selectedFixtureId) ||
      report.fixtureMatchups[0]
    );
  }, [report, selectedFixtureId]);

  const teamProfileById = useMemo(
    () => new Map((report?.teamProfiles || []).map((t) => [t.teamId, t])),
    [report]
  );

  const filteredCandidates = useMemo(() => {
    if (!report) return [];
    return report.topBreakouts.filter((c) => {
      if (posFilter !== 'ALL' && c.pos !== posFilter) return false;
      if (archetypeFilter !== 'all' && c.archetype !== archetypeFilter) return false;
      if (c.price > maxPrice + 0.01) return false;
      if (differentialOnly && c.selectedByPercent >= 15) return false;
      return true;
    });
  }, [report, posFilter, archetypeFilter, maxPrice, differentialOnly]);

  const sortedTeams = useMemo(() => {
    if (!report) return [];
    return [...report.teamProfiles].sort(
      (a: TeamTacticalProfile, b: TeamTacticalProfile) => b[teamSort] - a[teamSort]
    );
  }, [report, teamSort]);

  const openPlayerById = (id: number) => {
    const p = playerMap.get(id);
    if (p) onSelectPlayer(p);
  };

  if (loading && !report) {
    return (
      <div className="space-y-4">
        <div className="surface-card p-6 text-center space-y-2">
          <Activity className="mx-auto text-[var(--accent)] animate-spin" size={26} />
          <h1 className="text-lg font-black">نموذج الاختراق الرياضي العميق وتوهّج اللاعبين</h1>
          <p className="text-xs text-[var(--muted)]">
            جاري تحليل ملفات القوة والضعف التكتيكية للفرق، بيانات السرعة والسبرنتات Opta، ومعاملات
            Dixon-Coles...
          </p>
        </div>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="surface-card p-6 text-center space-y-3">
        <h1 className="text-lg font-black text-[var(--red)]">تعذر تشغيل نموذج الاختراق الرياضي</h1>
        <p className="text-xs text-[var(--muted)]">{error || 'خطأ غير متوقع'}</p>
        <button
          onClick={() => fetchBreakout(true)}
          className="btn-accent px-4 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <RefreshCw size={14} />
          إعادة التحليل
        </button>
      </div>
    );
  }

  const val = report.empiricalValidation;
  const homeProfile = activeFixture ? teamProfileById.get(activeFixture.homeTeamId) : undefined;
  const awayProfile = activeFixture ? teamProfileById.get(activeFixture.awayTeamId) : undefined;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight flex items-center gap-2">
            <Flame className="text-[var(--gold)] shrink-0" size={22} />
            نموذج الاختراق الرياضي العميق وتوهّج اللاعبين
          </h1>
          <p className="text-xs sm:text-sm text-[var(--muted)] mt-1">
            تحليل تقاطع البصمة التكتيكية للفرق مع الثغرات الدفاعية للخصم والقدرات البدنية والفنية
            للاعبين — <span className="num text-white font-bold">الجولة {report.targetGw}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="text-xs text-[var(--muted)] hidden md:block">
            <span className="num font-bold text-white">{report.matchesAnalyzedTotal}</span> مباراة
            دوري · تغطية التتبع{' '}
            <span className="num font-bold text-[var(--accent)]">
              {report.optaTrackingCoveragePct}%
            </span>
          </div>
          <button
            onClick={() => fetchBreakout(true)}
            className="btn-ghost px-3.5 py-2 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            تحديث التحليل
          </button>
        </div>
      </header>

      {/* Section 1: Empirical Backtest Validation */}
      <section className="surface-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-black flex items-center gap-2">
              <CheckCircle2 className="text-[var(--accent)] shrink-0" size={18} />
              دقة الترتيب في اختبار تاريخي
            </h2>
            <p className="text-xs text-[var(--muted)] mt-0.5">
              موسم <span dir="ltr" className="bidi-isolate num">2025-26</span>، بترتيب النقاط المتوقعة (
              <span dir="ltr" className="bidi-isolate num">{val.totalPlayerGws.toLocaleString()}</span> سجل
              لاعب). لا يقيس الدرجة التكتيكية.
            </p>
          </div>
          {val.recentRealizedHits.length > 0 && (
            <button
              onClick={() => setShowHitsLog((v) => !v)}
              className="btn-ghost px-3 py-1.5 text-xs font-bold whitespace-nowrap shrink-0"
            >
              {showHitsLog ? 'إخفاء سجل الانفجارات' : 'عرض الانفجارات المحققة'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="surface-sub p-3.5">
            <div className="text-[11px] text-[var(--muted)]">متوسط نقاط أفضل 20 مقابل كل اللاعبين</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="num text-xl font-black text-[var(--accent)]">
                {val.top20BreakoutAvgPts.toFixed(2)}
              </span>
              <span className="text-xs text-[var(--muted)] num">
                vs {val.leagueStarterAvgPts.toFixed(2)} نقطة
              </span>
            </div>
            <div className="text-[11px] text-[var(--gold)] num mt-0.5">
              تفوق فعلي ×{val.upliftMultiplier.toFixed(2)}
            </div>
          </div>

          <div className="surface-sub p-3.5">
            <div className="text-[11px] text-[var(--muted)]">نسبة انفجار +10 نقاط (Haul Rate)</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="num text-xl font-black text-[var(--gold)]">
                {val.top20Haul10RatePct.toFixed(1)}%
              </span>
              <span className="text-xs text-[var(--muted)] num">
                vs {val.baselineHaul10RatePct.toFixed(1)}%
              </span>
            </div>
            <div className="text-[11px] text-[var(--muted)] mt-0.5">في أفضل 20 مرشحاً كل جولة</div>
          </div>

          <div className="surface-sub p-3.5">
            <div className="text-[11px] text-[var(--muted)]">معدل العائد (+5 نقاط) لأفضل 10</div>
            <div className="mt-1 text-xl font-black num text-white">
              {val.top10HitRate5PlusPct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-[var(--muted)] mt-0.5">
              {typeof val.formBaselineHitRate5PlusPct === 'number' ? (
                <>
                  مقابل{' '}
                  <span dir="ltr" className="bidi-isolate num">
                    {val.formBaselineHitRate5PlusPct.toFixed(1)}%
                  </span>{' '}
                  بترتيب المستوى الأخير
                </>
              ) : (
                'وفق اختبار السجل التاريخي المحفوظ'
              )}
            </div>
          </div>

          <div className="surface-sub p-3.5">
            <div className="text-[11px] text-[var(--muted)]">تغطية تتبع السرعة و Opta</div>
            <div className="mt-1 text-xl font-black num text-[var(--blue)]">
              {report.optaTrackingCoveragePct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-[var(--muted)] mt-0.5">
              بيانات سبرنت، تسديد و DefCon
            </div>
          </div>
        </div>

        {showHitsLog && val.recentRealizedHits.length > 0 && (
          <div className="pt-2 border-t border-[var(--line)]">
            <div className="text-xs font-bold text-[var(--muted)] mb-2">
              أبرز توقعات التوهج التي تحققت فعلياً في الجولات الماضية:
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {val.recentRealizedHits.slice(0, 9).map((h, i) => (
                <div
                  key={`${h.gw}_${h.webName}_${i}`}
                  className="surface-sub px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">
                      {h.webName}{' '}
                      <span className="latin text-[11px] text-[var(--muted)]">
                        ({h.club} · {posLabelAr(h.pos)})
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--muted)] truncate">
                      <span className="num">الجولة {h.gw}</span> ضد{' '}
                      <span className="latin">{h.opponentShort}</span> · {h.archetypeLabel}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="num font-black text-[var(--accent)]">{h.actualPts} نقطة</div>
                    <div className="num text-[10px] text-[var(--muted)]">
                      مؤشر {h.breakoutScore} · {h.actualMin}&apos;
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Section 2: Interactive Fixture Matchup & Tactical Edge Analyzer */}
      <section className="surface-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-black flex items-center gap-2">
              <Target className="text-[var(--blue)] shrink-0" size={18} />
              محلل المواجهات التكتيكية — <span className="num">الجولة {report.targetGw}</span>
            </h2>
            <p className="text-xs text-[var(--muted)] mt-0.5">
              اختر أي مباراة لكشف ثغرات الخصم وقنوات الاختراق المتوقعة وأبرز المرشحين للتوهج فيها
            </p>
          </div>
        </div>

        {/* Fixture Selector Strip */}
        <div className="flex flex-wrap gap-2">
          {report.fixtureMatchups.map((fx) => {
            const active = activeFixture?.fixtureId === fx.fixtureId;
            return (
              <button
                key={fx.fixtureId}
                onClick={() => setSelectedFixtureId(fx.fixtureId)}
                className={`px-3 py-2 rounded-xl text-xs font-bold border transition whitespace-nowrap shrink-0 min-h-[38px] ${
                  active
                    ? 'bg-[var(--accent)] text-[#04170F] border-[var(--accent)]'
                    : 'bg-white/[0.03] border-[var(--line)] text-white hover:bg-white/[0.07]'
                }`}
              >
                <span className="latin">{fx.homeShort}</span>
                <span className="mx-1.5 opacity-70">vs</span>
                <span className="latin">{fx.awayShort}</span>
                <span className="num ms-2 opacity-80">
                  ({fx.homeLambda.toFixed(1)}–{fx.awayLambda.toFixed(1)})
                </span>
              </button>
            );
          })}
        </div>

        {activeFixture && (
          <div className="space-y-4 pt-1">
            {/* Matchup Narrative & Poisson Banner */}
            <div className="surface-sub p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-base font-black">
                  <span>{activeFixture.homeName}</span>
                  <span className="text-xs text-[var(--muted)] font-normal">ضد</span>
                  <span>{activeFixture.awayName}</span>
                </div>
                <p className="text-xs text-[var(--muted)] leading-relaxed">
                  {activeFixture.matchNarrative}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 shrink-0">
                <div className="bg-[#0B1325] border border-[var(--line)] rounded-xl px-3 py-2 text-center">
                  <div className="text-[10px] text-[var(--muted)]">xG متوقع</div>
                  <div className="num text-sm font-black text-white">
                    {activeFixture.homeLambda.toFixed(2)} – {activeFixture.awayLambda.toFixed(2)}
                  </div>
                </div>
                <div className="bg-[#0B1325] border border-[var(--line)] rounded-xl px-3 py-2 text-center">
                  <div className="text-[10px] text-[var(--muted)]">شباك نظيفة H / A</div>
                  <div className="num text-sm font-black text-[var(--accent)]">
                    {Math.round(activeFixture.homeCsProb * 100)}% /{' '}
                    {Math.round(activeFixture.awayCsProb * 100)}%
                  </div>
                </div>
                <div className="bg-[#0B1325] border border-[var(--line)] rounded-xl px-3 py-2 text-center">
                  <div className="text-[10px] text-[var(--muted)]">+2.5 أهداف</div>
                  <div className="num text-sm font-black text-[var(--gold)]">
                    {Math.round(activeFixture.over25Prob * 100)}%
                  </div>
                </div>
              </div>
            </div>

            {/* Two-column Team Strength vs Opponent Vulnerability */}
            <div className="grid lg:grid-cols-2 gap-4">
              {/* Home Side */}
              <div className="surface-sub p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-black text-white">
                      هجوم <span className="latin">{activeFixture.homeShort}</span> ضد دفاع{' '}
                      <span className="latin">{activeFixture.awayShort}</span>
                    </div>
                    <div className="text-[11px] text-[var(--muted)]">
                      {homeProfile?.tacticalStyleLabel} · استحواذ{' '}
                      <span className="num">{homeProfile?.possessionAvg ?? 50}%</span>
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="text-[10px] text-[var(--muted)]">أفضلية التطابق</div>
                    <div className="num text-lg font-black text-[var(--accent)]">
                      {activeFixture.tacticalEdgeHome}
                    </div>
                  </div>
                </div>

                {homeProfile && awayProfile && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <ScoreBar
                      label={`سرعة تحول ${activeFixture.homeShort}`}
                      value={homeProfile.attackSpeedTransition}
                      color="var(--accent)"
                    />
                    <ScoreBar
                      label={`هشاشة تحولات ${activeFixture.awayShort}`}
                      value={awayProfile.defVulnerabilityTransition}
                      color="var(--red)"
                    />
                    <ScoreBar
                      label={`تحكم صندوق ${activeFixture.homeShort}`}
                      value={homeProfile.boxControlIndex}
                      color="var(--blue)"
                    />
                    <ScoreBar
                      label={`ثغرة الصندوق ${activeFixture.awayShort}`}
                      value={awayProfile.defVulnerabilityBox}
                      color="var(--gold)"
                    />
                  </div>
                )}

                <div className="space-y-1.5 pt-1 border-t border-[var(--line)]">
                  <div className="text-[11px] font-bold text-[var(--muted)]">
                    قنوات الاختراق الرئيسية:
                  </div>
                  {activeFixture.homeExploitChannels.map((ch, idx) => (
                    <div key={idx} className="text-xs flex items-start justify-between gap-2">
                      <span className="text-white/90">• {ch.reason}</span>
                      <span className="num text-[11px] font-bold text-[var(--accent)] shrink-0">
                        {ch.score}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[var(--line)]">
                  <div className="text-[11px] font-bold text-[var(--muted)]">
                    أبرز مرشحي التوهج ({activeFixture.homeShort}):
                  </div>
                  <div className="space-y-1.5">
                    {activeFixture.topHomeBreakouts.map((c) => (
                      <button
                        key={c.playerId}
                        onClick={() => openPlayerById(c.playerId)}
                        className="w-full text-start bg-[#0B1325] hover:bg-[#121E38] border border-[var(--line)] rounded-xl px-3 py-2 flex items-center justify-between gap-2 transition"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-white truncate">
                            {c.webName}{' '}
                            <span className="latin text-[var(--muted)] font-normal">
                              ({c.pos} · £{c.price}m)
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--muted)] truncate">
                            {c.archetypeLabel}
                          </div>
                        </div>
                        <div className="text-end shrink-0">
                          <div className="num text-xs font-black text-[var(--gold)]">
                            {c.breakoutScore} · متوقع {c.expectedXp.toFixed(1)}
                          </div>
                          <div className="num text-[10px] text-[var(--accent)]">
                            ×{c.surgeMultiplier.toFixed(2)} توهّج
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Away Side */}
              <div className="surface-sub p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-black text-white">
                      هجوم <span className="latin">{activeFixture.awayShort}</span> ضد دفاع{' '}
                      <span className="latin">{activeFixture.homeShort}</span>
                    </div>
                    <div className="text-[11px] text-[var(--muted)]">
                      {awayProfile?.tacticalStyleLabel} · استحواذ{' '}
                      <span className="num">{awayProfile?.possessionAvg ?? 50}%</span>
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="text-[10px] text-[var(--muted)]">أفضلية التطابق</div>
                    <div className="num text-lg font-black text-[var(--blue)]">
                      {activeFixture.tacticalEdgeAway}
                    </div>
                  </div>
                </div>

                {awayProfile && homeProfile && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <ScoreBar
                      label={`سرعة تحول ${activeFixture.awayShort}`}
                      value={awayProfile.attackSpeedTransition}
                      color="var(--accent)"
                    />
                    <ScoreBar
                      label={`هشاشة تحولات ${activeFixture.homeShort}`}
                      value={homeProfile.defVulnerabilityTransition}
                      color="var(--red)"
                    />
                    <ScoreBar
                      label={`ثابتات ${activeFixture.awayShort}`}
                      value={awayProfile.setPieceThreatIndex}
                      color="var(--blue)"
                    />
                    <ScoreBar
                      label={`ثغرة ثابتات ${activeFixture.homeShort}`}
                      value={homeProfile.defVulnerabilitySetPiece}
                      color="var(--gold)"
                    />
                  </div>
                )}

                <div className="space-y-1.5 pt-1 border-t border-[var(--line)]">
                  <div className="text-[11px] font-bold text-[var(--muted)]">
                    قنوات الاختراق الرئيسية:
                  </div>
                  {activeFixture.awayExploitChannels.map((ch, idx) => (
                    <div key={idx} className="text-xs flex items-start justify-between gap-2">
                      <span className="text-white/90">• {ch.reason}</span>
                      <span className="num text-[11px] font-bold text-[var(--blue)] shrink-0">
                        {ch.score}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[var(--line)]">
                  <div className="text-[11px] font-bold text-[var(--muted)]">
                    أبرز مرشحي التوهج ({activeFixture.awayShort}):
                  </div>
                  <div className="space-y-1.5">
                    {activeFixture.topAwayBreakouts.map((c) => (
                      <button
                        key={c.playerId}
                        onClick={() => openPlayerById(c.playerId)}
                        className="w-full text-start bg-[#0B1325] hover:bg-[#121E38] border border-[var(--line)] rounded-xl px-3 py-2 flex items-center justify-between gap-2 transition"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-white truncate">
                            {c.webName}{' '}
                            <span className="latin text-[var(--muted)] font-normal">
                              ({c.pos} · £{c.price}m)
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--muted)] truncate">
                            {c.archetypeLabel}
                          </div>
                        </div>
                        <div className="text-end shrink-0">
                          <div className="num text-xs font-black text-[var(--gold)]">
                            {c.breakoutScore} · متوقع {c.expectedXp.toFixed(1)}
                          </div>
                          <div className="num text-[10px] text-[var(--accent)]">
                            ×{c.surgeMultiplier.toFixed(2)} توهّج
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Section 3: Breakout Candidate Leaderboard */}
      <section className="surface-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-black flex items-center gap-2">
              <Zap className="text-[var(--gold)] shrink-0" size={18} />
              اللاعبون الأكثر ترجيحاً للتوهّج والانفجار النقطي —{' '}
              <span className="num">الجولة {report.targetGw}</span>
            </h2>
            <p className="text-xs text-[var(--muted)] mt-0.5">
              دمج القدرات البدنية (أقصى سرعة، السبرنتات) مع جودة التسديد (xGOT−xG) ونقاط ضعف الخصم
            </p>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'GKP', 'DEF', 'MID', 'FWD'] as const).map((pos) => (
              <button
                key={pos}
                onClick={() => setPosFilter(pos)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border whitespace-nowrap shrink-0 ${
                  posFilter === pos
                    ? 'bg-[var(--accent)] text-[#04170F] border-[var(--accent)]'
                    : 'border-[var(--line)] text-[var(--muted)] hover:text-white'
                }`}
              >
                {pos === 'ALL' ? 'الكل' : posLabelAr(pos)}
              </button>
            ))}

            <select
              value={archetypeFilter}
              onChange={(e) => setArchetypeFilter(e.target.value as 'all' | BreakoutArchetype)}
              className="input-dark px-2.5 py-1.5 text-xs"
              aria-label="النمط التكتيكي"
            >
              {ARCHETYPE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] px-2 py-1.5 border border-[var(--line)] rounded-lg whitespace-nowrap shrink-0">
              <span>سقف السعر £</span>
              <input
                type="number"
                step={0.5}
                min={4.0}
                max={16.5}
                value={maxPrice}
                onChange={(e) => setMaxPrice(Number(e.target.value) || 16)}
                className="w-14 bg-transparent text-white font-bold num outline-none text-center"
              />
            </label>

            <button
              onClick={() => setDifferentialOnly((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border whitespace-nowrap shrink-0 ${
                differentialOnly
                  ? 'bg-[var(--gold)] text-[#171102] border-[var(--gold)]'
                  : 'border-[var(--line)] text-[var(--muted)] hover:text-white'
              }`}
            >
              تفاضلي &lt;15%
            </button>
          </div>
        </div>

        {/* Mobile Cards */}
        <div className="space-y-3 md:hidden">
          {filteredCandidates.slice(0, 25).map((c, idx) => (
            <BreakoutMobileCard
              key={c.playerId}
              rank={idx + 1}
              c={c}
              onOpen={() => openPlayerById(c.playerId)}
              onSim={() => onSimulateTransferIn(c.playerId)}
            />
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th className="sticky start-0 bg-[#0D1424] z-10">اللاعب</th>
                <th>المباراة</th>
                <th>النمط التكتيكي</th>
                <th>مؤشر التوهّج</th>
                <th>التفوق ×</th>
                <th>النقاط المتوقعة</th>
                <th>احتمال 10+</th>
                <th>السرعة / سبرنت</th>
                <th>صندوق / xGOT−xG</th>
                <th>الأسباب وتفكيك الدرجة</th>
                <th>إجراء</th>
              </tr>
            </thead>
            <tbody>
              {filteredCandidates.slice(0, 35).map((c, idx) => (
                <tr key={c.playerId}>
                  <td className="num text-[var(--muted)]">{idx + 1}</td>
                  <td className="sticky start-0 bg-[#0D1424] z-10">
                    <button
                      onClick={() => openPlayerById(c.playerId)}
                      className="text-start hover:text-[var(--accent)] transition"
                    >
                      <div className="font-bold text-white">{c.webName}</div>
                      <div className="text-[11px] text-[var(--muted)] num">
                        <span className="latin">{c.club}</span> · {posLabelAr(c.pos)} ·{' '}
                        <span dir="ltr" className="bidi-isolate">£{c.price.toFixed(1)}m</span> · {c.selectedByPercent.toFixed(1)}%
                      </div>
                    </button>
                  </td>
                  <td>
                    <div dir="ltr" className="text-xs font-bold latin bidi-isolate">
                      {c.isHome ? 'vs' : '@'} {c.opponentShort}
                    </div>
                    <div className="text-[10px] text-[var(--muted)] num">صعوبة {c.fdr}</div>
                  </td>
                  <td className="text-xs text-white/90">{c.archetypeLabel}</td>
                  <td>
                    <span
                      className={`num font-black text-sm ${
                        c.breakoutScore >= 75
                          ? 'text-[var(--accent)]'
                          : c.breakoutScore >= 60
                          ? 'text-[var(--gold)]'
                          : 'text-white'
                      }`}
                    >
                      {c.breakoutScore}
                    </span>
                  </td>
                  <td className="num font-bold text-[var(--gold)]">×{c.surgeMultiplier.toFixed(2)}</td>
                  <td className="num font-black text-white">{c.expectedXp.toFixed(2)}</td>
                  <td className="num text-[var(--accent)]">{c.pHaul10Plus.toFixed(1)}%</td>
                  <td className="num text-xs">
                    <div>
                      {c.athleticMetrics.topSpeedKmh !== null
                        ? `${c.athleticMetrics.topSpeedKmh.toFixed(1)} km/h`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-[var(--muted)]">
                      {c.athleticMetrics.sprintsPer90 !== null
                        ? `${c.athleticMetrics.sprintsPer90.toFixed(1)} spr/90`
                        : '—'}
                    </div>
                  </td>
                  <td className="num text-xs">
                    <div>
                      {c.athleticMetrics.boxTouchesPer90 !== null
                        ? `${c.athleticMetrics.boxTouchesPer90.toFixed(1)} box`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-[var(--muted)]">
                      {c.athleticMetrics.finishingQualityXgotDiff !== null
                        ? `${c.athleticMetrics.finishingQualityXgotDiff >= 0 ? '+' : ''}${c.athleticMetrics.finishingQualityXgotDiff.toFixed(2)}`
                        : '—'}
                    </div>
                  </td>
                  <td className="max-w-[290px] whitespace-normal">
                    <div className="text-[11px] text-white/90 leading-snug">
                      {c.matchupReasons[0]}
                    </div>
                    <div className="text-[10px] text-[var(--muted)] num mt-1">
                      بدني {c.decomposition.athleticCapability} · تكتيك{' '}
                      {c.decomposition.tacticalMatchupFit} · ضعف الخصم{' '}
                      {c.decomposition.opponentVulnerability} · دقائق{' '}
                      {c.decomposition.minutesSecurity}%
                    </div>
                  </td>
                  <td>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => openPlayerById(c.playerId)}
                        className="btn-ghost px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap"
                      >
                        تحليل
                      </button>
                      <button
                        onClick={() => onSimulateTransferIn(c.playerId)}
                        className="btn-accent px-2.5 py-1.5 text-[11px] inline-flex items-center gap-1 whitespace-nowrap"
                        title="محاكاة التعاقد مع هذا اللاعب"
                      >
                        <ArrowUpRight size={12} />
                        شراء
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 4: 20-Club Tactical DNA & Defensive Vulnerabilities Matrix */}
      <section className="surface-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-black flex items-center gap-2">
              <ShieldAlert className="text-[var(--red)] shrink-0" size={18} />
              مصفوفة البصمة التكتيكية والثغرات الدفاعية لأندية الدوري (20 نادياً)
            </h2>
            <p className="text-xs text-[var(--muted)] mt-0.5">
              مؤشرات قوة الهجوم ونقاط الضعف الدفاعية المبنية على إحصاءات المباريات الفعلية
            </p>
          </div>
          <select
            value={teamSort}
            onChange={(e) => setTeamSort(e.target.value as TeamSortKey)}
            className="input-dark px-3 py-1.5 text-xs"
            aria-label="ترتيب الأندية"
          >
            <option value="defVulnerabilityOverall">ترتيب: الأعلى هشاشة دفاعية</option>
            <option value="defVulnerabilityTransition">ترتيب: الأضعف ضد المرتدات</option>
            <option value="defVulnerabilityBox">ترتيب: الأضعف داخل الصندوق</option>
            <option value="defVulnerabilityAerial">ترتيب: الأضعف هوائياً</option>
            <option value="attackSpeedTransition">ترتيب: الأقوى في التحولات</option>
            <option value="setPieceThreatIndex">ترتيب: الأقوى في الكرات الثابتة</option>
            <option value="openPlayXgPer90">ترتيب: أعلى xG لعب مفتوح/90</option>
            <option value="xgcPer90">ترتيب: أعلى xGC مستقبل/90</option>
          </select>
        </div>

        {/* Mobile Cards (Zero Horizontal Scroll) */}
        <div className="md:hidden space-y-2.5">
          {sortedTeams.map((t) => (
            <div key={t.teamId} className="surface-sub p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-sm text-white">{t.name}</div>
                  <div className="text-[11px] text-[var(--muted)]">{t.tacticalStyleLabel}</div>
                </div>
                <span className="num text-xs font-bold text-slate-300">
                  استحواذ {t.possessionAvg.toFixed(1)}%
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-black/25 py-1.5 px-1">
                  <div className="text-[10px] text-[var(--muted)]">هجوم مفتوح</div>
                  <div className="num text-xs font-bold text-white">{t.openPlayXgPer90.toFixed(2)}</div>
                </div>
                <div className="rounded-lg bg-black/25 py-1.5 px-1">
                  <div className="text-[10px] text-[var(--muted)]">أهداف مستقبلة</div>
                  <div className="num text-xs font-bold text-[var(--red)]">{t.xgcPer90.toFixed(2)}</div>
                </div>
                <div className="rounded-lg bg-black/25 py-1.5 px-1">
                  <div className="text-[10px] text-[var(--muted)]">ثغرة المرتدات</div>
                  <div className="num text-xs font-bold text-[var(--gold)]">
                    {t.defVulnerabilityTransition}
                  </div>
                </div>
              </div>
              <div className="text-[11px] space-y-0.5">
                <div className="text-[var(--accent)]">+ {t.strengths[0] || 'توازن عام'}</div>
                <div className="text-[var(--red)]">− {t.weaknesses[0] || 'صلابة دفاعية'}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block table-wrap">
          <table>
            <thead>
              <tr>
                <th>النادي</th>
                <th>النهج التكتيكي</th>
                <th>الاستحواذ%</th>
                <th>هجوم لعب مفتوح</th>
                <th>خطورة الكرات الثابتة</th>
                <th>الأهداف المستقبلة</th>
                <th>سرعة التحولات</th>
                <th>ثغرة المرتدات</th>
                <th>ثغرة الصندوق</th>
                <th>ثغرة الكرات الهوائية</th>
                <th>أبرز نقاط القوة والضعف</th>
              </tr>
            </thead>
            <tbody>
              {sortedTeams.map((t) => (
                <tr key={t.teamId}>
                  <td>
                    <div className="font-bold text-white">{t.name}</div>
                    <div className="text-[11px] text-[var(--muted)] latin num">
                      {t.shortName} · {t.matchesAnalyzed} مباراة
                    </div>
                  </td>
                  <td className="text-xs text-[var(--accent)] font-bold">{t.tacticalStyleLabel}</td>
                  <td className="num">{t.possessionAvg.toFixed(1)}%</td>
                  <td className="num text-white font-bold">{t.openPlayXgPer90.toFixed(2)}</td>
                  <td className="num text-[var(--blue)]">{t.setPlayXgPer90.toFixed(2)}</td>
                  <td className="num text-[var(--red)] font-bold">{t.xgcPer90.toFixed(2)}</td>
                  <td className="num">{t.attackSpeedTransition}</td>
                  <td className="num font-bold text-[var(--gold)]">
                    {t.defVulnerabilityTransition}
                  </td>
                  <td className="num font-bold text-[var(--red)]">{t.defVulnerabilityBox}</td>
                  <td className="num">{t.defVulnerabilityAerial}</td>
                  <td className="max-w-[270px] whitespace-normal text-[11px]">
                    <div className="text-[var(--accent)]">+ {t.strengths[0] || 'توازن عام'}</div>
                    <div className="text-[var(--red)]">− {t.weaknesses[0] || 'صلابة دفاعية'}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function BreakoutMobileCard({
  rank,
  c,
  onOpen,
  onSim,
}: {
  rank: number;
  c: PlayerBreakoutCandidate;
  onOpen: () => void;
  onSim: () => void;
}) {
  return (
    <div className="surface-sub p-3.5 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <button onClick={onOpen} className="text-start min-w-0">
          <div className="font-black text-sm text-white truncate">
            <span className="num text-[var(--muted)] me-1.5">#{rank}</span>
            {c.webName}
          </div>
          <div className="text-[11px] text-[var(--muted)] num">
            <span className="latin">{c.club}</span> · {posLabelAr(c.pos)} ·{' '}
            <span dir="ltr" className="bidi-isolate">£{c.price.toFixed(1)}m</span> ·{' '}
            <span dir="ltr" className="latin bidi-isolate">{c.isHome ? 'vs' : '@'} {c.opponentShort}</span> (صعوبة {c.fdr})
          </div>
        </button>

        <div className="text-end shrink-0">
          <div className="num text-base font-black text-[var(--accent)]">{c.breakoutScore}</div>
          <div className="num text-[10px] text-[var(--gold)]">×{c.surgeMultiplier.toFixed(2)}</div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-2 text-center bg-[#0B1325] rounded-xl p-2 text-[11px]">
        <div>
          <div className="text-[var(--muted)] text-[10px]">المتوقعة</div>
          <div className="num font-black text-white">{c.expectedXp.toFixed(1)}</div>
        </div>
        <div>
          <div className="text-[var(--muted)] text-[10px]">احتمال 10+</div>
          <div className="num font-bold text-[var(--accent)]">{c.pHaul10Plus.toFixed(0)}%</div>
        </div>
        <div>
          <div className="text-[var(--muted)] text-[10px]">السرعة</div>
          <div className="num font-bold">
            {c.athleticMetrics.topSpeedKmh ? `${c.athleticMetrics.topSpeedKmh.toFixed(1)}` : '—'}
          </div>
        </div>
        <div>
          <div className="text-[var(--muted)] text-[10px]">صندوق/90</div>
          <div className="num font-bold">
            {c.athleticMetrics.boxTouchesPer90 !== null
              ? c.athleticMetrics.boxTouchesPer90.toFixed(1)
              : '—'}
          </div>
        </div>
      </div>

      <div className="text-xs text-white/90 leading-snug">{c.matchupReasons[0]}</div>

      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-[var(--muted)] flex items-center gap-1">
          <Gauge size={12} /> {c.archetypeLabel}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button onClick={onOpen} className="btn-ghost px-3 py-1.5 text-xs font-bold">
            التفاصيل
          </button>
          <button
            onClick={onSim}
            className="btn-accent px-3 py-1.5 text-xs inline-flex items-center gap-1"
          >
            <Sparkles size={12} />
            شراء
          </button>
        </div>
      </div>
    </div>
  );
}
