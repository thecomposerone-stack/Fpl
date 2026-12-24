// Verifies server/liveScoring.ts against official FPL points. Usage: tsx scripts/verify-scoring.ts
import fs from 'fs';
import { computeOfficialFplPointsBreakdown as f } from '../server/liveScoring.ts';
for (const s of ['2023-24','2024-25','2025-26']) {
  const L = fs.readFileSync(`data/historical/${s}/merged_gw.csv`,'utf8').trim().split('\n').map(l=>l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/));
  const h=L[0]; const i=(k:string)=>h.indexOf(k); let n=0,bad=0; const ex:string[]=[];
  for (const r of L.slice(1)) {
    const v=(k:string)=>i(k)<0?0:Number(r[i(k)])||0; const pos=r[i('position')]==='GK'?'GKP':r[i('position')];
    if (!['GKP','DEF','MID','FWD'].includes(pos) || v('minutes')===0) continue; n++;
    const t=f({pos:pos as never,minutes:v('minutes'),goalsScored:v('goals_scored'),assists:v('assists'),cleanSheets:v('clean_sheets'),goalsConceded:v('goals_conceded'),saves:v('saves'),bonus:v('bonus'),defensiveContribution:v('defensive_contribution'),ownGoals:v('own_goals'),penaltiesSaved:v('penalties_saved'),penaltiesMissed:v('penalties_missed'),yellowCards:v('yellow_cards'),redCards:v('red_cards')}).total;
    if (t!==v('total_points')) { bad++; if(ex.length<3) ex.push(`${r[0]} ${pos} calc=${t} official=${v('total_points')}`); }
  }
  console.log(s,'rows',n,'mismatch',bad,ex.join(' | '));
}
