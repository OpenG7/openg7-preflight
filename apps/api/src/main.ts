import pg from 'pg';
import { PreflightService, RepairService } from '../../../packages/engine/src/index.js';
import { createApp } from './app.js';
import { loadApiConfig } from './auth.js';

async function main(): Promise<void> {
  const config = loadApiConfig();
  const repairEnabled = process.env['PREFLIGHT_REPAIR_ENABLED'];
  if (repairEnabled !== undefined && !['true', 'false'].includes(repairEnabled)) throw new Error('repair_configuration_invalid');
  const runnerSubject = process.env['PREFLIGHT_REPAIR_RUNNER_SUBJECT'] ?? '';
  if (repairEnabled === 'true' && (!runnerSubject.trim() || runnerSubject.length > 200)) throw new Error('repair_runner_required');
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10, connectionTimeoutMillis: 5000, statement_timeout: 15000, idle_in_transaction_session_timeout: 15000 });
  pool.on('error', () => { process.stderr.write('{"level":"error","event":"database_pool_error"}\n'); });
  if (repairEnabled === 'true') {
    await pool.query('SELECT id,document FROM repair_cases LIMIT 0');
    await pool.query('SELECT request_id,response FROM repair_command_receipts LIMIT 0');
  }
  const app = await createApp({ service: new PreflightService(pool),
    ...(repairEnabled === 'true' ? { repairs: new RepairService(pool, runnerSubject) } : {}),
    config, health: async () => pool.query('SELECT EXISTS(SELECT 1 FROM public.missions), EXISTS(SELECT 1 FROM public.tasks)'), logger: true });
  let stopping = false;
  const stop = async () => { if (stopping) return; stopping = true; await app.close(); await pool.end(); };
  process.once('SIGINT', () => { void stop(); });
  process.once('SIGTERM', () => { void stop(); });
  try { await app.listen({ port: config.port, host: config.host }); }
  catch { await stop(); throw new Error('api_start_failed'); }
}
main().catch(() => { process.stderr.write('{"level":"error","event":"api_start_failed"}\n'); process.exitCode = 1; });
