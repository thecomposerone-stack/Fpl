#!/usr/bin/env python3
"""Plays whole seasons (GW6-38) with the APP engine's predictions, under the same squad rules as
run-season-study.ts, against simple rules. Single-transfer h=1 policy, not the app UI's optimiser.

  tsx scripts/accuracy-backtest.ts /tmp/new.csv          # current engine
  (same command on the main branch's engine)  -> /tmp/old.csv
  python3 scripts/season-app-engine.py /tmp/old.csv /tmp/new.csv
"""
import json, os, subprocess, sys

old, new = map(os.path.abspath, sys.argv[1:3])
s = open('scripts/run-season-study.ts', encoding='utf-8').read()

def rep(a, b):
    global s
    assert s.count(a) == 1, a
    s = s.replace(a, b)

rep("function simulateSeason(sd: SeasonData): SeasonSimResult {", """const PRED = new Map<string, Record<string, number>>();
for (const [tag, file] of [['old', %s], ['new', %s]]) {
  const L = fs.readFileSync(file, 'utf8').trim().split('\\n').map((l) => l.split(','));
  for (const r of L.slice(1)) PRED.set(`${tag}:${r[0]}:${r[1]}:${r[2]}`, Object.fromEntries(L[0].map((k, i) => [k, Number(r[i])])));
}
function simulateSeason(sd: SeasonData): SeasonSimResult {
  let curGw = 0;
  const pr = (tag: string, el: number, col: string) => PRED.get(`${tag}:${sd.season}:${curGw}:${el}`)?.[col] ?? 0;""" % (json.dumps(old), json.dumps(new)))
rep("  ];\n\n  const squads", """    ...['old', 'new'].map((tag) => ({ key: `${tag}_h1`, label: `APP ${tag}`, rankFn: (p: PlayerProjection) => pr(tag, p.element, 'xp'), capFn: (p: PlayerProjection) => pr(tag, p.element, 'captain'), horizon: 'h1' as const, allowHits: false, minGain: 0.5, rollFtThreshold: 0.8 })),
  ];

  const squads""")
rep("if (gw >= 2) {", "curGw = gw;\n    if (gw >= 6) {")
rep("for (const s of SEASONS) {", "for (const s of ['2023-24', '2024-25', '2025-26'] as const) {")
rep("  fs.mkdirSync(path.dirname(OUT_FILE)", """  for (const scope of ['all', '2025-26']) {
    const rs = seasonResults.filter((r) => scope === 'all' || r.season === scope);
    console.log(`\\n== ${scope}: per-GW difference, 95% CI`);
    for (const a of ['old_h1', 'new_h1']) for (const b of ['highest_form', 'highest_ownership', 'base_h1', 'old_h1']) {
      if (a === b) continue;
      const d = rs.flatMap((r) => r.gwPtsByPolicy[a].map((v, i) => v - r.gwPtsByPolicy[b][i]));
      const c = bootstrapMeanCI(d, 4000, 7);
      console.log(`${a} - ${b}: ${c.mean} [${c.ciLow}, ${c.ciHigh}]`);
    }
  }
  for (const r of seasonResults) console.log(r.season, ['highest_ownership', 'highest_form', 'base_h1', 'old_h1', 'new_h1'].map((k) => `${k}=${r.policies[k].totalSeasonPts}`).join(' '));
  process.exit(0);
  fs.mkdirSync(path.dirname(OUT_FILE)""")
tmp = 'scripts/_season_app_tmp.ts'
open(tmp, 'w', encoding='utf-8').write(s)
try:
    subprocess.run(['tsx', tmp], check=True)
finally:
    os.remove(tmp)
