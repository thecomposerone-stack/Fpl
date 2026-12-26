// FPL EDGE — Shared Domain & API Type Definitions
export type PositionCode = 'GKP' | 'DEF' | 'MID' | 'FWD';

export type FormationString =
  | '3-4-3'
  | '3-5-2'
  | '4-3-3'
  | '4-4-2'
  | '4-5-1'
  | '5-3-2'
  | '5-4-1';

export type RankMode = 'safe' | 'balanced' | 'upside';
export type LegacyRankMode = 'ev' | 'bal' | 'agg' | 'rank1';

export type TabId =
  | 'dashboard'
  | 'team'
  | 'players'
  | 'optimizer'
  | 'breakout'
  | 'season'
  | 'oracle'
  | 'analytics';

export interface MinutesDistribution {
  pNoPlay: number;
  pSub: number;
  pStart: number;
  p60Plus: number;
  pEarlySub: number;
  pLateSub: number;
  expectedMinutes: number;
  buckets: {
    m0: number;
    m1_29: number;
    m30_59: number;
    m60_79: number;
    m80_90: number;
  };
}

export interface FixtureStrengthEstimate {
  gw: number;
  opponentId: number;
  opponentShort: string;
  isHome: boolean;
  lambdaTeam: number;
  lambdaOpp: number;
  teamCsProb: number;
  over25Prob: number;
  homeAdv: number;
  postponedOrCancelled?: boolean;
}

export interface ComponentContributions {
  appearance: number;
  goals: number;
  assists: number;
  cleanSheet: number;
  bonus: number;
  defensiveContribution: number;
  saves: number;
  deductions: number;
  expectedGoals: number;
  expectedAssists: number;
  expectedGoalsConceded: number;
  expectedSaves: number;
  defConProb: number;
}

export interface BonusDistribution {
  p0: number;
  p1: number;
  p2: number;
  p3: number;
  expectedBps: number;
  expectedBonus: number;
}

export interface MonteCarloSummary {
  trials: number;
  mean: number;
  median: number;
  stdDev: number;
  p0: number;
  p2Plus: number;
  p5Plus: number;
  p10Plus: number;
  p15Plus: number;
  rawP2Plus?: number;
  rawP5Plus?: number;
  rawP10Plus?: number;
  q10: number;
  q25: number;
  q75: number;
  q90: number;
  q95?: number;
  /** Probability histogram for 0..20+ pts (length 21, index 20 = 20+) */
  histogram: number[];
}

export interface FixtureMatchForecast {
  gw: number;
  opponentId: number;
  opponentShort: string;
  isHome: boolean;
  fdr: number;
  kickoffTime: string | null;
  status: NormalizedMatchStatus;
  lambdaTeam: number;
  lambdaOpp: number;
  teamCsProb: number;
  over25Prob: number;
  expectedXp: number;
  rawModelXp: number;
  officialEpNext: number | null;
  calibratedXp: number;
  isForecast: true;
  minutes: MinutesDistribution;
  components: ComponentContributions;
  probs: {
    p0: number;
    p2Plus: number;
    p5Plus: number;
    p10Plus: number;
    p15Plus: number;
    q10: number;
    median: number;
    q90: number;
  };
  riskFactors: {
    rotationRisk: 'low' | 'medium' | 'high';
    injuryRisk: 'low' | 'medium' | 'high';
    minutesUncertainty: 'low' | 'medium' | 'high';
    positiveDrivers: string[];
    negativeDrivers: string[];
  };
}

export interface TacticalMatchupAdjustment {
  matchupFactor: number;
  csMatchupFactor: number;
  oppVulnerabilityScore: number;
  styleSummary: string;
}

export interface PlayerPrediction {
  nextGw: number;
  matchesCount: number;
  isBlank: boolean;
  isDouble: boolean;
  rawModelXp: number;
  officialEpNext: number;
  calibratedXp: number;
  horizon3Xp: number;
  horizon5Xp: number;
  minutes: MinutesDistribution;
  components: ComponentContributions;
  bonus: BonusDistribution;
  monteCarlo: MonteCarloSummary;
  fixtureEstimates: FixtureStrengthEstimate[];
  upcomingForecasts?: FixtureMatchForecast[];
  safeScore: number;
  balancedScore: number;
  upsideScore: number;
  ceilingScore: number;
  ceilingPts: number;
  reliabilityScore: number;
  roleAdjustedThreat: number;
  momentumIndex: number;
  captainScore: number;
  tacticalMatchup?: TacticalMatchupAdjustment;
}

