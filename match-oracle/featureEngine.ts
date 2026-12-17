// Module 2: Feature Engineering — Strictly Leak-Free Pre-Match Feature Extraction + Pluggable Future Hooks
import type {
  CanonicalMatch,
  FeatureExtensions,
  MatchFeatures,
} from './contracts.ts';

interface TeamRecentStats {
  matchesPlayed: number;
  seasonMatches: number;
  lastMatchMs: number | null;
  recentMatches: Array<{
    goalsFor: number;
    goalsAgainst: number;
    shotsFor: number | null;
    shotsAgainst: number | null;
  }>;
}

export class OracleFeatureEngine {
  private readonly extensions: FeatureExtensions;

  constructor(extensions: FeatureExtensions = {}) {
    this.extensions = extensions;
  }

  /**
   * Extract strictly pre-kickoff features for `match` using ONLY matches played before `match.asOfIso`.
   * Throws immediately if any match in `historyBeforeAsOf` violates the temporal boundary.
   */
  extractMatchFeatures(
    match: CanonicalMatch,
    historyBeforeAsOf: CanonicalMatch[]
  ): MatchFeatures {
    const asOfMs = Date.parse(match.asOfIso);
    const homeStats: TeamRecentStats = {
      matchesPlayed: 0,
      seasonMatches: 0,
      lastMatchMs: null,
      recentMatches: [],
    };
    const awayStats: TeamRecentStats = {
      matchesPlayed: 0,
      seasonMatches: 0,
      lastMatchMs: null,
      recentMatches: [],
    };

    for (const hm of historyBeforeAsOf) {
      const hmMs = Date.parse(hm.matchDateIso);
      if (hmMs >= asOfMs) {
        throw new Error(
          `FEATURE_LEAKAGE_DETECTED: match ${hm.matchKey} (${hm.matchDateIso}) >= as_of ${match.asOfIso}`
        );
      }
      if (!hm.finished || hm.homeGoals === null || hm.awayGoals === null) continue;

      if (hm.homeTeamId === match.homeTeamId || hm.awayTeamId === match.homeTeamId) {
        const isHome = hm.homeTeamId === match.homeTeamId;
        homeStats.matchesPlayed++;
        if (hm.season === match.season) homeStats.seasonMatches++;
        homeStats.lastMatchMs = hmMs;
        homeStats.recentMatches.push({
          goalsFor: isHome ? hm.homeGoals : hm.awayGoals,
          goalsAgainst: isHome ? hm.awayGoals : hm.homeGoals,
          shotsFor: isHome ? hm.homeShots : hm.awayShots,
          shotsAgainst: isHome ? hm.awayShots : hm.homeShots,
        });
      }

      if (hm.homeTeamId === match.awayTeamId || hm.awayTeamId === match.awayTeamId) {
        const isHome = hm.homeTeamId === match.awayTeamId;
        awayStats.matchesPlayed++;
        if (hm.season === match.season) awayStats.seasonMatches++;
        awayStats.lastMatchMs = hmMs;
        awayStats.recentMatches.push({
          goalsFor: isHome ? hm.homeGoals : hm.awayGoals,
          goalsAgainst: isHome ? hm.awayGoals : hm.homeGoals,
          shotsFor: isHome ? hm.homeShots : hm.awayShots,
          shotsAgainst: isHome ? hm.awayShots : hm.homeShots,
        });
      }
    }

    const summarize = (s: TeamRecentStats) => {
      const last5 = s.recentMatches.slice(-5);
      const n = Math.max(1, last5.length);
      const gf = last5.reduce((acc, r) => acc + r.goalsFor, 0) / n;
      const ga = last5.reduce((acc, r) => acc + r.goalsAgainst, 0) / n;
      const shotsRows = last5.filter(
        (r) => r.shotsFor !== null && r.shotsAgainst !== null
      );
      const shotDiff =
        shotsRows.length >= 3
          ? shotsRows.reduce((acc, r) => acc + (r.shotsFor! - r.shotsAgainst!), 0) /
            shotsRows.length
          : null;
      const restDays =
        s.lastMatchMs !== null
          ? Math.max(1, Math.min(30, (Date.parse(match.matchDateIso) - s.lastMatchMs) / 86400000))
          : 14;
      return {
        gf: Number(gf.toFixed(3)),
        ga: Number(ga.toFixed(3)),
        shotDiff: shotDiff !== null ? Number(shotDiff.toFixed(3)) : null,
        restDays: Number(restDays.toFixed(1)),
      };
    };

    const hSum = summarize(homeStats);
    const aSum = summarize(awayStats);

    // Optional extensions: strictly null unless a verified provider is plugged in
    const optionalXg =
      this.extensions.xgProvider?.isAvailable
        ? this.extensions.xgProvider.getMatchXgFeatures(match, match.asOfIso)
        : null;

    let optionalAvailabilityDelta: number | null = null;
    if (this.extensions.injuriesProvider?.isAvailable) {
      const hAvail = this.extensions.injuriesProvider.getTeamAvailabilityFactor(
        match.homeTeamId,
        match.asOfIso
      );
      const aAvail = this.extensions.injuriesProvider.getTeamAvailabilityFactor(
        match.awayTeamId,
        match.asOfIso
      );
      if (hAvail !== null && aAvail !== null) {
        optionalAvailabilityDelta = Number((hAvail - aAvail).toFixed(4));
      }
    }

    // Refine quality score with actual observed sample depth
    const sampleBonus =
      homeStats.matchesPlayed >= 15 && awayStats.matchesPlayed >= 15
        ? 0.05
        : homeStats.matchesPlayed < 5 || awayStats.matchesPlayed < 5
        ? -0.12
        : 0;
    const quality = Number(
      Math.max(0.25, Math.min(1.0, match.dataQualityScore + sampleBonus)).toFixed(3)
    );

    return {
      matchKey: match.matchKey,
      asOfIso: match.asOfIso,
      homeTeamId: match.homeTeamId,
      awayTeamId: match.awayTeamId,
      homeMatchesPlayed: homeStats.matchesPlayed,
      awayMatchesPlayed: awayStats.matchesPlayed,
      homeSeasonMatches: homeStats.seasonMatches,
      awaySeasonMatches: awayStats.seasonMatches,
      homeRestDays: hSum.restDays,
      awayRestDays: aSum.restDays,
      homeFormGoalsFor5: hSum.gf,
      homeFormGoalsAgainst5: hSum.ga,
      awayFormGoalsFor5: aSum.gf,
      awayFormGoalsAgainst5: aSum.ga,
      homeShotDiff5: hSum.shotDiff,
      awayShotDiff5: aSum.shotDiff,
      homeIsPromoted: match.homeIsPromotedFirst5 || homeStats.matchesPlayed < 10,
      awayIsPromoted: match.awayIsPromotedFirst5 || awayStats.matchesPlayed < 10,
      dataQualityScore: quality,
      optionalXg,
      optionalAvailabilityDelta,
    };
  }
}
