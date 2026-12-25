#!/usr/bin/env python3
"""Report for accuracy-backtest.ts output. Usage: accuracy-report.py <out.csv> [--season S ...]"""
import sys
import numpy as np
import pandas as pd

path, only = sys.argv[1], sys.argv[2:]
d = pd.read_csv(path)
t = pd.read_csv(path.replace('.csv', '') + '.teams.csv')
if only:
    d, t = d[d.season.isin(only)], t[t.season.isin(only)]
rng = np.random.default_rng(1)

def ci(x):
    x = np.asarray(x, float)
    b = x[rng.integers(0, len(x), (4000, len(x)))].mean(1)
    return f"{x.mean():+.2f} [{np.percentile(b, 2.5):+.2f},{np.percentile(b, 97.5):+.2f}]"

def rank_corr(a, col):
    return np.mean([g[col].rank().corr(g.pts.rank()) for _, g in a.groupby(['season', 'gw'])])

print(f"rows={len(d)} seasons={sorted(d.season.unique())}")
print("\n== 1. points (xP) ==        MAE   RMSE  bias  rank-corr")
for name, col in [('model', 'xp'), ('last-5 form', 'form5'), ('season ppg', 'ppg')]:
    e = d[col] - d.pts
    print(f"{name:14s} {e.abs().mean():6.3f} {np.sqrt((e**2).mean()):6.3f} {e.mean():+5.2f} {rank_corr(d, col):.3f}")
print("by position (mean xP vs mean actual):", {p: (round(g.xp.mean(), 2), round(g.pts.mean(), 2)) for p, g in d.groupby('pos')})
print("by xP band:")
for lo, hi in [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (6, 30)]:
    g = d[(d.xp >= lo) & (d.xp < hi)]
    if len(g): print(f"  {lo}-{hi}: n={len(g):6d} predicted {g.xp.mean():.2f} actual {g.pts.mean():.2f}")

print("\n== 2. playing time ==")
s = d[d.matches == 1]
for name, col, actual in [('P(start)', 'pstart', s.started), ('P(60+)', 'p60', (s['min'] >= 60).astype(int))]:
    print(f"{name}: brier {((s[col]-actual)**2).mean():.4f} (last-match rule {(((s.last_min>=60).astype(int)-actual)**2).mean():.4f}, last-5 share {(((s.min5/90).clip(0,1)-actual)**2).mean():.4f})")
    b = pd.cut(s[col], [-.01, .1, .3, .5, .7, .9, 1.01])
    print("  predicted->actual:", "  ".join(f"{g[col].mean():.2f}->{actual[g.index].mean():.2f}(n={len(g)})" for _, g in s.groupby(b, observed=True)))
print(f"minutes MAE: model {(s.emin-s['min']).abs().mean():.2f}  last-match {(s.last_min-s['min']).abs().mean():.2f}  last-5 {(s.min5-s['min']).abs().mean():.2f}  mean bias {(s.emin-s['min']).mean():+.2f}")

print("\n== 3. components: predicted total / actual total ==")
for name, pred, act in [('goals', 'pgoal', 'goals'), ('assists', 'passist', 'assists'), ('bonus', 'cbonus', 'bonus')]:
    print(f"  {name:8s} {d[pred].sum()/d[act].sum():.2f}   by pos " + " ".join(f"{p}:{g[pred].sum()/max(1,g[act].sum()):.2f}" for p, g in d.groupby('pos')))
dp = d[d.pos != 'FWD']
w = dp.pos.map({'GKP': 4, 'DEF': 4, 'MID': 1})
print(f"  clean-sheet points {dp.ccs.sum()/(dp.cs*w*(dp['min']>=60)).sum():.2f}")
g = d[d.pos == 'GKP']
print(f"  save points {g.csaves.sum()/(g.saves//3).sum():.2f}")
x = d[(d.season == '2025-26') & (d.pos != 'GKP')]
if len(x):
    hit = (x.defcon >= np.where(x.pos == 'DEF', 10, 12)) & (x.matches == 1)
    print(f"  defensive-contribution points (2025-26) {x.cdc.sum()/(2*hit.sum()):.2f}")

print("\n== 4. probabilities (predicted -> actual) ==")
for col, th in [('p2', 2), ('p5', 5), ('p10', 10)]:
    a = (d.pts >= th).astype(int)
    print(f"P({th}+): brier {((d[col]-a)**2).mean():.4f} (constant {((a.mean()-a)**2).mean():.4f}) mean {d[col].mean():.3f}->{a.mean():.3f}")
    print("  ", "  ".join(f"{g[col].mean():.2f}->{a[g.index].mean():.2f}(n={len(g)})" for _, g in d.groupby(pd.cut(d[col], [-.01, .05, .15, .3, .5, .7, 1.01]), observed=True)))
print(f"range q10..q90 contains actual: {((d.pts>=d.q10)&(d.pts<=d.q90)).mean():.3f} (nominal >= 0.80)")

print("\n== 5. team level ==")
for name, col, act in [('clean sheet', 'csprob', 'cs'), ('over 2.5', 'over25p', 'over25')]:
    print(f"{name}: brier {((t[col]-t[act])**2).mean():.4f} (constant {((t[act].mean()-t[act])**2).mean():.4f}) mean {t[col].mean():.3f}->{t[act].mean():.3f}")
    print("  ", "  ".join(f"{g[col].mean():.2f}->{g[act].mean():.2f}(n={len(g)})" for _, g in t.groupby(pd.qcut(t[col], 5), observed=True)))
print(f"team goals: predicted {t.lamh.mean():.2f} actual {t.goalsf.mean():.2f}")

print("\n== 6. decisions (actual points, per gameweek; difference = model - rule, 95% CI) ==")
def picks(col, k):
    return d.sort_values(col, ascending=False, kind='stable').groupby(['season', 'gw']).head(k).groupby(['season', 'gw']).pts.mean()
for label, k in [('captain (top 1)', 1), ('top 11', 11)]:
    model = picks('captain' if k == 1 else 'xp', k)
    print(f"{label}: model {model.mean():.2f}")
    for name, col in [('highest xP', 'xp'), ('form', 'form5'), ('season ppg', 'ppg'), ('most expensive', 'price')]:
        if col == 'xp' and k > 1: continue
        other = picks(col, k)
        print(f"   vs {name:15s} {other.mean():.2f}  diff {ci(model - other)}")
h = d.dropna(subset=['h3act'])
print(f"3-GW horizon: MAE model {(h.h3-h.h3act).abs().mean():.3f}  form*3 {(h.form5*3-h.h3act).abs().mean():.3f}  predicted mean {h.h3.mean():.2f} actual {h.h3act.mean():.2f}")
