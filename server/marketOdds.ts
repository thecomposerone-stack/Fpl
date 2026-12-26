/**
 * أسعار السوق قبل المباراة (وليست أسعار الإغلاق) → احتمالات وأهداف متوقعة.
 * المصدر: ملفات football-data.co.uk (نفس الأعمدة في E0.csv و fixtures.csv).
 */
export interface MarketQuote {
  home: string;
  away: string;
  pH: number;
  pD: number;
  pA: number;
  pOver25: number | null;
}

const num = (v: string | undefined): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 1 ? n : 0;
};

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cols.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

/** يقرأ CSV الأسعار. يتجاهل أعمدة الإغلاق (التي فيها C) عمداً. */
export function parseMarketCsv(text: string): MarketQuote[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const head = splitCsvLine(lines[0]).map((h) => h.trim());
  const out: MarketQuote[] = [];
  for (const line of lines.slice(1)) {
    const v = splitCsvLine(line);
    const r: Record<string, string> = {};
    head.forEach((h, i) => (r[h] = (v[i] ?? '').trim()));
    if (!r.HomeTeam || !r.AwayTeam || (r.Div && r.Div !== 'E0')) continue;
    const triple = ['Avg', 'BbAv', 'PS', 'B365']
      .map((p) => [num(r[`${p}H`]), num(r[`${p}D`]), num(r[`${p}A`])])
      .find((t) => t.every(Boolean));
    if (!triple) continue;
    const inv = triple.map((o) => 1 / o);
    const s = inv[0] + inv[1] + inv[2];
    const ou = ['Avg', 'BbAv', 'P', 'B365']
      .map((p) => [num(r[`${p}>2.5`]), num(r[`${p}<2.5`])])
      .find((t) => t.every(Boolean));
    out.push({
      home: r.HomeTeam,
      away: r.AwayTeam,
      pH: inv[0] / s,
      pD: inv[1] / s,
      pA: inv[2] / s,
      pOver25: ou ? 1 / ou[0] / (1 / ou[0] + 1 / ou[1]) : null,
    });
  }
  return out;
}

const grid: Array<{ h: number; a: number; pH: number; pD: number; pA: number; over: number }> = [];
function buildGrid() {
  const pois = (l: number) => {
    const p = [Math.exp(-l)];
    for (let k = 1; k <= 10; k++) p.push((p[k - 1] * l) / k);
    return p;
  };
  for (let h = 0.2; h <= 4.2001; h += 0.05) {
    for (let a = 0.2; a <= 4.2001; a += 0.05) {
      const ph = pois(h);
      const pa = pois(a);
      let pH = 0, pD = 0, pA = 0, under = 0, tot = 0;
      for (let i = 0; i <= 10; i++) {
        for (let j = 0; j <= 10; j++) {
          const p = ph[i] * pa[j];
          tot += p;
          if (i > j) pH += p;
          else if (i === j) pD += p;
          else pA += p;
          if (i + j <= 2) under += p;
        }
      }
      grid.push({ h, a, pH: pH / tot, pD: pD / tot, pA: pA / tot, over: 1 - under / tot });
    }
  }
}

/** أقرب زوج أهداف متوقعة (بواسون) يطابق أسعار السوق. */
export function impliedGoals(q: Pick<MarketQuote, 'pH' | 'pD' | 'pA' | 'pOver25'>): { home: number; away: number } {
  if (!grid.length) buildGrid();
  let best = grid[0];
  let bestErr = Infinity;
  for (const g of grid) {
    let err = (g.pH - q.pH) ** 2 + (g.pD - q.pD) ** 2 + (g.pA - q.pA) ** 2;
    if (q.pOver25 !== null) err += (g.over - q.pOver25) ** 2;
    if (err < bestErr) {
      bestErr = err;
      best = g;
    }
  }
  return { home: Number(best.h.toFixed(2)), away: Number(best.a.toFixed(2)) };
}

const ALIASES: Record<string, string> = {
  'manunited': 'manutd', 'manchesterunited': 'manutd', 'manchestercity': 'mancity',
  'tottenham': 'spurs', 'tottenhamhotspur': 'spurs', 'sheffieldunited': 'sheffieldutd',
  'nottinghamforest': "nottmforest", 'wolverhampton': 'wolves', 'leedsunited': 'leeds',
  'newcastleunited': 'newcastle', 'westhamunited': 'westham', 'leicestercity': 'leicester',
  'ipswichtown': 'ipswich', 'lutontown': 'luton', 'coventrycity': 'coventry', 'hullcity': 'hull',
};
/** مفتاح موحّد لاسم النادي بين FPL و football-data. */
export function teamKey(name: string): string {
  const k = name.toLowerCase().replace(/[^a-z]/g, '');
  return ALIASES[k] ?? k;
}

/** أهداف السوق المتوقعة لمباريات جولة واحدة فقط: مفتاحها `${teamH}:${teamA}`. */
export function buildMarketGoals(
  quotes: MarketQuote[],
  teams: Array<{ id: number; name: string }>,
  fixtures: Array<{ teamH: number; teamA: number }>
): Map<string, { home: number; away: number; over25: number | null }> {
  const name = new Map(teams.map((t) => [t.id, teamKey(t.name)]));
  const byPair = new Map(quotes.map((q) => [`${teamKey(q.home)}:${teamKey(q.away)}`, q]));
  const out = new Map<string, { home: number; away: number; over25: number | null }>();
  for (const f of fixtures) {
    const q = byPair.get(`${name.get(f.teamH)}:${name.get(f.teamA)}`);
    if (q) out.set(`${f.teamH}:${f.teamA}`, { ...impliedGoals(q), over25: q.pOver25 });
  }
  return out;
}
