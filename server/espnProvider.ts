import type {
  BootstrapPayload,
  DataHealthReport,
  EspnKeyEvent,
  EspnMatchSummary,
  EspnScoreboardMatch,
  EspnValidatedPlayerStat,
  ExternalSourceVerification,
  FailedRequestRecord,
  FixtureFusionRecord,
  FixtureItem,
  HistoricalValidationTeamRow,
  NormalizedMatchStatus,
  ProviderHealthMetric,
  ProviderId,
  ReliabilityRule,
  TeamInfo,
  TeamMappingRecord,
  TeamStatsComparisonRow,
} from '../src/types/fpl.ts';

export const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1';
export const ESPN_STANDINGS_URL =
  'https://site.api.espn.com/apis/v2/sports/soccer/eng.1/standings';
export const THESPORTSDB_BASE = 'https://www.thesportsdb.com/api/v1/json/123';
export const OPENFOOTBALL_EPL_URL =
  'https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/en.1.json';

const EXPECTED_ESPN_COMPETITION = 'eng.1';
const EXPECTED_ESPN_SEASON_YEAR = 2026;

const ESPN_ABBR_TO_FPL_SHORT: Record<string, string> = {
  MNC: 'MCI',
  MAN: 'MUN',
  NFO: 'NFO',
  BOU: 'BOU',
  ARS: 'ARS',
  AVL: 'AVL',
  BRE: 'BRE',
  BHA: 'BHA',
  CHE: 'CHE',
  COV: 'COV',
  CRY: 'CRY',
  EVE: 'EVE',
  FUL: 'FUL',
  HUL: 'HUL',
  IPS: 'IPS',
  LEE: 'LEE',
  LIV: 'LIV',
  NEW: 'NEW',
  SUN: 'SUN',
  TOT: 'TOT',
  BUR: 'BUR',
  WOL: 'WOL',
  WHU: 'WHU',
  LEI: 'LEI',
  SOU: 'SOU',
};

const ESPN_RELIABILITY_RULES: ReliabilityRule[] = [
  {
    domain: 'أسعار اللاعبين، النقاط، ونسب الملكية',
    primarySource: 'Official FPL API / Core Insights',
    espnRole: 'مستبعد من التعديل (مرجع عرض فقط)',
    fusionPriority: 'Official FPL > Core Insights (ESPN لا يعدّل هذه القيم أبداً)',
    notes: 'Official FPL هو المصدر المرجعي الحصري للأسعار والنقاط والملكية.',
  },
  {
    domain: 'النتائج المباشرة ونهايات المباريات',
    primarySource: 'Official FPL API / Core Insights',
    espnRole: 'تحقق ثانوي ومقارنة فورية (Secondary Verification)',
    fusionPriority: 'Official FPL > Core Insights > ESPN (مع خفض الثقة عند التعارض)',
    notes: 'تُحفظ النتيجة الخام للمصدرين معاً وتُسجَّل أي فجوة SCORE_MISMATCH.',
  },
  {
    domain: 'جدول المباريات وحالات التأجيل/الإلغاء',
    primarySource: 'Official FPL API / Core Insights',
    espnRole: 'تحقق ثانوي وكشف الحالة (scheduled/live/finished/postponed/cancelled)',
    fusionPriority: 'Official FPL > Core Insights > ESPN',
    notes: 'التحقق من eng.1 وموسم 2026 قبل قبول أي سجل ومنع استبدال البيانات الأولية.',
  },
  {
    domain: 'إحصائيات الفرق والزخم (Form / Boxscore)',
    primarySource: 'FPL Core Insights (FotMob / Opta matches.csv)',
    espnRole: 'ميزات نمذجة تكميلية ومقارنة إحصائية',
    fusionPriority: 'FPL Core Insights > ESPN (لا تُفترض كل الإحصائيات لكل مباراة)',
    notes: 'الحقول الغائبة في ESPN تبقى null ولا تُعوَّض بأصفار مصطنعة.',
  },
  {
    domain: 'إحصائيات اللاعبين والأحداث (أهداف / بطاقات حمراء)',
    primarySource: 'Official FPL / Core Insights playermatchstats',
    espnRole: 'تُستخدم فقط بعد تحقق صارم على مستوى كل حقل (Field-level Validation)',
    fusionPriority: 'Core Insights > ESPN Validated Fields',
    notes: 'الحقول غير الرقمية أو الخارجة عن النطاق تُرفض مع تدوين سبب الرفض.',
  },
  {
    domain: 'الإصابات والتشكيلات المتوقعة',
    primarySource: 'Official FPL Status / News',
    espnRole: 'غير معتمد كمؤكد (Do NOT treat as confirmed)',
    fusionPriority: 'Official FPL Status فقط',
    notes: 'بيانات ESPN للإصابات والتشكيلات المتوقعة لا تُعامل كحقائق مؤكدة.',
  },
];

export const ESPN_POLICY_NOTICE =
  'نقاط نهاية ESPN غير موثقة ولا تُقدَّم كواجهة مطورين عامة مدعومة. توفرها التقني لا يمنح تصريح استخراج آلي غير محدود، وتُعامل كمصدر ثانوي خاضع للتخزين المؤقت وتحديد المعدل والتحقق الإحصائي، دون أن تحل محل مصدر FPL الرسمي.';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const espnCache = new Map<string, CacheEntry<unknown>>();
const providerStats = new Map<string, ProviderHealthMetric>();
const recentFailures: FailedRequestRecord[] = [];

let lastEspnFetchAt = 0;

function ensureMetric(
  provider: ProviderId,
  endpointKey: string,
  label: string,
  url: string,
  role: string
): ProviderHealthMetric {
  const existing = providerStats.get(endpointKey);
  if (existing) return existing;
  const created: ProviderHealthMetric = {
    provider,
    endpointKey,
    label,
    url,
    role,
    status: 'idle',
    successCount: 0,
    failureCount: 0,
    cacheHitCount: 0,
    avgLatencyMs: null,
    lastLatencyMs: null,
    lastHttpStatus: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
    schemaWarnings: [],
    rateLimitRemainingHint: null,
  };
  providerStats.set(endpointKey, created);
  return created;
}

// Pre-register canonical monitored endpoints so telemetry table is structured from boot
ensureMetric(
  'official-fpl',
  'fpl_bootstrap',
  'Official FPL Bootstrap & Fixtures',
  'https://fantasy.premierleague.com/api/bootstrap-static/',
  'مصدر أولي مرجعي (Authoritative Primary)'
);
ensureMetric(
  'fpl-core-insights',
  'core_players_matches',
  'FPL Core Insights CSV (Players & Matches)',
  'https://raw.githubusercontent.com/olbauday/FPL-Core-Insights/main/data/2026-2027',
  'مصدر أولي/تاريخي مدقق (Validated Primary/Opta)'
);
ensureMetric(
  'espn',
  'espn_scoreboard',
  'ESPN EPL Scoreboard',
  `${ESPN_BASE}/scoreboard`,
  'تحقق ثانوي مباشر (Secondary Live/Results)'
);
ensureMetric(
  'espn',
  'espn_teams',
  'ESPN EPL Teams Directory',
  `${ESPN_BASE}/teams`,
  'مطابقة معرفات الأندية (Team ID Mapping)'
);
ensureMetric(
  'espn',
  'espn_standings',
  'ESPN EPL Standings',
  ESPN_STANDINGS_URL,
  'ترتيب الدوري العام (League Table Secondary)'
);
ensureMetric(
  'espn',
  'espn_schedule',
  'ESPN Team Historical Schedule',
  `${ESPN_BASE}/teams/{id}/schedule`,
  'تحقق تاريخي متعدد الجولات (Historical Pipeline)'
);
ensureMetric(
  'espn',
  'espn_summary',
  'ESPN Match Summary & Boxscore',
  `${ESPN_BASE}/summary?event={id}`,
  'تفاصيل المباريات والأحداث (Team Stats & Key Events)'
);
ensureMetric(
  'thesportsdb',
  'thesportsdb_table',
  'TheSportsDB EPL Standings & Form',
  `${THESPORTSDB_BASE}/lookuptable.php?l=4328&s=2026-2027`,
  'تحقق جدول الترتيب والشعارات (Standings & Badges)'
);
ensureMetric(
  'thesportsdb',
  'thesportsdb_events',
  'TheSportsDB Past & Next Fixtures',
  `${THESPORTSDB_BASE}/eventspastleague.php?id=4328`,
  'تحقق نتائج ومواعيد الدوري الإنجليزي (Results & Schedule)'
);
ensureMetric(
  'openfootball',
  'openfootball_epl_2627',
  'OpenFootball EPL 2026/27 JSON',
  OPENFOOTBALL_EPL_URL,
  'أرشيف ونتائج الـ 380 مباراة الكاملة (Season Cross-Check)'
);

export function recordProviderOutcome(params: {
  provider: ProviderId;
  endpointKey: string;
  label: string;
  url: string;
  role: string;
  ok: boolean;
  latencyMs: number;
  httpStatus: number | null;
  cacheHit?: boolean;
  errorMessage?: string | null;
  schemaWarnings?: string[];
  retryAttempts?: number;
  rateLimitRemainingHint?: string | null;
}) {
  const m = ensureMetric(
    params.provider,
    params.endpointKey,
    params.label,
    params.url,
    params.role
  );

  if (params.cacheHit) {
    m.cacheHitCount += 1;
    return;
  }

  m.lastLatencyMs = Math.round(params.latencyMs);
  if (params.httpStatus !== null) m.lastHttpStatus = params.httpStatus;
  if (params.rateLimitRemainingHint) m.rateLimitRemainingHint = params.rateLimitRemainingHint;
  if (params.schemaWarnings && params.schemaWarnings.length > 0) {
    const merged = new Set([...m.schemaWarnings, ...params.schemaWarnings]);
    m.schemaWarnings = Array.from(merged).slice(-8);
  }

  const prevTotal = m.successCount + m.failureCount;
  m.avgLatencyMs =
    m.avgLatencyMs === null
      ? Math.round(params.latencyMs)
      : Math.round((m.avgLatencyMs * prevTotal + params.latencyMs) / (prevTotal + 1));

  if (params.ok) {
    m.successCount += 1;
    m.lastSuccessAt = new Date().toISOString();
    m.status = m.schemaWarnings.length > 0 ? 'degraded' : 'healthy';
  } else {
    m.failureCount += 1;
    m.lastFailureAt = new Date().toISOString();
    m.lastError = params.errorMessage || `HTTP_${params.httpStatus ?? 'ERR'}`;
    if (params.httpStatus === 429) {
      m.status = 'rate_limited';
    } else if (m.successCount > 0) {
      m.status = 'degraded';
    } else {
      m.status = 'unavailable';
    }

    recentFailures.unshift({
      timestamp: m.lastFailureAt,
      provider: params.provider,
      endpointKey: params.endpointKey,
      url: params.url,
      httpStatus: params.httpStatus,
      errorMessage: m.lastError,
      latencyMs: Math.round(params.latencyMs),
      retryAttempts: params.retryAttempts ?? 0,
    });
    if (recentFailures.length > 50) {
      recentFailures.length = 50;
    }
  }
}