export interface LearnedEnsembleWeights {
  wRawModel: number;
  wOfficialEp: number;
  bias: number;
  trainedSamples: number;
  trainedGws: number;
  outOfSampleMae: number;
  method: string;
}

export interface TeamInfo {
  id: number;
  code: number;
  name: string;
  shortName: string;
  strength: number;
  strengthAttackHome: number;
  strengthAttackAway: number;
  strengthDefenceHome: number;
  strengthDefenceAway: number;
}

export interface UpcomingFixture {
  gw: number;
  opponentId: number;
  opponentShort: string;
  isHome: boolean;
  fdr: number;
  kickoffTime: string | null;
}

export interface FixtureItem {
  id: number;
  event: number | null;
  kickoffTime: string | null;
  finished: boolean;
  started: boolean;
  teamH: number;
  teamA: number;
  teamHShort: string;
  teamAShort: string;
  teamHScore: number | null;
  teamAScore: number | null;
  difficultyH: number;
  difficultyA: number;
}

export interface Player {
  id: number;
  code: number;
  webName: string;
  fullName: string;
  teamId: number;
  club: string;
  pos: PositionCode;
  elementType: 1 | 2 | 3 | 4;
  price: number;
  selectedByPercent: number;
  form: number;
  epNext: number;
  epThis: number;
  totalPoints: number;
  minutes: number;
  starts: number;
  goalsScored: number;
  assists: number;
  cleanSheets: number;
  goalsConceded: number;
  saves: number;
  bonus: number;
  bps: number;
  yellowCards: number;
  redCards: number;
  xg: number;
  xa: number;
  xgi: number;
  xgc: number;
  xgPer90: number;
  xaPer90: number;
  xgiPer90: number;
  xgcPer90: number;
  influence: number;
  creativity: number;
  threat: number;
  ictIndex: number;
  pointsPerGame: number;
  transfersInEvent: number;
  transfersOutEvent: number;
  costChangeEvent: number;
  costChangeStart: number;
  chanceOfPlaying: number | null;
  status: string;
  news: string;
  penaltiesOrder: number | null;
  cornersOrder: number | null;
  freekicksOrder: number | null;
  nextFixtureLabel: string;
  nextFdr: number;
  nextMatchesCount: number;
  upcomingFixtures: UpcomingFixture[];
  avgFdr5: number;
  defensiveContribution?: number;
  ownGoals?: number;
  penaltiesSaved?: number;
  penaltiesMissed?: number;
  liveStatus?: {
    isLive: boolean;
    isProvisional: boolean;
    matchClock: string;
    fixtureLabel: string;
    livePoints: number;
    liveBonus: number;
    liveBps: number;
    liveMinutes: number;
    liveGoals: number;
    liveAssists: number;
    liveCleanSheet: boolean;
    liveSaves: number;
    source: 'official-fpl' | 'espn-live' | 'fpl-core-insights';
  };
  prediction?: PlayerPrediction;
}

