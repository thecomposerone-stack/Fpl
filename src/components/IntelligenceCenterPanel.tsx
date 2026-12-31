import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Flame,
  Newspaper,
  RefreshCw,
  ShieldCheck,
  Target,
  Users,
  Wand2,
} from 'lucide-react';
import { apiFetch } from '../utils/apiClient';

export type EngineSection = 'optimizer' | 'matches' | 'live' | 'rivals' | 'breakout' | 'news';

export interface IntelligenceCenterPanelProps {
  initialSection?: EngineSection;
  onGoToTeam?: () => void;
  onGoToScout?: () => void;
}

interface EnvelopeMeta {
  source: string;
  data_status: 'LIVE_ESTIMATED' | 'OFFICIAL_CONFIRMED' | 'STALE' | 'UNAVAILABLE';
  generated_at: string;
  data_cutoff: string | null;
  stale: boolean;
  model_version?: string;
}

interface OptimizerPlanData {
  ok: boolean;
  model_version: string;
  horizonGws: number;
  mode: string;
  budget: number;
  formation: string;
  captainId: number;
  viceCaptainId: number;
  totalCost: number;
  bankRemaining: number;
  expectedPointsByGw: Array<{ gwOffset: number; expectedPoints: number }>;
  totalExpectedPoints: number;
  explanations: string[];
  validation?: { valid: boolean; errors?: string[] };
  runtimeMs?: number;
}

interface MatchProbabilityRow {
  fixture_id: number;
  gameweek: number;
  kickoff_time: string;
  home_team: string;
  away_team: string;
  expected_home_goals: number;
  expected_away_goals: number;
  expected_total_goals: number;
  p_home: number;
  p_draw: number;
  p_away: number;
  home_cs_prob: number;
  away_cs_prob: number;
  model_version: string;
}

interface MatchProbabilitiesData {
  gameweek: number;
  matches: MatchProbabilityRow[];
}

interface BreakoutCandidate {
  playerId: number;
  webName: string;
  fullName?: string;
  club: string;
  pos: string;
  price: number;
  selectedByPercent: number;
  opponentShort: string;
  isHome: boolean;
  fdr: number;
  breakoutScore: number;
  expectedXp: number;
  pHaul10Plus: number;
  pReturn5Plus: number;
  archetypeLabel: string;
  matchupReasons?: string[];
}

interface BreakoutPayload {
  generatedAt: string;
  targetGw: number;
  matchesAnalyzedTotal: number;
  optaTrackingCoveragePct: number;
  topBreakouts: BreakoutCandidate[];
}

interface LiveFixturesData {
  gameweek: number;
  liveCount: number;
  fixtures: Array<{
    id: string;
    home: string;
    away: string;
    homeScore: string;
    awayScore: string;
    status: string;
    normalizedStatus: 'scheduled' | 'live' | 'finished';
  }>;
  ledgerMetrics: {
    activeEvents: number;
    duplicatesIgnored: number;
    correctionsApplied: number;
  };
}

interface NewsIntelItem {
  news_id: string;
  player_id: number;
  player_name: string;
  club: string;
  pos: string;
  source_name: string;
  published_at: string;
  information_type: string;
  confidence: number;
  verification_status: 'OFFICIAL' | 'VERIFIED_MEDIA' | 'EXPERT_OPINION' | 'UNVERIFIED';
  summary: string;
  availability_pct: number | null;
  has_conflict: boolean;
}

interface RivalStandingRow {
  entryId: number;
  managerName: string;
  teamName: string;
  rank: number;
  totalPoints: number;
  eventPoints: number;
  remainingToPlay: number;
}

interface RivalEoRow {
  player_id: number;
  webName: string;
  club: string;
  pos: string;
  leagueOwnershipPct: number;
  effectiveOwnershipPct: number;
}

interface LeagueRivalsPayload {
  leagueId: number;
  dataStatus: EnvelopeMeta['data_status'];
  managersCount: number;
  effectiveOwnership: RivalEoRow[];
  standings: RivalStandingRow[];
  unavailableNote: string | null;
}

