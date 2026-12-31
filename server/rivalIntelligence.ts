// FPL EDGE — Engine 4: Rival Intelligence & League Analysis Engine
// Computes league-specific Effective Ownership (EO), differentials, captaincy splits,
// remaining-to-play counts, and deterministic Monte Carlo rank impact simulations.
// Strictly refuses to fabricate rival squads when upstream FPL data is unavailable.

import type { Player } from '../src/types/fpl.ts';
import type { DataStatus } from './sharedContracts.ts';

export interface RivalManagerSquadInput {
  entryId: number;
  managerName: string;
  teamName: string;
  totalPoints: number;
  eventPoints: number;
  rank: number;
  starterIds: number[];
  benchIds: number[];
  captainId: number;
  viceCaptainId: number;
  tripleCaptain?: boolean;
  benchBoost?: boolean;
}

export interface LeagueEffectiveOwnershipRow {
  player_id: number;
  webName: string;
  club: string;
  pos: Player['pos'];
  ownersCount: number;
  captainsCount: number;
  leagueOwnershipPct: number;
  effectiveOwnershipPct: number; // Counts C as 200%, TC as 300%
  globalOwnershipPct: number;
}

export interface RivalComparisonReport {
  leagueId: number;
  userEntryId: number;
  rivalEntryId: number;
  rivalName: string;
  rivalTeamName: string;
  pointsGap: number; // positive = user ahead
  userOnlyPlayerIds: number[];
  rivalOnlyPlayerIds: number[];
  sharedPlayerIds: number[];
  captainDifferential: {
    userCaptainId: number;
    userCaptainName: string;
    rivalCaptainId: number;
    rivalCaptainName: string;
    isDifferent: boolean;
  };
  remainingPlayers: {
    userRemaining: number;
    rivalRemaining: number;
  };
  rankSimulation: {
    trials: number;
    userWinProbPct: number;
    rivalWinProbPct: number;
    tieProbPct: number;
    expectedFinalGap: number;
    gapP10: number;
    gapP90: number;
  };
}

