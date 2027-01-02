import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch } from '../utils/apiClient';

export type EngineSection = 'optimizer' | 'matches' | 'live' | 'rivals' | 'breakout' | 'news';

export interface IntelligenceCenterPanelProps {
  section: 'live' | 'news' | 'rivals';
}

interface EnvelopeMeta {
  source: string;
  data_status: 'LIVE_ESTIMATED' | 'OFFICIAL_CONFIRMED' | 'STALE' | 'UNAVAILABLE';
  generated_at: string;
  data_cutoff: string | null;
  stale: boolean;
  model_version?: string;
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
    cls: 'bg-accent/15 text-accent border-accent/40',
  },
  LIVE_ESTIMATED: {
    label: 'حي (تقديري)',
    cls: 'bg-warn/15 text-warn border-warn/40',
  },
  STALE: {
    label: 'لقطة سابقة',
    cls: 'bg-slate-500/20 text-ink border-slate-400/35',
  },
  UNAVAILABLE: {
    label: 'غير متاح حالياً',
    cls: 'bg-danger/15 text-danger border-danger/40',
  },
};

const SOURCE_TIER_LABELS: Record<NewsIntelItem['verification_status'], string> = {
  OFFICIAL: 'مصدر رسمي',
  VERIFIED_MEDIA: 'إعلام موثق',
  EXPERT_OPINION: 'رأي خبير',
  UNVERIFIED: 'غير موثق',
};

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ar-SD-u-nu-latn', { dateStyle: 'short', timeStyle: 'short' });
}