const STATUS_BADGE: Record<EnvelopeMeta['data_status'], { label: string; cls: string }> = {
  OFFICIAL_CONFIRMED: {
    label: 'رسمي ومؤكد',
    cls: 'bg-[#10B981]/15 text-[#34D399] border-[#10B981]/40',
  },
  LIVE_ESTIMATED: {
    label: 'حي (تقديري)',
    cls: 'bg-[#F59E0B]/15 text-[#FCD34D] border-[#F59E0B]/40',
  },
  STALE: {
    label: 'لقطة سابقة',
    cls: 'bg-slate-500/20 text-slate-200 border-slate-400/35',
  },
  UNAVAILABLE: {
    label: 'غير متاح حالياً',
    cls: 'bg-[#EF4444]/15 text-[#FCA5A5] border-[#EF4444]/40',
  },
};

const SOURCE_TIER_LABELS: Record<NewsIntelItem['verification_status'], string> = {
  OFFICIAL: 'مصدر رسمي',
  VERIFIED_MEDIA: 'إعلام موثق',
  EXPERT_OPINION: 'رأي خبير',
  UNVERIFIED: 'غير موثق',
};

const ENGINE_TABS: Array<{
  id: EngineSection;
  num: number;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'optimizer', num: 1, label: 'محسّن التشكيلة', icon: <Wand2 size={13} /> },
  { id: 'matches', num: 2, label: 'احتمالات المباريات', icon: <Target size={13} /> },
  { id: 'live', num: 3, label: 'المركز الحي', icon: <Activity size={13} /> },
  { id: 'rivals', num: 4, label: 'المنافسون', icon: <Users size={13} /> },
  { id: 'breakout', num: 5, label: 'كاشف التوهّج', icon: <Flame size={13} /> },
  { id: 'news', num: 6, label: 'أخبار الجاهزية', icon: <Newspaper size={13} /> },
];

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function pct(val: number): string {
  return `${Math.round(val * 100)}%`;
}

