// FPL EDGE — Official Points & ESPN Live Scoring Overlay Engine
import type {
  FixtureItem,
  Player,
  PositionCode,
  TeamInfo,
} from '../src/types/fpl.ts';
import {
  buildTeamMappings,
  fetchEspnRawSummaryForLiveScoring,
  fetchEspnScoreboardWindow,
  fetchEspnTeamsDirectory,
  normalizeEspnStatus,
  type RawEspnEvent,
} from './espnProvider.ts';

export interface PointsBreakdownInput {
  pos: PositionCode;
  minutes: number;
  goalsScored: number;
  assists: number;
  cleanSheets: number;
  goalsConceded: number;
  bonus: number;
  defensiveContribution: number;
  saves: number;
  ownGoals: number;
  penaltiesSaved: number;
  penaltiesMissed: number;
  yellowCards: number;
  redCards: number;
}

export interface OfficialPointsBreakdown {
  appearance: number;
  goals: number;
  assists: number;
  cleanSheet: number;
  bonus: number;
  defensiveContribution: number;
  saves: number;
  ownGoals: number;
  penaltiesSaved: number;
  penaltiesMissed: number;
  goalsConcededDeduct: number;
  yellowCardsDeduct: number;
  redCardsDeduct: number;
  total: number;
}

export function computeOfficialFplPointsBreakdown(
  input: PointsBreakdownInput
): OfficialPointsBreakdown {
  const appearance = input.minutes >= 60 ? 2 : input.minutes > 0 ? 1 : 0;
  const goalMultiplier =
    input.pos === 'GKP' || input.pos === 'DEF' ? 6 : input.pos === 'MID' ? 5 : 4;
  const goals = input.goalsScored * goalMultiplier;
  const assists = input.assists * 3;
  const csMultiplier =
    input.pos === 'GKP' || input.pos === 'DEF' ? 4 : input.pos === 'MID' ? 1 : 0;
  const cleanSheet = input.cleanSheets * csMultiplier;
  const bonus = input.bonus;
  const defConThreshold = input.pos === 'DEF' ? 10 : 12;
  const defensiveContribution =
    input.pos !== 'GKP' && input.defensiveContribution >= defConThreshold ? 2 : 0;
  const saves = input.pos === 'GKP' ? Math.floor(input.saves / 3) : 0;
  const ownGoals = -(input.ownGoals * 2);
  const penaltiesSaved = input.pos === 'GKP' ? input.penaltiesSaved * 5 : 0;
  const penaltiesMissed = -(input.penaltiesMissed * 2);
  const goalsConcededDeduct =
    input.pos === 'GKP' || input.pos === 'DEF'
      ? -Math.floor(input.goalsConceded / 2)
      : 0;
  const yellowCardsDeduct = -input.yellowCards;
  const redCardsDeduct = -(input.redCards * 3);

  const total =
    appearance +
    goals +
    assists +
    cleanSheet +
    bonus +
    defensiveContribution +
    saves +
    ownGoals +
    penaltiesSaved +
    penaltiesMissed +
    goalsConcededDeduct +
    yellowCardsDeduct +
    redCardsDeduct;

  return {
    appearance,
    goals,
    assists,
    cleanSheet,
    bonus,
    defensiveContribution,
    saves,
    ownGoals,
    penaltiesSaved,
    penaltiesMissed,
    goalsConcededDeduct,
    yellowCardsDeduct,
    redCardsDeduct,
    total,
  };
}

