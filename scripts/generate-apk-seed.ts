// Generates standalone JSON seed files from live FPL EDGE engines for offline/serverless APK bundling
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const PORT = 39123;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT_DIR = path.resolve(process.cwd(), 'dist', 'standalone-seed');

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(timeoutMs = 120_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await sleep(800);
  }
  throw new Error('Timed out waiting for temporary seed server to start');
}

async function fetchAndWrite(endpoint: string, filename: string) {
  const res = await fetch(`${BASE}${endpoint}`);
  if (!res.ok) {
    throw new Error(`Endpoint ${endpoint} returned HTTP ${res.status}`);
  }
  const text = await res.text();
  fs.writeFileSync(path.join(OUT_DIR, filename), text, 'utf8');
  console.log(`[seed] ${endpoint} -> ${filename} (${text.length} bytes)`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['tsx', 'server.ts'],
    {
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: 'production',
      },
      stdio: 'inherit',
    }
  );

  try {
    await waitForHealth();
    await fetchAndWrite('/api/fpl/bootstrap', 'bootstrap.json');
    await fetchAndWrite('/api/fpl/sources/status', 'sources-status.json');
    await fetchAndWrite('/api/fpl/backtest', 'backtest.json');
    await fetchAndWrite('/api/fpl/breakout', 'breakout.json');
    await fetchAndWrite('/api/data-health', 'data-health.json');
    await fetchAndWrite('/api/fpl/epl-table', 'epl-table.json');
    console.log('[seed] All standalone APK seed files written to', OUT_DIR);
  } finally {
    child.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
