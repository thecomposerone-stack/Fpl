// Downloads 6 full historical FPL seasons (2020-21 .. 2025-26) from vaastav/Fantasy-Premier-League
// Run once (or idempotently): npx tsx scripts/fetch-historical-fpl.ts
import fs from 'fs';
import path from 'path';

export const HISTORICAL_SEASONS = [
  '2020-21',
  '2021-22',
  '2022-23',
  '2023-24',
  '2024-25',
  '2025-26',
] as const;

const BASE_URL = 'https://raw.githubusercontent.com/vaastav/Fantasy-Premier-League/master/data';
const OUT_ROOT = path.resolve(process.cwd(), 'data', 'historical');

async function downloadFile(url: string, dest: string): Promise<number> {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 100) {
    return fs.statSync(dest).size;
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return buf.length;
}

async function main() {
  let totalBytes = 0;
  for (const season of HISTORICAL_SEASONS) {
    const seasonDir = path.join(OUT_ROOT, season);
    const files: Array<[string, string]> = [
      [`${BASE_URL}/${season}/gws/merged_gw.csv`, path.join(seasonDir, 'merged_gw.csv')],
      [`${BASE_URL}/${season}/fixtures.csv`, path.join(seasonDir, 'fixtures.csv')],
      [`${BASE_URL}/${season}/teams.csv`, path.join(seasonDir, 'teams.csv')],
    ];
    const sizes = await Promise.all(files.map(([u, d]) => downloadFile(u, d)));
    const seasonSum = sizes.reduce((a, b) => a + b, 0);
    totalBytes += seasonSum;
    console.log(
      `[OK] ${season}: merged_gw=${(sizes[0] / 1024).toFixed(0)}KB, fixtures=${(sizes[1] / 1024).toFixed(0)}KB, teams=${(sizes[2] / 1024).toFixed(1)}KB`
    );
  }
  console.log(`Done. Total cached: ${(totalBytes / 1024 / 1024).toFixed(2)} MB across ${HISTORICAL_SEASONS.length} seasons.`);
}

main().catch((err) => {
  console.error('Failed to download historical FPL data:', err);
  process.exit(1);
});
