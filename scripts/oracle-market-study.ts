// دراسة إضافة أسعار السوق للمحرك: tsx scripts/oracle-market-study.ts
// تعلم تقدمي: أوزان الدمج تتحدّث يوماً بيوم من المباريات السابقة فقط.
import fs from 'fs';
import { runFullOracleWalkForward, type WalkForwardRow } from '../match-oracle/backtestEngine.ts';
import { parseMarketCsv, type MarketQuote } from '../server/marketOdds.ts';

const map = JSON.parse(fs.readFileSync('data/team_map.json', 'utf8')).teams as Array<{ id: string; canonical: string; aliases: string[] }>;
const id = new Map<string, string>();
for (const t of map) for (const n of [t.canonical, ...t.aliases]) id.set(n.toLowerCase(), t.id);
const odds = new Map<string, MarketQuote>();
for (const f of fs.readdirSync('data/raw/football-data')) {
  const season = f.slice(3, 10);
  for (const q of parseMarketCsv(fs.readFileSync(`data/raw/football-data/${f}`, 'utf8')))
    odds.set(`${season}|${id.get(q.home.toLowerCase())}|${id.get(q.away.toLowerCase())}`, q);
}

const full = runFullOracleWalkForward(process.cwd());
type P = [number, number, number];
interface Row { season: string; day: string; y: number; model: P; market: P }
const dcTest = new Map(full.baselineDcTestRows.map((r) => [r.match.matchDateIso + r.match.homeTeamId, r]));
let missing = 0;
const rows: Row[] = [];
const all: WalkForwardRow[] = [...full.validationRows, ...full.testRows, ...full.liveRows];
for (const r of all) {
  const m = r.match;
  const q = odds.get(`${m.season}|${m.homeTeamId}|${m.awayTeamId}`);
  if (!q) { missing++; continue; }
  const p = r.calibratedProbs;
  rows.push({ season: m.season, day: m.matchDateIso.slice(0, 10), y: m.result === 'H' ? 0 : m.result === 'D' ? 1 : 2, model: [p.h, p.d, p.a], market: [q.pH, q.pD, q.pA] });
}

// softmax(a*ln market + b*ln model + c_k) مع تقييد نحو "السوق وحده"
const PRIOR = [1, 0, 0, 0];
const predict = (w: number[], r: Row): P => {
  const z = [0, 1, 2].map((k) => w[0] * Math.log(r.market[k]) + w[1] * Math.log(r.model[k]) + (k === 0 ? w[2] : k === 1 ? w[3] : 0));
  const e = z.map(Math.exp);
  const s = e[0] + e[1] + e[2];
  return [e[0] / s, e[1] / s, e[2] / s];
};
function fit(hist: Row[], w: number[], lambda: number, iters: number): number[] {
  const out = [...w];
  for (let it = 0; it < iters; it++) {
    const g = out.map((v, i) => lambda * (v - PRIOR[i]));
    for (const r of hist) {
      const p = predict(out, r);
      for (let k = 0; k < 3; k++) {
        const d = p[k] - (r.y === k ? 1 : 0);
        g[0] += d * Math.log(r.market[k]);
        g[1] += d * Math.log(r.model[k]);
        if (k < 2) g[2 + k] += d;
      }
    }
    for (let i = 0; i < 4; i++) out[i] -= (g[i] / (hist.length + lambda)) * 0.5;
  }
  return out;
}
// يوم بيوم: تنبأ ثم تعلّم. البداية الدافئة تغني عن إعادة التدريب الكامل.
function progressive(lambda: number): P[] {
  const out: P[] = [];
  const hist: Row[] = [];
  let w = [...PRIOR];
  for (let i = 0; i < rows.length; ) {
    let j = i;
    while (j < rows.length && rows[j].day === rows[i].day) j++;
    if (hist.length >= 200) w = fit(hist, w, lambda, hist.length === 200 ? 200 : 8);
    for (let k = i; k < j; k++) out.push(predict(w, rows[k]));
    for (let k = i; k < j; k++) hist.push(rows[k]);
    i = j;
  }
  return out;
}

