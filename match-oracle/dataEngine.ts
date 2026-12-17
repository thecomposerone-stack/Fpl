// Module 1: Data Engine — Versioned Dataset Loading, Canonical Mapping, Quality Scoring & Zero-Leakage Guards
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FixtureItem, TeamInfo } from '../src/types/fpl.ts';
import type {
  CanonicalMatch,
  DataVersionRecord,
  Outcome1X2,
  SplitType,
  TeamMeta,
} from './contracts.ts';

interface RawProcessedMatch {
  season: string;
  split: SplitType;
  matchDateIso: string;
  asOfIso: string;
  gwApprox: number;
  homeTeamId: string;
  awayTeamId: string;
  homeGoals: number;
  awayGoals: number;
  result: Outcome1X2;
  homeShots: number | null;
  awayShots: number | null;
  homeShotsOnTarget: number | null;
  awayShotsOnTarget: number | null;
  closingOddsH: number | null;
  closingOddsD: number | null;
  closingOddsA: number | null;
  crossSourceVerified: boolean;
  sourceConflict: boolean;
  homeIsPromotedFirst5: boolean;
  awayIsPromotedFirst5: boolean;
}

const FPL_SHORT_TO_CANONICAL_ID: Record<string, string> = {
  ARS: 'ARS',
  AVL: 'AVL',
  BOU: 'BOU',
  BRE: 'BRE',
  BHA: 'BHA',
  BUR: 'BUR',
  CAR: 'CAR',
  CHE: 'CHE',
  COV: 'COV',
  CRY: 'CRY',
  EVE: 'EVE',
  FUL: 'FUL',
  HUD: 'HUD',
  HUL: 'HUL',
  IPS: 'IPS',
  LEE: 'LEE',
  LEI: 'LEI',
  LIV: 'LIV',
  LUT: 'LUT',
  MCI: 'MCI',
  MUN: 'MUN',
  MID: 'MID',
  NEW: 'NEW',
  NOR: 'NOR',
  NFO: 'NFO',
  QPR: 'QPR',
  SHU: 'SHU',
  SOU: 'SOU',
  STK: 'STK',
  SUN: 'SUN',
  SWA: 'SWA',
  TOT: 'TOT',
  WAT: 'WAT',
  WBA: 'WBA',
  WHU: 'WHU',
  WOL: 'WOL',
};

export function makeMatchKey(
  season: string,
  dateIso: string,
  homeTeamId: string,
  awayTeamId: string
): string {
  const day = dateIso.slice(0, 10);
  return `${season}__${day}__${homeTeamId}__${awayTeamId}`;
}

export class OracleDataEngine {
  private readonly rootDir: string;
  private teamsById = new Map<string, TeamMeta>();
  private matchesCache: CanonicalMatch[] | null = null;
  private versionCache: DataVersionRecord | null = null;

  constructor(rootDir = process.cwd()) {
    this.rootDir = rootDir;
    this.loadTeams();
  }

  private loadTeams(): void {
    const teamMapPath = path.join(this.rootDir, 'data', 'team_map.json');
    if (!fs.existsSync(teamMapPath)) return;
    const raw = JSON.parse(fs.readFileSync(teamMapPath, 'utf8')) as {
      teams: TeamMeta[];
    };
    for (const t of raw.teams || []) {
      this.teamsById.set(t.id, t);
    }
  }

  getTeamName(teamId: string): string {
    return this.teamsById.get(teamId)?.canonical || teamId;
  }

  getAllTeams(): TeamMeta[] {
    return Array.from(this.teamsById.values());
  }

  private computeDataQuality(m: {
    crossSourceVerified: boolean;
    sourceConflict: boolean;
    homeShots: number | null;
    awayShots: number | null;
    homeIsPromotedFirst5: boolean;
    awayIsPromotedFirst5: boolean;
  }): number {
    let q = 0.72;
    if (m.crossSourceVerified && !m.sourceConflict) q += 0.14;
    if (m.sourceConflict) q -= 0.2;
    if (m.homeShots !== null && m.awayShots !== null) q += 0.08;
    if (!m.homeIsPromotedFirst5 && !m.awayIsPromotedFirst5) q += 0.06;
    else q -= 0.08;
    return Number(Math.max(0.25, Math.min(1.0, q)).toFixed(3));
  }