export interface PlayerMatchHistory {
  round: number;
  opponentTeamId: number;
  opponentShort: string;
  wasHome: boolean;
  totalPoints: number;
  minutes: number;
  goalsScored: number;
  assists: number;
  cleanSheets: number;
  goalsConceded: number;
  bonus: number;
  bps: number;
  xg: number;
  xa: number;
  xgi: number;
  influence: number;
  creativity: number;
  threat: number;
  ictIndex: number;
  value: number;
  kickoffTime: string | null;
  // Extended per-match performance breakdown (Opta/FotMob + Matches fusion)
  matchId?: string | null;
  teamScore?: number | null;
  opponentScore?: number | null;
  xgot?: number;
  shots?: number;
  shotsOnTarget?: number;
  bigChancesMissed?: number;
  touches?: number;
  touchesInBox?: number;
  chancesCreated?: number;
  finalThirdPasses?: number;
  accuratePasses?: number;
  accuratePassesPct?: number;
  accurateCrosses?: number;
  accurateLongBalls?: number;
  successfulDribbles?: number;
  dribblesPct?: number;
  wasFouled?: number;
  foulsCommitted?: number;
  dispossessed?: number;
  offsides?: number;
  tackles?: number;
  tacklesWon?: number;
  interceptions?: number;
  recoveries?: number;
  blocks?: number;
  clearances?: number;
  headedClearances?: number;
  dribbledPast?: number;
  duelsWon?: number;
  duelsLost?: number;
  groundDuelsWon?: number;
  aerialDuelsWon?: number;
  defensiveContributions?: number;
  saves?: number;
  xgotFaced?: number;
  goalsPrevented?: number;
  highClaim?: number;
  sweeperActions?: number;
  savesInsideBox?: number;
  topSpeed?: number;
  distanceCovered?: number;
  sprintingDistance?: number;
  numberOfSprints?: number;
  penaltiesScored?: number;
  penaltiesMissed?: number;
  penaltiesSaved?: number;
  ownGoals?: number;
  startMin?: number;
  finishMin?: number;
  yellowCards?: number;
  redCards?: number;
  hasFullOptaStats?: boolean;
  isLive?: boolean;
  isProvisionalBonus?: boolean;
  pointsSource?: 'official-fpl' | 'player-gw-stats' | 'espn-live' | 'core-delta';
  pointsBreakdown?: {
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
  };
}

export interface ShotEvent {
  gw: number;
  minute: number;
  outcome: string;
  situation: string;
  bodyPart: string;
  xg: number;
  xgot: number;
  startX: number;
  startY: number;
}

export interface PlayerGranularStats {
  matchesTracked: number;
  totalShots: number;
  shotsOnTarget: number;
  touchesInBox: number;
  chancesCreated: number;
  successfulDribbles: number;
  finalThirdPasses: number;
  accurateCrosses: number;
  tacklesWon: number;
  interceptions: number;
  recoveries: number;
  clearances: number;
  aerialDuelsWon: number;
  topSpeed: number;
}

export interface PlayerSummaryResponse {
  playerId: number;
  source: string;
  fetchedAt?: string;
  history: PlayerMatchHistory[];
  fixtures: UpcomingFixture[];
  upcomingForecasts?: FixtureMatchForecast[];
  shots: ShotEvent[];
  granular: PlayerGranularStats | null;
  historyPast: Array<{
    seasonName: string;
    totalPoints: number;
    minutes: number;
    goalsScored: number;
    assists: number;
    cleanSheets: number;
    xg: number;
    xa: number;
    startCost: number;
    endCost: number;
  }>;
}

export interface ManagerProfile {
  id: number;
  name: string;
  playerName: string;
  overallPoints: number;
  overallRank: number | null;
  eventPoints: number;
  eventRank: number | null;
  lastDeadlineValue: number;
  lastDeadlineBank: number;
  totalTransfers: number;
  currentGw: number;
}

export interface ManagerHistoryRow {
  event: number;
  points: number;
  totalPoints: number;
  rank: number | null;
  overallRank: number | null;
  bank: number;
  value: number;
  eventTransfers: number;
  eventTransfersCost: number;
  pointsOnBench: number;
}

export interface ChipUsage {
  name: string;
  event: number;
  time: string;
}

export interface ManagerPick {
  element: number;
  position: number;
  multiplier: number;
  isCaptain: boolean;
  isViceCaptain: boolean;
  sellingPrice?: number;
  purchasePrice?: number;
}

export interface ManagerBundle {
  profile: ManagerProfile;
  history: ManagerHistoryRow[];
  chips: ChipUsage[];
  picks: ManagerPick[];
  activeChip: string | null;
  freeTransfersEstimate: number;
  picksGw: number;
}

export interface LeagueLeaderEntry {
  rank: number;
  entry: number;
  entryName: string;
  playerName: string;
  total: number;
  eventTotal: number;
}