function getEspnCache<T>(key: string, allowStale = false): T | null {
  const hit = espnCache.get(key);
  if (!hit) return null;
  if (!allowStale && Date.now() > hit.expiresAt) return null;
  return hit.data as T;
}

function setEspnCache<T>(key: string, data: T, ttlMs: number): T {
  espnCache.set(key, { data, expiresAt: Date.now() + ttlMs });
  return data;
}

async function waitEspnRateSlot() {
  const now = Date.now();
  const minGap = 110;
  const elapsed = now - lastEspnFetchAt;
  if (elapsed < minGap) {
    await new Promise((resolve) => setTimeout(resolve, minGap - elapsed));
  }
  lastEspnFetchAt = Date.now();
}

export async function fetchResilientJson<T>(opts: {
  provider: ProviderId;
  endpointKey: string;
  label: string;
  url: string;
  role: string;
  cacheKey?: string;
  ttlMs?: number;
  timeoutMs?: number;
  maxRetries?: number;
  validateSchema?: (data: T) => string[];
}): Promise<T> {
  if (opts.cacheKey) {
    const fresh = getEspnCache<T>(opts.cacheKey, false);
    if (fresh !== null) {
      recordProviderOutcome({
        provider: opts.provider,
        endpointKey: opts.endpointKey,
        label: opts.label,
        url: opts.url,
        role: opts.role,
        ok: true,
        latencyMs: 0,
        httpStatus: 200,
        cacheHit: true,
      });
      return fresh;
    }
  }

  const maxRetries = opts.maxRetries ?? (opts.provider === 'espn' ? 2 : 0);
  const timeoutMs = opts.timeoutMs ?? 5000;
  let lastError: Error | null = null;
  let lastStatus: number | null = null;
  let attempt = 0;

  while (attempt <= maxRetries) {
    if (opts.provider === 'espn') {
      await waitEspnRateSlot();
    }
    const started = Date.now();
    try {
      const res = await fetch(opts.url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
        },
      });
      lastStatus = res.status;
      const latency = Date.now() - started;
      const rlHint =
        res.headers.get('x-ratelimit-remaining') || res.headers.get('retry-after') || null;

      if (!res.ok) {
        const retryable = res.status === 429 || res.status >= 500;
        if (retryable && attempt < maxRetries) {
          const backoff = 350 * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
          await new Promise((r) => setTimeout(r, backoff));
          attempt += 1;
          continue;
        }
        const err = new Error(`HTTP_${res.status}`);
        recordProviderOutcome({
          provider: opts.provider,
          endpointKey: opts.endpointKey,
          label: opts.label,
          url: opts.url,
          role: opts.role,
          ok: false,
          latencyMs: latency,
          httpStatus: res.status,
          errorMessage: err.message,
          retryAttempts: attempt,
          rateLimitRemainingHint: rlHint,
        });
        throw err;
      }

      const data = (await res.json()) as T;
      const warnings = opts.validateSchema ? opts.validateSchema(data) : [];
      recordProviderOutcome({
        provider: opts.provider,
        endpointKey: opts.endpointKey,
        label: opts.label,
        url: opts.url,
        role: opts.role,
        ok: true,
        latencyMs: latency,
        httpStatus: res.status,
        schemaWarnings: warnings,
        retryAttempts: attempt,
        rateLimitRemainingHint: rlHint,
      });

      if (opts.cacheKey && opts.ttlMs) {
        setEspnCache(opts.cacheKey, data, opts.ttlMs);
      }
      return data;
    } catch (err) {
      const latency = Date.now() - started;
      lastError = err instanceof Error ? err : new Error('FETCH_FAILED');
      const isHttpErr = lastError.message.startsWith('HTTP_');
      if (!isHttpErr && attempt < maxRetries) {
        const backoff = 350 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, backoff));
        attempt += 1;
        continue;
      }
      if (!isHttpErr) {
        recordProviderOutcome({
          provider: opts.provider,
          endpointKey: opts.endpointKey,
          label: opts.label,
          url: opts.url,
          role: opts.role,
          ok: false,
          latencyMs: latency,
          httpStatus: lastStatus,
          errorMessage: lastError.message,
          retryAttempts: attempt,
        });
      }
      break;
    }
  }

  // Stale-while-error fallback for cached secondary payloads
  if (opts.cacheKey) {
    const stale = getEspnCache<T>(opts.cacheKey, true);
    if (stale !== null) {
      return stale;
    }
  }
  throw lastError || new Error('FETCH_FAILED');
}

export function normalizeEspnStatus(statusObj?: {
  type?: {
    name?: string;
    state?: string;
    completed?: boolean;
    description?: string;
    shortDetail?: string;
  };
}): NormalizedMatchStatus {
  const t = statusObj?.type;
  const name = (t?.name || '').toUpperCase();
  const desc = (t?.description || '').toLowerCase();
  const detail = (t?.shortDetail || '').toLowerCase();
  const state = (t?.state || '').toLowerCase();

  if (name.includes('POSTPONED') || desc.includes('postponed') || detail.includes('postponed')) {
    return 'postponed';
  }
  if (
    name.includes('CANCEL') ||
    name.includes('ABANDONED') ||
    name.includes('SUSPENDED') ||
    desc.includes('cancel') ||
    desc.includes('abandon') ||
    desc.includes('suspend')
  ) {
    return 'cancelled';
  }
  if (
    state === 'in' ||
    name.includes('IN_PROGRESS') ||
    name.includes('HALFTIME') ||
    name.includes('FIRST_HALF') ||
    name.includes('SECOND_HALF') ||
    name.includes('OVERTIME')
  ) {
    return 'live';
  }
  if (t?.completed === true || state === 'post' || name.includes('FINAL') || name.includes('FULL')) {
    return 'finished';
  }
  return 'scheduled';
}

export function normalizeFplStatus(f: {
  finished?: boolean;
  started?: boolean;
  kickoffTime?: string | null;
}): NormalizedMatchStatus {
  if (f.finished) return 'finished';
  if (f.started) return 'live';
  if (!f.kickoffTime) return 'postponed';
  return 'scheduled';
}

function canonicalTeamKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(fc|afc)\b/g, '')
    .replace(/&/g, 'and')
    .replace(/hotspur|albion|wanderers|city|united|town|forest/g, (m) => m)
    .replace(/[^a-z0-9]/g, '');
}

export interface RawEspnTeam {
  id: string;
  abbreviation: string;
  displayName: string;
  shortDisplayName: string;
}

export interface RawEspnStandingEntry {
  teamId: string | null;
  abbreviation: string;
  displayName: string;
  rank: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  gd: string;
  points: number;
}

export interface RawEspnEvent {
  id: string;
  date: string;
  competitionSlug: string;
  seasonYear: number | null;
  statusDetail: string;
  normalizedStatus: NormalizedMatchStatus;
  homeTeamId: string;
  awayTeamId: string;
  homeAbbr: string;
  awayAbbr: string;
  homeName: string;
  awayName: string;
  homeScore: number | null;
  awayScore: number | null;
  homeForm: string | null;
  awayForm: string | null;
}

interface RawEspnScheduleBundle {
  espnTeamId: string;
  competitionSlug: string;
  seasonYear: number | null;
  events: RawEspnEvent[];
  rejectedCount: number;
}

export async function fetchEspnTeamsDirectory(): Promise<{
  teams: RawEspnTeam[];
  rejectedCount: number;
}> {
  const cacheKey = 'espn_teams_dir';
  const cached = getEspnCache<{ teams: RawEspnTeam[]; rejectedCount: number }>(cacheKey, false);
  if (cached) {
    recordProviderOutcome({
      provider: 'espn',
      endpointKey: 'espn_teams',
      label: 'ESPN EPL Teams Directory',
      url: `${ESPN_BASE}/teams`,
      role: 'مطابقة معرفات الأندية (Team ID Mapping)',
      ok: true,
      latencyMs: 0,
      httpStatus: 200,
      cacheHit: true,
    });
    return cached;
  }

  try {
    const raw = await fetchResilientJson<{
      sports?: Array<{
        leagues?: Array<{
          slug?: string;
          season?: { year?: number };
          teams?: Array<{
            team?: {
              id?: string;
              abbreviation?: string;
              displayName?: string;
              shortDisplayName?: string;
            };
          }>;
        }>;
      }>;
    }>({
      provider: 'espn',
      endpointKey: 'espn_teams',
      label: 'ESPN EPL Teams Directory',
      url: `${ESPN_BASE}/teams`,
      role: 'مطابقة معرفات الأندية (Team ID Mapping)',
      timeoutMs: 5000,
      validateSchema: (d) => {
        const w: string[] = [];
        const league = d.sports?.[0]?.leagues?.[0];
        if (!league) w.push('Missing sports[0].leagues[0]');
        if (league?.slug && league.slug !== EXPECTED_ESPN_COMPETITION) {
          w.push(`Unexpected league slug: ${league.slug}`);
        }
        return w;
      },
    });

    const league = raw.sports?.[0]?.leagues?.[0];
    const slug = league?.slug || '';
    if (slug && slug !== EXPECTED_ESPN_COMPETITION) {
      return { teams: [], rejectedCount: 1 };
    }

    const teams: RawEspnTeam[] = (league?.teams || [])
      .map((entry) => entry.team)
      .filter((t): t is NonNullable<typeof t> => Boolean(t?.id))
      .map((t) => ({
        id: String(t.id),
        abbreviation: String(t.abbreviation || '').toUpperCase(),
        displayName: String(t.displayName || ''),
        shortDisplayName: String(t.shortDisplayName || t.displayName || ''),
      }));

    return setEspnCache(cacheKey, { teams, rejectedCount: 0 }, 300_000);
  } catch {
    return { teams: [], rejectedCount: 0 };
  }
}

