// FPL EDGE — Player Deep Inspection Modal
import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Star,
  ArrowLeftRight,
  GitCompare,
  ChevronRight,
  ChevronLeft,
  Activity,
  RefreshCw,
} from 'lucide-react';
import type {
  FixtureMatchForecast,
  Player,
  PlayerMatchHistory,
  PlayerSummaryResponse,
  RankMode,
} from '../types/fpl';
import {
  calcFloorCeiling,
  calcHorizonXp,
  calcPlayerXp,
  calcValueMetric,
  getPredictedMinutes,
} from '../utils/fplEngine';
import { apiFetch } from '../utils/apiClient';
import { PlayerGwBars, PlayerHeatmapPitch } from './Charts';
import { InfoHint, posLabelAr } from './UxHelpers';

type ModalTab = 'model' | 'scenarios' | 'matches' | 'attack' | 'pass' | 'dribble' | 'defence' | 'fpl';
type SelectedTimelineKey =
  | { kind: 'played'; round: number; index: number }
  | { kind: 'upcoming'; gw: number; index: number };

function MonteCarloHistogram({ histogram }: { histogram: number[] }) {
  const maxP = Math.max(0.05, ...histogram);
  return (
    <div className="space-y-1.5">
      <div className="h-[115px] flex items-end gap-0.5 sm:gap-1 pt-2 px-1" dir="ltr">
        {histogram.map((prob, pts) => {
          const pct = (prob / maxP) * 100;
          const colorCls =
            pts >= 10
              ? 'bg-[var(--gold)]'
              : pts >= 5
              ? 'bg-[var(--accent)]'
              : pts >= 2
              ? 'bg-[var(--blue)]'
              : 'bg-slate-600';
          return (
            <div key={pts} className="flex-1 flex flex-col items-center justify-end h-full group relative">
              <div
                className={`w-full rounded-t-xs transition-all ${colorCls}`}
                style={{ height: `${Math.max(2, pct)}%` }}
                title={`${pts === 20 ? '20+' : pts} pts: ${(prob * 100).toFixed(1)}%`}
              />
            </div>
          );
        })}
      </div>
      <div className="flex justify-between text-[9.5px] text-[var(--muted)] num px-1" dir="ltr">
        <span>0</span>
        <span>2</span>
        <span>5</span>
        <span>10</span>
        <span>15</span>
        <span>20+</span>
      </div>
    </div>
  );
}

function StatMiniCard({ label, value, highlight }: { label: string; value: string | number; highlight?: boolean }) {
  return (
    <div className="surface-sub p-2.5 min-w-0">
      <div className="text-[10.5px] text-[var(--muted)] truncate">{label}</div>
      <div className={`num font-bold text-sm mt-0.5 truncate ${highlight ? 'text-[var(--accent)]' : 'text-white'}`}>
        {String(value)}
      </div>
    </div>
  );
}