export interface GameweekInfo {
  id: number;
  name: string;
  deadlineTime: string | null;
  finished: boolean;
  isCurrent: boolean;
  isNext: boolean;
  averageEntryScore: number;
  highestScore: number;
  mostCaptainedId: number | null;
  mostTransferredInId: number | null;
}

export interface DgwBgwAlert {
  gw: number;
  type: 'DGW' | 'BGW';
  teams: string[];
}

export type NormalizedMatchStatus =
  | 'scheduled'
  | 'live'
  | 'finished'
  | 'postponed'
  | 'cancelled';

export type ProviderId =
  | 'official-fpl'
  | 'fpl-core-insights'
  | 'espn'
  | 'thesportsdb'
  | 'openfootball';

export interface EspnScoreboardMatch {
  id: string;
  espnEventId: string;
  date: string;
  status: string;
  normalizedStatus: NormalizedMatchStatus;
  competitionSlug: string;
  seasonYear: number | null;
  espnHomeTeamId: string;
  espnAwayTeamId: string;
  fplHomeTeamId: number | null;
  fplAwayTeamId: number | null;
  home: string;
  away: string;
  homeAbbr: string;
  awayAbbr: string;
  homeScore: string;
  awayScore: string;
  homeScoreNum: number | null;
  awayScoreNum: number | null;
  homeForm: string | null;
  awayForm: string | null;
  fplFixtureId: number | null;
  fusionConfidence: number;
  hasDiscrepancy: boolean;
}

export interface BootstrapPayload {
  source: 'official-fpl' | 'fpl-core-insights';
  seasonLabel: string;
  fetchedAt: string;
  currentGw: number;
  nextGw: number;
  nextDeadline: string | null;
  totalManagers: number | null;
  events: GameweekInfo[];
  teams: TeamInfo[];
  players: Player[];
  fixtures: FixtureItem[];
  scheduleAlerts: DgwBgwAlert[];
  worldLeaders: LeagueLeaderEntry[];
  espnMatches: EspnScoreboardMatch[];
  ensembleWeights?: LearnedEnsembleWeights;
  dixonColesRatings?: DixonColesTeamRating[];
  dataFreshness?: {
    lastSyncedAt: string;
    liveMatchesCount: number;
    provisionalOverlayCount: number;
    officialFplReachable: boolean;
    coreLatestGw: number;
    espnWindowDates: string[];
  };
}

export interface TransferRecommendation {
  outPlayer: Player;
  inPlayer: Player;
  netXpHorizon: number;
  grossXpGain: number;
  hitCost: number;
  priceDiff: number;
  reasons: string[];
}

export interface OptimalSquadResult {
  formation: FormationString;
  starters: Player[];
  bench: Player[];
  captain: Player;
  viceCaptain: Player;
  totalXp: number;
  totalCost: number;
}

export interface RankThreatPlayer {
  player: Player;
  xpNext: number;
  xp3: number;
  effectiveOwnershipEst: number;
  rankRiskPts: number;
  threatScore: number;
  threatLevel: 'extreme' | 'high' | 'medium';
  suggestedOut: Player | null;
  suggestedSwapNetXp: number | null;
  budgetGap: number;
}

export interface SquadUpgradePlan {
  id: string;
  title: string;
  hitCost: number;
  transfers: Array<{ outPlayer: Player; inPlayer: Player; priceDiff: number }>;
  currentXiXp: number;
  newXiXp: number;
  netXpGain: number;
  resultingFormation: FormationString;
  resultingBank: number;
  reasons: string[];
  starters: Player[];
  bench: Player[];
  captain: Player;
  viceCaptain: Player;
}

export interface SquadWeakLink {
  player: Player;
  isStarter: boolean;
  xp3: number;
  issues: string[];
}

export interface ProviderHealthMetric {
  provider: ProviderId;
  endpointKey: string;
  label: string;
  url: string;
  role: string;
  status: 'healthy' | 'degraded' | 'unavailable' | 'rate_limited' | 'idle';
  successCount: number;
  failureCount: number;
  cacheHitCount: number;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  lastHttpStatus: number | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  schemaWarnings: string[];
  rateLimitRemainingHint: string | null;
}