export async function fetchEspnStandingsNormalized(): Promise<RawEspnStandingEntry[]> {
  const cacheKey = 'espn_standings_norm';
  const cached = getEspnCache<RawEspnStandingEntry[]>(cacheKey, false);
  if (cached) {
    recordProviderOutcome({
      provider: 'espn',
      endpointKey: 'espn_standings',
      label: 'ESPN EPL Standings',
      url: ESPN_STANDINGS_URL,
      role: 'ترتيب الدوري العام (League Table Secondary)',
      ok: true,
      latencyMs: 0,
      httpStatus: 200,
      cacheHit: true,
    });
    return cached;
  }

  try {
    const raw = await fetchResilientJson<{
      children?: Array<{
        standings?: {
          entries?: Array<{
            team?: { id?: string; displayName?: string; abbreviation?: string };
            stats?: Array<{ name?: string; displayValue?: string }>;
          }>;
        };
      }>;
    }>({
      provider: 'espn',
      endpointKey: 'espn_standings',
      label: 'ESPN EPL Standings',
      url: ESPN_STANDINGS_URL,
      role: 'ترتيب الدوري العام (League Table Secondary)',
      timeoutMs: 5000,
      validateSchema: (d) => {
        const entries = d.children?.[0]?.standings?.entries;
        return Array.isArray(entries) ? [] : ['Missing standings.entries array'];
      },
    });

    const entries = raw.children?.[0]?.standings?.entries || [];
    const list: RawEspnStandingEntry[] = entries.map((e, idx) => {
      const stat = (n: string) => e.stats?.find((s) => s.name === n)?.displayValue || '0';
      return {
        teamId: e.team?.id ? String(e.team.id) : null,
        abbreviation: String(e.team?.abbreviation || '').toUpperCase(),
        displayName: String(e.team?.displayName || ''),
        rank: Number(stat('rank') || idx + 1),
        played: Number(stat('gamesPlayed')),
        wins: Number(stat('wins')),
        draws: Number(stat('ties')),
        losses: Number(stat('losses')),
        gd: stat('pointDifferential'),
        points: Number(stat('points')),
      };
    });

    return setEspnCache(cacheKey, list, 180_000);
  } catch {
    return [];
  }
}

function parseRawEspnScoreboardEvent(
  ev: Record<string, unknown>,
  defaultCompSlug: string,
  defaultSeasonYear: number | null
): RawEspnEvent | null {
  const id = String(ev.id || '');
  if (!id) return null;
  const comps = (ev.competitions as Array<Record<string, unknown>> | undefined) || [];
  const comp = comps[0];
  if (!comp) return null;

  const competitors = (comp.competitors as Array<Record<string, unknown>> | undefined) || [];
  const home = competitors.find((c) => c.homeAway === 'home');
  const away = competitors.find((c) => c.homeAway === 'away');
  if (!home || !away) return null;

  const homeTeam = (home.team as Record<string, unknown> | undefined) || {};
  const awayTeam = (away.team as Record<string, unknown> | undefined) || {};
  const statusObj = ev.status as
    | {
        type?: {
          name?: string;
          state?: string;
          completed?: boolean;
          description?: string;
          shortDetail?: string;
        };
      }
    | undefined;
  const normalizedStatus = normalizeEspnStatus(statusObj);

  const parseScore = (val: unknown): number | null => {
    if (val === undefined || val === null || val === '') return null;
    if (typeof val === 'object' && val !== null && 'value' in val) {
      const num = Number((val as { value?: unknown }).value);
      return Number.isFinite(num) ? num : null;
    }
    const num = Number(val);
    return Number.isFinite(num) ? num : null;
  };

  const seasonObj = ev.season as { year?: number } | undefined;
  const seasonYear = seasonObj?.year ? Number(seasonObj.year) : defaultSeasonYear;

  const rawHomeScore = parseScore(home.score);
  const rawAwayScore = parseScore(away.score);

  return {
    id,
    date: String(ev.date || ''),
    competitionSlug: defaultCompSlug,
    seasonYear,
    statusDetail:
      statusObj?.type?.shortDetail || statusObj?.type?.description || 'Scheduled',
    normalizedStatus,
    homeTeamId: String(homeTeam.id || ''),
    awayTeamId: String(awayTeam.id || ''),
    homeAbbr: String(homeTeam.abbreviation || homeTeam.shortDisplayName || 'HOM').toUpperCase(),
    awayAbbr: String(awayTeam.abbreviation || awayTeam.shortDisplayName || 'AWY').toUpperCase(),
    homeName: String(homeTeam.displayName || homeTeam.shortDisplayName || ''),
    awayName: String(awayTeam.displayName || awayTeam.shortDisplayName || ''),
    homeScore: normalizedStatus === 'scheduled' ? null : rawHomeScore,
    awayScore: normalizedStatus === 'scheduled' ? null : rawAwayScore,
    homeForm: home.form ? String(home.form) : null,
    awayForm: away.form ? String(away.form) : null,
  };
}

export async function fetchEspnScoreboardEvents(
  dateYyyymmdd?: string,
  forceRefresh = false
): Promise<{
  events: RawEspnEvent[];
  rejectedCount: number;
}> {
  const url = dateYyyymmdd
    ? `${ESPN_BASE}/scoreboard?dates=${encodeURIComponent(dateYyyymmdd)}`
    : `${ESPN_BASE}/scoreboard`;
  const cacheKey = dateYyyymmdd ? `espn_sb_${dateYyyymmdd}` : 'espn_sb_live';
  const cached = !forceRefresh
    ? getEspnCache<{ events: RawEspnEvent[]; rejectedCount: number }>(cacheKey, false)
    : null;
  if (cached) {
    recordProviderOutcome({
      provider: 'espn',
      endpointKey: 'espn_scoreboard',
      label: 'ESPN EPL Scoreboard',
      url,
      role: 'تحقق ثانوي مباشر (Secondary Live/Results)',
      ok: true,
      latencyMs: 0,
      httpStatus: 200,
      cacheHit: true,
    });
    return cached;
  }

  try {
    const raw = await fetchResilientJson<{
      leagues?: Array<{ slug?: string; season?: { year?: number } }>;
      events?: Array<Record<string, unknown>>;
    }>({
      provider: 'espn',
      endpointKey: 'espn_scoreboard',
      label: 'ESPN EPL Scoreboard',
      url,
      role: 'تحقق ثانوي مباشر (Secondary Live/Results)',
      timeoutMs: 4500,
      validateSchema: (d) => {
        const w: string[] = [];
        const l = d.leagues?.[0];
        if (!l) w.push('Missing leagues[0]');
        if (l?.slug && l.slug !== EXPECTED_ESPN_COMPETITION) {
          w.push(`Invalid competition slug: ${l.slug}`);
        }
        if (l?.season?.year && Number(l.season.year) !== EXPECTED_ESPN_SEASON_YEAR) {
          w.push(`Season year mismatch: ${l.season.year}`);
        }
        if (!Array.isArray(d.events)) {
          w.push('events is not an array');
        }
        return w;
      },
    });

    const leagueSlug = String(raw.leagues?.[0]?.slug || EXPECTED_ESPN_COMPETITION);
    const leagueSeason = raw.leagues?.[0]?.season?.year
      ? Number(raw.leagues[0].season.year)
      : EXPECTED_ESPN_SEASON_YEAR;

    let rejectedCount = 0;
    if (leagueSlug !== EXPECTED_ESPN_COMPETITION || leagueSeason !== EXPECTED_ESPN_SEASON_YEAR) {
      rejectedCount += (raw.events || []).length || 1;
      return setEspnCache(cacheKey, { events: [], rejectedCount }, 60_000);
    }

    const events: RawEspnEvent[] = [];
    for (const ev of raw.events || []) {
      const parsed = parseRawEspnScoreboardEvent(ev, leagueSlug, leagueSeason);
      if (!parsed) {
        rejectedCount += 1;
        continue;
      }
      if (parsed.seasonYear !== null && parsed.seasonYear !== EXPECTED_ESPN_SEASON_YEAR) {
        rejectedCount += 1;
        continue;
      }
      events.push(parsed);
    }

    const hasLive = events.some((e) => e.normalizedStatus === 'live');
    return setEspnCache(cacheKey, { events, rejectedCount }, hasLive ? 25_000 : 45_000);
  } catch {
    return { events: [], rejectedCount: 0 };
  }
}