export interface LeagueRivalsAnalysis {
  ok: true;
  leagueId: number;
  dataStatus: DataStatus;
  managersCount: number;
  duplicatesRemoved: number;
  missingManagersCount: number;
  effectiveOwnership: LeagueEffectiveOwnershipRow[];
  standings: Array<{
    entryId: number;
    managerName: string;
    teamName: string;
    rank: number;
    totalPoints: number;
    eventPoints: number;
    captainId: number;
    remainingToPlay: number;
  }>;
  unavailableNote: string | null;
  computedAt: string;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleNormal(rand: () => number): number {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Deduplicates league managers strictly by official entryId and computes league-specific EO. */
export function analyzeLeagueRivals(params: {
  leagueId: number;
  managers: RivalManagerSquadInput[];
  playerById: Map<number, Player>;
  remainingPlayerIds?: Set<number>;
  expectedManagersCount?: number;
  dataStatus?: DataStatus;
  unavailableNote?: string | null;
}): LeagueRivalsAnalysis {
  const {
    leagueId,
    managers,
    playerById,
    remainingPlayerIds = new Set<number>(),
    expectedManagersCount,
    dataStatus = 'OFFICIAL_CONFIRMED',
    unavailableNote = null,
  } = params;

  const byEntryId = new Map<number, RivalManagerSquadInput>();
  let duplicatesRemoved = 0;

  for (const m of managers) {
    if (!m || !Number.isInteger(m.entryId) || m.entryId <= 0) continue;
    if (byEntryId.has(m.entryId)) {
      duplicatesRemoved++;
      continue;
    }
    byEntryId.set(m.entryId, m);
  }

  const uniqueManagers = Array.from(byEntryId.values()).sort(
    (a, b) => a.rank - b.rank || b.totalPoints - a.totalPoints || a.entryId - b.entryId
  );
  const n = uniqueManagers.length;
  const missingManagersCount =
    expectedManagersCount && expectedManagersCount > n ? expectedManagersCount - n : 0;

  const eoMap = new Map<number, { owners: number; caps: number; weightSum: number }>();
  for (const m of uniqueManagers) {
    const ownedSet = new Set<number>([...m.starterIds, ...m.benchIds]);
    for (const pid of ownedSet) {
      const slot = eoMap.get(pid) || { owners: 0, caps: 0, weightSum: 0 };
      slot.owners += 1;
      const isStarter = m.starterIds.includes(pid) || Boolean(m.benchBoost);
      if (isStarter) {
        if (pid === m.captainId) {
          slot.caps += 1;
          slot.weightSum += m.tripleCaptain ? 3 : 2;
        } else {
          slot.weightSum += 1;
        }
      }
      eoMap.set(pid, slot);
    }
  }

  const effectiveOwnership: LeagueEffectiveOwnershipRow[] = [];
  if (n > 0) {
    for (const [pid, counts] of eoMap.entries()) {
      const pl = playerById.get(pid);
      effectiveOwnership.push({
        player_id: pid,
        webName: pl?.webName || `#${pid}`,
        club: pl?.club || 'EPL',
        pos: pl?.pos || 'MID',
        ownersCount: counts.owners,
        captainsCount: counts.caps,
        leagueOwnershipPct: Number(((counts.owners / n) * 100).toFixed(1)),
        effectiveOwnershipPct: Number(((counts.weightSum / n) * 100).toFixed(1)),
        globalOwnershipPct: pl ? Number(pl.selectedByPercent.toFixed(1)) : 0,
      });
    }
    effectiveOwnership.sort(
      (a, b) => b.effectiveOwnershipPct - a.effectiveOwnershipPct || a.player_id - b.player_id
    );
  }

  const standings = uniqueManagers.map((m) => ({
    entryId: m.entryId,
    managerName: m.managerName,
    teamName: m.teamName,
    rank: m.rank,
    totalPoints: m.totalPoints,
    eventPoints: m.eventPoints,
    captainId: m.captainId,
    remainingToPlay: m.starterIds.filter((pid) => remainingPlayerIds.has(pid)).length,
  }));

  return {
    ok: true,
    leagueId,
    dataStatus,
    managersCount: n,
    duplicatesRemoved,
    missingManagersCount,
    effectiveOwnership,
    standings,
    unavailableNote,
    computedAt: new Date().toISOString(),
  };
}

/** Head-to-head differential & deterministic Monte Carlo rank impact comparison. */
export function compareUserVsRival(params: {
  leagueId: number;
  user: RivalManagerSquadInput;
  rival: RivalManagerSquadInput;
  playerById: Map<number, Player>;
  remainingPlayerIds?: Set<number>;
  trials?: number;
  seed?: number;
}): RivalComparisonReport {
  const {
    leagueId,
    user,
    rival,
    playerById,
    remainingPlayerIds = new Set<number>(),
    trials = 1000,
    seed = 20261231,
  } = params;

  const userSet = new Set(user.starterIds);
  const rivalSet = new Set(rival.starterIds);
  const userOnlyPlayerIds = user.starterIds.filter((id) => !rivalSet.has(id));
  const rivalOnlyPlayerIds = rival.starterIds.filter((id) => !userSet.has(id));
  const sharedPlayerIds = user.starterIds.filter((id) => rivalSet.has(id));

  const currentGap = user.totalPoints - rival.totalPoints;
  const userRem = user.starterIds.filter((id) => remainingPlayerIds.has(id));
  const rivalRem = rival.starterIds.filter((id) => remainingPlayerIds.has(id));

  const expOf = (pid: number) => {
    const p = playerById.get(pid);
    return p?.prediction?.calibratedXp ?? p?.epNext ?? 0;
  };
  const stdOf = (pid: number) => {
    const p = playerById.get(pid);
    return p?.prediction?.monteCarlo?.stdDev ?? Math.max(1.2, expOf(pid) * 0.55);
  };

  // Build multiplier diff for remaining players so shared 1x players cancel identically
  const diffWeights = new Map<number, number>();
  for (const id of userRem) {
    const m = id === user.captainId ? (user.tripleCaptain ? 3 : 2) : 1;
    diffWeights.set(id, (diffWeights.get(id) || 0) + m);
  }
  for (const id of rivalRem) {
    const m = id === rival.captainId ? (rival.tripleCaptain ? 3 : 2) : 1;
    diffWeights.set(id, (diffWeights.get(id) || 0) - m);
  }

  const rand = mulberry32(seed + leagueId + user.entryId * 13 + rival.entryId * 31);
  const simGaps: number[] = [];
  let userWins = 0;
  let rivalWins = 0;
  let ties = 0;

  const actualTrials = Math.max(100, Math.min(5000, Math.round(trials)));
  for (let t = 0; t < actualTrials; t++) {
    let delta = 0;
    for (const [pid, w] of diffWeights.entries()) {
      if (w === 0) continue;
      const sample = Math.max(0, expOf(pid) + sampleNormal(rand) * stdOf(pid));
      delta += w * sample;
    }
    const finalGap = currentGap + delta;
    simGaps.push(finalGap);
    if (finalGap > 0.01) userWins++;
    else if (finalGap < -0.01) rivalWins++;
    else ties++;
  }

  simGaps.sort((a, b) => a - b);
  const meanGap = simGaps.reduce((s, x) => s + x, 0) / actualTrials;
  const q = (p: number) => simGaps[Math.min(actualTrials - 1, Math.max(0, Math.floor(p * actualTrials)))];

  return {
    leagueId,
    userEntryId: user.entryId,
    rivalEntryId: rival.entryId,
    rivalName: rival.managerName,
    rivalTeamName: rival.teamName,
    pointsGap: Number(currentGap.toFixed(1)),
    userOnlyPlayerIds,
    rivalOnlyPlayerIds,
    sharedPlayerIds,
    captainDifferential: {
      userCaptainId: user.captainId,
      userCaptainName: playerById.get(user.captainId)?.webName || `#${user.captainId}`,
      rivalCaptainId: rival.captainId,
      rivalCaptainName: playerById.get(rival.captainId)?.webName || `#${rival.captainId}`,
      isDifferent: user.captainId !== rival.captainId,
    },
    remainingPlayers: {
      userRemaining: userRem.length,
      rivalRemaining: rivalRem.length,
    },
    rankSimulation: {
      trials: actualTrials,
      userWinProbPct: Number(((userWins / actualTrials) * 100).toFixed(1)),
      rivalWinProbPct: Number(((rivalWins / actualTrials) * 100).toFixed(1)),
      tieProbPct: Number(((ties / actualTrials) * 100).toFixed(1)),
      expectedFinalGap: Number(meanGap.toFixed(2)),
      gapP10: Number(q(0.1).toFixed(2)),
      gapP90: Number(q(0.9).toFixed(2)),
    },
  };
}