export interface FailedRequestRecord {
  timestamp: string;
  provider: ProviderId;
  endpointKey: string;
  url: string;
  httpStatus: number | null;
  errorMessage: string;
  latencyMs: number;
  retryAttempts: number;
}

export interface TeamMappingRecord {
  fplTeamId: number;
  fplTeamCode: number;
  fplShortName: string;
  fplName: string;
  espnTeamId: string | null;
  espnAbbreviation: string | null;
  espnDisplayName: string | null;
  mappingMethod: 'exact_abbr' | 'alias_map' | 'name_match' | 'unmapped';
  verified: boolean;
  espnForm: string | null;
  espnStandingRank: number | null;
  espnPoints: number | null;
}

export interface FixtureFusionRecord {
  key: string;
  gw: number | null;
  fplFixtureId: number | null;
  espnEventId: string | null;
  homeShort: string;
  awayShort: string;
  fplHomeTeamId: number | null;
  fplAwayTeamId: number | null;
  espnHomeTeamId: string | null;
  espnAwayTeamId: string | null;
  primaryRaw: {
    source: string;
    kickoffTime: string | null;
    status: NormalizedMatchStatus;
    homeScore: number | null;
    awayScore: number | null;
  } | null;
  espnRaw: {
    eventId: string;
    competitionSlug: string;
    seasonYear: number | null;
    kickoffTime: string | null;
    status: NormalizedMatchStatus;
    statusDetail: string;
    homeScore: number | null;
    awayScore: number | null;
    homeForm: string | null;
    awayForm: string | null;
  } | null;
  resolved: {
    status: NormalizedMatchStatus;
    homeScore: number | null;
    awayScore: number | null;
    kickoffTime: string | null;
    scoreProvenance: ProviderId;
    statusProvenance: ProviderId;
    kickoffProvenance: ProviderId;
  };
  discrepancies: string[];
  confidence: number;
  teamStatsAvailableOnCore: boolean;
}

export interface TeamStatsComparisonRow {
  metricKey: string;
  label: string;
  homePrimary: number | null;
  homeEspn: number | null;
  awayPrimary: number | null;
  awayEspn: number | null;
  homeDelta: number | null;
  awayDelta: number | null;
  provenance: string;
  espnAvailable: boolean;
}

export interface EspnKeyEvent {
  id: string;
  clock: string;
  typeText: string;
  category: 'goal' | 'own_goal' | 'red_card' | 'yellow_card' | 'other';
  teamShort: string;
  text: string;
  scoringPlay: boolean;
}

export interface EspnValidatedPlayerStat {
  espnAthleteId: string;
  name: string;
  teamShort: string;
  position: string;
  starter: boolean;
  appearances: number | null;
  goals: number | null;
  assists: number | null;
  shots: number | null;
  shotsOnTarget: number | null;
  yellowCards: number | null;
  redCards: number | null;
  saves: number | null;
  goalsConceded: number | null;
  foulsCommitted: number | null;
  validatedFields: string[];
  rejectedReasons: string[];
}

export interface EspnMatchSummary {
  espnEventId: string;
  fplFixtureId: number | null;
  gw: number | null;
  competitionSlug: string;
  seasonYear: number | null;
  validated: boolean;
  validationWarnings: string[];
  normalizedStatus: NormalizedMatchStatus;
  statusDetail: string;
  kickoffTime: string | null;
  homeTeam: {
    fplShort: string;
    fplTeamId: number | null;
    espnTeamId: string;
    espnAbbr: string;
    espnName: string;
    score: number | null;
    form: string | null;
  };
  awayTeam: {
    fplShort: string;
    fplTeamId: number | null;
    espnTeamId: string;
    espnAbbr: string;
    espnName: string;
    score: number | null;
    form: string | null;
  };
  keyEvents: EspnKeyEvent[];
  teamStatsComparison: TeamStatsComparisonRow[];
  validatedPlayerStats: EspnValidatedPlayerStat[];
  rawBoxscoreTeamsCount: number;
  discrepancies: string[];
}