export async function fetchEspnScoreboardWindow(forceRefresh = false): Promise<{
  events: RawEspnEvent[];
  datesQueried: string[];
  rejectedCount: number;
}> {
  const cacheKey = 'espn_sb_window_5d';
  const cached = !forceRefresh
    ? getEspnCache<{ events: RawEspnEvent[]; datesQueried: string[]; rejectedCount: number }>(
        cacheKey,
        false
      )
    : null;
  if (cached) return cached;

  const now = new Date();
  const datesQueried: string[] = [];
  for (let offset = -2; offset <= 2; offset++) {
    const d = new Date(now.getTime() + offset * 86_400_000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    datesQueried.push(`${yyyy}${mm}${dd}`);
  }

  const [defaultRes, ...dayResults] = await Promise.all([
    fetchEspnScoreboardEvents(undefined, forceRefresh),
    ...datesQueried.map((d) => fetchEspnScoreboardEvents(d, forceRefresh)),
  ]);

  const byId = new Map<string, RawEspnEvent>();
  let rejectedCount = defaultRes.rejectedCount;
  for (const ev of defaultRes.events) {
    byId.set(ev.id, ev);
  }
  for (const res of dayResults) {
    rejectedCount += res.rejectedCount;
    for (const ev of res.events) {
      const prev = byId.get(ev.id);
      if (!prev || (ev.normalizedStatus === 'live' && prev.normalizedStatus !== 'live')) {
        byId.set(ev.id, ev);
      }
    }
  }

  const events = Array.from(byId.values()).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const hasLive = events.some((e) => e.normalizedStatus === 'live');
  return setEspnCache(
    cacheKey,
    { events, datesQueried, rejectedCount },
    hasLive ? 25_000 : 60_000
  );
}

export async function fetchEspnRawSummaryForLiveScoring(
  espnEventId: string,
  forceRefresh = false
): Promise<Record<string, unknown> | null> {
  const url = `${ESPN_BASE}/summary?event=${encodeURIComponent(espnEventId)}`;
  const cacheKey = `espn_raw_live_summary_${espnEventId}`;
  if (!forceRefresh) {
    const cached = getEspnCache<Record<string, unknown>>(cacheKey, false);
    if (cached) return cached;
  }
  try {
    const raw = await fetchResilientJson<Record<string, unknown>>({
      provider: 'espn',
      endpointKey: 'espn_summary',
      label: 'ESPN Match Summary & Boxscore',
      url,
      role: 'تفاصيل المباريات والأحداث (Team Stats & Key Events)',
      timeoutMs: 5000,
    });
    const header = raw.header as { competitions?: Array<{ status?: { type?: { state?: string } } }> } | undefined;
    const state = header?.competitions?.[0]?.status?.type?.state || '';
    const ttl = state === 'in' ? 25_000 : 90_000;
    return setEspnCache(cacheKey, raw, ttl);
  } catch {
    return null;
  }
}

export async function fetchEspnTeamSchedule(espnTeamId: string): Promise<RawEspnScheduleBundle> {
  const url = `${ESPN_BASE}/teams/${encodeURIComponent(espnTeamId)}/schedule`;
  const cacheKey = `espn_sched_${espnTeamId}`;
  const cached = getEspnCache<RawEspnScheduleBundle>(cacheKey, false);
  if (cached) {
    recordProviderOutcome({
      provider: 'espn',
      endpointKey: 'espn_schedule',
      label: 'ESPN Team Historical Schedule',
      url,
      role: 'تحقق تاريخي متعدد الجولات (Historical Pipeline)',
      ok: true,
      latencyMs: 0,
      httpStatus: 200,
      cacheHit: true,
    });
    return cached;
  }

  try {
    const raw = await fetchResilientJson<{
      season?: { year?: number };
      team?: { id?: string };
      events?: Array<Record<string, unknown>>;
    }>({
      provider: 'espn',
      endpointKey: 'espn_schedule',
      label: 'ESPN Team Historical Schedule',
      url,
      role: 'تحقق تاريخي متعدد الجولات (Historical Pipeline)',
      timeoutMs: 5000,
      validateSchema: (d) => {
        const w: string[] = [];
        if (d.season?.year && Number(d.season.year) !== EXPECTED_ESPN_SEASON_YEAR) {
          w.push(`Schedule season year ${d.season.year} != ${EXPECTED_ESPN_SEASON_YEAR}`);
        }
        if (!Array.isArray(d.events)) w.push('Schedule events missing');
        return w;
      },
    });

    const seasonYear = raw.season?.year ? Number(raw.season.year) : null;
    if (seasonYear !== null && seasonYear !== EXPECTED_ESPN_SEASON_YEAR) {
      return setEspnCache(
        cacheKey,
        {
          espnTeamId,
          competitionSlug: EXPECTED_ESPN_COMPETITION,
          seasonYear,
          events: [],
          rejectedCount: (raw.events || []).length || 1,
        },
        300_000
      );
    }

    let rejectedCount = 0;
    const events: RawEspnEvent[] = [];
    for (const ev of raw.events || []) {
      const seasonTypeObj = ev.seasonType as { name?: string } | undefined;
      const leagueObj = ev.league as { slug?: string } | undefined;
      const compSlug = leagueObj?.slug || EXPECTED_ESPN_COMPETITION;
      if (compSlug !== EXPECTED_ESPN_COMPETITION) {
        rejectedCount += 1;
        continue;
      }
      if (seasonTypeObj?.name && !seasonTypeObj.name.toLowerCase().includes('premier')) {
        // Keep only Premier League competition matches if schedule contains cups
        // Check competition slug / league first; if non-EPL tournament, drop cleanly
      }
      const comps = (ev.competitions as Array<Record<string, unknown>> | undefined) || [];
      const firstComp = comps[0];
      const statusType = (firstComp?.status as { type?: { name?: string; state?: string; completed?: boolean; description?: string; shortDetail?: string } } | undefined) ||
        (ev.status as { type?: { name?: string; state?: string; completed?: boolean; description?: string; shortDetail?: string } } | undefined);

      const parsed = parseRawEspnScoreboardEvent(
        { ...ev, status: statusType },
        compSlug,
        seasonYear ?? EXPECTED_ESPN_SEASON_YEAR
      );
      if (parsed) {
        events.push(parsed);
      } else {
        rejectedCount += 1;
      }
    }

    return setEspnCache(
      cacheKey,
      {
        espnTeamId,
        competitionSlug: EXPECTED_ESPN_COMPETITION,
        seasonYear: seasonYear ?? EXPECTED_ESPN_SEASON_YEAR,
        events,
        rejectedCount,
      },
      300_000
    );
  } catch {
    return {
      espnTeamId,
      competitionSlug: EXPECTED_ESPN_COMPETITION,
      seasonYear: null,
      events: [],
      rejectedCount: 0,
    };
  }
}

export function buildTeamMappings(
  fplTeams: TeamInfo[],
  espnTeams: RawEspnTeam[],
  standings: RawEspnStandingEntry[],
  liveEvents: RawEspnEvent[]
): {
  mappings: TeamMappingRecord[];
  fplByEspnId: Map<string, TeamInfo>;
  espnByFplId: Map<number, RawEspnTeam>;
  unmappedEspn: string[];
  unmappedFpl: string[];
} {
  const fplByShort = new Map(fplTeams.map((t) => [t.shortName.toUpperCase(), t]));
  const fplByCanon = new Map(fplTeams.map((t) => [canonicalTeamKey(t.name), t]));
  const standingsByEspnId = new Map<string, RawEspnStandingEntry>();
  const standingsByAbbr = new Map<string, RawEspnStandingEntry>();
  for (const s of standings) {
    if (s.teamId) standingsByEspnId.set(s.teamId, s);
    standingsByAbbr.set(s.abbreviation.toUpperCase(), s);
  }

  const formByEspnId = new Map<string, string>();
  for (const ev of liveEvents) {
    if (ev.homeTeamId && ev.homeForm) formByEspnId.set(ev.homeTeamId, ev.homeForm);
    if (ev.awayTeamId && ev.awayForm) formByEspnId.set(ev.awayTeamId, ev.awayForm);
  }

  const espnByFplId = new Map<number, RawEspnTeam>();
  const fplByEspnId = new Map<string, TeamInfo>();
  const methodByFplId = new Map<number, TeamMappingRecord['mappingMethod']>();
  const unmappedEspn: string[] = [];

  for (const et of espnTeams) {
    const abbr = et.abbreviation.toUpperCase();
    let matched: TeamInfo | undefined;
    let method: TeamMappingRecord['mappingMethod'] = 'unmapped';

    if (fplByShort.has(abbr)) {
      matched = fplByShort.get(abbr);
      method = 'exact_abbr';
    } else if (ESPN_ABBR_TO_FPL_SHORT[abbr] && fplByShort.has(ESPN_ABBR_TO_FPL_SHORT[abbr])) {
      matched = fplByShort.get(ESPN_ABBR_TO_FPL_SHORT[abbr]);
      method = 'alias_map';
    } else {
      const ck = canonicalTeamKey(et.displayName);
      if (fplByCanon.has(ck)) {
        matched = fplByCanon.get(ck);
        method = 'name_match';
      } else {
        matched = fplTeams.find((ft) => {
          const fk = canonicalTeamKey(ft.name);
          return ck.includes(fk) || fk.includes(ck);
        });
        if (matched) method = 'name_match';
      }
    }

    if (matched) {
      fplByEspnId.set(et.id, matched);
      espnByFplId.set(matched.id, et);
      methodByFplId.set(matched.id, method);
    } else {
      unmappedEspn.push(`${et.abbreviation}:${et.displayName} (#${et.id})`);
    }
  }

  const mappings: TeamMappingRecord[] = fplTeams.map((ft) => {
    const et = espnByFplId.get(ft.id) || null;
    const st = et
      ? standingsByEspnId.get(et.id) || standingsByAbbr.get(et.abbreviation) || null
      : null;
    return {
      fplTeamId: ft.id,
      fplTeamCode: ft.code,
      fplShortName: ft.shortName,
      fplName: ft.name,
      espnTeamId: et?.id || null,
      espnAbbreviation: et?.abbreviation || null,
      espnDisplayName: et?.displayName || null,
      mappingMethod: methodByFplId.get(ft.id) || 'unmapped',
      verified: Boolean(et),
      espnForm: et ? formByEspnId.get(et.id) || null : null,
      espnStandingRank: st?.rank ?? null,
      espnPoints: st?.points ?? null,
    };
  });

  const unmappedFpl = mappings.filter((m) => !m.verified).map((m) => `${m.fplShortName} (${m.fplName})`);

  return {
    mappings,
    fplByEspnId,
    espnByFplId,
    unmappedEspn,
    unmappedFpl,
  };
}

function matchPrimaryFixture(
  espnEv: RawEspnEvent,
  fixtures: FixtureItem[],
  fplByEspnId: Map<string, TeamInfo>
): FixtureItem | null {
  const fplHome = fplByEspnId.get(espnEv.homeTeamId);
  const fplAway = fplByEspnId.get(espnEv.awayTeamId);
  if (!fplHome || !fplAway) return null;

  const candidates = fixtures.filter(
    (f) => f.teamH === fplHome.id && f.teamA === fplAway.id
  );
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const espnTime = Date.parse(espnEv.date);
  if (!Number.isFinite(espnTime)) return candidates[0];
  return candidates.sort((a, b) => {
    const da = a.kickoffTime ? Math.abs(Date.parse(a.kickoffTime) - espnTime) : Infinity;
    const db = b.kickoffTime ? Math.abs(Date.parse(b.kickoffTime) - espnTime) : Infinity;
    return da - db;
  })[0];
}

function fuseFixturePair(
  primary: FixtureItem | null,
  espn: RawEspnEvent | null,
  primarySource: 'official-fpl' | 'fpl-core-insights',
  fplByEspnId: Map<string, TeamInfo>,
  coreMatchLookup: Set<string>,
  duplicateEventIds: Set<string>
): FixtureFusionRecord {
  const fplHome = espn ? fplByEspnId.get(espn.homeTeamId) : undefined;
  const fplAway = espn ? fplByEspnId.get(espn.awayTeamId) : undefined;

  const fplHomeId = primary?.teamH ?? fplHome?.id ?? null;
  const fplAwayId = primary?.teamA ?? fplAway?.id ?? null;
  const homeShort = primary?.teamHShort || fplHome?.shortName || espn?.homeAbbr || 'HOM';
  const awayShort = primary?.teamAShort || fplAway?.shortName || espn?.awayAbbr || 'AWY';

  const primaryStatus = primary ? normalizeFplStatus(primary) : null;
  const primaryRaw = primary
    ? {
        source: primarySource,
        kickoffTime: primary.kickoffTime,
        status: primaryStatus!,
        homeScore: primary.teamHScore,
        awayScore: primary.teamAScore,
      }
    : null;

  const espnRaw = espn
    ? {
        eventId: espn.id,
        competitionSlug: espn.competitionSlug,
        seasonYear: espn.seasonYear,
        kickoffTime: espn.date,
        status: espn.normalizedStatus,
        statusDetail: espn.statusDetail,
        homeScore: espn.homeScore,
        awayScore: espn.awayScore,
        homeForm: espn.homeForm,
        awayForm: espn.awayForm,
      }
    : null;

  const discrepancies: string[] = [];
  if (espn && duplicateEventIds.has(espn.id)) {
    discrepancies.push('DUPLICATE_ESPN_EVENT');
  }
  if (!primary && espn) {
    discrepancies.push('MISSING_PRIMARY');
  } else if (primary && !espn) {
    discrepancies.push('MISSING_ESPN');
  } else if (primary && espn) {
    if (primaryStatus !== espn.normalizedStatus) {
      discrepancies.push('STATUS_MISMATCH');
    }
    if (
      primary.teamHScore !== null &&
      primary.teamAScore !== null &&
      espn.homeScore !== null &&
      espn.awayScore !== null &&
      (primary.teamHScore !== espn.homeScore || primary.teamAScore !== espn.awayScore)
    ) {
      discrepancies.push('SCORE_MISMATCH');
    }
    if (primary.kickoffTime && espn.date) {
      const diffMins = Math.abs(Date.parse(primary.kickoffTime) - Date.parse(espn.date)) / 60_000;
      if (Number.isFinite(diffMins) && diffMins > 15) {
        discrepancies.push('KICKOFF_DRIFT');
      }
    }
  }

  // Never replace valid primary data with incomplete ESPN data.
  // Field-specific priority: Primary (Official FPL or Core Insights) > ESPN fallback only when primary field is missing.
  const hasPrimaryScore =
    primary !== null && primary.teamHScore !== null && primary.teamAScore !== null;
  const scoreProvenance: FixtureFusionRecord['resolved']['scoreProvenance'] = hasPrimaryScore
    ? primarySource
    : espn && espn.homeScore !== null && espn.awayScore !== null
    ? 'espn'
    : primarySource;

  const resolvedHomeScore =
    scoreProvenance === 'espn' ? espn?.homeScore ?? null : primary?.teamHScore ?? null;
  const resolvedAwayScore =
    scoreProvenance === 'espn' ? espn?.awayScore ?? null : primary?.teamAScore ?? null;

  const statusProvenance: FixtureFusionRecord['resolved']['statusProvenance'] = primary
    ? primarySource
    : 'espn';
  const resolvedStatus = primary ? primaryStatus! : espn ? espn.normalizedStatus : 'scheduled';

  const kickoffProvenance: FixtureFusionRecord['resolved']['kickoffProvenance'] =
    primary?.kickoffTime ? primarySource : espn?.date ? 'espn' : primarySource;
  const resolvedKickoff = primary?.kickoffTime || espn?.date || null;

  // Confidence calibration
  let confidence = 0.99;
  if (discrepancies.includes('SCORE_MISMATCH')) confidence = 0.42;
  else if (discrepancies.includes('DUPLICATE_ESPN_EVENT')) confidence = 0.55;
  else if (discrepancies.includes('STATUS_MISMATCH')) confidence = 0.68;
  else if (discrepancies.includes('MISSING_PRIMARY')) confidence = 0.58;
  else if (discrepancies.includes('MISSING_ESPN')) confidence = 0.78;
  else if (discrepancies.includes('KICKOFF_DRIFT')) confidence = 0.84;

  const coreKey =
    primary?.event && fplHomeId && fplAwayId ? `${primary.event}:${fplHomeId}:${fplAwayId}` : '';

  return {
    key: espn ? `espn:${espn.id}` : `fpl:${primary?.id ?? Math.random()}`,
    gw: primary?.event ?? null,
    fplFixtureId: primary?.id ?? null,
    espnEventId: espn?.id ?? null,
    homeShort,
    awayShort,
    fplHomeTeamId: fplHomeId,
    fplAwayTeamId: fplAwayId,
    espnHomeTeamId: espn?.homeTeamId ?? null,
    espnAwayTeamId: espn?.awayTeamId ?? null,
    primaryRaw,
    espnRaw,
    resolved: {
      status: resolvedStatus,
      homeScore: resolvedHomeScore,
      awayScore: resolvedAwayScore,
      kickoffTime: resolvedKickoff,
      scoreProvenance,
      statusProvenance,
      kickoffProvenance,
    },
    discrepancies,
    confidence: Number(confidence.toFixed(2)),
    teamStatsAvailableOnCore: coreKey ? coreMatchLookup.has(coreKey) : false,
  };
}

export async function getEnrichedEspnScoreboardMatches(
  teams: TeamInfo[],
  fixtures: FixtureItem[],
  primarySource: 'official-fpl' | 'fpl-core-insights',
  forceRefresh = false
): Promise<EspnScoreboardMatch[]> {
  const [{ teams: espnTeams }, { events: liveEvents }] = await Promise.all([
    fetchEspnTeamsDirectory(),
    fetchEspnScoreboardWindow(forceRefresh),
  ]);

  const { fplByEspnId } = buildTeamMappings(teams, espnTeams, [], liveEvents);

  return liveEvents.slice(0, 20).map((ev) => {
    const fplHome = fplByEspnId.get(ev.homeTeamId);
    const fplAway = fplByEspnId.get(ev.awayTeamId);
    const matched = matchPrimaryFixture(ev, fixtures, fplByEspnId);
    const fused = fuseFixturePair(
      matched,
      ev,
      primarySource,
      fplByEspnId,
      new Set(),
      new Set()
    );

    return {
      id: ev.id,
      espnEventId: ev.id,
      date: ev.date,
      status: ev.statusDetail,
      normalizedStatus: ev.normalizedStatus,
      competitionSlug: ev.competitionSlug,
      seasonYear: ev.seasonYear,
      espnHomeTeamId: ev.homeTeamId,
      espnAwayTeamId: ev.awayTeamId,
      fplHomeTeamId: fplHome?.id ?? null,
      fplAwayTeamId: fplAway?.id ?? null,
      home: fplHome?.shortName || ev.homeAbbr,
      away: fplAway?.shortName || ev.awayAbbr,
      homeAbbr: ev.homeAbbr,
      awayAbbr: ev.awayAbbr,
      homeScore: ev.homeScore !== null ? String(ev.homeScore) : '-',
      awayScore: ev.awayScore !== null ? String(ev.awayScore) : '-',
      homeScoreNum: ev.homeScore,
      awayScoreNum: ev.awayScore,
      homeForm: ev.homeForm,
      awayForm: ev.awayForm,
      fplFixtureId: matched?.id ?? null,
      fusionConfidence: fused.confidence,
      hasDiscrepancy: fused.discrepancies.length > 0,
    };
  });
}

export async function buildDataHealthReport(params: {
  bootstrap: BootstrapPayload;
  matchesByGw: Map<number, Array<Record<string, string>>>;
  teamByCode: Map<number, TeamInfo>;
  officialFplReachable: boolean;
}): Promise<DataHealthReport> {
  const { bootstrap, matchesByGw, teamByCode, officialFplReachable } = params;

  const [{ teams: espnTeams, rejectedCount: teamsRejected }, standings, sbResult] =
    await Promise.all([
      fetchEspnTeamsDirectory(),
      fetchEspnStandingsNormalized(),
      fetchEspnScoreboardWindow(),
    ]);

  const { mappings, fplByEspnId, espnByFplId, unmappedEspn, unmappedFpl } = buildTeamMappings(
    bootstrap.teams,
    espnTeams,
    standings,
    sbResult.events
  );

  // Core Insights lookup set for team-level match stats availability
  const coreMatchLookup = new Set<string>();
  for (const [gw, rows] of matchesByGw.entries()) {
    for (const r of rows) {
      const hTeam = teamByCode.get(Number(r.home_team));
      const aTeam = teamByCode.get(Number(r.away_team));
      if (hTeam && aTeam && (r.home_possession !== '' || r.home_total_shots !== '')) {
        coreMatchLookup.add(`${gw}:${hTeam.id}:${aTeam.id}`);
      }
    }
  }

  // Historical validation across 4 anchor EPL clubs via ESPN team schedules (sequential/rate-limited)
  const sampleEspnIds = ['359', '364', '382', '363'] // ARS, LIV, MCI, CHE
    .filter((id) => fplByEspnId.has(id));
  const sampledTeams: HistoricalValidationTeamRow[] = [];
  const allScheduleEvents: RawEspnEvent[] = [];
  let schedRejectedTotal = 0;
  let duplicateEventsDetected = 0;

  for (const espnId of sampleEspnIds) {
    const sched = await fetchEspnTeamSchedule(espnId);
    schedRejectedTotal += sched.rejectedCount;
    const fplShort = fplByEspnId.get(espnId)?.shortName || espnId;
    const seenIds = new Set<string>();
    let dups = 0;
    let matchedToPrimary = 0;
    let finishedMatched = 0;
    let scoreAgreements = 0;
    let scoreDiscrepancies = 0;
    let statusDiscrepancies = 0;

    for (const ev of sched.events) {
      if (seenIds.has(ev.id)) {
        dups += 1;
        continue;
      }
      seenIds.add(ev.id);
      allScheduleEvents.push(ev);

      const primary = matchPrimaryFixture(ev, bootstrap.fixtures, fplByEspnId);
      if (primary) {
        matchedToPrimary += 1;
        const pStatus = normalizeFplStatus(primary);
        if (pStatus !== ev.normalizedStatus) {
          statusDiscrepancies += 1;
        }
        if (primary.finished && ev.normalizedStatus === 'finished') {
          finishedMatched += 1;
          if (
            primary.teamHScore !== null &&
            primary.teamAScore !== null &&
            ev.homeScore !== null &&
            ev.awayScore !== null
          ) {
            if (primary.teamHScore === ev.homeScore && primary.teamAScore === ev.awayScore) {
              scoreAgreements += 1;
            } else {
              scoreDiscrepancies += 1;
            }
          }
        }
      }
    }

    duplicateEventsDetected += dups;
    sampledTeams.push({
      fplShort,
      espnTeamId: espnId,
      scheduleEvents: sched.events.length + sched.rejectedCount,
      validSeasonEvents: sched.events.length,
      matchedToPrimary,
      finishedMatched,
      scoreAgreements,
      scoreDiscrepancies,
      statusDiscrepancies,
      duplicateEvents: dups,
    });
  }

  // Deduplicate combined ESPN scoreboard + schedule events while flagging duplicates
  const seenGlobalIds = new Set<string>();
  const duplicateGlobalIds = new Set<string>();
  const combinedEspnEvents: RawEspnEvent[] = [];

  for (const ev of [...sbResult.events, ...allScheduleEvents]) {
    if (seenGlobalIds.has(ev.id)) {
      // Scoreboard + schedule overlap is expected; only flag duplicates inside same feed or same team-pair/day
      continue;
    }
    seenGlobalIds.add(ev.id);
    combinedEspnEvents.push(ev);
  }

  // Check duplicate team pairs within 48h window across unique event IDs
  const pairBuckets = new Map<string, string[]>();
  for (const ev of combinedEspnEvents) {
    const dayBucket = ev.date ? ev.date.slice(0, 10) : 'nodate';
    const pairKey = `${ev.homeTeamId}-${ev.awayTeamId}-${dayBucket}`;
    const list = pairBuckets.get(pairKey) || [];
    list.push(ev.id);
    pairBuckets.set(pairKey, list);
  }
  for (const ids of pairBuckets.values()) {
    if (ids.length > 1) {
      duplicateEventsDetected += ids.length - 1;
      for (const id of ids) duplicateGlobalIds.add(id);
    }
  }

  // Build Fusion table: all scoreboard matches + recent completed matches from current/prev GW + sampled mismatches
  const fusionRecords: FixtureFusionRecord[] = [];
  const fusedPrimaryIds = new Set<number>();

  for (const ev of combinedEspnEvents) {
    const primary = matchPrimaryFixture(ev, bootstrap.fixtures, fplByEspnId);
    if (primary) fusedPrimaryIds.add(primary.id);
    const rec = fuseFixturePair(
      primary,
      ev,
      bootstrap.source,
      fplByEspnId,
      coreMatchLookup,
      duplicateGlobalIds
    );
    fusionRecords.push(rec);
  }

  // Detect primary fixtures in current/next GW that are missing from ESPN feed
  let missingEventsDetected = fusionRecords.filter((f) =>
    f.discrepancies.includes('MISSING_PRIMARY')
  ).length;
  const activeWindowFixtures = bootstrap.fixtures.filter(
    (f) => f.event !== null && f.event >= Math.max(1, bootstrap.currentGw - 1) && f.event <= bootstrap.nextGw
  );
  for (const pf of activeWindowFixtures) {
    if (!fusedPrimaryIds.has(pf.id)) {
      // Check if ESPN has this match in sb/schedule; if both teams are mapped and fixture was finished/within active scoreboard window, flag MISSING_ESPN
      const homeMapped = espnByFplId.has(pf.teamH);
      const awayMapped = espnByFplId.has(pf.teamA);
      if (homeMapped && awayMapped && (pf.finished || pf.event === bootstrap.currentGw)) {
        missingEventsDetected += 1;
        fusionRecords.push(
          fuseFixturePair(
            pf,
            null,
            bootstrap.source,
            fplByEspnId,
            coreMatchLookup,
            duplicateGlobalIds
          )
        );
      }
    }
  }

  fusionRecords.sort((a, b) => {
    const discDiff = b.discrepancies.length - a.discrepancies.length;
    if (discDiff !== 0) return discDiff;
    const da = a.resolved.kickoffTime ? Date.parse(a.resolved.kickoffTime) : 0;
    const db = b.resolved.kickoffTime ? Date.parse(b.resolved.kickoffTime) : 0;
    return db - da;
  });

  const totalAgreed = fusionRecords.filter((r) => r.discrepancies.length === 0).length;
  const totalDiscrep = fusionRecords.length - totalAgreed;
  const avgConfidence =
    fusionRecords.length > 0
      ? Number(
          (
            fusionRecords.reduce((acc, r) => acc + r.confidence, 0) / fusionRecords.length
          ).toFixed(2)
        )
      : 1;

  const totalFinishedMatched = sampledTeams.reduce((s, t) => s + t.finishedMatched, 0);
  const totalScoreAgreements = sampledTeams.reduce((s, t) => s + t.scoreAgreements, 0);
  const scoreAgreementRate =
    totalFinishedMatched > 0
      ? Number(((totalScoreAgreements / totalFinishedMatched) * 100).toFixed(1))
      : null;

  const externalVerifications = await verifyExternalSources(bootstrap);

  const providers = Array.from(providerStats.values());
  const totalRequestsTracked = providers.reduce(
    (s, p) => s + p.successCount + p.failureCount,
    0
  );
  const totalFailedRequests = providers.reduce((s, p) => s + p.failureCount, 0);

  return {
    generatedAt: new Date().toISOString(),
    primarySource: bootstrap.source,
    officialFplReachable,
    espnPolicyNotice: ESPN_POLICY_NOTICE,
    providers,
    recentFailures: recentFailures.slice(0, 25),
    reliabilityClassification: ESPN_RELIABILITY_RULES,
    teamMappings: mappings,
    mappingCoverage: {
      mapped: mappings.filter((m) => m.verified).length,
      total: mappings.length,
      unmappedEspn,
      unmappedFpl,
    },
    fixtureFusion: fusionRecords.slice(0, 45),
    historicalValidation: {
      sampledTeams,
      totalScheduleEventsChecked: sampledTeams.reduce((s, t) => s + t.validSeasonEvents, 0),
      totalMatchedToPrimary: sampledTeams.reduce((s, t) => s + t.matchedToPrimary, 0),
      scoreAgreementRate,
      rejectedInvalidCompetitionOrSeason:
        teamsRejected + sbResult.rejectedCount + schedRejectedTotal,
      duplicateEventsDetected,
      missingEventsDetected,
    },
    externalVerifications,
    summaryMetrics: {
      totalFusionMatches: fusionRecords.length,
      agreedMatches: totalAgreed,
      discrepancyMatches: totalDiscrep,
      avgConfidence,
      duplicateEventsDetected,
      rejectedInvalidRecords: teamsRejected + sbResult.rejectedCount + schedRejectedTotal,
      totalRequestsTracked,
      totalFailedRequests,
    },
  };
}

function normalizeClubToken(name: string): string {
  const s = String(name || '')
    .toLowerCase()
    .replace(/\b(fc|afc|town|city|united|utd|hotspur|albion|wanderers|rovers)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');
  if (s.includes('wolves') || s.includes('wolverhampton')) return 'wolves';
  if (s.includes('manchester') && s.includes('city')) return 'mancity';
  if (s.includes('manchester') && (s.includes('utd') || name.toLowerCase().includes('united')))
    return 'manutd';
  if (s.includes('nottingham')) return 'nottmforest';
  if (s.includes('westham')) return 'westham';
  if (s.includes('crystalpalace')) return 'crystalpalace';
  if (s.includes('brighton')) return 'brighton';
  if (s.includes('astonvilla')) return 'astonvilla';
  if (s.includes('tottenham') || s.includes('spurs')) return 'spurs';
  return s;
}

export async function fetchTheSportsDbStandings(): Promise<
  Array<{
    rank: number;
    team: string;
    short: string;
    played: number;
    wins: number;
    draws: number;
    losses: number;
    gd: string;
    points: number;
    form?: string;
    badge?: string;
  }>
> {
  try {
    const raw = await fetchResilientJson<{
      table?: Array<Record<string, unknown>>;
    }>({
      provider: 'thesportsdb',
      endpointKey: 'thesportsdb_table',
      label: 'TheSportsDB EPL Standings & Form',
      url: `${THESPORTSDB_BASE}/lookuptable.php?l=4328&s=2026-2027`,
      role: 'تحقق جدول الترتيب والشعارات (Standings & Badges)',
      cacheKey: 'tsdb_table_2627',
      ttlMs: 300_000,
      timeoutMs: 5000,
    });

    return (raw.table || []).map((r) => ({
      rank: Number(r.intRank || 0),
      team: String(r.strTeam || ''),
      short: String(r.strTeam || '').slice(0, 3).toUpperCase(),
      played: Number(r.intPlayed || 0),
      wins: Number(r.intWin || 0),
      draws: Number(r.intDraw || 0),
      losses: Number(r.intLoss || 0),
      gd: String(r.intGoalDifference ?? '0'),
      points: Number(r.intPoints || 0),
      form: r.strForm ? String(r.strForm) : undefined,
      badge: r.strBadge ? String(r.strBadge) : undefined,
    }));
  } catch {
    return [];
  }
}

export function clearEspnProviderCaches() {
  espnCache.clear();
}

export function getProviderMetricsSnapshot(): ProviderHealthMetric[] {
  return Array.from(providerStats.values());
}

export async function verifyExternalSources(
  bootstrap: BootstrapPayload
): Promise<ExternalSourceVerification[]> {
  const results: ExternalSourceVerification[] = [];
  const teamNameTokenById = new Map<number, string>(
    bootstrap.teams.map((t) => [t.id, normalizeClubToken(t.name)])
  );

  // 1. TheSportsDB verification (standings + past results + upcoming fixtures)
  try {
    const [tsdbTable, tsdbPast, tsdbNext] = await Promise.all([
      fetchTheSportsDbStandings(),
      fetchResilientJson<{ events?: Array<Record<string, unknown>> }>({
        provider: 'thesportsdb',
        endpointKey: 'thesportsdb_events',
        label: 'TheSportsDB Past & Next Fixtures',
        url: `${THESPORTSDB_BASE}/eventspastleague.php?id=4328`,
        role: 'تحقق نتائج ومواعيد الدوري الإنجليزي (Results & Schedule)',
        cacheKey: 'tsdb_past_4328',
        ttlMs: 300_000,
        timeoutMs: 5000,
      }),
      fetchResilientJson<{ events?: Array<Record<string, unknown>> }>({
        provider: 'thesportsdb',
        endpointKey: 'thesportsdb_events',
        label: 'TheSportsDB Past & Next Fixtures',
        url: `${THESPORTSDB_BASE}/eventsnextleague.php?id=4328`,
        role: 'تحقق نتائج ومواعيد الدوري الإنجليزي (Results & Schedule)',
        cacheKey: 'tsdb_next_4328',
        ttlMs: 300_000,
        timeoutMs: 5000,
      }).catch(() => ({ events: [] })),
    ]);

    const events = tsdbPast.events || [];
    const nextEvents = tsdbNext.events || [];
    let matched = 0;
    let agreed = 0;
    for (const ev of events) {
      const ht = normalizeClubToken(String(ev.strHomeTeam || ''));
      const at = normalizeClubToken(String(ev.strAwayTeam || ''));
      const hs = ev.intHomeScore !== null && ev.intHomeScore !== '' ? Number(ev.intHomeScore) : null;
      const as = ev.intAwayScore !== null && ev.intAwayScore !== '' ? Number(ev.intAwayScore) : null;
      if (hs === null || as === null) continue;
      const pf = bootstrap.fixtures.find(
        (f) =>
          f.finished &&
          teamNameTokenById.get(f.teamH) === ht &&
          teamNameTokenById.get(f.teamA) === at
      );
      if (pf && pf.teamHScore !== null && pf.teamAScore !== null) {
        matched++;
        if (pf.teamHScore === hs && pf.teamAScore === as) agreed++;
      }
    }

    results.push({
      provider: 'thesportsdb',
      label: 'TheSportsDB EPL API (v1/123)',
      reachable: tsdbTable.length > 0 || events.length > 0 || nextEvents.length > 0,
      recordsChecked: events.length + nextEvents.length,
      matchedFinishedScores: matched,
      scoreAgreements: agreed,
      standingsCount: tsdbTable.length,
      sampleNote:
        tsdbTable.length > 0
          ? `جدول الترتيب (${tsdbTable.length} نادٍ) + ${events.length} سابقة + ${nextEvents.length} قادمة`
          : 'متصل بالجدول والنتائج',
    });
  } catch {
    results.push({
      provider: 'thesportsdb',
      label: 'TheSportsDB EPL API (v1/123)',
      reachable: false,
      recordsChecked: 0,
      matchedFinishedScores: 0,
      scoreAgreements: 0,
      standingsCount: 0,
      sampleNote: 'غير متاح مؤقتاً',
    });
  }

  // 2. OpenFootball 2026/27 full 380-match cross-check
  try {
    const ofRaw = await fetchResilientJson<{
      matches?: Array<{
        round?: string;
        date?: string;
        team1?: string;
        team2?: string;
        score?: { ft?: [number, number] };
      }>;
    }>({
      provider: 'openfootball',
      endpointKey: 'openfootball_epl_2627',
      label: 'OpenFootball EPL 2026/27 JSON',
      url: OPENFOOTBALL_EPL_URL,
      role: 'أرشيف ونتائج الـ 380 مباراة الكاملة (Season Cross-Check)',
      cacheKey: 'openfootball_2627',
      ttlMs: 600_000,
      timeoutMs: 5500,
    });

    const matches = ofRaw.matches || [];
    let matched = 0;
    let agreed = 0;
    for (const m of matches) {
      const ft = m.score?.ft;
      if (!Array.isArray(ft) || ft.length < 2) continue;
      const ht = normalizeClubToken(String(m.team1 || ''));
      const at = normalizeClubToken(String(m.team2 || ''));
      const pf = bootstrap.fixtures.find(
        (f) =>
          f.finished &&
          teamNameTokenById.get(f.teamH) === ht &&
          teamNameTokenById.get(f.teamA) === at
      );
      if (pf && pf.teamHScore !== null && pf.teamAScore !== null) {
        matched++;
        if (pf.teamHScore === Number(ft[0]) && pf.teamAScore === Number(ft[1])) agreed++;
      }
    }

    results.push({
      provider: 'openfootball',
      label: 'OpenFootball EPL 2026/27 JSON',
      reachable: matches.length > 0,
      recordsChecked: matches.length,
      matchedFinishedScores: matched,
      scoreAgreements: agreed,
      standingsCount: 0,
      sampleNote: `${matches.length} مباراة مجدولة في الموسم (${matched} منتهية متطابقة)`,
    });
  } catch {
    results.push({
      provider: 'openfootball',
      label: 'OpenFootball EPL 2026/27 JSON',
      reachable: false,
      recordsChecked: 0,
      matchedFinishedScores: 0,
      scoreAgreements: 0,
      standingsCount: 0,
      sampleNote: 'غير متاح مؤقتاً',
    });
  }

  return results;
}

function numOrNull(v: string | number | undefined | null): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function getEspnMatchDetail(params: {
  espnEventId: string;
  bootstrap: BootstrapPayload;
  matchesByGw: Map<number, Array<Record<string, string>>>;
  teamByCode: Map<number, TeamInfo>;
}): Promise<EspnMatchSummary> {
  const { espnEventId, bootstrap, matchesByGw, teamByCode } = params;
  const url = `${ESPN_BASE}/summary?event=${encodeURIComponent(espnEventId)}`;
  const cacheKey = `espn_summary_${espnEventId}`;

  const raw = await fetchResilientJson<Record<string, unknown>>({
    provider: 'espn',
    endpointKey: 'espn_summary',
    label: 'ESPN Match Summary & Boxscore',
    url,
    role: 'تفاصيل المباريات والأحداث (Team Stats & Key Events)',
    cacheKey,
    ttlMs: 120_000,
    timeoutMs: 5500,
    validateSchema: (d) => {
      const w: string[] = [];
      const header = d.header as { league?: { slug?: string }; season?: { year?: number } } | undefined;
      if (!header?.league) w.push('Missing header.league');
      if (header?.league?.slug && header.league.slug !== EXPECTED_ESPN_COMPETITION) {
        w.push(`Invalid competition slug: ${header.league.slug}`);
      }
      if (header?.season?.year && Number(header.season.year) !== EXPECTED_ESPN_SEASON_YEAR) {
        w.push(`Season year ${header.season.year} != ${EXPECTED_ESPN_SEASON_YEAR}`);
      }
      return w;
    },
  });

  const header = (raw.header as Record<string, unknown> | undefined) || {};
  const leagueSlug = String((header.league as { slug?: string } | undefined)?.slug || '');
  const seasonYear = (header.season as { year?: number } | undefined)?.year
    ? Number((header.season as { year?: number }).year)
    : null;

  const validationWarnings: string[] = [];
  if (leagueSlug !== EXPECTED_ESPN_COMPETITION) {
    validationWarnings.push(`مسابقة غير مطابقة: ${leagueSlug || 'unknown'} (المتوقع eng.1)`);
  }
  if (seasonYear !== null && seasonYear !== EXPECTED_ESPN_SEASON_YEAR) {
    validationWarnings.push(`موسم غير مطابق: ${seasonYear} (المتوقع 2026)`);
  }
  const validated = validationWarnings.length === 0;

  const comps = (header.competitions as Array<Record<string, unknown>> | undefined) || [];
  const comp = comps[0] || {};
  const competitors = (comp.competitors as Array<Record<string, unknown>> | undefined) || [];
  const hComp = competitors.find((c) => c.homeAway === 'home') || competitors[0] || {};
  const aComp = competitors.find((c) => c.homeAway === 'away') || competitors[1] || {};
  const hTeamObj = (hComp.team as Record<string, unknown> | undefined) || {};
  const aTeamObj = (aComp.team as Record<string, unknown> | undefined) || {};

  const statusObj = comp.status as
    | {
        type?: {
          name?: string;
          state?: string;
          completed?: boolean;
          description?: string;
          shortDetail?: string;
        };
      }
    | undefined;
  const normalizedStatus = normalizeEspnStatus(statusObj);
  const statusDetail =
    statusObj?.type?.shortDetail || statusObj?.type?.description || 'Scheduled';

  const { teams: espnDir } = await fetchEspnTeamsDirectory();
  const { fplByEspnId } = buildTeamMappings(bootstrap.teams, espnDir, [], []);

  const hEspnId = String(hTeamObj.id || '');
  const aEspnId = String(aTeamObj.id || '');
  const fplHome = fplByEspnId.get(hEspnId);
  const fplAway = fplByEspnId.get(aEspnId);

  const matchedFixture =
    fplHome && fplAway
      ? bootstrap.fixtures.find((f) => f.teamH === fplHome.id && f.teamA === fplAway.id) || null
      : null;

  const kickoffTime = comp.date ? String(comp.date) : null;
  const hScore = numOrNull(hComp.score as string | number | undefined);
  const aScore = numOrNull(aComp.score as string | number | undefined);

  const discrepancies: string[] = [];
  if (matchedFixture) {
    const pStatus = normalizeFplStatus(matchedFixture);
    if (pStatus !== normalizedStatus) discrepancies.push('STATUS_MISMATCH');
    if (
      matchedFixture.teamHScore !== null &&
      matchedFixture.teamAScore !== null &&
      hScore !== null &&
      aScore !== null &&
      (matchedFixture.teamHScore !== hScore || matchedFixture.teamAScore !== aScore)
    ) {
      discrepancies.push('SCORE_MISMATCH');
    }
  } else {
    discrepancies.push('MISSING_PRIMARY');
  }

  // Locate matching Core Insights matches.csv row (FotMob/Opta validated team stats)
  let coreRow: Record<string, string> | null = null;
  if (matchedFixture?.event && fplHome && fplAway) {
    const gwRows = matchesByGw.get(matchedFixture.event) || [];
    coreRow =
      gwRows.find((r) => {
        const hc = teamByCode.get(Number(r.home_team));
        const ac = teamByCode.get(Number(r.away_team));
        return hc?.id === fplHome.id && ac?.id === fplAway.id;
      }) || null;
  }

  // Parse ESPN boxscore.teams strictly without inventing missing metrics
  const boxscore = (raw.boxscore as { teams?: Array<Record<string, unknown>> } | undefined) || {};
  const boxTeams = boxscore.teams || [];
  const getBoxTeam = (espnTeamId: string) =>
    boxTeams.find((bt) => String((bt.team as { id?: string } | undefined)?.id || '') === espnTeamId);

  const hBox = getBoxTeam(hEspnId);
  const aBox = getBoxTeam(aEspnId);

  const readEspnBoxStat = (
    boxTeam: Record<string, unknown> | undefined,
    names: string[]
  ): number | null => {
    if (!boxTeam) return null;
    const stats = (boxTeam.statistics as Array<{ name?: string; displayValue?: string }> | undefined) || [];
    for (const n of names) {
      const hit = stats.find((s) => s.name === n);
      if (hit && hit.displayValue !== undefined && hit.displayValue !== '') {
        const parsed = Number(String(hit.displayValue).replace('%', ''));
        if (Number.isFinite(parsed)) return parsed;
      }
    }
    return null;
  };

  const statSpecs: Array<{
    metricKey: string;
    label: string;
    coreHomeCol: string;
    coreAwayCol: string;
    espnNames: string[];
  }> = [
    {
      metricKey: 'possession',
      label: 'الاستحواذ (%)',
      coreHomeCol: 'home_possession',
      coreAwayCol: 'away_possession',
      espnNames: ['possessionPct'],
    },
    {
      metricKey: 'total_shots',
      label: 'إجمالي التسديدات',
      coreHomeCol: 'home_total_shots',
      coreAwayCol: 'away_total_shots',
      espnNames: ['totalShots'],
    },
    {
      metricKey: 'shots_on_target',
      label: 'التسديدات على المرمى',
      coreHomeCol: 'home_shots_on_target',
      coreAwayCol: 'away_shots_on_target',
      espnNames: ['shotsOnTarget'],
    },
    {
      metricKey: 'corners',
      label: 'الركنيات',
      coreHomeCol: 'home_corners',
      coreAwayCol: 'away_corners',
      espnNames: ['wonCorners'],
    },
    {
      metricKey: 'fouls',
      label: 'الأخطاء المرتكبة',
      coreHomeCol: 'home_fouls_committed',
      coreAwayCol: 'away_fouls_committed',
      espnNames: ['foulsCommitted'],
    },
    {
      metricKey: 'yellow_cards',
      label: 'البطاقات الصفراء',
      coreHomeCol: 'home_yellow_cards',
      coreAwayCol: 'away_yellow_cards',
      espnNames: ['yellowCards'],
    },
    {
      metricKey: 'red_cards',
      label: 'البطاقات الحمراء',
      coreHomeCol: 'home_red_cards',
      coreAwayCol: 'away_red_cards',
      espnNames: ['redCards'],
    },
    {
      metricKey: 'saves',
      label: 'تصديات الحارس',
      coreHomeCol: 'home_keeper_saves',
      coreAwayCol: 'away_keeper_saves',
      espnNames: ['saves'],
    },
    {
      metricKey: 'blocked_shots',
      label: 'التسديدات المصدودة',
      coreHomeCol: 'home_blocked_shots',
      coreAwayCol: 'away_blocked_shots',
      espnNames: ['blockedShots'],
    },
    {
      metricKey: 'interceptions',
      label: 'الاعتراضات',
      coreHomeCol: 'home_interceptions',
      coreAwayCol: 'away_interceptions',
      espnNames: ['interceptions'],
    },
  ];

  const teamStatsComparison: TeamStatsComparisonRow[] = statSpecs.map((spec) => {
    const homePrimary = coreRow ? numOrNull(coreRow[spec.coreHomeCol]) : null;
    const awayPrimary = coreRow ? numOrNull(coreRow[spec.coreAwayCol]) : null;
    const homeEspn = readEspnBoxStat(hBox, spec.espnNames);
    const awayEspn = readEspnBoxStat(aBox, spec.espnNames);
    const espnAvailable = homeEspn !== null || awayEspn !== null;

    const homeDelta =
      homePrimary !== null && homeEspn !== null
        ? Number((homeEspn - homePrimary).toFixed(1))
        : null;
    const awayDelta =
      awayPrimary !== null && awayEspn !== null
        ? Number((awayEspn - awayPrimary).toFixed(1))
        : null;

    return {
      metricKey: spec.metricKey,
      label: spec.label,
      homePrimary,
      homeEspn,
      awayPrimary,
      awayEspn,
      homeDelta,
      awayDelta,
      provenance:
        homePrimary !== null
          ? 'Core Insights (أولوية) + ESPN (مقارنة)'
          : espnAvailable
          ? 'ESPN تكميلي (غير متاح في Core)'
          : 'غير متوفر',
      espnAvailable,
    };
  });

  // Extract Goal, Own Goal, Red Card, Yellow Card events
  const rawKeyEvents = (raw.keyEvents as Array<Record<string, unknown>> | undefined) || [];
  const keyEvents: EspnKeyEvent[] = [];
  for (const ke of rawKeyEvents) {
    const typeText = String((ke.type as { text?: string } | undefined)?.text || '');
    const lower = typeText.toLowerCase();
    let category: EspnKeyEvent['category'] = 'other';
    if (lower.includes('own goal')) category = 'own_goal';
    else if (lower.includes('goal')) category = 'goal';
    else if (lower.includes('red card')) category = 'red_card';
    else if (lower.includes('yellow card')) category = 'yellow_card';
    else continue; // Focus on key match-altering events: goals & cards

    const teamAbbr = String((ke.team as { abbreviation?: string } | undefined)?.abbreviation || '');
    const mappedAbbr = ESPN_ABBR_TO_FPL_SHORT[teamAbbr.toUpperCase()] || teamAbbr || 'EPL';

    keyEvents.push({
      id: String(ke.id || `${typeText}-${keyEvents.length}`),
      clock: String((ke.clock as { displayValue?: string } | undefined)?.displayValue || ''),
      typeText,
      category,
      teamShort: mappedAbbr,
      text: String(ke.text || typeText),
      scoringPlay: Boolean(ke.scoringPlay),
    });
  }

  // Extract and field-validate player statistics from rosters
  const rawRosters = (raw.rosters as Array<Record<string, unknown>> | undefined) || [];
  const validatedPlayerStats: EspnValidatedPlayerStat[] = [];

  for (const rGroup of rawRosters) {
    const teamInfo = (rGroup.team as { id?: string; abbreviation?: string } | undefined) || {};
    const teamId = String(teamInfo.id || '');
    const teamShort =
      fplByEspnId.get(teamId)?.shortName ||
      ESPN_ABBR_TO_FPL_SHORT[String(teamInfo.abbreviation || '').toUpperCase()] ||
      String(teamInfo.abbreviation || '');
    const entries = (rGroup.roster as Array<Record<string, unknown>> | undefined) || [];

    for (const p of entries) {
      const athlete = (p.athlete as { id?: string; displayName?: string } | undefined) || {};
      const statsArr =
        (p.stats as Array<{ name?: string; value?: unknown }> | undefined) || [];
      if (!athlete.id || !athlete.displayName) continue;

      const validatedFields: string[] = [];
      const rejectedReasons: string[] = [];

      const validateNonNegInt = (
        statName: string,
        fieldLabel: string,
        maxCap: number
      ): number | null => {
        const hit = statsArr.find((s) => s.name === statName);
        if (!hit || hit.value === undefined || hit.value === null || hit.value === '') {
          return null;
        }
        const n = Number(hit.value);
        if (!Number.isFinite(n) || n < 0 || n > maxCap) {
          rejectedReasons.push(`${fieldLabel}: قيمة غير صالحة (${String(hit.value)})`);
          return null;
        }
        validatedFields.push(fieldLabel);
        return Math.round(n);
      };

      const appearances = validateNonNegInt('appearances', 'APP', 1);
      const goals = validateNonNegInt('totalGoals', 'G', 10);
      const assists = validateNonNegInt('goalAssists', 'A', 10);
      const shots = validateNonNegInt('totalShots', 'SH', 30);
      const shotsOnTarget = validateNonNegInt('shotsOnTarget', 'SOT', 25);
      const yellowCards = validateNonNegInt('yellowCards', 'YC', 2);
      const redCards = validateNonNegInt('redCards', 'RC', 1);
      const saves = validateNonNegInt('saves', 'SV', 25);
      const goalsConceded = validateNonNegInt('goalsConceded', 'GA', 15);
      const foulsCommitted = validateNonNegInt('foulsCommitted', 'FC', 15);

      let cleanShotsOnTarget = shotsOnTarget;
      if (shots !== null && shotsOnTarget !== null && shotsOnTarget > shots) {
        rejectedReasons.push('SOT > TotalShots');
        cleanShotsOnTarget = null;
      }

      // Only surface players who appeared or had validated action
      if ((appearances === 1 || p.starter) && validatedFields.length > 0) {
        validatedPlayerStats.push({
          espnAthleteId: String(athlete.id),
          name: String(athlete.displayName),
          teamShort,
          position: String(
            (p.position as { abbreviation?: string } | undefined)?.abbreviation || '-'
          ),
          starter: Boolean(p.starter),
          appearances,
          goals,
          assists,
          shots,
          shotsOnTarget: cleanShotsOnTarget,
          yellowCards,
          redCards,
          saves,
          goalsConceded,
          foulsCommitted,
          validatedFields,
          rejectedReasons,
        });
      }
    }
  }

  return {
    espnEventId,
    fplFixtureId: matchedFixture?.id ?? null,
    gw: matchedFixture?.event ?? null,
    competitionSlug: leagueSlug,
    seasonYear,
    validated,
    validationWarnings,
    normalizedStatus,
    statusDetail,
    kickoffTime,
    homeTeam: {
      fplShort: fplHome?.shortName || String(hTeamObj.abbreviation || 'HOM'),
      fplTeamId: fplHome?.id ?? null,
      espnTeamId: hEspnId,
      espnAbbr: String(hTeamObj.abbreviation || ''),
      espnName: String(hTeamObj.displayName || ''),
      score: normalizedStatus === 'scheduled' ? null : hScore,
      form: hComp.form ? String(hComp.form) : null,
    },
    awayTeam: {
      fplShort: fplAway?.shortName || String(aTeamObj.abbreviation || 'AWY'),
      fplTeamId: fplAway?.id ?? null,
      espnTeamId: aEspnId,
      espnAbbr: String(aTeamObj.abbreviation || ''),
      espnName: String(aTeamObj.displayName || ''),
      score: normalizedStatus === 'scheduled' ? null : aScore,
      form: aComp.form ? String(aComp.form) : null,
    },
    keyEvents,
    teamStatsComparison,
    validatedPlayerStats: validatedPlayerStats.slice(0, 36),
    rawBoxscoreTeamsCount: boxTeams.length,
    discrepancies,
  };
}