const metrics = (ps: P[], rs: Row[]) => {
  let rps = 0, ll = 0, br = 0, acc = 0;
  const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
  const per: number[] = [], perLl: number[] = [];
  ps.forEach((p, i) => {
    const y = [0, 0, 0]; y[rs[i].y] = 1;
    const v = ((p[0] - y[0]) ** 2 + (p[0] + p[1] - y[0] - y[1]) ** 2) / 2;
    per.push(v); rps += v;
    const l = -Math.log(Math.max(p[rs[i].y], 1e-9)); perLl.push(l); ll += l;
    br += p.reduce((s, x, k) => s + (x - y[k]) ** 2, 0);
    if (p.indexOf(Math.max(...p)) === rs[i].y) acc++;
    p.forEach((x, k) => { const b = bins[Math.min(9, Math.floor(x * 10))]; b.n++; b.p += x; b.y += y[k]; });
  });
  const n = ps.length;
  return { per, perLl, row: { RPS: +(rps / n).toFixed(5), logLoss: +(ll / n).toFixed(5), Brier: +(br / n).toFixed(5), 'دقة%': +((100 * acc) / n).toFixed(2), ECE: +(bins.reduce((s, b) => s + Math.abs(b.p - b.y), 0) / (3 * n)).toFixed(4) } };
};
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const ci = (a: number[], b: number[]) => {
  const d = a.map((v, i) => v - b[i]);
  const ms: number[] = [];
  for (let s = 0; s < 4000; s++) { let t = 0; for (let i = 0; i < d.length; i++) t += d[Math.floor(rnd() * d.length)]; ms.push(t / d.length); }
  ms.sort((x, y) => x - y);
  return `${(d.reduce((s, v) => s + v, 0) / d.length).toFixed(5)} [${ms[100].toFixed(5)}, ${ms[3899].toFixed(5)}]`;
};

// اختيار قوة التقييد على فترة التحقق فقط (2018-21)
const val = new Set(['2018-19', '2019-20', '2020-21']);
const test = new Set(['2021-22', '2022-23', '2023-24', '2024-25', '2025-26']);
const vi = rows.map((r, i) => (val.has(r.season) ? i : -1)).filter((i) => i >= 0);
const cands = [30, 100, 300, 1000].map((l) => { const ps = progressive(l); return { l, ps, v: metrics(vi.map((i) => ps[i]), vi.map((i) => rows[i])).row.logLoss }; });
const best = cands.sort((a, b) => a.v - b.v)[0];

console.log(`صفوف: ${rows.length}، بلا أسعار: ${missing}، lambda المختار على التحقق: ${best.l}`);
for (const [label, set] of [['الاختبار 2021-26', test], ['الموسم الحالي 2026-27', new Set(['2026-27'])]] as const) {
  const ix = rows.map((r, i) => (set.has(r.season) ? i : -1)).filter((i) => i >= 0);
  const rs = ix.map((i) => rows[i]);
  const res: Record<string, ReturnType<typeof metrics>> = {
    'المحرك+السوق': metrics(ix.map((i) => best.ps[i]), rs),
    'السوق وحده': metrics(rs.map((r) => r.market), rs),
    'المحرك الحالي': metrics(rs.map((r) => r.model), rs),
  };
  if (label.startsWith('الاختبار')) {
    const t = full.testRows.filter((r) => odds.has(`${r.match.season}|${r.match.homeTeamId}|${r.match.awayTeamId}`));
    const pr = t.map((r) => { const p = dcTest.get(r.match.matchDateIso + r.match.homeTeamId)!.calibratedProbs; return [p.h, p.d, p.a] as P; });
    res['Dixon-Coles البسيط'] = metrics(pr, rs);
  }
  console.log(`\n== ${label} (${ix.length} مباراة)`);
  console.table(Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.row])));
  for (const k of Object.keys(res).slice(1)) console.log(`فرق RPS مقابل ${k}: ${ci(res['المحرك+السوق'].per, res[k].per)} | logLoss: ${ci(res['المحرك+السوق'].perLl, res[k].perLl)}`);
}
