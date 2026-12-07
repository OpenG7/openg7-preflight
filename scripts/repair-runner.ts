import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { z } from 'zod';
import { executeRepairCase, type RepairRunnerTransport } from '../packages/engine/src/repair-runner.js';
import { IsolatedRepairExecutor, readRepairCredential } from '../packages/integrations/src/repair-executor.js';
import type { RepairCase } from '../packages/contracts/src/repair.js';

const configuration = z.object({
  apiUrl: z.url(), accessTokenFile: z.string().min(1), journalDirectory: z.string().min(1),
  repositoryRoot: z.string().min(1), image: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  model: z.string().min(1).max(128), apiKeyFile: z.string().min(1),
  inputPriceMicroUsdPerMillion: z.number().int().positive(), outputPriceMicroUsdPerMillion: z.number().int().positive(),
}).strict();
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 2 || args[0] !== '--config' || !args[1] || args.some((value, i) => i > 1 && value !== '--watch' && value !== '--reconcile' && !z.uuid().safeParse(value).success))
    throw new Error('repair_runner_arguments_invalid');
  const config = configuration.parse(JSON.parse(await readFile(resolve(args[1]), 'utf8')));
  const base = new URL(config.apiUrl);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || !['/', '/api', '/api/'].includes(base.pathname)) throw new Error('repair_api_url_invalid');
  base.pathname = '/api/';
  const journal = resolve(config.journalDirectory);
  const repository = resolve(config.repositoryRoot);
  if (journal === repository || journal.startsWith(repository + '/') || journal.startsWith(repository + '\\')) throw new Error('repair_journal_must_be_private');
  await mkdir(journal, { recursive: true, mode: 0o700 });
  const request = async <T>(path: string, body?: unknown): Promise<T> => {
    const token = await readRepairCredential(config.accessTokenFile);
    const response = await fetch(new URL(path, base), { method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 1000000) throw new Error('repair_transport_unavailable');
    const text = await response.text(); if (Buffer.byteLength(text) > 1000000) throw new Error('repair_response_invalid');
    return JSON.parse(text) as T;
  };
  const save = async (id: string, payload: unknown) => {
    z.uuid().parse(id);
    const path = join(journal, id + '.json'), temporary = path + '.tmp';
    await writeFile(temporary, JSON.stringify(payload), { mode: 0o600 }); await rename(temporary, path);
  };
  const api: RepairRunnerTransport = {
    read: id => request<RepairCase>('repair-cases/' + z.uuid().parse(id)),
    run: (id, body) => request<RepairCase>('repair-cases/' + z.uuid().parse(id) + '/run', body),
    progress: (id, body) => request<RepairCase>('repair-cases/' + z.uuid().parse(id) + '/progress', body),
    complete: async (id, body) => {
      await save(id, { state: 'pending', body });
      const result = await request<RepairCase>('repair-cases/' + z.uuid().parse(id) + '/result', body);
      await save(id, { state: 'confirmed', body, revision: result.revision }); return result;
    },
  };
  if (args.includes('--reconcile')) {
    const id = z.uuid().parse(args[args.indexOf('--reconcile') + 1]);
    const record = JSON.parse(await readFile(join(journal, id + '.json'), 'utf8')) as { state: string; body: Parameters<RepairRunnerTransport['complete']>[1] };
    if (record.state !== 'pending') throw new Error('repair_reconciliation_not_pending');
    // Read the durable receipt first. No new agent invocation or test execution occurs.
    const receipt = await request<RepairCase>(`repair-cases/${id}/receipts/${z.uuid().parse(record.body.requestId)}`);
    await save(id, { state: 'confirmed', body: record.body, revision: receipt.revision });
    process.stdout.write('Repair result reconciled.\n'); return;
  }
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort()); process.once('SIGTERM', () => stop.abort());
  do {
    const pending = (await request<{ items: RepairCase[] }>('repair-cases?state=authorized')).items.find(item => item.state === 'authorized');
    if (pending && !stop.signal.aborted) {
      const existing = await readFile(join(journal, z.uuid().parse(pending.id) + '.json'), 'utf8').catch(() => '');
      if (existing && (JSON.parse(existing) as {state: string}).state === 'pending') throw new Error('repair_reconciliation_required');
      await executeRepairCase(pending.id, api, new IsolatedRepairExecutor(config), stop.signal);
      process.stdout.write('Repair preparation finished; human review remains required.\n');
    }
    if (!args.includes('--watch') || stop.signal.aborted) break;
    await new Promise<void>(resolveDelay => {
      const finish = () => { clearTimeout(timer); stop.signal.removeEventListener('abort', finish); resolveDelay(); };
      const timer = setTimeout(finish, 5000);
      stop.signal.addEventListener('abort', finish, { once: true });
      if (stop.signal.aborted) finish();
    });
  } while (!stop.signal.aborted);
}
main().catch(() => { process.stderr.write('Repair runner stopped: inspect configuration, authorization or the private result journal; no automatic retry.\n'); process.exitCode = 1; });