export interface HistoricalValidationTeamRow {
  fplShort: string;
  espnTeamId: string;
  scheduleEvents: number;
  validSeasonEvents: number;
  matchedToPrimary: number;
  finishedMatched: number;
  scoreAgreements: number;
  scoreDiscrepancies: number;
  statusDiscrepancies: number;
  duplicateEvents: number;
}

export interface HistoricalValidationSummary {
  sampledTeams: HistoricalValidationTeamRow[];
  totalScheduleEventsChecked: number;
  totalMatchedToPrimary: number;
  scoreAgreementRate: number | null;
  rejectedInvalidCompetitionOrSeason: number;
  duplicateEventsDetected: number;
  missingEventsDetected: number;
}

export interface ReliabilityRule {
  domain: string;
  primarySource: string;
  espnRole: string;
  fusionPriority: string;
  notes: string;
}

export interface ExternalSourceVerification {
  provider: 'thesportsdb' | 'openfootball';
  label: string;
  reachable: boolean;
  recordsChecked: number;
  matchedFinishedScores: number;
  scoreAgreements: number;
  standingsCount: number;
  sampleNote: string;
}

export interface DataHealthReport {
  generatedAt: string;
  primarySource: 'official-fpl' | 'fpl-core-insights';
  officialFplReachable: boolean;
  espnPolicyNotice: string;
  providers: ProviderHealthMetric[];
  recentFailures: FailedRequestRecord[];
  reliabilityClassification: ReliabilityRule[];
  teamMappings: TeamMappingRecord[];
  mappingCoverage: {
    mapped: number;
    total: number;
    unmappedEspn: string[];
    unmappedFpl: string[];
  };
  fixtureFusion: FixtureFusionRecord[];
  historicalValidation: HistoricalValidationSummary;
  externalVerifications?: ExternalSourceVerification[];
  summaryMetrics: {
    totalFusionMatches: number;
    agreedMatches: number;
    discrepancyMatches: number;
    avgConfidence: number;
    duplicateEventsDetected: number;
    rejectedInvalidRecords: number;
    totalRequestsTracked: number;
    totalFailedRequests: number;
  };
}

export interface DixonColesTeamRating {
  teamId: number;
  shortName: string;
  attack: number;
  defense: number;
  homeXgEst: number;
  awayXgEst: number;
  homeXgcEst: number;
  awayXgcEst: number;
  matchesUsed: number;
}

export interface ModelMetricRow {
  modelKey: 'calibrated' | 'raw_model' | 'official_ep' | 'recent_form' | 'season_ppg' | 'raw_xgi';
  label: string;
  samples: number;
  mae: number;
  rmse: number;
  bias: number;
  pearson: number;
  spearman: number;
  brier2Plus: number;
  brier5Plus: number;
  brier10Plus: number;
  logLoss5Plus: number;
  captainTop1AvgPts: number;
  captainTop3HitRate: number;
  optimalXiAvgActualPts: number;
}

export interface CalibrationBin {
  binLabel: string;
  predictedMeanProb: number;
  actualHitRate: number;
  count: number;
}

export interface ErrorDiagnosticRow {
  gw: number;
  playerId: number;
  webName: string;
  club: string;
  pos: PositionCode;
  predictedXp: number;
  officialEp: number;
  actualPts: number;
  error: number;
  absError: number;
  predictedMin: number;
  actualMin: number;
  errorSource: 'minutes_miss' | 'attacking_variance' | 'clean_sheet_swing' | 'bonus_defcon';
}

export interface PreDeadlineSnapshotMeta {
  gw: number;
  fileName: string;
  lockedAt: string;
  source: string;
  playerCount: number;
  topProjected: Array<{
    playerId: number;
    webName: string;
    club: string;
    pos: PositionCode;
    rawModelXp: number;
    officialEpNext: number;
    calibratedXp: number;
  }>;
  realizedAvgError?: number | null;
}

