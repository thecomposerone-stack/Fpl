// Match Oracle — Phase 1 Raw Data Collector & SHA-256 Manifest Builder
// Stores ALL raw files read-only under data/raw/ (outside src/ and android-app/).
// Run: npx tsx scripts/oracle-fetch-raw.ts
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const RAW_ROOT = path.join(DATA_ROOT, 'raw');
const MANIFEST_PATH = path.join(DATA_ROOT, 'manifest.json');

export interface ManifestEntry {
  key: string;
  source: 'football-data.co.uk' | 'openfootball' | 'vaastav-fpl';
  season: string;
  split: 'warmup' | 'dev' | 'sealed' | 'live';
  role: 'primary_results_odds' | 'secondary_results_verify' | 'official_gw_deadlines';
  url: string;
  localPath: string;
  bytes: number;
  sha256: string;
  fetchedAt: string;
  status: 'ok' | 'missing';
  note?: string;
}

const ALL_SEASONS: Array<{ season: string; fdCode: string; split: ManifestEntry['split'] }> = [
  { season: '2014-15', fdCode: '1415', split: 'warmup' },
  { season: '2015-16', fdCode: '1516', split: 'warmup' },
  { season: '2016-17', fdCode: '1617', split: 'dev' },
  { season: '2017-18', fdCode: '1718', split: 'dev' },
  { season: '2018-19', fdCode: '1819', split: 'dev' },
  { season: '2019-20', fdCode: '1920', split: 'dev' },
  { season: '2020-21', fdCode: '2021', split: 'dev' },
  { season: '2021-22', fdCode: '2122', split: 'dev' },
  { season: '2022-23', fdCode: '2223', split: 'dev' },
  { season: '2023-24', fdCode: '2324', split: 'dev' },
  { season: '2024-25', fdCode: '2425', split: 'sealed' },
  { season: '2025-26', fdCode: '2526', split: 'sealed' },
  { season: '2026-27', fdCode: '2627', split: 'live' },
];

function sha256Of(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function fetchToRaw(
  entry: Omit<ManifestEntry, 'bytes' | 'sha256' | 'fetchedAt' | 'status'>
): Promise<ManifestEntry> {
  const absPath = path.resolve(process.cwd(), entry.localPath);
  if (fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
    const buf = fs.readFileSync(absPath);
    return {
      ...entry,
      bytes: buf.length,
      sha256: sha256Of(buf),
      fetchedAt: fs.statSync(absPath).mtime.toISOString(),
      status: 'ok',
    };
  }
  try {
    const res = await fetch(entry.url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) {
      return {
        ...entry,
        bytes: 0,
        sha256: '',
        fetchedAt: new Date().toISOString(),
        status: 'missing',
        note: `HTTP_${res.status}`,
      };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, buf);
    try {
      fs.chmodSync(absPath, 0o444); // Read-only raw snapshot
    } catch {
      // ignore chmod failures on restricted filesystems
    }
    return {
      ...entry,
      bytes: buf.length,
      sha256: sha256Of(buf),
      fetchedAt: new Date().toISOString(),
      status: 'ok',
    };
  } catch (err) {
    return {
      ...entry,
      bytes: 0,
      sha256: '',
      fetchedAt: new Date().toISOString(),
      status: 'missing',
      note: err instanceof Error ? err.message : 'FETCH_ERROR',
    };
  }
}

async function main() {
  const tasks: Array<Omit<ManifestEntry, 'bytes' | 'sha256' | 'fetchedAt' | 'status'>> = [];
  for (const s of ALL_SEASONS) {
    tasks.push({
      key: `fd_${s.season}`,
      source: 'football-data.co.uk',
      season: s.season,
      split: s.split,
      role: 'primary_results_odds',
      url: `https://www.football-data.co.uk/mmz4281/${s.fdCode}/E0.csv`,
      localPath: `data/raw/football-data/E0_${s.season}.csv`,
    });
    if (s.split !== 'live') {
      tasks.push({
        key: `of_${s.season}`,
        source: 'openfootball',
        season: s.season,
        split: s.split,
        role: 'secondary_results_verify',
        url: `https://raw.githubusercontent.com/openfootball/football.json/master/${s.season}/en.1.json`,
        localPath: `data/raw/openfootball/en1_${s.season}.json`,
      });
    }
    if (s.split === 'dev' || s.split === 'sealed') {
      tasks.push({
        key: `vaastav_fix_${s.season}`,
        source: 'vaastav-fpl',
        season: s.season,
        split: s.split,
        role: 'official_gw_deadlines',
        url: `https://raw.githubusercontent.com/vaastav/Fantasy-Premier-League/master/data/${s.season}/fixtures.csv`,
        localPath: `data/raw/vaastav/fixtures_${s.season}.csv`,
      });
    }
  }

  const entries: ManifestEntry[] = [];
  for (const t of tasks) {
    const res = await fetchToRaw(t);
    entries.push(res);
    console.log(
      `[${res.status === 'ok' ? 'OK' : 'MISSING'}] ${res.key} (${res.bytes} bytes) ${res.sha256.slice(0, 12)}${res.note ? ' ' + res.note : ''}`
    );
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    schemaVersion: '1.0.0',
    totalFiles: entries.length,
    okFiles: entries.filter((e) => e.status === 'ok').length,
    missingFiles: entries.filter((e) => e.status === 'missing').length,
    entries,
  };
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`\nManifest written to data/manifest.json (${manifest.okFiles}/${manifest.totalFiles} OK).`);
}

main().catch((err) => {
  console.error('oracle-fetch-raw failed:', err);
  process.exit(1);
});