function normalizeNameToken(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchEspnAthleteToFplPlayer(
  athleteName: string,
  clubPlayers: Player[]
): Player | null {
  const normTarget = normalizeNameToken(athleteName);
  if (!normTarget) return null;

  // 1. Exact full name or webName match
  for (const p of clubPlayers) {
    if (
      normalizeNameToken(p.fullName) === normTarget ||
      normalizeNameToken(p.webName) === normTarget
    ) {
      return p;
    }
  }

  // 2. Last name + first initial or full token overlap
  const targetParts = normTarget.split(' ').filter((x) => x.length >= 2);
  const targetLast = targetParts[targetParts.length - 1] || normTarget;
  const targetFirst = targetParts[0] || '';

  let best: Player | null = null;
  let bestScore = 0;

  for (const p of clubPlayers) {
    const fn = normalizeNameToken(p.fullName);
    const wn = normalizeNameToken(p.webName);
    const fnParts = fn.split(' ').filter((x) => x.length >= 2);
    let score = 0;
    if (wn === targetLast) score += 4;
    if (fnParts[fnParts.length - 1] === targetLast) score += 4;
    if (targetFirst && fnParts[0]?.startsWith(targetFirst[0])) score += 2;
    if (targetFirst && fnParts[0] === targetFirst) score += 3;
    for (const tp of targetParts) {
      if (tp.length >= 3 && fn.includes(tp)) score += 1.5;
    }
    if (score > bestScore && score >= 4) {
      bestScore = score;
      best = p;
    }
  }

  return best;
}

function parseClockMinute(clockStr: string): number {
  const m = String(clockStr || '').match(/(\d+)/);
  return m ? Math.min(90, Math.max(1, Number(m[1]))) : 0;
}

export interface LivePlayerOverlayResult {
  gw: number;
  liveMatchesCount: number;
  provisionalCount: number;
  espnWindowDates: string[];
  playerOverlayById: Map<number, NonNullable<Player['liveStatus']> & {
    breakdown: OfficialPointsBreakdown;
    opponentTeamId: number;
    opponentShort: string;
    wasHome: boolean;
    teamScore: number | null;
    opponentScore: number | null;
    xg: number;
    xa: number;
    shots: number;
    shotsOnTarget: number;
    yellowCards: number;
    redCards: number;
    ownGoals: number;
    goalsConceded: number;
  }>;
}

export async function computeEspnLiveMatchOverlays(params: {
  teams: TeamInfo[];
  players: Player[];
  fixtures: FixtureItem[];
  matchesByGw: Map<number, Array<Record<string, string>>>;
  currentGw: number;
  nextGw: number;
  forceRefresh?: boolean;
}): Promise<LivePlayerOverlayResult> {
  const { teams, players, fixtures, matchesByGw, currentGw, nextGw, forceRefresh = false } = params;
  const playerOverlayById = new Map<
    number,
    LivePlayerOverlayResult['playerOverlayById'] extends Map<number, infer V> ? V : never
  >();

  const [{ teams: espnTeams }, sbWindow] = await Promise.all([
    fetchEspnTeamsDirectory(),
    fetchEspnScoreboardWindow(forceRefresh),
  ]);

  const { fplByEspnId } = buildTeamMappings(teams, espnTeams, [], sbWindow.events);
  const teamByCode = new Map(teams.map((t) => [t.code, t]));

  // Build lookup of finished Core matches for currentGw/nextGw so we only overlay
  // LIVE matches OR matches that finished on ESPN before Core Insights CSV processed them
  const coreFinishedKeys = new Set<string>();
  for (const gw of [currentGw, nextGw]) {
    for (const row of matchesByGw.get(gw) || []) {
      const fin = row.finished === 'True' || row.finished === 'true';
      const hc = teamByCode.get(Number(row.home_team));
      const ac = teamByCode.get(Number(row.away_team));
      if (fin && hc && ac) {
        coreFinishedKeys.add(`${hc.id}:${ac.id}`);
      }
    }
  }

  const targetEvents: Array<{
    ev: RawEspnEvent;
    homeTeam: TeamInfo;
    awayTeam: TeamInfo;
    gw: number;
  }> = [];

  for (const ev of sbWindow.events) {
    const hTeam = fplByEspnId.get(ev.homeTeamId);
    const aTeam = fplByEspnId.get(ev.awayTeamId);
    if (!hTeam || !aTeam) continue;

    const isLive = ev.normalizedStatus === 'live';
    const isFreshPost =
      ev.normalizedStatus === 'finished' && !coreFinishedKeys.has(`${hTeam.id}:${aTeam.id}`);
    if (!isLive && !isFreshPost) continue;

    const matchedFix = fixtures.find(
      (f) =>
        f.teamH === hTeam.id &&
        f.teamA === aTeam.id &&
        f.event !== null &&
        f.event >= Math.max(1, currentGw) &&
        f.event <= Math.min(38, nextGw + 1)
    );
    const gw = matchedFix?.event ?? (isLive ? nextGw : currentGw);
    targetEvents.push({ ev, homeTeam: hTeam, awayTeam: aTeam, gw });
  }

  if (targetEvents.length === 0) {
    return {
      gw: currentGw,
      liveMatchesCount: 0,
      provisionalCount: 0,
      espnWindowDates: sbWindow.datesQueried,
      playerOverlayById,
    };
  }

  const playersByTeamId = new Map<number, Player[]>();
  for (const p of players) {
    const arr = playersByTeamId.get(p.teamId);
    if (arr) arr.push(p);
    else playersByTeamId.set(p.teamId, [p]);
  }

  const summaries = await Promise.all(
    targetEvents.map(async (item) => ({
      ...item,
      raw: await fetchEspnRawSummaryForLiveScoring(item.ev.id, forceRefresh),
    }))
  );

  let liveMatchesCount = 0;

  for (const { ev, homeTeam, awayTeam, gw, raw } of summaries) {
    if (!raw) continue;
    const header = (raw.header as Record<string, unknown> | undefined) || {};
    const comp = ((header.competitions as Array<Record<string, unknown>> | undefined) || [])[0] || {};
    const statusObj = comp.status as {
      displayClock?: string;
      type?: { name?: string; state?: string; completed?: boolean; description?: string; shortDetail?: string };
    } | undefined;
    const normStatus = normalizeEspnStatus(statusObj);
    const isLive = normStatus === 'live';
    if (isLive) liveMatchesCount++;

    const matchClock =
      statusObj?.type?.shortDetail || statusObj?.displayClock || ev.statusDetail || (isLive ? 'LIVE' : 'FT');
    const currentMatchMinute = isLive
      ? Math.max(1, parseClockMinute(statusObj?.displayClock || statusObj?.type?.shortDetail || '45'))
      : 90;

    // Parse substitution & penalty events from keyEvents
    const subOffMinuteByAthleteId = new Map<string, number>();
    const subOnMinuteByAthleteId = new Map<string, number>();
    const penSavedByAthleteId = new Map<string, number>();
    const penMissedByAthleteId = new Map<string, number>();

    const keyEvents = (raw.keyEvents as Array<Record<string, unknown>> | undefined) || [];
    for (const ke of keyEvents) {
      const typeText = String((ke.type as { text?: string } | undefined)?.text || '').toLowerCase();
      const clockMin = parseClockMinute(
        String((ke.clock as { displayValue?: string } | undefined)?.displayValue || '')
      );
      const participants = (ke.participants as Array<{ athlete?: { id?: string } }> | undefined) || [];
      if (typeText.includes('substitution') && clockMin > 0) {
        const offId = participants[0]?.athlete?.id ? String(participants[0].athlete.id) : null;
        const onId = participants[1]?.athlete?.id ? String(participants[1].athlete.id) : null;
        if (offId) subOffMinuteByAthleteId.set(offId, clockMin);
        if (onId) subOnMinuteByAthleteId.set(onId, clockMin);
      } else if (typeText.includes('penalty') && typeText.includes('saved')) {
        for (const pt of participants) {
          if (pt.athlete?.id) {
            const id = String(pt.athlete.id);
            penSavedByAthleteId.set(id, (penSavedByAthleteId.get(id) || 0) + 1);
          }
        }
      } else if (typeText.includes('penalty') && typeText.includes('miss')) {
        if (participants[0]?.athlete?.id) {
          const id = String(participants[0].athlete.id);
          penMissedByAthleteId.set(id, (penMissedByAthleteId.get(id) || 0) + 1);
        }
      }
    }

    const homeScore = ev.homeScore ?? 0;
    const awayScore = ev.awayScore ?? 0;

    interface StagedLivePlayer {
      fplPlayer: Player;
      wasHome: boolean;
      opponentTeam: TeamInfo;
      teamScore: number;
      oppScore: number;
      minutes: number;
      goals: number;
      assists: number;
      cleanSheet: number;
      goalsConceded: number;
      saves: number;
      ownGoals: number;
      penSaved: number;
      penMissed: number;
      yellowCards: number;
      redCards: number;
      shots: number;
      shotsOnTarget: number;
      bps: number;
    }

    const stagedMatchPlayers: StagedLivePlayer[] = [];
    const rawRosters = (raw.rosters as Array<Record<string, unknown>> | undefined) || [];

    for (const rGroup of rawRosters) {
      const rTeamId = String((rGroup.team as { id?: string } | undefined)?.id || '');
      const fplClub = fplByEspnId.get(rTeamId);
      if (!fplClub) continue;
      const wasHome = fplClub.id === homeTeam.id;
      const oppClub = wasHome ? awayTeam : homeTeam;
      const teamScore = wasHome ? homeScore : awayScore;
      const oppScore = wasHome ? awayScore : homeScore;
      const clubPool = playersByTeamId.get(fplClub.id) || [];

      const entries = (rGroup.roster as Array<Record<string, unknown>> | undefined) || [];
      for (const entry of entries) {
        const athlete = (entry.athlete as { id?: string; displayName?: string } | undefined) || {};
        const aid = String(athlete.id || '');
        const statsArr = (entry.stats as Array<{ name?: string; value?: unknown }> | undefined) || [];
        const statVal = (name: string) => {
          const hit = statsArr.find((s) => s.name === name);
          const n = hit ? Number(hit.value) : 0;
          return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
        };

        const appearances = statVal('appearances');
        const starter = Boolean(entry.starter);
        const subbedIn = Boolean(entry.subbedIn) || statVal('subIns') > 0;
        if (!starter && !subbedIn && appearances === 0) continue;

        let minutes = 0;
        if (starter) {
          const offMin = subOffMinuteByAthleteId.get(aid);
          minutes = offMin ? Math.min(currentMatchMinute, offMin) : currentMatchMinute;
        } else {
          const onMin = subOnMinuteByAthleteId.get(aid);
          minutes = onMin ? Math.max(1, currentMatchMinute - onMin) : subbedIn ? Math.min(22, currentMatchMinute) : 0;
        }
        if (minutes <= 0) continue;

        const fplPlayer = matchEspnAthleteToFplPlayer(String(athlete.displayName || ''), clubPool);
        if (!fplPlayer) continue;

        const goals = statVal('totalGoals');
        const assists = statVal('goalAssists');
        const saves = statVal('saves');
        const goalsConceded = statVal('goalsConceded');
        const yellowCards = statVal('yellowCards');
        const redCards = statVal('redCards');
        const ownGoals = statVal('ownGoals');
        const shots = statVal('totalShots');
        const shotsOnTarget = statVal('shotsOnTarget');
        const penSaved = fplPlayer.pos === 'GKP' ? (penSavedByAthleteId.get(aid) || 0) : 0;
        const penMissed = penMissedByAthleteId.get(aid) || 0;
        const cleanSheet = minutes >= 60 && goalsConceded === 0 ? 1 : 0;

        const goalBpsVal =
          fplPlayer.pos === 'GKP' || fplPlayer.pos === 'DEF' ? 12 : fplPlayer.pos === 'MID' ? 18 : 24;
        const csBpsVal = fplPlayer.pos === 'GKP' || fplPlayer.pos === 'DEF' ? 12 : 0;
        const isGkDef = fplPlayer.pos === 'GKP' || fplPlayer.pos === 'DEF';
        const bps = Math.max(
          0,
          (minutes >= 60 ? 6 : 3) +
            Math.round((minutes / 90) * 10) +
            goals * goalBpsVal +
            assists * 9 +
            cleanSheet * csBpsVal +
            saves * 2 +
            shotsOnTarget * 2 +
            penSaved * 15 -
            penMissed * 6 -
            ownGoals * 6 -
            (isGkDef ? goalsConceded * 4 : 0) -
            yellowCards * 3 -
            redCards * 9
        );

        stagedMatchPlayers.push({
          fplPlayer,
          wasHome,
          opponentTeam: oppClub,
          teamScore,
          oppScore,
          minutes,
          goals,
          assists,
          cleanSheet,
          goalsConceded,
          saves,
          ownGoals,
          penSaved,
          penMissed,
          yellowCards,
          redCards,
          shots,
          shotsOnTarget,
          bps,
        });
      }
    }

    // Assign Provisional Bonus (3 / 2 / 1) across this match's ranked BPS leaders
    stagedMatchPlayers.sort((a, b) => b.bps - a.bps);
    const bonusByPlayerId = new Map<number, number>();
    let rankCursor = 0;
    let bonusVal = 3;
    while (rankCursor < stagedMatchPlayers.length && bonusVal >= 1) {
      const topBps = stagedMatchPlayers[rankCursor].bps;
      if (topBps <= 0) break;
      let tieEnd = rankCursor;
      while (tieEnd + 1 < stagedMatchPlayers.length && stagedMatchPlayers[tieEnd + 1].bps === topBps) {
        tieEnd++;
      }
      const tiedCount = tieEnd - rankCursor + 1;
      for (let k = rankCursor; k <= tieEnd; k++) {
        bonusByPlayerId.set(stagedMatchPlayers[k].fplPlayer.id, bonusVal);
      }
      rankCursor = tieEnd + 1;
      bonusVal -= tiedCount;
    }

    for (const sp of stagedMatchPlayers) {
      const liveBonus = bonusByPlayerId.get(sp.fplPlayer.id) || 0;
      const breakdown = computeOfficialFplPointsBreakdown({
        pos: sp.fplPlayer.pos,
        minutes: sp.minutes,
        goalsScored: sp.goals,
        assists: sp.assists,
        cleanSheets: sp.cleanSheet,
        goalsConceded: sp.goalsConceded,
        bonus: liveBonus,
        defensiveContribution: 0, // ESPN rosters do not publish FPL DefCon counts
        saves: sp.saves,
        ownGoals: sp.ownGoals,
        penaltiesSaved: sp.penSaved,
        penaltiesMissed: sp.penMissed,
        yellowCards: sp.yellowCards,
        redCards: sp.redCards,
      });

      playerOverlayById.set(sp.fplPlayer.id, {
        isLive,
        isProvisional: true,
        matchClock,
        fixtureLabel: `${homeTeam.shortName} ${homeScore}-${awayScore} ${awayTeam.shortName}`,
        livePoints: breakdown.total,
        liveBonus,
        liveBps: sp.bps,
        liveMinutes: sp.minutes,
        liveGoals: sp.goals,
        liveAssists: sp.assists,
        liveCleanSheet: sp.cleanSheet > 0,
        liveSaves: sp.saves,
        source: 'espn-live',
        breakdown,
        opponentTeamId: sp.opponentTeam.id,
        opponentShort: sp.opponentTeam.shortName,
        wasHome: sp.wasHome,
        teamScore: sp.teamScore,
        opponentScore: sp.oppScore,
        xg: 0,
        xa: 0,
        shots: sp.shots,
        shotsOnTarget: sp.shotsOnTarget,
        yellowCards: sp.yellowCards,
        redCards: sp.redCards,
        ownGoals: sp.ownGoals,
        goalsConceded: sp.goalsConceded,
      });
    }
  }

  return {
    gw: targetEvents[0]?.gw ?? currentGw,
    liveMatchesCount,
    provisionalCount: playerOverlayById.size,
    espnWindowDates: sbWindow.datesQueried,
    playerOverlayById,
  };
}
