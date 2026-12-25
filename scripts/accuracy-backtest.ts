// Walk-forward accuracy test of the PRODUCTION player engine (server/predictionEngine.ts)
// on data/historical. For GW g only rows with GW < g are used as inputs.
// Usage: tsx scripts/accuracy-backtest.ts <out.csv> [season...]
// Not available historically (so not tested here): injury flags, penalty/corner order,
// Opta match stats, official ep_next (vaastav xP may be scraped after the match).
import fs from 'fs';
import path from 'path';
import {
  buildPerGwHistoryFeatures, fitDixonColesModel, simulatePlayerGameweek, estimateFixtureStrength,
  type HistoricalMatchRecord, predictPlayingTime, TUNING,
} from '../server/predictionEngine.ts';
import { parseMarketCsv, buildMarketGoals } from '../server/marketOdds.ts';
// MARKET=0 runs without betting odds. Odds are given only for the gameweek being predicted.
const USE_MARKET = process.env.MARKET !== '0';

type Row = Record<string, string>;

function parseCsv(file: string): Row[] {
  const s = fs.readFileSync(file, 'utf8');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift()!;
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const n = (v: string | undefined) => (v ? Number(v) || 0 : 0);
const POS: Record<string, 'GKP' | 'DEF' | 'MID' | 'FWD'> = { GK: 'GKP', GKP: 'GKP', DEF: 'DEF', MID: 'MID', FWD: 'FWD' };
const SUM = ['minutes', 'starts', 'goals_scored', 'assists', 'clean_sheets', 'goals_conceded', 'saves', 'bonus', 'bps',
  'yellow_cards', 'red_cards', 'expected_goals', 'expected_assists', 'expected_goals_conceded', 'total_points',
  'creativity', 'threat'];
const WEIGHTS = { wRawModel: 0.85, wOfficialEp: 0.15, bias: 0, trainedSamples: 0, trainedGws: 0, outOfSampleMae: 0, method: 'test' };

// TUNE='{"name":value}' overrides constants; MODE=minutes|team skips the simulation
Object.assign(TUNING, JSON.parse(process.env.TUNE || '{}'));
const MODE = process.env.MODE || 'full';
const quick: number[] = [];
const out = process.argv[2] || '/tmp/accuracy.csv';
const seasons = process.argv.length > 3 ? process.argv.slice(3) : ['2023-24', '2024-25', '2025-26'];
const lines = ['season,gw,id,pos,team,matches,pts,min,started,goals,assists,cs,bonus,saves,xp,pstart,p60,emin,pgoal,passist,ccs,cbonus,csaves,cdc,p2,p5,p10,q10,q90,captain,h3,h3act,form5,ppg,last_min,min5,price,defcon'];
const teamLines = ['season,gw,csprob,cs,over25p,over25,lamh,goalsf,home'];

for (const season of seasons) {
  const dir = path.join('data/historical', season);
  const gwRows = parseCsv(path.join(dir, 'merged_gw.csv')).filter((r) => POS[r.position]);
  const fixtures = parseCsv(path.join(dir, 'fixtures.csv')).filter((f) => f.event !== '');
  const teams = parseCsv(path.join(dir, 'teams.csv')).map((t) => ({
    id: n(t.id), code: n(t.code), name: t.name, shortName: t.short_name,
    // neutral priors: teams.csv strengths are end-of-season values and would leak the future
    strengthAttackHome: 1150, strengthAttackAway: 1150, strengthDefenceHome: 1150, strengthDefenceAway: 1150,
  })) as never;
  const fixById = new Map(fixtures.map((f) => [f.id, f]));
  const quotes = parseMarketCsv(fs.readFileSync(`data/raw/football-data/E0_${season}.csv`, 'utf8'));

  const byPlayer = new Map<number, Map<number, Row>>(); // id -> gw -> summed row
  const fixXg = new Map<string, number>();
  const meta = new Map<string, { pos: string; team: number; price: number; matches: number; selected: number }>();
  for (const r of gwRows) {
    const id = n(r.element), gw = n(r.GW);
    const f = fixById.get(r.fixture);
    if (!f) continue;
    const home = r.was_home === 'True';
    const team = n(home ? f.team_h : f.team_a);
    fixXg.set(`${f.id}:${home}`, (fixXg.get(`${f.id}:${home}`) || 0) + n(r.expected_goals));
    if (!byPlayer.has(id)) byPlayer.set(id, new Map());
    const m = byPlayer.get(id)!;
    const k = `${id}:${gw}`;
    let a = m.get(gw);
    if (!a) {
      a = { gw: String(gw), defensive_contribution: r.defensive_contribution ?? '' };
      for (const c of SUM) a[c] = String(n(r[c]));
      m.set(gw, a);
      meta.set(k, { pos: POS[r.position], team, price: n(r.value) / 10, matches: 1, selected: n(r.selected) });
    } else {
      for (const c of SUM) a[c] = String(n(a[c]) + n(r[c]));
      if (a.defensive_contribution !== '') a.defensive_contribution = String(n(a.defensive_contribution) + n(r.defensive_contribution));
      meta.get(k)!.matches++;
    }
  }

  for (let gw = 6; gw <= 38; gw++) {
    const finished: HistoricalMatchRecord[] = fixtures
      .filter((f) => n(f.event) < gw && f.team_h_score !== '')
      .map((f) => ({
        gw: n(f.event), homeTeamId: n(f.team_h), awayTeamId: n(f.team_a),
        homeGoals: n(f.team_h_score), awayGoals: n(f.team_a_score),
        homeXg: fixXg.get(`${f.id}:true`) || null, awayXg: fixXg.get(`${f.id}:false`) || null,
      }));
    const fit = fitDixonColesModel(teams, finished, gw);
    if (USE_MARKET) {
      fit.market = buildMarketGoals(quotes, teams as never, fixtures.filter((x) => n(x.event) === gw).map((x) => ({ teamH: n(x.team_h), teamA: n(x.team_a) })));
    }

    for (const f of fixtures.filter((x) => n(x.event) === gw && x.team_h_score !== '')) {
      for (const home of [true, false]) {
        const t = n(home ? f.team_h : f.team_a), o = n(home ? f.team_a : f.team_h);
        const e = estimateFixtureStrength(fit, t, o, '', gw, home);
        const gf = n(home ? f.team_h_score : f.team_a_score), ga = n(home ? f.team_a_score : f.team_h_score);
        if (MODE === 'team') quick.push(e.lambdaTeam - gf * Math.log(e.lambdaTeam), (e.teamCsProb - (ga === 0 ? 1 : 0)) ** 2);
        teamLines.push([season, gw, e.teamCsProb, ga === 0 ? 1 : 0, e.over25Prob, gf + ga > 2 ? 1 : 0, e.lambdaTeam, gf, home ? 1 : 0].join(','));
      }
    }

    if (MODE === 'team') continue;
    for (const [id, m] of byPlayer) {
      const cur = m.get(gw);
      const md = meta.get(`${id}:${gw}`);
      if (!cur || !md) continue;
      const past = [...m.entries()].filter(([g]) => g < gw).sort((a, b) => a[0] - b[0]).map(([, r]) => r);
      // evaluate only players who were on the pitch recently (skips hundreds of trivial zeros)
      if (!past.slice(-5).some((r) => n(r.minutes) > 0)) continue;
      const tot = (c: string) => past.reduce((s, r) => s + n(r[c]), 0);
      const upcoming = fixtures
        .filter((f) => n(f.event) >= gw && n(f.event) <= gw + 4 && (n(f.team_h) === md.team || n(f.team_a) === md.team))
        .sort((a, b) => a.kickoff_time.localeCompare(b.kickoff_time))
        .map((f) => {
          const isHome = n(f.team_h) === md.team;
          return { gw: n(f.event), opponentId: n(isHome ? f.team_a : f.team_h), opponentShort: '', isHome, kickoffTime: f.kickoff_time };
        });
      const { history } = buildPerGwHistoryFeatures({ playerId: id, statRows: past, maxGwExclusive: gw });
      if (MODE === 'minutes') {
        if (md.matches !== 1) continue;
        const d = predictPlayingTime({ pos: md.pos as never, minutes: tot('minutes'), starts: tot('starts'), chanceOfPlaying: null, status: 'a' }, history, 1, 0, null);
        quick.push((d.pStart - (n(cur.starts) > 0 ? 1 : 0)) ** 2, (d.p60Plus - (n(cur.minutes) >= 60 ? 1 : 0)) ** 2);
        continue;
      }
      const p = simulatePlayerGameweek({
        id, pos: md.pos as never, selectedByPercent: md.selected / 100000, epNext: 0,
        minutes: tot('minutes'), starts: tot('starts'), xg: tot('expected_goals'), xa: tot('expected_assists'),
        saves: tot('saves'), bps: tot('bps'), yellowCards: tot('yellow_cards'), redCards: tot('red_cards'),
        penaltiesOrder: null, cornersOrder: null, freekicksOrder: null,
        creativity: tot('creativity'), threat: tot('threat'),
        chanceOfPlaying: null, status: 'a', upcomingFixtures: upcoming,
      }, history, fit, md.team, gw, WEIGHTS as never, 2000);
      if (p.isBlank) continue;
      let h3act = 0;
      for (let g = gw; g <= gw + 2; g++) h3act += n(m.get(g)?.total_points);
      const last5 = past.slice(-5);
      const played = past.filter((r) => n(r.minutes) > 0).length;
      const c = p.components;
      lines.push([season, gw, id, md.pos, md.team, md.matches, n(cur.total_points), n(cur.minutes), n(cur.starts) > 0 ? 1 : 0,
        n(cur.goals_scored), n(cur.assists), n(cur.clean_sheets), n(cur.bonus), n(cur.saves),
        p.calibratedXp, p.minutes.pStart, p.minutes.p60Plus, p.minutes.expectedMinutes,
        c.expectedGoals, c.expectedAssists, c.cleanSheet, c.bonus, c.saves, c.defensiveContribution,
        p.monteCarlo.p2Plus, p.monteCarlo.p5Plus, p.monteCarlo.p10Plus, p.monteCarlo.q10, p.monteCarlo.q90,
        p.captainScore, p.horizon3Xp, gw <= 36 ? h3act : '',
        last5.reduce((s, r) => s + n(r.total_points), 0) / last5.length, played ? tot('total_points') / played : 0,
        n(past[past.length - 1].minutes), last5.reduce((s, r) => s + n(r.minutes), 0) / last5.length, md.price,
        cur.defensive_contribution,
      ].join(','));
    }
  }
  console.error(`${season}: rows so far ${lines.length - 1}`);
}
if (MODE !== 'full') {
  const a = [0, 0];
  quick.forEach((v, i) => (a[i % 2] += v / (quick.length / 2)));
  console.log(JSON.stringify(a));
  process.exit(0);
}
fs.writeFileSync(out, lines.join('\n') + '\n');
fs.writeFileSync(out.replace(/\.csv$/, '') + '.teams.csv', teamLines.join('\n') + '\n');
