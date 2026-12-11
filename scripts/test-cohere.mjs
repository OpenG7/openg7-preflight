import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import pg from 'pg';
import { canBind, relocateLocalDatabase } from './local-postgres-port.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const children = new Set();
let stopping = false;
function stop() {
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
function launch(command, args, quiet = false) {
  const child = spawn(command, args, { stdio: quiet ? 'ignore' : 'inherit', windowsHide: true });
  children.add(child);
  const done = new Promise(resolve => {
    child.once('error', () => { children.delete(child); resolve(1); });
    child.once('exit', code => { children.delete(child); resolve(code ?? 1); });
  });
  return { child, done };
}
async function run(command, args, quiet = false) {
  if (stopping) throw new Error('Test interrompu.');
  return launch(command, args, quiet).done;
}
async function npm(script) {
  if (await run(process.execPath, [process.env.npm_execpath, 'run', script]) !== 0)
    throw new Error(`Echec de npm run ${script}.`);
}
async function ready(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok; }
  catch { return false; }
}

try {
  if (process.env.NODE_ENV !== 'development') throw new Error('Ce raccourci exige NODE_ENV=development.');
  if (process.env.AI_PROVIDER !== 'cohere' || process.env.AI_EXTERNAL_ENABLED !== 'true' || !process.env.COHERE_API_KEY?.trim())
    throw new Error('Configurer AI_PROVIDER=cohere, AI_EXTERNAL_ENABLED=true et COHERE_API_KEY dans .env.');
  // Validate provider settings without making an external request.
  const { createAiProvider } = await import('../packages/ai/src/index.ts');
  createAiProvider();
  if (await run('docker', ['info'], true) !== 0) {
    const desktop = path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Docker', 'Docker', 'Docker Desktop.exe');
    if (process.platform !== 'win32' || !existsSync(desktop)) throw new Error('Demarrer Docker puis relancer npm run demo:cohere.');
    console.log('Demarrage de Docker Desktop...');
    const desktopProcess = spawn(desktop, [], { detached: true, stdio: 'ignore', windowsHide: true });
    desktopProcess.on('error', () => {});
    desktopProcess.unref();
    const deadline = Date.now() + 180000;
    while (await run('docker', ['info'], true) !== 0) {
      if (Date.now() > deadline || stopping) throw new Error('Docker indisponible apres attente. Relancer une fois Docker pret.');
      await wait(2000);
    }
  }
  const database = new URL(process.env.DATABASE_URL);
  const currentPort = Number(process.env.PREFLIGHT_POSTGRES_PORT ?? (database.port || 55432));
  relocateLocalDatabase(process.env.DATABASE_URL, currentPort, currentPort);
  // A running database owns its port legitimately; never relocate it for that reason.
  const probe = new pg.Pool({connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 1500});
  let connected = false;
  try { await probe.query('SELECT 1'); connected = true; } catch {} finally { await probe.end(); }
  if (!connected && !await canBind(currentPort)) {
    let nextPort;
    for (const candidate of [15432, 25432, 35432, 45432]) {
      if (await canBind(candidate)) { nextPort = candidate; break; }
    }
    if (!nextPort) throw new Error('Aucun port PostgreSQL local disponible.');
    const updates = {
      DATABASE_URL: relocateLocalDatabase(process.env.DATABASE_URL, currentPort, nextPort),
      ...(process.env.TEST_DATABASE_URL ? {TEST_DATABASE_URL: relocateLocalDatabase(process.env.TEST_DATABASE_URL, currentPort, nextPort)} : {}),
      PREFLIGHT_POSTGRES_PORT: String(nextPort),
    };
    let contents = await readFile('.env', 'utf8');
    for (const [key, value] of Object.entries(updates)) {
      const line = new RegExp(`^${key}=.*$`, 'm');
      contents = line.test(contents) ? contents.replace(line, () => `${key}=${value}`) : `${contents}\n${key}=${value}\n`;
    }
    await writeFile('.env', contents);
    Object.assign(process.env, updates);
    console.log(`Port PostgreSQL ${currentPort} indisponible : utilisation de ${nextPort}. Configuration locale mise a jour, volume conserve.`);
  }
  process.env.PREFLIGHT_POSTGRES_PORT ??= String(currentPort);
  await npm('infra:up');
  await npm('db:migrate');
  const port = process.env.PREFLIGHT_DEV_API_PORT ?? process.env.PORT ?? '3000';
  const base = `http://127.0.0.1:${port}`;
  if (await ready(`${base}/health/live`)) throw new Error('Une API tourne deja. Arreter npm run dev puis relancer pour garantir le chargement de Cohere.');
  console.log('Demarrage API, worker et console...');
  const dev = launch(process.execPath, ['scripts/dev.mjs']);
  let exited = false;
  void dev.done.then(() => { exited = true; });
  const deadline = Date.now() + 90000;
  while (!await ready(`${base}/health/ready`)) {
    if (exited || stopping || Date.now() > deadline) throw new Error('La pile locale ne demarre pas; consulter les erreurs ci-dessus.');
    await wait(500);
  }
  process.env.PREFLIGHT_API_URL = base;
  const runId = `cohere-${randomUUID()}`;
  console.log('Test reel Cohere : deux missions synthetiques, nouvelles a chaque lancement.');
  if (await run(process.execPath, ['--env-file=.env', 'scripts/submit-demo.mjs', `--run=${runId}`]) !== 0)
    throw new Error('Test incomplet; consulter les missions et les erreurs ci-dessus.');
  console.log(`Test termine. Console : http://127.0.0.1:${process.env.PREFLIGHT_DEV_WEB_PORT ?? '4300'} — Ctrl+C pour arreter API, worker et console.`);
  await dev.done;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  stop();
}