export interface BacktestReport {
  generatedAt: string;
  evaluatedGws: number[];
  totalOutOfSampleRows: number;
  leakageGuarantee: string;
  models: ModelMetricRow[];
  calibrationCurve5Plus: CalibrationBin[];
  calibrationCurve2Plus: CalibrationBin[];
  byPosition: Array<{
    pos: PositionCode;
    samples: number;
    ourMae: number;
    epMae: number;
    ourSpearman: number;
    epSpearman: number;
    ourMeanPred: number;
    actualMean: number;
  }>;
  byGameweek: Array<{
    gw: number;
    samples: number;
    isDgwGw: boolean;
    ourMae: number;
    epMae: number;
    ourSpearman: number;
    epSpearman: number;
    ourCaptainPts: number;
    epCaptainPts: number;
    optimalCaptainPts: number;
    ourXiPts: number;
    epXiPts: number;
  }>;
  byExpectedMinutes: Array<{
    bucket: string;
    samples: number;
    ourMae: number;
    epMae: number;
    meanPredMin: number;
    meanActualMin: number;
    minutesMae: number;
  }>;
  byOwnershipTier: Array<{
    tier: string;
    samples: number;
    ourMae: number;
    epMae: number;
  }>;
  horizon3GwMetrics: {
    samples: number;
    ourMae: number;
    epMae: number;
    ourSpearman: number;
    epSpearman: number;
  };
  dgwBgwMetrics: {
    dgwSamples: number;
    dgwOurMae: number;
    dgwEpMae: number;
    bgwSamples: number;
    bgwOurMae: number;
    bgwEpMae: number;
  };
  diagnostics: {
    latestEvaluatedGw: number;
    largestErrors: ErrorDiagnosticRow[];
    errorSourceBreakdown: Array<{
      source: ErrorDiagnosticRow['errorSource'];
      label: string;
      count: number;
      meanAbsError: number;
    }>;
    componentBiasSummary: {
      meanPredMin: number;
      meanActualMin: number;
      meanPredXp: number;
      meanActualPts: number;
      calibrationSlope: number;
    };
    versionComparison: Array<{
      version: string;
      description: string;
      mae: number;
      rmse: number;
      spearman: number;
      brier5Plus: number;
    }>;
  };
  learnedWeights: LearnedEnsembleWeights;
  snapshots: PreDeadlineSnapshotMeta[];
  probabilityCalibrationMethod?: string;
  calibrationCurve5PlusRaw?: CalibrationBin[];
  leakageAudit?: {
    passed: boolean;
    checks: Array<{
      key: string;
      label: string;
      passed: boolean;
      violations: number;
      details: string;
    }>;
  };
  breakoutOosSummary?: {
    evaluatedGws: number[];
    top20AvgPts: number;
    leagueStarterAvgPts: number;
    upliftMultiplier: number;
    top10HitRate5PlusPct: number;
    top20Haul10RatePct: number;
    baselineHaul10RatePct: number;
  };
}

export interface HumanPredictionLock {
  gw: number;
  accountId: string;
  accountLabel: string;
  captainId: number;
  viceCaptainId: number;
  starterIds: number[];
  benchIds: number[];
  notes: string;
  lockedAt: string;
  modelCaptainId: number;
  modelXiIds: number[];
  modelXiExpectedXp: number;
  humanXiExpectedXp: number;
}

export interface HumanVsModelGwComparison {
  gw: number;
  lockedAt: string;
  humanCaptainName: string;
  modelCaptainName: string;
  humanCaptainPts: number | null;
  modelCaptainPts: number | null;
  humanXiActualPts: number | null;
  modelXiActualPts: number | null;
  deltaPts: number | null;
  status: 'pending' | 'evaluated';
  notes: string;
}

export type BreakoutArchetype =
  | 'counter_speed'
  | 'box_poacher'
  | 'aerial_setpiece'
  | 'halfspace_creator'
  | 'defcon_destroyer';