  loadCanonicalMatches(forceReload = false): {
    matches: CanonicalMatch[];
    version: DataVersionRecord;
  } {
    if (!forceReload && this.matchesCache && this.versionCache) {
      return { matches: this.matchesCache, version: this.versionCache };
    }

    const filePath = path.join(this.rootDir, 'data', 'processed', 'matches_all.json');
    if (!fs.existsSync(filePath)) {
      throw new Error(`CANONICAL_DATASET_MISSING: ${filePath}`);
    }
    const rawText = fs.readFileSync(filePath, 'utf8');
    const datasetHash = crypto.createHash('sha256').update(rawText).digest('hex');

    let sourceManifestHash: string | null = null;
    const manifestPath = path.join(this.rootDir, 'data', 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      sourceManifestHash = crypto
        .createHash('sha256')
        .update(fs.readFileSync(manifestPath, 'utf8'))
        .digest('hex');
    }

    const parsed = JSON.parse(rawText) as { matches: RawProcessedMatch[] };
    const canonical: CanonicalMatch[] = (parsed.matches || [])
      .map((m) => ({
        matchKey: makeMatchKey(m.season, m.matchDateIso, m.homeTeamId, m.awayTeamId),
        season: m.season,
        split: m.split,
        matchDateIso: m.matchDateIso,
        asOfIso: m.asOfIso,
        gwApprox: m.gwApprox,
        homeTeamId: m.homeTeamId,
        awayTeamId: m.awayTeamId,
        homeTeamName: this.getTeamName(m.homeTeamId),
        awayTeamName: this.getTeamName(m.awayTeamId),
        homeGoals: m.homeGoals,
        awayGoals: m.awayGoals,
        result: m.result,
        finished: m.homeGoals !== null && m.awayGoals !== null && m.result !== null,
        homeShots: m.homeShots,
        awayShots: m.awayShots,
        homeShotsOnTarget: m.homeShotsOnTarget,
        awayShotsOnTarget: m.awayShotsOnTarget,
        closingOddsH: m.closingOddsH,
        closingOddsD: m.closingOddsD,
        closingOddsA: m.closingOddsA,
        crossSourceVerified: m.crossSourceVerified,
        sourceConflict: m.sourceConflict,
        homeIsPromotedFirst5: m.homeIsPromotedFirst5,
        awayIsPromotedFirst5: m.awayIsPromotedFirst5,
        dataQualityScore: this.computeDataQuality(m),
      }))
      .sort((a, b) => Date.parse(a.matchDateIso) - Date.parse(b.matchDateIso));

    const seasons = Array.from(new Set(canonical.map((m) => m.season)));
    const version: DataVersionRecord = {
      versionId: `epl-canonical-${datasetHash.slice(0, 12)}`,
      datasetHash,
      totalMatches: canonical.length,
      finishedMatches: canonical.filter((m) => m.finished).length,
      upcomingMatches: canonical.filter((m) => !m.finished).length,
      seasons,
      createdAt: new Date().toISOString(),
      sourceManifestHash,
    };

    this.matchesCache = canonical;
    this.versionCache = version;
    return { matches: canonical, version };
  }