export function IntelligenceCenterPanel({
  initialSection = 'optimizer',
  onGoToTeam,
  onGoToScout,
}: IntelligenceCenterPanelProps) {
  const [section, setSection] = useState<EngineSection>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  // 1. Optimizer state
  const [optLoading, setOptLoading] = useState(false);
  const [optError, setOptError] = useState<string | null>(null);
  const [optData, setOptData] = useState<OptimizerPlanData | null>(null);
  const [optMeta, setOptMeta] = useState<EnvelopeMeta | null>(null);

  // 2. Matches state
  const [matchLoading, setMatchLoading] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [matchData, setMatchData] = useState<MatchProbabilitiesData | null>(null);
  const [matchMeta, setMatchMeta] = useState<EnvelopeMeta | null>(null);

  // 3. Live Center state
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveData, setLiveData] = useState<LiveFixturesData | null>(null);
  const [liveMeta, setLiveMeta] = useState<EnvelopeMeta | null>(null);

  // 4. Rival Intelligence state
  const [leagueInput, setLeagueInput] = useState('314');
  const [rivalLoading, setRivalLoading] = useState(false);
  const [rivalError, setRivalError] = useState<string | null>(null);
  const [rivalData, setRivalData] = useState<LeagueRivalsPayload | null>(null);

  // 5. Breakout state
  const [breakLoading, setBreakLoading] = useState(false);
  const [breakError, setBreakError] = useState<string | null>(null);
  const [breakData, setBreakData] = useState<BreakoutPayload | null>(null);
  const [breakMeta, setBreakMeta] = useState<EnvelopeMeta | null>(null);

  // 6. Expert Intelligence / News state
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [newsItems, setNewsItems] = useState<NewsIntelItem[]>([]);
  const [newsMeta, setNewsMeta] = useState<EnvelopeMeta | null>(null);

  const loadOptimizer = useCallback(async () => {
    setOptLoading(true);
    setOptError(null);
    try {
      const res = await apiFetch('/api/optimizer/plan?budget=100&horizon=3');
      const json = (await res.json()) as {
        ok?: boolean;
        data?: OptimizerPlanData;
        meta?: EnvelopeMeta;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        setOptError(json.error?.message || 'تعذر تشغيل محسّن التشكيلة حالياً.');
        return;
      }
      setOptData(json.data);
      setOptMeta(json.meta || null);
    } catch {
      setOptError('تعذر الاتصال بالخادم لتشغيل محسّن التشكيلة.');
    } finally {
      setOptLoading(false);
    }
  }, []);

  const loadMatches = useCallback(async () => {
    setMatchLoading(true);
    setMatchError(null);
    try {
      const res = await apiFetch('/api/matches/probabilities');
      const json = (await res.json()) as {
        ok?: boolean;
        data?: MatchProbabilitiesData;
        meta?: EnvelopeMeta;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        setMatchError(json.error?.message || 'تعذر تحميل احتمالات المباريات حالياً.');
        return;
      }
      setMatchData(json.data);
      setMatchMeta(json.meta || null);
    } catch {
      setMatchError('تعذر الاتصال بالخادم لجلب احتمالات المباريات.');
    } finally {
      setMatchLoading(false);
    }
  }, []);

  const loadLive = useCallback(async () => {
    setLiveLoading(true);
    setLiveError(null);
    try {
      const res = await apiFetch('/api/live/fixtures');
      const json = (await res.json()) as {
        ok?: boolean;
        data?: LiveFixturesData;
        meta?: EnvelopeMeta;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        setLiveError(json.error?.message || 'تعذر تحميل مركز المباريات الحية حالياً.');
        return;
      }
      setLiveData(json.data);
      setLiveMeta(json.meta || null);
    } catch {
      setLiveError('تعذر الاتصال بالخادم لتحديث الحالة الحية.');
    } finally {
      setLiveLoading(false);
    }
  }, []);

  const loadRivals = useCallback(async () => {
    const id = Number(leagueInput.trim());
    if (!Number.isInteger(id) || id <= 0) {
      setRivalError('أدخل رقم دوري صحيح (أرقام موجبة فقط).');
      return;
    }
    setRivalLoading(true);
    setRivalError(null);
    try {
      const res = await apiFetch(`/api/leagues/${id}/rivals`);
      const json = (await res.json()) as {
        ok?: boolean;
        data?: LeagueRivalsPayload;
        error?: { message?: string };
      };
      if (json.data) {
        setRivalData(json.data);
      }
      if (!res.ok || !json.ok) {
        setRivalError(
          json.data?.unavailableNote ||
            json.error?.message ||
            'بيانات الدوري غير متاحة من هذا الخادم حالياً.'
        );
      }
    } catch {
      setRivalError('تعذر الاتصال بالخادم لتحليل الدوري.');
    } finally {
      setRivalLoading(false);
    }
  }, [leagueInput]);

  const loadBreakout = useCallback(async () => {
    setBreakLoading(true);
    setBreakError(null);
    try {
      const res = await apiFetch('/api/breakout');
      const json = (await res.json()) as {
        ok?: boolean;
        data?: BreakoutPayload;
        meta?: EnvelopeMeta;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        setBreakError(json.error?.message || 'تعذر تحميل كاشف التوهّج حالياً.');
        return;
      }
      setBreakData(json.data);
      setBreakMeta(json.meta || null);
    } catch {
      setBreakError('تعذر الاتصال بالخادم لجلب مرشحي التوهّج.');
    } finally {
      setBreakLoading(false);
    }
  }, []);

  const loadNews = useCallback(async () => {
    setNewsLoading(true);
    setNewsError(null);
    try {
      const res = await apiFetch('/api/intelligence/news');
      const json = (await res.json()) as {
        ok?: boolean;
        data?: { items?: NewsIntelItem[] };
        meta?: EnvelopeMeta;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        setNewsError(json.error?.message || 'تعذر تحميل أخبار الجاهزية حالياً.');
        return;
      }
      setNewsItems(json.data.items || []);
      setNewsMeta(json.meta || null);
    } catch {
      setNewsError('تعذر الاتصال بالخادم لجلب أخبار اللاعبين.');
    } finally {
      setNewsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (section === 'optimizer' && !optData && !optLoading) void loadOptimizer();
    if (section === 'matches' && !matchData && !matchLoading) void loadMatches();
    if (section === 'live' && !liveData && !liveLoading) void loadLive();
    if (section === 'breakout' && !breakData && !breakLoading) void loadBreakout();
    if (section === 'news' && newsItems.length === 0 && !newsLoading) void loadNews();
  }, [
    section,
    optData,
    optLoading,
    loadOptimizer,
    matchData,
    matchLoading,
    loadMatches,
    liveData,
    liveLoading,
    loadLive,
    breakData,
    breakLoading,
    loadBreakout,
    newsItems.length,
    newsLoading,
    loadNews,
  ]);

  const renderMetaBar = (meta: EnvelopeMeta | null) => {
    if (!meta) return null;
    const badge = STATUS_BADGE[meta.data_status] || STATUS_BADGE.UNAVAILABLE;
    return (
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className={`px-2 py-0.5 rounded-md border font-bold whitespace-nowrap ${badge.cls}`}>
          {badge.label}
        </span>
        <span className="text-[var(--muted)]">
          المصدر: <strong className="text-slate-200 latin">{meta.source}</strong>
        </span>
        {meta.model_version && (
          <span className="text-[var(--muted)]">
            النموذج: <span dir="ltr" className="bidi-isolate latin text-slate-300">{meta.model_version}</span>
          </span>
        )}
        <span className="text-[var(--muted)]">
          الوقت: <span dir="ltr" className="bidi-isolate num">{formatTime(meta.generated_at)}</span>
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-3" dir="rtl">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
        {ENGINE_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSection(item.id)}
            className={`btn-ghost min-h-[40px] px-2 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
              section === item.id ? 'active' : ''
            }`}
          >
            <span className="w-4 h-4 rounded-full bg-white/10 grid place-items-center text-[10px] font-black num shrink-0">
              {item.num}
            </span>
            {item.icon}
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </div>

      {/* 1. MULTI-GW SQUAD OPTIMIZER */}
      {section === 'optimizer' && (
        <section className="surface-card p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-white">1. محسّن التشكيلة (3 جولات)</h3>
              <p className="text-[11px] text-[var(--muted)]">
                يبني تشكيلة قانونية كاملة ضمن الميزانية ويحسب العائد المتوقع للـ 3 جولات القادمة.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void loadOptimizer()}
                disabled={optLoading}
                className="btn-ghost px-3 min-h-[34px] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
              >
                <RefreshCw size={12} className={optLoading ? 'animate-spin' : ''} />
                <span>تحديث</span>
              </button>
              {onGoToTeam && (
                <button
                  type="button"
                  onClick={onGoToTeam}
                  className="btn-accent px-3 min-h-[34px] text-[11px] font-black inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>تشكيلتي</span>
                  <ArrowLeft size={12} />
                </button>
              )}
            </div>
          </div>

          {renderMetaBar(optMeta)}

          {optError && (
            <div className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 p-3 text-xs text-[#FCA5A5] font-bold">
              {optError}
            </div>
          )}

          {optLoading && !optData ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">جارٍ حساب التشكيلة المثالية...</div>
          ) : optData ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="surface-sub p-2.5">
                  <div className="text-[10.5px] text-[var(--muted)]">الخطة</div>
                  <div dir="ltr" className="num bidi-isolate text-base font-black text-white">
                    {optData.formation}
                  </div>
                </div>
                <div className="surface-sub p-2.5">
                  <div className="text-[10.5px] text-[var(--muted)]">التكلفة / البنك</div>
                  <div dir="ltr" className="num bidi-isolate text-sm font-black text-[#10B981]">
                    £{optData.totalCost.toFixed(1)}m / £{optData.bankRemaining.toFixed(1)}m
                  </div>
                </div>
                <div className="surface-sub p-2.5">
                  <div className="text-[10.5px] text-[var(--muted)]">إجمالي 3 جولات</div>
                  <div dir="ltr" className="num bidi-isolate text-base font-black text-[#F59E0B]">
                    {optData.totalExpectedPoints.toFixed(1)} xP
                  </div>
                </div>
              </div>

              {optData.expectedPointsByGw?.length > 0 && (
                <div className="grid grid-cols-3 gap-2 text-center">
                  {optData.expectedPointsByGw.map((g) => (
                    <div key={g.gwOffset} className="rounded-xl bg-[#0B0F14]/70 border border-white/[0.07] p-2 text-xs">
                      <div className="text-[10px] text-[var(--muted)]">جولة +{g.gwOffset}</div>
                      <div dir="ltr" className="num bidi-isolate font-black text-white">
                        {g.expectedPoints.toFixed(1)} xP
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {optData.explanations?.length > 0 && (
                <ul className="space-y-1.5 text-xs text-slate-200 bg-[#0B0F14]/70 border border-white/[0.07] rounded-xl p-3">
                  {optData.explanations.map((line, idx) => (
                    <li key={idx} className="leading-relaxed">• {line}</li>
                  ))}
                </ul>
              )}

              <div className="text-[10.5px] text-[var(--muted)] flex flex-wrap items-center justify-between gap-2">
                <span>
                  صلاحية القيود:{' '}
                  <strong className={optData.validation?.valid ? 'text-[#34D399]' : 'text-[#FCA5A5]'}>
                    {optData.validation?.valid ? 'مطابقة لقوانين FPL' : 'تحتاج مراجعة'}
                  </strong>
                </span>
                {typeof optData.runtimeMs === 'number' && (
                  <span>
                    زمن الحساب:{' '}
                    <span dir="ltr" className="num bidi-isolate text-slate-300">
                      {optData.runtimeMs}ms
                    </span>
                  </span>
                )}
              </div>
            </div>
          ) : null}
        </section>
      )}

      {/* 2. MATCH PROBABILITIES */}
      {section === 'matches' && (
        <section className="surface-card p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-white">2. احتمالات المباريات والكلين شيت</h3>
              <p className="text-[11px] text-[var(--muted)]">
                احتمالات الفوز والتعادل والخسارة والأهداف المتوقعة لكل مباراة في الجولة.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadMatches()}
              disabled={matchLoading}
              className="btn-ghost px-3 min-h-[34px] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
            >
              <RefreshCw size={12} className={matchLoading ? 'animate-spin' : ''} />
              <span>تحديث</span>
            </button>
          </div>

          {renderMetaBar(matchMeta)}

          {matchError && (
            <div className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 p-3 text-xs text-[#FCA5A5] font-bold">
              {matchError}
            </div>
          )}

          {matchLoading && !matchData ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">جارٍ حساب احتمالات الجولة...</div>
          ) : matchData && matchData.matches.length > 0 ? (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pl-1">
              {matchData.matches.map((m) => (
                <article key={m.fixture_id} className="surface-sub p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-black text-white">
                      <span dir="ltr" className="latin bidi-isolate">{m.home_team}</span>
                      <span dir="ltr" className="num bidi-isolate text-[#10B981]">
                        {m.expected_home_goals.toFixed(2)} - {m.expected_away_goals.toFixed(2)}
                      </span>
                      <span dir="ltr" className="latin bidi-isolate">{m.away_team}</span>
                    </div>
                    <span className="text-[10px] text-[var(--muted)] whitespace-nowrap">
                      xG إجمالي <span dir="ltr" className="num bidi-isolate text-slate-200">{m.expected_total_goals.toFixed(2)}</span>
                    </span>
                  </div>

                  <div className="h-2 rounded-full overflow-hidden flex bg-white/[0.08]" dir="ltr">
                    <div style={{ width: `${m.p_home * 100}%` }} className="bg-[#10B981]" />
                    <div style={{ width: `${m.p_draw * 100}%` }} className="bg-slate-400" />
                    <div style={{ width: `${m.p_away * 100}%` }} className="bg-[#60A5FA]" />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[var(--muted)]">
                    <div className="flex items-center gap-2.5">
                      <span>فوز <strong dir="ltr" className="num bidi-isolate text-[#34D399]">{pct(m.p_home)}</strong></span>
                      <span>تعادل <strong dir="ltr" className="num bidi-isolate text-slate-200">{pct(m.p_draw)}</strong></span>
                      <span>ضيف <strong dir="ltr" className="num bidi-isolate text-[#60A5FA]">{pct(m.p_away)}</strong></span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span>CS {m.home_team}: <strong dir="ltr" className="num bidi-isolate text-white">{pct(m.home_cs_prob)}</strong></span>
                      <span>CS {m.away_team}: <strong dir="ltr" className="num bidi-isolate text-white">{pct(m.away_cs_prob)}</strong></span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : !matchError ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">لا توجد مباريات متاحة للجولة الحالية.</div>
          ) : null}
        </section>
      )}

      {/* 3. LIVE CENTER */}
      {section === 'live' && (
        <section className="surface-card p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-white">3. مركز المباريات والنقاط الحية</h3>
              <p className="text-[11px] text-[var(--muted)]">
                يميز بين النقاط الرسمية المؤكدة والتقديرية الحية بدون تكرار الأحداث.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadLive()}
              disabled={liveLoading}
              className="btn-ghost px-3 min-h-[34px] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
            >
              <RefreshCw size={12} className={liveLoading ? 'animate-spin' : ''} />
              <span>تحديث</span>
            </button>
          </div>

          {renderMetaBar(liveMeta)}

          {liveError && (
            <div className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 p-3 text-xs text-[#FCA5A5] font-bold">
              {liveError}
            </div>
          )}

          {liveLoading && !liveData ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">جارٍ جلب حالة المباريات...</div>
          ) : liveData && liveData.fixtures.length > 0 ? (
            <div className="divide-y divide-white/[0.06] rounded-xl bg-[#0B0F14]/70 border border-white/[0.07]">
              {liveData.fixtures.slice(0, 12).map((fx) => (
                <div
                  key={fx.id}
                  className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-white truncate">{fx.home}</span>
                    <span dir="ltr" className="num bidi-isolate font-black text-[#10B981] whitespace-nowrap">
                      {fx.homeScore || '-'} : {fx.awayScore || '-'}
                    </span>
                    <span className="font-bold text-white truncate">{fx.away}</span>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold whitespace-nowrap px-2 py-0.5 rounded-md ${
                      fx.normalizedStatus === 'live'
                        ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                        : fx.normalizedStatus === 'finished'
                        ? 'bg-[#10B981]/15 text-[#34D399]'
                        : 'bg-white/[0.06] text-[var(--muted)]'
                    }`}
                  >
                    {fx.status}
                  </span>
                </div>
              ))}
            </div>
          ) : !liveError ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">
              لا توجد مباريات جارية الآن. ستظهر التقديرات الحية تلقائياً أثناء الجولة.
            </div>
          ) : null}
        </section>
      )}

      {/* 4. RIVAL INTELLIGENCE */}
      {section === 'rivals' && (
        <section className="surface-card p-3.5 space-y-3">
          <div>
            <h3 className="text-sm font-black text-white">4. تحليل المنافسين والدوري</h3>
            <p className="text-[11px] text-[var(--muted)]">
              يحسب الملكية الفعلية داخل الدوري (EO) واللاعبين المتبقين — لا يتم اختلاق أي بيانات إذا قيّد خادم FPL الوصول.
            </p>
          </div>

          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void loadRivals();
            }}
          >
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={leagueInput}
              onChange={(e) => setLeagueInput(e.target.value)}
              placeholder="رقم الدوري (مثال: 314)"
              className="input-dark flex-1 px-3 min-h-[40px] text-xs latin"
            />
            <button
              type="submit"
              disabled={rivalLoading}
              className="btn-accent px-4 min-h-[40px] text-xs font-black whitespace-nowrap"
            >
              {rivalLoading ? 'جارٍ التحليل...' : 'تحليل الدوري'}
            </button>
          </form>

          {rivalError && (
            <div className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/35 p-3 space-y-1 text-xs">
              <div className="font-black text-[#FCD34D]">حالة البيانات: غير متاح من السحابة</div>
              <p className="text-[11.5px] text-slate-200 leading-relaxed">{rivalError}</p>
            </div>
          )}

          {rivalData && rivalData.standings.length > 0 && (
            <div className="space-y-3">
              <div className="rounded-xl bg-[#0B0F14]/70 border border-white/[0.07] divide-y divide-white/[0.06]">
                {rivalData.standings.map((m) => (
                  <div key={m.entryId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">
                        #{m.rank} {m.teamName}
                      </div>
                      <div className="text-[10.5px] text-[var(--muted)] truncate">{m.managerName}</div>
                    </div>
                    <div className="text-end shrink-0">
                      <div dir="ltr" className="num bidi-isolate font-black text-[#10B981]">
                        {m.totalPoints} pts
                      </div>
                      <div className="text-[10.5px] text-[var(--muted)]">
                        متبقٍ: <span className="num font-bold text-white">{m.remainingToPlay}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {rivalData.effectiveOwnership.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-black text-white">أعلى ملكية فعلية داخل الدوري (EO)</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {rivalData.effectiveOwnership.slice(0, 6).map((eo) => (
                      <div key={eo.player_id} className="surface-sub p-2 text-[11px] flex items-center justify-between gap-1">
                        <span dir="ltr" className="latin bidi-isolate font-bold text-white truncate">
                          {eo.webName}
                        </span>
                        <span dir="ltr" className="num bidi-isolate font-black text-[#F59E0B] whitespace-nowrap">
                          {eo.effectiveOwnershipPct}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 5. BREAKOUT DETECTION */}
      {section === 'breakout' && (
        <section className="surface-card p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-white">5. كاشف التوهّج والانفجار</h3>
              <p className="text-[11px] text-[var(--muted)]">
                يرصد اللاعبين المرشحين لرد فعل هجومي قوي بناءً على بيانات الحركة والتسديد وملاءمة الخصم.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void loadBreakout()}
                disabled={breakLoading}
                className="btn-ghost px-3 min-h-[34px] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
              >
                <RefreshCw size={12} className={breakLoading ? 'animate-spin' : ''} />
                <span>تحديث</span>
              </button>
              {onGoToScout && (
                <button
                  type="button"
                  onClick={onGoToScout}
                  className="btn-accent px-3 min-h-[34px] text-[11px] font-black inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>الاستكشاف</span>
                  <ArrowLeft size={12} />
                </button>
              )}
            </div>
          </div>

          {renderMetaBar(breakMeta)}

          {breakData && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]">
              <span>
                الجولة: <strong dir="ltr" className="num bidi-isolate text-white">GW{breakData.targetGw}</strong>
              </span>
              <span>
                المباريات المحللة: <strong className="num text-white">{breakData.matchesAnalyzedTotal}</strong>
              </span>
              <span>
                تغطية بيانات Opta: <strong dir="ltr" className="num bidi-isolate text-[#34D399]">{breakData.optaTrackingCoveragePct}%</strong>
              </span>
            </div>
          )}

          {breakError && (
            <div className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 p-3 text-xs text-[#FCA5A5] font-bold">
              {breakError}
            </div>
          )}

          {breakLoading && !breakData ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">جارٍ تحليل مرشحي التوهّج...</div>
          ) : breakData && breakData.topBreakouts.length > 0 ? (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pl-1">
              {breakData.topBreakouts.slice(0, 10).map((b, idx) => (
                <article key={b.playerId} className="surface-sub p-3 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-black text-[#F59E0B] num">#{idx + 1}</span>
                      <span dir="ltr" className="latin bidi-isolate font-black text-white truncate">
                        {b.webName}
                      </span>
                      <span dir="ltr" className="text-[10.5px] text-[var(--muted)] latin whitespace-nowrap">
                        {b.club} · {b.pos} · £{b.price.toFixed(1)}m
                      </span>
                    </div>
                    <span dir="ltr" className="num bidi-isolate font-black text-[#10B981] whitespace-nowrap">
                      {b.breakoutScore.toFixed(1)} / 100
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[10.5px]">
                    <span className="px-2 py-0.5 rounded-md bg-[#F59E0B]/15 text-[#FCD34D] font-bold">
                      {b.archetypeLabel}
                    </span>
                    <span dir="ltr" className={`fdr-${b.fdr} px-1.5 py-0.5 rounded font-bold latin`}>
                      {b.opponentShort} ({b.isHome ? 'H' : 'A'})
                    </span>
                    <span className="text-[var(--muted)]">
                      xP: <strong dir="ltr" className="num bidi-isolate text-white">{b.expectedXp.toFixed(1)}</strong>
                    </span>
                    <span className="text-[var(--muted)]">
                      احتمال انفجار <span dir="ltr" className="num bidi-isolate text-[#34D399] font-bold">10+: {b.pHaul10Plus.toFixed(0)}%</span>
                    </span>
                  </div>

                  {b.matchupReasons?.[0] && (
                    <p className="text-[11px] text-slate-300 leading-relaxed">{b.matchupReasons[0]}</p>
                  )}
                </article>
              ))}
            </div>
          ) : !breakError ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">لا يوجد مرشحو توهّج متاحون حالياً.</div>
          ) : null}
        </section>
      )}

      {/* 6. EXPERT INTELLIGENCE & NEWS */}
      {section === 'news' && (
        <section className="surface-card p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-white">6. أخبار الجاهزية والإصابات الموثقة</h3>
              <p className="text-[11px] text-[var(--muted)]">
                مرتبطة بالمصدر والوقت ونسبة الثقة — لا تُعرض توقعات الخبراء كتشكيلات مؤكدة.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadNews()}
              disabled={newsLoading}
              className="btn-ghost px-3 min-h-[34px] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
            >
              <RefreshCw size={12} className={newsLoading ? 'animate-spin' : ''} />
              <span>تحديث</span>
            </button>
          </div>

          {renderMetaBar(newsMeta)}

          {newsError && (
            <div className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 p-3 text-xs text-[#FCA5A5] font-bold">
              {newsError}
            </div>
          )}

          {newsLoading && newsItems.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">جارٍ جلب أخبار الجاهزية...</div>
          ) : newsItems.length > 0 ? (
            <div className="space-y-2 max-h-96 overflow-y-auto pl-1">
              {newsItems.slice(0, 25).map((item) => (
                <article key={item.news_id} className="surface-sub p-3 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <AlertTriangle size={13} className="text-[#F59E0B] shrink-0" />
                      <span dir="ltr" className="latin bidi-isolate font-black text-white truncate">
                        {item.player_name}
                      </span>
                      <span className="text-[10.5px] text-[var(--muted)] whitespace-nowrap">
                        ({item.club} · {item.pos})
                      </span>
                    </div>
                    <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-[#10B981]/15 text-[#34D399] inline-flex items-center gap-1 whitespace-nowrap">
                      <ShieldCheck size={11} />
                      <span>{SOURCE_TIER_LABELS[item.verification_status]}</span>
                    </span>
                  </div>
                  <p className="text-[11.5px] text-slate-200 leading-relaxed">{item.summary}</p>
                  <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-[var(--muted)]">
                    <span>
                      الجاهزية:{' '}
                      <span dir="ltr" className="num bidi-isolate font-bold text-white">
                        {item.availability_pct !== null ? `${item.availability_pct}%` : 'غير محددة'}
                      </span>
                    </span>
                    <span>
                      الثقة:{' '}
                      <span dir="ltr" className="num bidi-isolate font-bold text-white">
                        {Math.round(item.confidence * 100)}%
                      </span>
                    </span>
                    <span>
                      المصدر: <strong className="latin">{item.source_name}</strong>
                    </span>
                  </div>
                </article>
              ))}
            </div>
          ) : !newsError ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">
              لا توجد تنبيهات إصابات أو غيابات مسجلة حالياً.
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