export interface TeamTacticalProfile {
  teamId: number;
  shortName: string;
  name: string;
  matchesAnalyzed: number;
  possessionAvg: number;
  openPlayXgPer90: number;
  setPlayXgPer90: number;
  setPlayXgShare: number;
  shotsInBoxPer90: number;
  boxTouchesPer90: number;
  crossesPer90: number;
  longBallsShare: number;
  highPressRatio: number;
  sprintDistPer90: number | null;
  topSpeedMax: number | null;
  dribblesPer90: number;
  xgcPer90: number;
  openPlayXgcPer90: number;
  setPlayXgcPer90: number;
  bigChancesConcededPer90: number;
  shotsInBoxConcededPer90: number;
  boxTouchesConcededPer90: number;
  crossesConcededPer90: number;
  aerialDuelsLostPct: number;
  groundDuelsLostPct: number;
  keeperGoalsPreventedPer90: number | null;
  attackSpeedTransition: number;
  boxControlIndex: number;
  setPieceThreatIndex: number;
  aerialDominanceIndex: number;
  highPressIntensity: number;
  defVulnerabilityOverall: number;
  defVulnerabilityTransition: number;
  defVulnerabilityAerial: number;
  defVulnerabilitySetPiece: number;
  defVulnerabilityBox: number;
  tacticalStyleLabel: string;
  strengths: string[];
  weaknesses: string[];
}

export interface PlayerBreakoutCandidate {
  playerId: number;
  webName: string;
  fullName: string;
  club: string;
  teamId: number;
  pos: PositionCode;
  price: number;
  selectedByPercent: number;
  gw: number;
  opponentId: number;
  opponentShort: string;
  isHome: boolean;
  fdr: number;
  kickoffTime: string | null;
  breakoutScore: number;
  surgeMultiplier: number;
  expectedXp: number;
  pHaul10Plus: number;
  pReturn5Plus: number;
  baselinePpg: number;
  breakoutGainOverBaseline: number;
  archetype: BreakoutArchetype;
  archetypeLabel: string;
  athleticMetrics: {
    topSpeedKmh: number | null;
    sprintsPer90: number | null;
    sprintDistPer90: number | null;
    distanceKmPer90: number | null;
    finishingQualityXgotDiff: number | null;
    shotsOnTargetPer90: number | null;
    boxTouchesPer90: number | null;
    chancesCreatedPer90: number | null;
    finalThirdPassesPer90: number | null;
    dribblesPer90: number | null;
    aerialWinPct: number | null;
    defConPer90: number | null;
    matchesTracked: number;
  };
  decomposition: {
    athleticCapability: number;
    tacticalMatchupFit: number;
    opponentVulnerability: number;
    finishingAndCreationForm: number;
    minutesSecurity: number;
  };
  matchupReasons: string[];
}

export interface FixtureTacticalMatchup {
  fixtureId: number;
  gw: number;
  kickoffTime: string | null;
  homeTeamId: number;
  awayTeamId: number;
  homeShort: string;
  awayShort: string;
  homeName: string;
  awayName: string;
  fdrHome: number;
  fdrAway: number;
  homeLambda: number;
  awayLambda: number;
  homeCsProb: number;
  awayCsProb: number;
  over25Prob: number;
  tacticalEdgeHome: number;
  tacticalEdgeAway: number;
  homeExploitChannels: Array<{ channel: string; score: number; reason: string }>;
  awayExploitChannels: Array<{ channel: string; score: number; reason: string }>;
  topHomeBreakouts: PlayerBreakoutCandidate[];
  topAwayBreakouts: PlayerBreakoutCandidate[];
  matchNarrative: string;
}

export interface BreakoutReport {
  generatedAt: string;
  targetGw: number;
  matchesAnalyzedTotal: number;
  optaTrackingCoveragePct: number;
  teamProfiles: TeamTacticalProfile[];
  fixtureMatchups: FixtureTacticalMatchup[];
  topBreakouts: PlayerBreakoutCandidate[];
  empiricalValidation: {
    season?: string;
    source?: string;
    isHistoricalBenchmark?: boolean;
    evaluatedGws: number[];
    totalPlayerGws: number;
    top20BreakoutAvgPts: number;
    leagueStarterAvgPts: number;
    top20Haul10RatePct: number;
    baselineHaul10RatePct: number;
    top10HitRate5PlusPct: number;
    formBaselineHitRate5PlusPct?: number;
    upliftMultiplier: number;
    recentRealizedHits: Array<{
      gw: number;
      webName: string;
      club: string;
      pos: PositionCode;
      opponentShort: string;
      breakoutScore: number;
      actualPts: number;
      actualMin: number;
      archetypeLabel: string;
    }>;
  };
}