  /** Merge current live season scheduled/finished fixtures from FPL bootstrap without mutating canonical disk file */
  mergeLiveFixtures(
    canonical: CanonicalMatch[],
    seasonLabel: string,
    teams: TeamInfo[],
    fixtures: FixtureItem[]
  ): CanonicalMatch[] {
    const teamByFplId = new Map(teams.map((t) => [t.id, t]));
    const byPair = new Map<string, CanonicalMatch>();
    for (const m of canonical) {
      byPair.set(`${m.season}__${m.homeTeamId}__${m.awayTeamId}`, m);
    }

    const out = [...canonical];
    for (const fx of fixtures) {
      if (!fx.event || !fx.kickoffTime) continue;
      const hTeam = teamByFplId.get(fx.teamH);
      const aTeam = teamByFplId.get(fx.teamA);
      if (!hTeam || !aTeam) continue;
      const hId = FPL_SHORT_TO_CANONICAL_ID[hTeam.shortName] || hTeam.shortName;
      const aId = FPL_SHORT_TO_CANONICAL_ID[aTeam.shortName] || aTeam.shortName;
      const pairKey = `${seasonLabel}__${hId}__${aId}`;

      const existing = byPair.get(pairKey);
      const kickoffMs = Date.parse(fx.kickoffTime);
      if (Number.isNaN(kickoffMs)) continue;
      const asOfIso = new Date(kickoffMs - 24 * 3600 * 1000).toISOString();

      const hasScore =
        fx.finished && fx.teamHScore !== null && fx.teamAScore !== null;
      const resOutcome: Outcome1X2 | null = hasScore
        ? fx.teamHScore! > fx.teamAScore!
          ? 'H'
          : fx.teamHScore! === fx.teamAScore!
          ? 'D'
          : 'A'
        : null;

      if (existing) {
        // Keep exact historical GW number synced if live season matches
        if (existing.season === seasonLabel && fx.event) {
          existing.gwApprox = fx.event;
        }
        continue;
      }

      out.push({
        matchKey: makeMatchKey(seasonLabel, fx.kickoffTime, hId, aId),
        season: seasonLabel,
        split: 'live',
        matchDateIso: fx.kickoffTime,
        asOfIso,
        gwApprox: fx.event,
        homeTeamId: hId,
        awayTeamId: aId,
        homeTeamName: this.getTeamName(hId),
        awayTeamName: this.getTeamName(aId),
        homeGoals: hasScore ? fx.teamHScore : null,
        awayGoals: hasScore ? fx.teamAScore : null,
        result: resOutcome,
        finished: hasScore,
        homeShots: null,
        awayShots: null,
        homeShotsOnTarget: null,
        awayShotsOnTarget: null,
        closingOddsH: null,
        closingOddsD: null,
        closingOddsA: null,
        crossSourceVerified: hasScore,
        sourceConflict: false,
        homeIsPromotedFirst5: fx.event <= 5 && (hId === 'COV' || hId === 'HUL' || hId === 'IPS'),
        awayIsPromotedFirst5: fx.event <= 5 && (aId === 'COV' || aId === 'HUL' || aId === 'IPS'),
        dataQualityScore: hasScore ? 0.84 : 0.78,
      });
    }

    return out.sort((a, b) => Date.parse(a.matchDateIso) - Date.parse(b.matchDateIso));
  }

  /** Strict temporal guard: returns ONLY finished matches played strictly before asOfIso */
  getHistoryBeforeAsOf(
    allMatches: CanonicalMatch[],
    asOfIso: string
  ): CanonicalMatch[] {
    const cutoff = Date.parse(asOfIso);
    const out: CanonicalMatch[] = [];
    for (const m of allMatches) {
      if (!m.finished || m.homeGoals === null || m.awayGoals === null) continue;
      if (Date.parse(m.matchDateIso) < cutoff) {
        out.push(m);
      }
    }
    return out;
  }

  assertZeroTemporalLeakage(
    trainingMatches: Array<{ matchDateIso: string }>,
    targetAsOfIso: string,
    context: string
  ): void {
    const cutoff = Date.parse(targetAsOfIso);
    for (const tm of trainingMatches) {
      if (Date.parse(tm.matchDateIso) >= cutoff) {
        throw new Error(
          `TEMPORAL_LEAKAGE_DETECTED in ${context}: match (${tm.matchDateIso}) >= as_of (${targetAsOfIso})`
        );
      }
    }
  }
}