function MatchFullScorecard({
  match,
  shotsInMatch,
  playerPos,
  clubShort,
}: {
  match: PlayerMatchHistory;
  shotsInMatch: NonNullable<PlayerSummaryResponse['shots']>;
  playerPos: Player['pos'];
  clubShort: string;
}) {
  const opta = match.hasFullOptaStats;
  const val = (n?: number, suffix = '') =>
    n === undefined || n === null ? (opta ? `0${suffix}` : '—') : `${n}${suffix}`;

  const scoreLabel =
    match.teamScore !== null &&
    match.teamScore !== undefined &&
    match.opponentScore !== null &&
    match.opponentScore !== undefined
      ? `${match.teamScore} - ${match.opponentScore}`
      : '—';

  const bd = match.pointsBreakdown;

  return (
    <div className="surface-sub p-3.5 border-[var(--accent)]/35 space-y-3 bg-[#0C1528]">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="num font-black text-xs px-2 py-0.5 rounded bg-[var(--accent)]/15 text-[var(--accent)]">
            الجولة {match.round}
          </span>
          <span className="font-bold text-sm text-white latin" dir="ltr">
            {clubShort} vs {match.opponentShort} ({match.wasHome ? 'H' : 'A'})
          </span>
          <span className="num text-xs font-black text-[var(--gold)] px-1.5 py-0.5 rounded bg-white/5" dir="ltr">
            {scoreLabel}
          </span>
          <span
            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
              match.isLive
                ? 'bg-[var(--accent)] text-[#04170F]'
                : 'bg-white/5 text-[var(--muted)]'
            }`}
          >
            {match.isLive ? 'مباشر الآن' : 'انتهت'}
            {match.isProvisionalBonus ? ' · بونص مؤقت' : ''}
          </span>
        </div>
        <div className="text-xs num text-[var(--muted)]">
          النقاط: <b className="text-[var(--accent)] text-sm">{match.totalPoints} pts</b> · الدقائق:{' '}
          <b className="text-white">{match.minutes}&apos;</b>
          {match.startMin !== undefined && match.finishMin !== undefined && match.minutes > 0
            ? ` (${match.startMin}'→${match.finishMin}')`
            : ''}
        </div>
      </div>

      {/* Authoritative Official FPL Points Breakdown */}
      {bd && (
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold text-[var(--accent)]">
              تفصيل النقاط الرسمي · Official FPL Points Breakdown
            </span>
            <span className="text-[10px] text-[var(--muted)] latin">
              Source: {match.pointsSource || 'player-gw-stats'}
            </span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
            <StatMiniCard label="دقائق اللعب" value={`${bd.appearance > 0 ? '+' : ''}${bd.appearance}`} />
            <StatMiniCard label="الأهداف" value={`${bd.goals > 0 ? '+' : ''}${bd.goals}`} highlight={bd.goals > 0} />
            <StatMiniCard label="الأسيست" value={`${bd.assists > 0 ? '+' : ''}${bd.assists}`} highlight={bd.assists > 0} />
            <StatMiniCard label="نظافة الشباك" value={`${bd.cleanSheet > 0 ? '+' : ''}${bd.cleanSheet}`} highlight={bd.cleanSheet > 0} />
            <StatMiniCard
              label={match.isProvisionalBonus ? 'البونص (مؤقت)' : 'البونص'}
              value={`${bd.bonus > 0 ? '+' : ''}${bd.bonus}`}
              highlight={bd.bonus > 0}
            />
            <StatMiniCard
              label="مساهمة دفاعية"
              value={`${bd.defensiveContribution > 0 ? '+' : ''}${bd.defensiveContribution}`}
              highlight={bd.defensiveContribution > 0}
            />
            {bd.saves !== 0 && <StatMiniCard label="تصديات الحارس" value={`+${bd.saves}`} highlight />}
            {bd.penaltiesSaved !== 0 && <StatMiniCard label="تصدي جزاء" value={`+${bd.penaltiesSaved}`} highlight />}
            {bd.penaltiesMissed !== 0 && <StatMiniCard label="إهدار جزاء" value={`${bd.penaltiesMissed}`} />}
            {bd.ownGoals !== 0 && <StatMiniCard label="هدف عكسي" value={`${bd.ownGoals}`} />}
            {(bd.goalsConcededDeduct !== 0 || bd.yellowCardsDeduct !== 0 || bd.redCardsDeduct !== 0) && (
              <StatMiniCard
                label="خصم أهداف/بطاقات"
                value={`${bd.goalsConcededDeduct + bd.yellowCardsDeduct + bd.redCardsDeduct}`}
              />
            )}
            <StatMiniCard label="الإجمالي الرسمي" value={`${match.totalPoints} pts`} highlight />
          </div>
        </div>
      )}

      {/* FPL Core & Discipline */}
      <div>
        <div className="text-[11px] font-bold text-[var(--gold)] mb-1.5">
          ملخص FPL والانضباط · Core &amp; Discipline
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
          <StatMiniCard label="الأهداف (G)" value={match.goalsScored} highlight={match.goalsScored > 0} />
          <StatMiniCard label="الأسيست (A)" value={match.assists} highlight={match.assists > 0} />
          <StatMiniCard label="Bonus / BPS" value={`${match.bonus} / ${match.bps}`} />
          <StatMiniCard label="نظافة شباك / استقبل" value={`${match.cleanSheets} / ${match.goalsConceded}`} />
          <StatMiniCard label="ICT Index" value={match.ictIndex.toFixed(1)} />
          <StatMiniCard
            label="بطاقات (YC/RC)"
            value={`${match.yellowCards ?? 0} / ${match.redCards ?? 0}`}
          />
        </div>
      </div>

      {/* Attacking Metrics */}
      <div>
        <div className="text-[11px] font-bold text-[var(--accent)] mb-1.5">
          الأداء الهجومي الكامل · Attacking Threat
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          <StatMiniCard label="xG / xGOT" value={`${match.xg.toFixed(2)} / ${match.xgot !== undefined ? match.xgot.toFixed(2) : '—'}`} highlight={match.xg >= 0.35} />
          <StatMiniCard label="التسديدات (على المرمى)" value={`${val(match.shots)} (${val(match.shotsOnTarget)})`} />
          <StatMiniCard label="لمسات داخل الصندوق" value={val(match.touchesInBox)} />
          <StatMiniCard label="فرص محققة مهدرة" value={val(match.bigChancesMissed)} />
          <StatMiniCard label="نقاط Threat" value={match.threat.toFixed(1)} />
          <StatMiniCard label="ركلات جزاء (سجل/أضاع)" value={`${val(match.penaltiesScored)} / ${val(match.penaltiesMissed)}`} />
          <StatMiniCard label="حالات التسلل" value={val(match.offsides)} />
          <StatMiniCard label="إجمالي المساهمات xGI" value={match.xgi.toFixed(2)} highlight={match.xgi >= 0.4} />
        </div>
      </div>

      {/* Passing, Creation & Carrying */}
      <div>
        <div className="text-[11px] font-bold text-[var(--blue)] mb-1.5">
          الصناعة، التمرير والمجهود البدني · Creation &amp; Physical
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          <StatMiniCard label="xA المتوقعة" value={match.xa.toFixed(2)} highlight={match.xa >= 0.25} />
          <StatMiniCard label="فرص مصنوعة" value={val(match.chancesCreated)} highlight={(match.chancesCreated || 0) >= 2} />
          <StatMiniCard
            label="التمريرات الصحيحة"
            value={
              match.accuratePasses !== undefined
                ? `${match.accuratePasses} (${Math.round(match.accuratePassesPct ?? 0)}%)`
                : '—'
            }
          />
          <StatMiniCard label="تمريرات الثلث الأخير" value={val(match.finalThirdPasses)} />
          <StatMiniCard label="عرضيات / كرات طويلة دقيقة" value={`${val(match.accurateCrosses)} / ${val(match.accurateLongBalls)}`} />
          <StatMiniCard
            label="مراوغات ناجحة"
            value={
              match.successfulDribbles !== undefined
                ? `${match.successfulDribbles} (${Math.round(match.dribblesPct ?? 0)}%)`
                : '—'
            }
          />
          <StatMiniCard label="اللمسات الكلية" value={val(match.touches)} />
          <StatMiniCard label="أخطاء عليه / ارتكبها / فقدان" value={`${val(match.wasFouled)} / ${val(match.foulsCommitted)} / ${val(match.dispossessed)}`} />
          <StatMiniCard
            label="السرعة القصوى"
            value={match.topSpeed ? `${match.topSpeed.toFixed(1)} km/h` : '—'}
          />
          <StatMiniCard
            label="المسافة المقطوعة"
            value={match.distanceCovered ? `${(match.distanceCovered / 1000).toFixed(2)} km` : '—'}
          />
          <StatMiniCard
            label="مسافة السبرينت (عدد)"
            value={
              match.sprintingDistance !== undefined && match.numberOfSprints !== undefined
                ? `${match.sprintingDistance}m (${match.numberOfSprints})`
                : '—'
            }
          />
          <StatMiniCard label="Creativity / Influence" value={`${match.creativity.toFixed(0)} / ${match.influence.toFixed(0)}`} />
        </div>
      </div>

      {/* Defensive & Goalkeeping */}
      <div>
        <div className="text-[11px] font-bold text-white mb-1.5">
          الأداء الدفاعي والحراسة · Defensive &amp; Duels
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          <StatMiniCard label="تدخلات (ناجحة/الإجمالي)" value={`${val(match.tacklesWon)} / ${val(match.tackles)}`} />
          <StatMiniCard label="اعتراضات (Interceptions)" value={val(match.interceptions)} />
          <StatMiniCard label="استردادات الكرة (Recoveries)" value={val(match.recoveries)} />
          <StatMiniCard label="تشتيتات (برأسية) / صدات" value={`${val(match.clearances)} (${val(match.headedClearances)}) / ${val(match.blocks)}`} />
          <StatMiniCard label="ثنائيات (فوز/خسارة)" value={`${val(match.duelsWon)} / ${val(match.duelsLost)}`} />
          <StatMiniCard label="أرضية / هوائية رابحة" value={`${val(match.groundDuelsWon)} / ${val(match.aerialDuelsWon)}`} />
          <StatMiniCard label="مراوغة ضده (Dribbled Past)" value={val(match.dribbledPast)} />
          <StatMiniCard label="مساهمات دفاعية (CBI)" value={val(match.defensiveContributions)} highlight={(match.defensiveContributions || 0) >= 10} />
          {playerPos === 'GKP' && (
            <>
              <StatMiniCard label="تصديات (داخل الصندوق)" value={`${val(match.saves)} (${val(match.savesInsideBox)})`} highlight={(match.saves || 0) >= 3} />
              <StatMiniCard label="xGOT Faced" value={match.xgotFaced !== undefined ? match.xgotFaced.toFixed(2) : '—'} />
              <StatMiniCard label="أهداف مُنعت (Prevented)" value={match.goalsPrevented !== undefined ? match.goalsPrevented.toFixed(2) : '—'} highlight={(match.goalsPrevented || 0) > 0} />
              <StatMiniCard label="خروج عرضيات / كاسح" value={`${val(match.highClaim)} / ${val(match.sweeperActions)}`} />
            </>
          )}
        </div>
      </div>

      {/* Individual Shot Events in this GW */}
      {shotsInMatch.length > 0 && (
        <div>
          <div className="text-[11px] font-bold text-[var(--gold)] mb-1.5">
            تفاصيل التسديدات في هذه المباراة ({shotsInMatch.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {shotsInMatch.map((sh, i) => (
              <div
                key={i}
                className={`surface-card px-2.5 py-1 text-[11px] num flex items-center gap-1.5 ${
                  sh.outcome.toLowerCase().includes('goal')
                    ? 'border-[var(--gold)]/60 text-[var(--gold)]'
                    : ''
                }`}
              >
                <span className="font-bold">{sh.minute}&apos;</span>
                <span className="latin">{sh.outcome}</span>
                <span className="text-[var(--muted)] latin">({sh.bodyPart})</span>
                <span className="text-[var(--accent)] font-bold">xG {sh.xg.toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function UpcomingFixtureForecastCard({
  forecast,
  clubShort,
}: {
  forecast: FixtureMatchForecast;
  clubShort: string;
}) {
  const isPostponed =
    forecast.status === 'postponed' || forecast.status === 'cancelled';
  const riskLabel = (r: 'low' | 'medium' | 'high') =>
    r === 'low' ? 'منخفض' : r === 'medium' ? 'متوسط' : 'مرتفع';

  return (
    <div className="surface-sub p-3.5 border-[var(--blue)]/35 space-y-3 bg-[#0C1528]">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="num font-black text-xs px-2 py-0.5 rounded bg-[var(--blue)]/15 text-[var(--blue)]">
            الجولة {forecast.gw}
          </span>
          <span className="font-bold text-sm text-white latin" dir="ltr">
            {clubShort} vs {forecast.opponentShort} ({forecast.isHome ? 'H' : 'A'})
          </span>
          <span className={`fdr-${forecast.fdr} px-1.5 py-0.5 rounded text-[10px] font-bold num`}>
            صعوبة {forecast.fdr}
          </span>
          <span
            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
              isPostponed
                ? 'bg-[var(--red)]/20 text-[var(--red)]'
                : 'bg-white/5 text-[var(--muted)]'
            }`}
          >
            {forecast.status === 'postponed'
              ? 'مؤجلة'
              : forecast.status === 'cancelled'
              ? 'ملغاة Cancelled'
              : 'مجدولة قادمة'}
          </span>
        </div>

        <div className="text-xs num text-[var(--muted)]">
          توقع النموذج:{' '}
          <b className="text-[var(--accent)] text-sm">{forecast.calibratedXp.toFixed(2)} xP</b>
          {forecast.kickoffTime && (
            <span className="ms-2">
              {new Date(forecast.kickoffTime).toLocaleDateString('en-GB', {
                month: 'short',
                day: 'numeric',
              })}
            </span>
          )}
        </div>
      </div>

      {isPostponed ? (
        <div className="p-4 rounded-xl bg-[var(--red)]/10 border border-[var(--red)]/30 text-xs text-[var(--red)] font-bold">
          هذه المباراة مؤجلة أو ملغاة حالياً وفقاً للجدول المحدث؛ تم ضبط النقاط المتوقعة على 0.0 xP.
        </div>
      ) : (
        <>
          {/* Model Calibration Comparison + Dixon-Coles Match Strength */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-1.5">
            <StatMiniCard label="Calibrated xP" value={forecast.calibratedXp.toFixed(2)} highlight />
            <StatMiniCard label="Raw Model xP" value={forecast.rawModelXp.toFixed(2)} />
            <StatMiniCard
              label="Official ep_next"
              value={forecast.officialEpNext !== null ? forecast.officialEpNext.toFixed(2) : '—'}
            />
            <StatMiniCard label="Team λ (xG)" value={forecast.lambdaTeam.toFixed(2)} />
            <StatMiniCard label="Opp λ (xGC)" value={forecast.lambdaOpp.toFixed(2)} />
            <StatMiniCard label="Clean Sheet %" value={`${Math.round(forecast.teamCsProb * 100)}%`} highlight />
          </div>

          {/* Playing-Time Probabilities */}
          <div>
            <div className="text-[11px] font-bold text-[var(--blue)] mb-1.5">
              احتمالات المشاركة ووقت اللعب · Playing-Time Forecast
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
              <StatMiniCard label="أساسي Start" value={`${Math.round(forecast.minutes.pStart * 100)}%`} highlight />
              <StatMiniCard label="60+ دقيقة" value={`${Math.round(forecast.minutes.p60Plus * 100)}%`} />
              <StatMiniCard label="بديل Sub" value={`${Math.round(forecast.minutes.pSub * 100)}%`} />
              <StatMiniCard label="عدم اللعب" value={`${Math.round(forecast.minutes.pNoPlay * 100)}%`} />
              <StatMiniCard label="المتوقع E[Min]" value={`${forecast.minutes.expectedMinutes.toFixed(1)}'`} />
            </div>
          </div>

          {/* Expected Points Components Breakdown */}
          <div>
            <div className="text-[11px] font-bold text-[var(--accent)] mb-1.5">
              توزيع مكونات النقاط المتوقعة · Expected Components
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              <StatMiniCard label="ظهور App" value={`+${forecast.components.appearance.toFixed(2)}`} />
              <StatMiniCard
                label={`أهداف (E[G]=${forecast.components.expectedGoals.toFixed(2)})`}
                value={`+${forecast.components.goals.toFixed(2)}`}
                highlight={forecast.components.goals >= 0.8}
              />
              <StatMiniCard
                label={`أسيست (E[A]=${forecast.components.expectedAssists.toFixed(2)})`}
                value={`+${forecast.components.assists.toFixed(2)}`}
              />
              <StatMiniCard
                label="شباك نظيفة CS"
                value={`+${forecast.components.cleanSheet.toFixed(2)}`}
              />
              <StatMiniCard label="بونص متوقع" value={`+${forecast.components.bonus.toFixed(2)}`} />
              <StatMiniCard
                label={`DefCon (${Math.round(forecast.components.defConProb * 100)}%)`}
                value={`+${forecast.components.defensiveContribution.toFixed(2)}`}
              />
              <StatMiniCard label="تصديات Saves" value={`+${forecast.components.saves.toFixed(2)}`} />
              <StatMiniCard label="خصومات متوقعة" value={`-${forecast.components.deductions.toFixed(2)}`} />
            </div>
          </div>

          {/* Threshold Probabilities & Risks */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="surface-card p-3 space-y-2">
              <div className="text-[11px] font-bold text-[var(--gold)] inline-flex items-center">
                احتمالات العائد والنطاق (10,000 محاكاة)
                <InfoHint
                  title="قراءة احتمالات النقاط"
                  text="توضح فرصة تحقيق اللاعب لكل حد من النقاط في المباراة، مع الحد الأدنى المعتاد (P10) والوسيط والحد الأعلى (P90)."
                />
              </div>
              <div className="grid grid-cols-5 gap-1 text-center text-[10.5px] num">
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-[var(--muted)]">0 نقاط</div>
                  <div className="font-bold">{Math.round(forecast.probs.p0 * 100)}%</div>
                </div>
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-[var(--muted)]">2+ نقاط</div>
                  <div className="font-bold">{Math.round(forecast.probs.p2Plus * 100)}%</div>
                </div>
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-[var(--muted)]">5+ نقاط</div>
                  <div className="font-bold text-[var(--accent)]">{Math.round(forecast.probs.p5Plus * 100)}%</div>
                </div>
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-[var(--muted)]">10+ نقاط</div>
                  <div className="font-bold text-[var(--gold)]">{Math.round(forecast.probs.p10Plus * 100)}%</div>
                </div>
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-[var(--muted)]">15+ نقطة</div>
                  <div className="font-bold">{Math.round(forecast.probs.p15Plus * 100)}%</div>
                </div>
              </div>
              <div className="text-[11px] text-[var(--muted)] num">
                الحد الأدنى (P10): <b className="text-white">{forecast.probs.q10}</b> · الوسيط:{' '}
                <b className="text-[var(--accent)]">{forecast.probs.median}</b> · الحد الأعلى (P90):{' '}
                <b className="text-[var(--gold)]">{forecast.probs.q90}</b>
              </div>
            </div>

            <div className="surface-card p-3 space-y-1.5 text-xs">
              <div className="text-[11px] font-bold text-white">المخاطر وعوامل التأثير</div>
              <div className="flex flex-wrap gap-3 text-[11px] text-[var(--muted)]">
                <span>
                  التدوير: <b className="text-white">{riskLabel(forecast.riskFactors.rotationRisk)}</b>
                </span>
                <span>
                  الإصابة: <b className="text-white">{riskLabel(forecast.riskFactors.injuryRisk)}</b>
                </span>
                <span>
                  الدقائق: <b className="text-white">{riskLabel(forecast.riskFactors.minutesUncertainty)}</b>
                </span>
              </div>
              {forecast.riskFactors.positiveDrivers.slice(0, 2).map((d, i) => (
                <div key={i} className="text-[11px] text-[var(--accent)]">
                  + {d}
                </div>
              ))}
              {forecast.riskFactors.negativeDrivers.slice(0, 2).map((d, i) => (
                <div key={i} className="text-[11px] text-[var(--red)]">
                  − {d}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function PlayerModal({
  player,
  rankMode,
  isWatchlisted,
  onToggleWatchlist,
  onAddCompare,
  onSimulateTransferOut,
  onSimulateTransferIn,
  onClose,
}: {
  player: Player;
  rankMode: RankMode;
  isWatchlisted: boolean;
  onToggleWatchlist: (id: number) => void;
  onAddCompare: (id: number) => void;
  onSimulateTransferOut: (id: number) => void;
  onSimulateTransferIn: (id: number) => void;
  onClose: () => void;
}) {
  const [subTab, setSubTab] = useState<ModalTab>('model');
  const [scenario, setScenario] = useState<'floor' | 'expected' | 'upside'>('expected');
  const [summary, setSummary] = useState<PlayerSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'played' | 'upcoming'>('all');
  const [selectedItem, setSelectedItem] = useState<SelectedTimelineKey | null>(null);

  const loadSummary = (forceRefresh = false) => {
    setLoading(true);
    apiFetch(`/api/fpl/player/${player.id}${forceRefresh ? '?refresh=1' : ''}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP_' + r.status))))
      .then((data: PlayerSummaryResponse) => {
        setSummary(data);
        if (data.history && data.history.length > 0) {
          const idx = data.history.length - 1;
          const latestPlayed = data.history[idx];
          setSelectedItem({ kind: 'played', round: latestPlayed.round, index: 0 });
        } else if (data.upcomingForecasts && data.upcomingForecasts.length > 0) {
          setSelectedItem({ kind: 'upcoming', gw: data.upcomingForecasts[0].gw, index: 0 });
        }
      })
      .catch(() => {
        setSummary(null);
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    setSelectedItem(null);
    loadSummary(false);
  }, [player.id]);

  const xpNext = calcPlayerXp(player, rankMode);
  const xp3 = calcHorizonXp(player, rankMode, 3);
  const { floor, ceiling } = calcFloorCeiling(player, rankMode);
  const predMin = getPredictedMinutes(player);
  const g = summary?.granular;

  const reversedHistory = useMemo(
    () => (summary?.history ? [...summary.history].reverse() : []),
    [summary]
  );

  const upcomingForecasts = useMemo(
    () => summary?.upcomingForecasts || player.prediction?.upcomingForecasts || [],
    [summary, player]
  );

  const unifiedTimeline = useMemo(() => {
    const items: Array<
      | { kind: 'upcoming'; key: string; gw: number; index: number; forecast: FixtureMatchForecast }
      | { kind: 'played'; key: string; round: number; index: number; match: PlayerMatchHistory }
    > = [];
    if (timelineFilter !== 'played') {
      upcomingForecasts.forEach((fc, idx) => {
        items.push({ kind: 'upcoming', key: `up-${fc.gw}-${idx}`, gw: fc.gw, index: idx, forecast: fc });
      });
    }
    if (timelineFilter !== 'upcoming') {
      reversedHistory.forEach((m, idx) => {
        items.push({ kind: 'played', key: `pl-${m.round}-${idx}`, round: m.round, index: idx, match: m });
      });
    }
    return items;
  }, [upcomingForecasts, reversedHistory, timelineFilter]);

  const activeTimelineIdx = useMemo(() => {
    if (!selectedItem || unifiedTimeline.length === 0) return 0;
    const found = unifiedTimeline.findIndex((it) =>
      selectedItem.kind === 'played'
        ? it.kind === 'played' && it.round === selectedItem.round && it.index === selectedItem.index
        : it.kind === 'upcoming' && it.gw === selectedItem.gw && it.index === selectedItem.index
    );
    return found >= 0 ? found : 0;
  }, [unifiedTimeline, selectedItem]);

  const activeEntry = unifiedTimeline[activeTimelineIdx] || null;
  const selectedMatch = activeEntry?.kind === 'played' ? activeEntry.match : null;
  const selectedForecast = activeEntry?.kind === 'upcoming' ? activeEntry.forecast : null;

  const selectTimelineByIdx = (idx: number) => {
    const entry = unifiedTimeline[idx];
    if (!entry) return;
    if (entry.kind === 'played') {
      setSelectedItem({ kind: 'played', round: entry.round, index: entry.index });
    } else {
      setSelectedItem({ kind: 'upcoming', gw: entry.gw, index: entry.index });
    }
  };

  const shotsBySelectedGw = useMemo(
    () =>
      selectedMatch && summary?.shots
        ? summary.shots.filter((s) => s.gw === selectedMatch.round)
        : [],
    [summary, selectedMatch]
  );

  const statGrid: Array<[string, string | number]> =
    subTab === 'attack'
      ? [
          ['الأهداف', player.goalsScored],
          ['xG الإجمالي', player.xg.toFixed(2)],
          ['xG / 90', player.xgPer90.toFixed(2)],
          ['إجمالي التسديدات', g ? g.totalShots : '—'],
          ['على المرمى', g ? g.shotsOnTarget : '—'],
          ['لمسات الصندوق', g ? g.touchesInBox : '—'],
          ['نقاط Threat', player.threat.toFixed(1)],
          ['ترتيب ركلات الجزاء', player.penaltiesOrder ?? '—'],
        ]
      : subTab === 'pass'
      ? [
          ['التمريرات الحاسمة', player.assists],
          ['xA الإجمالي', player.xa.toFixed(2)],
          ['xA / 90', player.xaPer90.toFixed(2)],
          ['فرص مصنوعة', g ? g.chancesCreated : '—'],
          ['تمريرات الثلث الأخير', g ? g.finalThirdPasses : '—'],
          ['عرضيات دقيقة', g ? g.accurateCrosses : '—'],
          ['نقاط Creativity', player.creativity.toFixed(1)],
          ['ركلات ركنية', player.cornersOrder ?? '—'],
        ]
      : subTab === 'dribble'
      ? [
          ['مراوغات ناجحة', g ? g.successfulDribbles : '—'],
          ['ثنائيات هوائية رابحة', g ? g.aerialDuelsWon : '—'],
          ['السرعة القصوى (كم/س)', g && g.topSpeed > 0 ? g.topSpeed.toFixed(1) : '—'],
          ['xGI / 90', player.xgiPer90.toFixed(2)],
          ['ICT Index', player.ictIndex.toFixed(1)],
          ['Influence', player.influence.toFixed(1)],
          ['مباريات محللة', g ? g.matchesTracked : '—'],
          ['الركلات الحرة', player.freekicksOrder ?? '—'],
        ]
      : subTab === 'defence'
      ? [
          ['شباك نظيفة', player.cleanSheets],
          ['أهداف مستقبلة', player.goalsConceded],
          ['مساهمات دفاعية (DefCon)', player.defensiveContribution ?? '—'],
          ['xGC / 90', player.xgcPer90.toFixed(2)],
          ['تدخلات ناجحة', g ? g.tacklesWon : '—'],
          ['اعتراضات', g ? g.interceptions : '—'],
          ['استردادات الكرة', g ? g.recoveries : '—'],
          ['تشتيتات', g ? g.clearances : '—'],
        ]
      : [
          ['نقاط الموسم', player.totalPoints],
          ['النقاط / 90', player.minutes >= 45 ? ((player.totalPoints / player.minutes) * 90).toFixed(1) : '0.0'],
          ['نقاط / £م', calcValueMetric(player)],
          ['Bonus الإضافية', player.bonus],
          ['BPS الإجمالي', player.bps],
          ['نسبة الملكية', `${player.selectedByPercent.toFixed(1)}%`],
          ['بطاقات صفراء', player.yellowCards],
          ['بطاقات حمراء', player.redCards],
        ];

  return (
    <div
      className="fixed inset-0 z-[75] overflow-y-auto bg-black/68 backdrop-blur-[6px] pt-[max(1rem,var(--safe-area-inset-top))] pb-8"
      onClick={onClose}
    >
      <div className="min-h-full flex items-end sm:items-center justify-center p-2 sm:p-4">
        <div
          className="w-full max-w-[920px] glass-modal p-4 sm:p-6"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--line)]">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-xl font-black text-white truncate">{player.fullName}</h3>
                {player.liveStatus && (
                  <span className="text-[11px] font-black px-2 py-0.5 rounded bg-[var(--accent)] text-[#04170F] num">
                    {player.liveStatus.isLive ? 'مباشر' : 'محدث'} {player.liveStatus.matchClock} ·{' '}
                    {player.liveStatus.livePoints} نقطة
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
                <span className="latin">{player.club}</span> · {posLabelAr(player.pos)} ({player.pos}) ·{' '}
                <span dir="ltr" className="num bidi-isolate">
                  £{player.price.toFixed(1)}m
                </span>{' '}
                · ملكية <span className="num">{player.selectedByPercent.toFixed(1)}%</span>
                {' · '}
                <span
                  className={
                    player.chanceOfPlaying !== null && player.chanceOfPlaying < 75
                      ? 'text-[var(--red)] font-bold'
                      : 'text-[var(--accent)] font-bold'
                  }
                >
                  {player.chanceOfPlaying !== null && player.chanceOfPlaying < 100
                    ? `جاهزية ${player.chanceOfPlaying}%`
                    : 'متاح'}
                </span>
              </p>
              {player.news && (
                <p className="text-xs text-[var(--amber)] mt-1">{player.news}</p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => loadSummary(true)}
                className="btn-ghost w-9 h-9 grid place-items-center"
                title="تحديث بيانات اللاعب اللحظية"
                aria-label="تحديث"
              >
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>
              <button
                onClick={onClose}
                className="btn-ghost w-9 h-9 grid place-items-center"
                aria-label="إغلاق"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Primary KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4 text-center">
            <div className="surface-sub p-3">
              <div className="text-[11px] text-[var(--muted)]">xP المعاير (Calibrated)</div>
              <div className="num font-bold text-xl text-[var(--accent)] mt-0.5">{xpNext}</div>
              {player.prediction && (
                <div className="text-[10px] text-[var(--muted)] num mt-0.5">
                  Raw {player.prediction.rawModelXp.toFixed(2)} · EP {player.prediction.officialEpNext.toFixed(2)}
                </div>
              )}
            </div>
            <div className="surface-sub p-3">
              <div className="text-[11px] text-[var(--muted)]">xP 3 / 5 جولات</div>
              <div className="num font-bold text-xl text-[var(--gold)] mt-0.5">{xp3}</div>
              {player.prediction && (
                <div className="text-[10px] text-[var(--muted)] num mt-0.5">
                  5GW: {player.prediction.horizon5Xp.toFixed(1)}
                </div>
              )}
            </div>
            <div className="surface-sub p-3">
              <div className="text-[11px] text-[var(--muted)]">النطاق (P10–P90)</div>
              <div className="num font-bold text-xl text-white mt-0.5">
                {floor}–{ceiling}
              </div>
              {player.prediction && (
                <div className="text-[10px] text-[var(--muted)] num mt-0.5">
                  وسيط {player.prediction.monteCarlo.median} · سقف{' '}
                  {player.prediction.ceilingPts.toFixed(1)} · SD {player.prediction.monteCarlo.stdDev}
                </div>
              )}
            </div>
            <div className="surface-sub p-3">
              <div className="text-[11px] text-[var(--muted)]">دقائق متوقعة</div>
              <div className="num font-bold text-xl text-[var(--blue)] mt-0.5">{predMin}&apos;</div>
              {player.prediction && (
                <div className="text-[10px] text-[var(--muted)] num mt-0.5">
                  P(60+): {Math.round(player.prediction.minutes.p60Plus * 100)}%
                </div>
              )}
            </div>
          </div>

          {/* Upcoming 5 Fixtures (Clickable -> opens Fixture Forecast Detail) */}
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs font-bold text-[var(--muted)] mb-2">
              <span>المباريات القادمة · Next Fixtures</span>
              <span className="text-[11px] font-normal">اضغط على أي مباراة لعرض توقعاتها الكاملة</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5" dir="ltr">
              {player.upcomingFixtures.slice(0, 5).map((fx, i) => (
                <button
                  type="button"
                  key={`${fx.gw}-${i}`}
                  onClick={() => {
                    setTimelineFilter('all');
                    setSelectedItem({ kind: 'upcoming', gw: fx.gw, index: i });
                    setSubTab('matches');
                  }}
                  className={`fdr-${fx.fdr} rounded-lg py-1.5 px-0.5 sm:px-1 text-center text-[10px] sm:text-[11px] font-bold min-w-0 hover:brightness-110 transition`}
                >
                  <div className="num opacity-80 text-[9px] sm:text-[10px]">ج{fx.gw}</div>
                  <div className="truncate">
                    {fx.opponentShort} ({fx.isHome ? 'H' : 'A'})
                  </div>
                </button>
              ))}
              {player.upcomingFixtures.length === 0 && (
                <div className="col-span-5 text-xs text-[var(--muted)]">
                  لا توجد مباريات قادمة مجدولة حالياً.
                </div>
              )}
            </div>
          </div>

          {/* Sub-tabs via Labeled Dropdown */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)] w-full sm:w-auto">
              <span className="whitespace-nowrap shrink-0">القسم التفصيلي:</span>
              <select
                aria-label="القسم التفصيلي للاعب"
                value={subTab}
                onChange={(e) => setSubTab(e.target.value as ModalTab)}
                className="input-dark px-3 text-xs font-bold text-white flex-1 sm:min-w-[230px]"
              >
                <option value="model">التحليل الاحتمالي (10,000 محاكاة)</option>
                <option value="scenarios">محاكاة السيناريو والسقف الأقصى (Upside)</option>
                <option value="matches">المباريات والجدول ({reversedHistory.length + upcomingForecasts.length})</option>
                <option value="attack">الهجوم والتسديد</option>
                <option value="pass">الصناعة والتمريرات</option>
                <option value="dribble">المراوغة والبدني</option>
                <option value="defence">الدفاع</option>
                <option value="fpl">أرقام فانتازي</option>
              </select>
            </label>
          </div>

          {/* Probabilistic Prediction Engine & 10,000-MC Breakdown */}
          {subTab === 'scenarios' ? (() => {
            const mean = Math.max(0.5, xpNext);
            const std = Math.max(1.2, player.prediction?.monteCarlo?.stdDev ?? (ceiling - floor) / 2.6);
            const activeVal = scenario === 'floor' ? floor : scenario === 'upside' ? ceiling : mean;
            const minX = 0;
            const maxX = Math.max(ceiling + 4, Math.ceil(mean + std * 2.8));
            const W = 520;
            const H = 155;
            const padX = 22;
            const padTop = 24;
            const padBot = 22;
            const innerW = W - padX * 2;
            const innerH = H - padTop - padBot;
            const steps = 36;
            const pts: Array<{ x: number; y: number }> = [];
            let maxY = 0;
            for (let i = 0; i <= steps; i++) {
              const score = minX + ((maxX - minX) * i) / steps;
              const z = (score - mean) / std;
              const skew = z > 0 ? 0.82 : 1.2;
              const d = Math.exp(-0.5 * Math.pow(z * skew, 2));
              if (d > maxY) maxY = d;
              pts.push({ x: i / steps, y: d });
            }
            const norm = pts.map((p) => ({ x: p.x, y: maxY > 0 ? p.y / maxY : 0 }));
            const linePath = norm
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(padX + p.x * innerW).toFixed(1)} ${(padTop + (1 - p.y) * innerH).toFixed(1)}`)
              .join(' ');
            const areaPath = `${linePath} L ${(padX + innerW).toFixed(1)} ${(padTop + innerH).toFixed(1)} L ${padX.toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`;
            const ratio = Math.max(0.04, Math.min(0.96, (activeVal - minX) / Math.max(1, maxX - minX)));
            const activeX = padX + ratio * innerW;
            const activeIdx = Math.min(norm.length - 1, Math.max(0, Math.round(ratio * (norm.length - 1))));
            const activeY = padTop + (1 - (norm[activeIdx]?.y ?? 0.5)) * innerH;
            const p5 = player.prediction?.monteCarlo?.p5Plus;
            const p10 = player.prediction?.monteCarlo?.p10Plus;
            const own = player.selectedByPercent;
            const riskTag = own >= 35 ? 'مخاطرة منخفضة (قالب)' : own >= 15 ? 'فارق متوسط' : 'فارق هجومي (Differential)';
            return (
              <div className="mt-3 surface-sub p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-xs sm:text-sm text-white">محاكاة سقف النقاط (مدمجة)</h4>
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0F14] border border-white/[0.08]">
                    {(
                      [
                        { key: 'floor', label: 'الحد الأدنى' },
                        { key: 'expected', label: 'المتوقع' },
                        { key: 'upside', label: 'السقف الأقصى' },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setScenario(s.key)}
                        className={`px-2.5 min-h-[34px] rounded-md text-[11px] font-bold cursor-pointer transition ${
                          scenario === s.key
                            ? 'bg-[#10B981] text-[#05140E]'
                            : 'text-[var(--muted)] hover:text-white'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="py-1.5 border-e border-white/[0.08]">
                    <div className="text-[10.5px] text-[var(--muted)]">الأدنى (P10)</div>
                    <div dir="ltr" className="num font-bold text-base text-slate-200 tabular-nums">{floor}</div>
                  </div>
                  <div className="py-1.5 border-e border-white/[0.08]">
                    <div className="text-[10.5px] text-[var(--muted)]">المتوقع (xP)</div>
                    <div dir="ltr" className="num font-black text-base text-[#10B981] tabular-nums">{xpNext}</div>
                  </div>
                  <div className="py-1.5">
                    <div className="text-[10.5px] text-[var(--muted)]">السقف (P90)</div>
                    <div dir="ltr" className="num font-bold text-base text-[#F59E0B] tabular-nums">{ceiling}</div>
                  </div>
                </div>
                <div dir="ltr" className="w-full">
                  <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto overflow-visible">
                    <defs>
                      <linearGradient id="playerUpsideGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
                        <stop offset="100%" stopColor="#10B981" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    <line x1={padX} y1={padTop + innerH} x2={padX + innerW} y2={padTop + innerH} stroke="rgba(255,255,255,0.1)" />
                    <path d={areaPath} fill="url(#playerUpsideGrad)" />
                    <path d={linePath} fill="none" stroke="#10B981" strokeWidth="2.5" strokeLinecap="round" />
                    <line x1={activeX} y1={activeY} x2={activeX} y2={padTop + innerH} stroke={scenario === 'upside' ? '#F59E0B' : '#10B981'} strokeDasharray="4 3" />
                    <circle cx={activeX} cy={activeY} r="5.5" fill={scenario === 'upside' ? '#F59E0B' : '#10B981'} stroke="#111827" strokeWidth="2" />
                    <text x={Math.min(W - 46, Math.max(46, activeX))} y={Math.max(14, activeY - 10)} textAnchor="middle" fill={scenario === 'upside' ? '#FCD34D' : '#34D399'} fontSize="12" fontWeight="700" className="num">
                      {activeVal.toFixed(1)} pts
                    </text>
                  </svg>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-white/[0.08] text-[var(--muted)]">
                  <span>التصنيف: <strong className="text-white">{riskTag}</strong> ({own.toFixed(1)}%)</span>
                  {typeof p5 === 'number' && (
                    <span dir="ltr" className="num tabular-nums">
                      P(5+): <strong className="text-[#10B981]">{Math.round(p5 * 100)}%</strong>
                      {typeof p10 === 'number' && <> · P(10+): <strong className="text-[#F59E0B]">{Math.round(p10 * 100)}%</strong></>}
                    </span>
                  )}
                </div>
              </div>
            );
          })() : subTab === 'model' ? (
            <div className="mt-3 space-y-3">
              {player.prediction ? (
                <>
                  {/* Additive Expected Points Decomposition */}
                  <div className="surface-sub p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-xs text-[var(--accent)]">
                        تفكيك النقاط المتوقعة حسب القواعد الرسمية (Additive Components)
                      </h4>
                      <span className="num text-[11px] text-[var(--muted)]">
                        Raw Model {player.prediction.rawModelXp.toFixed(2)} · Official ep_next {player.prediction.officialEpNext.toFixed(2)} · Calibrated{' '}
                        <b className="text-white">{player.prediction.calibratedXp.toFixed(2)}</b>
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      <StatMiniCard label="نقاط الظهور (App)" value={`+${player.prediction.components.appearance.toFixed(2)}`} />
                      <StatMiniCard
                        label={`الأهداف (E[G]=${player.prediction.components.expectedGoals.toFixed(2)})`}
                        value={`+${player.prediction.components.goals.toFixed(2)}`}
                        highlight={player.prediction.components.goals >= 1}
                      />
                      <StatMiniCard
                        label={`الأسيست (E[A]=${player.prediction.components.expectedAssists.toFixed(2)})`}
                        value={`+${player.prediction.components.assists.toFixed(2)}`}
                      />
                      <StatMiniCard
                        label="الشباك النظيفة (CS)"
                        value={`+${player.prediction.components.cleanSheet.toFixed(2)}`}
                        highlight={player.prediction.components.cleanSheet >= 1}
                      />
                      <StatMiniCard
                        label={`البونص (BPS ${player.prediction.bonus.expectedBps.toFixed(1)})`}
                        value={`+${player.prediction.components.bonus.toFixed(2)}`}
                      />
                      <StatMiniCard
                        label={`دفاعية (P=${Math.round(player.prediction.components.defConProb * 100)}%)`}
                        value={`+${player.prediction.components.defensiveContribution.toFixed(2)}`}
                      />
                      <StatMiniCard
                        label={`تصديات (E[S]=${player.prediction.components.expectedSaves.toFixed(1)})`}
                        value={`+${player.prediction.components.saves.toFixed(2)}`}
                      />
                      <StatMiniCard
                        label="خصومات (GC + بطاقات)"
                        value={`-${player.prediction.components.deductions.toFixed(2)}`}
                      />
                    </div>
                  </div>

                  {/* Decoupled Engine Signals & Opta Tactical Matchup */}
                  <div className="surface-sub p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-xs text-[var(--gold)]">
                        مؤشرات القرار المفصولة والتطابق التكتيكي (Decoupled Signals &amp; Matchup)
                      </h4>
                      {player.prediction.tacticalMatchup && (
                        <span className="num text-[11px] font-bold text-[var(--accent)]">
                          معامل التطابق ×{player.prediction.tacticalMatchup.matchupFactor.toFixed(2)} · هشاشة الخصم{' '}
                          {player.prediction.tacticalMatchup.oppVulnerabilityScore}/100
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                      <StatMiniCard
                        label="الموثوقية (Reliability)"
                        value={`${Math.round(player.prediction.reliabilityScore)}/99`}
                      />
                      <StatMiniCard
                        label={`السقف (${player.prediction.ceilingPts.toFixed(1)} pts)`}
                        value={`${Math.round(player.prediction.ceilingScore)}/99`}
                      />
                      <StatMiniCard
                        label="تهديد الدور (Threat)"
                        value={`${Math.round(player.prediction.roleAdjustedThreat)}/99`}
                      />
                      <StatMiniCard
                        label="الزخم (Momentum)"
                        value={`${Math.round(player.prediction.momentumIndex)}/99`}
                      />
                      <StatMiniCard
                        label="تقييم القيادة (Captain)"
                        value={player.prediction.captainScore.toFixed(2)}
                        highlight
                      />
                    </div>
                    {player.prediction.tacticalMatchup && (
                      <div className="text-[11px] text-[var(--muted)] bg-black/25 rounded px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
                        <span>{player.prediction.tacticalMatchup.styleSummary}</span>
                        <span className="num">
                          هجومي ×{player.prediction.tacticalMatchup.matchupFactor.toFixed(2)} · شباك ×
                          {player.prediction.tacticalMatchup.csMatchupFactor.toFixed(2)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Playing Time Model + Bonus Distribution */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="surface-sub p-3.5 space-y-2">
                      <h4 className="font-bold text-xs text-[var(--blue)]">
                        نموذج وقت اللعب المستقل (Playing-Time Probabilities)
                      </h4>
                      <div className="grid grid-cols-3 gap-1.5">
                        <StatMiniCard label="P(أساسي Start)" value={`${Math.round(player.prediction.minutes.pStart * 100)}%`} highlight />
                        <StatMiniCard label="P(60+ دقيقة)" value={`${Math.round(player.prediction.minutes.p60Plus * 100)}%`} />
                        <StatMiniCard label="P(مشاركة كبديل)" value={`${Math.round(player.prediction.minutes.pSub * 100)}%`} />
                        <StatMiniCard label="P(تبديل <60')" value={`${Math.round(player.prediction.minutes.pEarlySub * 100)}%`} />
                        <StatMiniCard label="P(عدم اللعب)" value={`${Math.round(player.prediction.minutes.pNoPlay * 100)}%`} />
                        <StatMiniCard label="المتوقع E[Min]" value={`${player.prediction.minutes.expectedMinutes.toFixed(1)}'`} />
                      </div>
                    </div>

                    <div className="surface-sub p-3.5 space-y-2">
                      <h4 className="font-bold text-xs text-[var(--gold)]">
                        توزيع احتمالات البونص (BPS Ranks) &amp; قوة Dixon-Coles
                      </h4>
                      <div className="grid grid-cols-4 gap-1.5">
                        <StatMiniCard label="0 Bonus" value={`${Math.round(player.prediction.bonus.p0 * 100)}%`} />
                        <StatMiniCard label="1 Bonus" value={`${Math.round(player.prediction.bonus.p1 * 100)}%`} />
                        <StatMiniCard label="2 Bonus" value={`${Math.round(player.prediction.bonus.p2 * 100)}%`} />
                        <StatMiniCard label="3 Bonus" value={`${Math.round(player.prediction.bonus.p3 * 100)}%`} highlight />
                      </div>
                      {player.prediction.fixtureEstimates.length > 0 && (
                        <div className="space-y-1 pt-1">
                          {player.prediction.fixtureEstimates.map((fx, i) => (
                            <div key={i} className="flex items-center justify-between text-[11px] bg-black/25 px-2.5 py-1.5 rounded num">
                              <span className="latin font-bold text-white">
                                vs {fx.opponentShort} ({fx.isHome ? 'H' : 'A'})
                              </span>
                              <span className="text-[var(--muted)]">
                                Team xG <b className="text-[var(--accent)]">{fx.lambdaTeam}</b> · Opp xG{' '}
                                <b className="text-[var(--red)]">{fx.lambdaOpp}</b> · CS{' '}
                                <b className="text-white">{Math.round(fx.teamCsProb * 100)}%</b>
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 10,000 Monte Carlo Distribution */}
                  <div className="surface-sub p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-xs text-white">
                        توزيع محاكاة مونت كارلو ({player.prediction.monteCarlo.trials.toLocaleString()} محاكاة)
                      </h4>
                      <div className="flex flex-wrap gap-2 text-[11px] num">
                        <span className="text-[var(--muted)]">0 نقاط: <b className="text-white">{Math.round(player.prediction.monteCarlo.p0 * 100)}%</b></span>
                        <span className="text-[var(--muted)]">2+ نقاط: <b className="text-[var(--blue)]">{Math.round(player.prediction.monteCarlo.p2Plus * 100)}%</b></span>
                        <span className="text-[var(--muted)]">5+ نقاط: <b className="text-[var(--accent)]">{Math.round(player.prediction.monteCarlo.p5Plus * 100)}%</b></span>
                        <span className="text-[var(--muted)]">10+ نقاط: <b className="text-[var(--gold)]">{Math.round(player.prediction.monteCarlo.p10Plus * 100)}%</b></span>
                        <span className="text-[var(--muted)]">15+ نقطة: <b className="text-white">{Math.round(player.prediction.monteCarlo.p15Plus * 100)}%</b></span>
                      </div>
                    </div>
                    <MonteCarloHistogram histogram={player.prediction.monteCarlo.histogram} />
                    <div className="flex flex-wrap justify-between gap-2 text-[11px] text-[var(--muted)] num pt-1 border-t border-[var(--line)]">
                      <span>الحد الأدنى (P10): <b className="text-white">{player.prediction.monteCarlo.q10}</b></span>
                      <span>P25: <b className="text-white">{player.prediction.monteCarlo.q25}</b></span>
                      <span>الوسيط: <b className="text-[var(--accent)]">{player.prediction.monteCarlo.median}</b></span>
                      <span>P75: <b className="text-white">{player.prediction.monteCarlo.q75}</b></span>
                      <span>الحد الأعلى (P90): <b className="text-[var(--gold)]">{player.prediction.monteCarlo.q90}</b></span>
                      <span>التشتت (SD): <b className="text-white">{player.prediction.monteCarlo.stdDev}</b></span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="surface-sub p-6 text-center text-xs text-[var(--muted)]">
                  بيانات المحاكاة غير مرفقة لهذا اللاعب حالياً.
                </div>
              )}
            </div>
          ) : subTab === 'matches' ? (
            <div className="mt-3 space-y-3">
              {loading ? (
                <div className="surface-sub p-8 text-center text-xs text-[var(--muted)] flex flex-col items-center gap-2">
                  <Activity size={20} className="animate-spin text-[var(--accent)]" />
                  جاري جلب سجل النقاط الرسمي، إحصائيات Opta الكاملة، وتوقعات المباريات القادمة...
                </div>
              ) : unifiedTimeline.length === 0 ? (
                <div className="surface-sub p-6 text-center text-xs text-[var(--muted)]">
                  لا توجد مباريات منتهية أو مجدولة لهذا اللاعب حالياً.
                </div>
              ) : (
                <>
                  {/* Timeline Filter & Prev/Next Match Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex gap-1.5">
                      {(
                        [
                          ['all', `الكل (${reversedHistory.length + upcomingForecasts.length})`],
                          ['played', `منتهية ومباشرة (${reversedHistory.length})`],
                          ['upcoming', `قادمة ومؤجلة (${upcomingForecasts.length})`],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          onClick={() => setTimelineFilter(k)}
                          className={`btn-ghost px-2.5 py-1 text-[11px] whitespace-nowrap ${
                            timelineFilter === k ? 'active' : ''
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        disabled={activeTimelineIdx <= 0}
                        onClick={() => selectTimelineByIdx(activeTimelineIdx - 1)}
                        className="btn-ghost px-2.5 py-1 text-[11px] inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                      >
                        <ChevronRight size={13} />
                        المباراة التالية
                      </button>
                      <button
                        disabled={activeTimelineIdx >= unifiedTimeline.length - 1}
                        onClick={() => selectTimelineByIdx(activeTimelineIdx + 1)}
                        className="btn-ghost px-2.5 py-1 text-[11px] inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                      >
                        المباراة السابقة
                        <ChevronLeft size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Mobile Timeline List (Zero Horizontal Scroll) */}
                  <div className="md:hidden max-h-[260px] overflow-y-auto border border-[var(--line)] rounded-xl divide-y divide-[var(--line)]">
                    {unifiedTimeline.map((entry, idx) => {
                      const isSelected = idx === activeTimelineIdx;
                      if (entry.kind === 'upcoming') {
                        const f = entry.forecast;
                        const isPost = f.status === 'postponed' || f.status === 'cancelled';
                        return (
                          <button
                            key={entry.key}
                            onClick={() => selectTimelineByIdx(idx)}
                            className={`w-full text-start p-3 flex items-center justify-between gap-2 transition ${
                              isSelected ? 'bg-[var(--blue)]/15' : 'hover:bg-white/[0.03]'
                            }`}
                          >
                            <div>
                              <div className="text-xs font-bold text-white">
                                <span className="num text-[var(--blue)] me-1.5">الجولة {f.gw}</span>
                                <span className="latin">{f.opponentShort}</span>{' '}
                                <span className="text-[var(--muted)]">({f.isHome ? 'ملعبه' : 'خارج'})</span>
                              </div>
                              <div className="text-[11px] text-[var(--muted)] mt-0.5 num">
                                {isPost ? 'مؤجلة' : `قادمة · صعوبة ${f.fdr} · ${f.minutes.expectedMinutes.toFixed(0)}د`}
                              </div>
                            </div>
                            <div className="text-end num shrink-0">
                              <div className="font-black text-xs text-[var(--gold)]">
                                {f.calibratedXp.toFixed(2)} متوقع
                              </div>
                              <div className="text-[10px] text-[var(--muted)]">
                                شباك نظيفة {Math.round(f.teamCsProb * 100)}%
                              </div>
                            </div>
                          </button>
                        );
                      }
                      const m = entry.match;
                      return (
                        <button
                          key={entry.key}
                          onClick={() => selectTimelineByIdx(idx)}
                          className={`w-full text-start p-3 flex items-center justify-between gap-2 transition ${
                            isSelected ? 'bg-[var(--accent)]/12' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          <div>
                            <div className="text-xs font-bold text-white">
                              <span className="num me-1.5">الجولة {m.round}</span>
                              <span className="latin">{m.opponentShort}</span>{' '}
                              <span className="text-[var(--muted)]">({m.wasHome ? 'ملعبه' : 'خارج'})</span>
                            </div>
                            <div className="text-[11px] text-[var(--muted)] mt-0.5 num">
                              {m.minutes}د · أهداف {m.goalsScored} · صناعة {m.assists}
                            </div>
                          </div>
                          <div className="text-end num shrink-0">
                            <div className="font-black text-xs text-[var(--accent)]">
                              {m.totalPoints} نقطة
                            </div>
                            <div className="text-[10px] text-[var(--muted)]">
                              بونص {m.bonus}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Unified Selectable Timeline Table (Desktop) */}
                  <div className="hidden md:block table-wrap max-h-[240px] overflow-y-auto border border-[var(--line)] rounded-xl">
                    <table>
                      <thead>
                        <tr>
                          <th>الجولة</th>
                          <th>الخصم والنتيجة</th>
                          <th>الحالة</th>
                          <th className="num">دق / E[Min]</th>
                          <th className="num">النقاط / xP</th>
                          <th className="num">G / A</th>
                          <th className="num">xG / xA</th>
                          <th className="num">DefCon / CS%</th>
                          <th className="num">BPS / Bonus</th>
                        </tr>
                      </thead>
                      <tbody>
                        {unifiedTimeline.map((entry, idx) => {
                          const isSelected = idx === activeTimelineIdx;
                          if (entry.kind === 'upcoming') {
                            const f = entry.forecast;
                            const isPost = f.status === 'postponed' || f.status === 'cancelled';
                            return (
                              <tr
                                key={entry.key}
                                onClick={() => selectTimelineByIdx(idx)}
                                className={`cursor-pointer transition ${
                                  isSelected ? 'bg-[var(--blue)]/15' : 'hover:bg-white/[0.03]'
                                }`}
                              >
                                <td className="num font-bold text-[var(--blue)]">الجولة {f.gw}</td>
                                <td className="latin text-xs whitespace-nowrap" dir="ltr">
                                  <span className="font-bold text-white">{f.opponentShort}</span>{' '}
                                  <span className="text-[var(--muted)]">({f.isHome ? 'H' : 'A'})</span>
                                </td>
                                <td className="text-[11px]">
                                  <span className={isPost ? 'text-[var(--red)] font-bold' : 'text-[var(--blue)]'}>
                                    {isPost ? 'مؤجلة' : `قادمة · صعوبة ${f.fdr}`}
                                  </span>
                                </td>
                                <td className="num text-[var(--muted)]">
                                  {f.minutes.expectedMinutes.toFixed(0)}&apos;
                                </td>
                                <td className="num font-black text-[var(--gold)]">
                                  {f.calibratedXp.toFixed(2)} xP
                                </td>
                                <td className="num text-[var(--muted)]">—</td>
                                <td className="num text-xs text-[var(--muted)]">
                                  {f.components.expectedGoals.toFixed(2)} / {f.components.expectedAssists.toFixed(2)}
                                </td>
                                <td className="num text-xs">
                                  {Math.round(f.teamCsProb * 100)}% CS
                                </td>
                                <td className="num text-xs text-[var(--muted)]">
                                  +{f.components.bonus.toFixed(2)}
                                </td>
                              </tr>
                            );
                          }

                          const m = entry.match;
                          const sc =
                            m.teamScore !== null &&
                            m.teamScore !== undefined &&
                            m.opponentScore !== null &&
                            m.opponentScore !== undefined
                              ? `${m.teamScore}-${m.opponentScore}`
                              : '—';
                          return (
                            <tr
                              key={entry.key}
                              onClick={() => selectTimelineByIdx(idx)}
                              className={`cursor-pointer transition ${
                                isSelected ? 'bg-[var(--accent)]/12' : 'hover:bg-white/[0.03]'
                              }`}
                            >
                              <td className="num font-bold text-white">الجولة {m.round}</td>
                              <td className="latin text-xs whitespace-nowrap" dir="ltr">
                                <span className="font-bold text-white">{m.opponentShort}</span>{' '}
                                <span className="text-[var(--muted)]">({m.wasHome ? 'H' : 'A'})</span>{' '}
                                <span className="text-[var(--gold)] font-bold num">{sc}</span>
                              </td>
                              <td className="text-[11px]">
                                <span className={m.isLive ? 'text-[var(--accent)] font-black' : 'text-[var(--muted)]'}>
                                  {m.isLive ? 'مباشر' : 'نهائية'}
                                </span>
                              </td>
                              <td className="num">{m.minutes}&apos;</td>
                              <td className="num font-black text-[var(--accent)]">
                                {m.totalPoints} pts
                              </td>
                              <td className="num">
                                {m.goalsScored} / {m.assists}
                              </td>
                              <td className="num text-xs">
                                {m.xg.toFixed(2)} / {m.xa.toFixed(2)}
                              </td>
                              <td className="num text-xs">
                                {m.defensiveContributions ?? '—'}
                              </td>
                              <td className="num text-xs">
                                {m.bps} / {m.bonus}
                                {m.isProvisionalBonus ? '*' : ''}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Status-Aware Selected Fixture Detail */}
                  {selectedMatch && (
                    <MatchFullScorecard
                      match={selectedMatch}
                      shotsInMatch={shotsBySelectedGw}
                      playerPos={player.pos}
                      clubShort={player.club}
                    />
                  )}
                  {selectedForecast && (
                    <UpcomingFixtureForecastCard
                      forecast={selectedForecast}
                      clubShort={player.club}
                    />
                  )}
                </>
              )}
            </div>
          ) : (
            /* Season Summary Stat Grid */
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-sm">
              {statGrid.map(([lbl, val]) => (
                <div key={lbl} className="surface-sub p-2.5">
                  <div className="text-[11px] text-[var(--muted)] truncate">{lbl}</div>
                  <div className="num font-bold text-white mt-0.5">{String(val)}</div>
                </div>
              ))}
            </div>
          )}

          {/* Heatmap / Shot Map + GW Match History Bars */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
            <div className="surface-sub p-3 min-w-0">
              <div className="flex items-center justify-between gap-2 mb-2">
                <h4 className="font-bold text-xs sm:text-sm text-white text-start">الخريطة الحرارية والتسديدات</h4>
                <span className="text-[10.5px] text-[var(--muted)] whitespace-nowrap">الموسم الكامل</span>
              </div>
              {loading ? (
                <div className="h-[135px] rounded-xl bg-white/5 animate-pulse" />
              ) : (
                <PlayerHeatmapPitch shots={summary?.shots || []} compact />
              )}
            </div>

            <div className="surface-sub p-3 min-w-0">
              <div className="flex items-center justify-between mb-2">
                <h4 className="font-bold text-sm">النقاط حسب الجولة · Match History</h4>
                <span className="text-[11px] text-[var(--muted)]">آخر الجولات</span>
              </div>
              {loading ? (
                <div className="h-[135px] rounded-xl bg-white/5 animate-pulse" />
              ) : (
                <PlayerGwBars history={summary?.history || []} />
              )}
            </div>
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap gap-2 mt-4 pt-3 border-t border-[var(--line)]">
            <button
              onClick={() => {
                onAddCompare(player.id);
                onClose();
              }}
              className="btn-accent px-4 py-2 text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <GitCompare size={15} />
              إضافة للمقارنة
            </button>
            <button
              onClick={() => onToggleWatchlist(player.id)}
              className="btn-ghost px-4 py-2 text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Star size={15} className={isWatchlisted ? 'text-[var(--gold)] fill-[var(--gold)]' : ''} />
              {isWatchlisted ? 'في قائمة المتابعة' : 'أضف للمتابعة'}
            </button>
            <button
              onClick={() => {
                onSimulateTransferIn(player.id);
                onClose();
              }}
              className="btn-ghost px-4 py-2 text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeftRight size={15} />
              شراء في المحاكي
            </button>
            <button
              onClick={() => {
                onSimulateTransferOut(player.id);
                onClose();
              }}
              className="btn-ghost px-4 py-2 text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              بيع في المحاكي
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