export function IntelligenceCenterPanel({ section }: IntelligenceCenterPanelProps) {
  // 3. Live Center state
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveData, setLiveData] = useState<LiveFixturesData | null>(null);
  const [liveMeta, setLiveMeta] = useState<EnvelopeMeta | null>(null);

  // 4. Rival Intelligence state
  const [leagueInput, setLeagueInput] = useState('');
  const [rivalLoading, setRivalLoading] = useState(false);
  const [rivalError, setRivalError] = useState<string | null>(null);
  const [rivalData, setRivalData] = useState<LeagueRivalsPayload | null>(null);

  // 6. Expert Intelligence / News state
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [newsItems, setNewsItems] = useState<NewsIntelItem[]>([]);
  const [newsMeta, setNewsMeta] = useState<EnvelopeMeta | null>(null);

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
    if (section === 'live') void loadLive();
    if (section === 'news') void loadNews();
  }, [section, loadLive, loadNews]);

  const renderMetaBar = (meta: EnvelopeMeta | null) => {
    if (!meta) return null;
    const badge = STATUS_BADGE[meta.data_status] || STATUS_BADGE.UNAVAILABLE;
    return (
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className={`px-2 py-0.5 rounded-md border font-bold whitespace-nowrap ${badge.cls}`}>
          {badge.label}
        </span>
        <span className="text-muted">
          المصدر: <strong className="text-ink latin">{meta.source}</strong>
        </span>
        {meta.model_version && (
          <span className="text-muted">
            النموذج: <span dir="ltr" className="bidi-isolate latin text-muted">{meta.model_version}</span>
          </span>
        )}
        <span className="text-muted">
          الوقت: <span dir="ltr" className="bidi-isolate num">{formatTime(meta.generated_at)}</span>
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-3" dir="rtl">
      {/* 3. LIVE CENTER */}
      {section === 'live' && (
        <section className="surface-card p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-ink">مباريات الجولة الآن</h3>
              <p className="text-[11px] text-muted">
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
            <div className="rounded-xl bg-danger/10 border border-danger/35 p-3 text-xs text-danger font-bold">
              {liveError}
            </div>
          )}

          {liveLoading && !liveData ? (
            <div className="py-6 text-center text-xs text-muted">جارٍ جلب حالة المباريات...</div>
          ) : liveData && liveData.fixtures.length > 0 ? (
            <div className="divide-y divide-ink/[0.06] rounded-xl bg-bg/70 border border-ink/[0.07]">
              {liveData.fixtures.slice(0, 12).map((fx) => (
                <div
                  key={fx.id}
                  className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-ink truncate">{fx.home}</span>
                    <span dir="ltr" className="num bidi-isolate font-black text-accent whitespace-nowrap">
                      {fx.homeScore || '-'} : {fx.awayScore || '-'}
                    </span>
                    <span className="font-bold text-ink truncate">{fx.away}</span>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold whitespace-nowrap px-2 py-0.5 rounded-md ${
                      fx.normalizedStatus === 'live'
                        ? 'bg-warn/20 text-warn'
                        : fx.normalizedStatus === 'finished'
                        ? 'bg-accent/15 text-accent'
                        : 'bg-ink/[0.06] text-muted'
                    }`}
                  >
                    {fx.status}
                  </span>
                </div>
              ))}
            </div>
          ) : !liveError ? (
            <div className="py-6 text-center text-xs text-muted">
              لا توجد مباريات جارية الآن. ستظهر التقديرات الحية تلقائياً أثناء الجولة.
            </div>
          ) : null}
        </section>
      )}

      {/* 4. RIVAL INTELLIGENCE */}
      {section === 'rivals' && (
        <section className="surface-card p-3.5 space-y-3">
          <div>
            <h3 className="text-sm font-black text-ink">دوريّي ومنافسوي</h3>
            <p className="text-[11px] text-muted">
              يحسب الملكية الفعلية داخل الدوري واللاعبين المتبقين — لا يتم اختلاق أي بيانات إذا قيّد خادم FPL الوصول.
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
            <div className="rounded-xl bg-warn/10 border border-warn/35 p-3 space-y-1 text-xs">
              <div className="font-black text-warn">حالة البيانات: غير متاح من السحابة</div>
              <p className="text-[11.5px] text-ink leading-relaxed">{rivalError}</p>
            </div>
          )}

          {rivalData && rivalData.standings.length > 0 && (
            <div className="space-y-3">
              <div className="rounded-xl bg-bg/70 border border-ink/[0.07] divide-y divide-ink/[0.06]">
                {rivalData.standings.map((m) => (
                  <div key={m.entryId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-ink truncate">
                        #{m.rank} {m.teamName}
                      </div>
                      <div className="text-[10.5px] text-muted truncate">{m.managerName}</div>
                    </div>
                    <div className="text-end shrink-0">
                      <div dir="ltr" className="num bidi-isolate font-black text-accent">
                        {m.totalPoints} pts
                      </div>
                      <div className="text-[10.5px] text-muted">
                        متبقٍ: <span className="num font-bold text-ink">{m.remainingToPlay}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {rivalData.effectiveOwnership.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-black text-ink">أعلى ملكية فعلية داخل الدوري</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {rivalData.effectiveOwnership.slice(0, 6).map((eo) => (
                      <div key={eo.player_id} className="surface-sub p-2 text-[11px] flex items-center justify-between gap-1">
                        <span dir="ltr" className="latin bidi-isolate font-bold text-ink truncate">
                          {eo.webName}
                        </span>
                        <span dir="ltr" className="num bidi-isolate font-black text-warn whitespace-nowrap">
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

      {/* 6. EXPERT INTELLIGENCE & NEWS */}
      {section === 'news' && (
        <section className="surface-card p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-ink">الإصابات والغيابات</h3>
              <p className="text-[11px] text-muted">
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
            <div className="rounded-xl bg-danger/10 border border-danger/35 p-3 text-xs text-danger font-bold">
              {newsError}
            </div>
          )}

          {newsLoading && newsItems.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted">جارٍ جلب أخبار الجاهزية...</div>
          ) : newsItems.length > 0 ? (
            <div className="space-y-2 max-h-96 overflow-y-auto pl-1">
              {newsItems.slice(0, 25).map((item) => (
                <article key={item.news_id} className="surface-sub p-3 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <AlertTriangle size={13} className="text-warn shrink-0" />
                      <span dir="ltr" className="latin bidi-isolate font-black text-ink truncate">
                        {item.player_name}
                      </span>
                      <span className="text-[10.5px] text-muted whitespace-nowrap">
                        ({item.club} · {item.pos})
                      </span>
                    </div>
                    <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-accent/15 text-accent inline-flex items-center gap-1 whitespace-nowrap">
                      <ShieldCheck size={11} />
                      <span>{SOURCE_TIER_LABELS[item.verification_status]}</span>
                    </span>
                  </div>
                  <p className="text-[11.5px] text-ink leading-relaxed">{item.summary}</p>
                  <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-muted">
                    <span>
                      الجاهزية:{' '}
                      <span dir="ltr" className="num bidi-isolate font-bold text-ink">
                        {item.availability_pct !== null ? `${item.availability_pct}%` : 'غير محددة'}
                      </span>
                    </span>
                    <span>
                      الثقة:{' '}
                      <span dir="ltr" className="num bidi-isolate font-bold text-ink">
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
            <div className="py-6 text-center text-xs text-muted">
              لا توجد تنبيهات إصابات أو غيابات مسجلة حالياً.
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
