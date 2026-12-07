import { randomUUID } from 'node:crypto';
import { repairPatchSchema, type RepairCase, type RepairResult, type RepairExecutionPort, type RepairProgress } from '../../contracts/src/repair.js';
import { repairPlan, repairHash } from './repair-policy.js';

export interface RepairRunnerTransport {
  read(id: string): Promise<RepairCase>;
  run(id: string, input: { requestId: string; expectedRevision: number; action: 'claim' | 'heartbeat' | 'reserve'; runId?: string; reservationMicroUsd?: number }): Promise<RepairCase>;
  complete(id: string, input: { requestId: string; expectedRevision: number; result: RepairResult }): Promise<RepairCase>;
  progress(id: string, input: Omit<RepairProgress, 'at'>): Promise<RepairCase>;
}

/** No command strings from the case or agent. One authorized run, at most two model calls. */
export async function executeRepairCase(id: string, api: RepairRunnerTransport, execution: RepairExecutionPort, signal?: AbortSignal): Promise<RepairCase> {
  const observed = await api.read(id);
  const expectedPlan = repairPlan({ schemaVersion: '1.0', requestId: randomUUID(), application: 'funding-platform', module: observed.module, sourceRevision: observed.sourceRevision, codes: observed.codes });
  if (repairHash(expectedPlan) !== observed.planHash || repairHash(observed.plan) !== observed.planHash) throw new Error('repair_scope_violation');
  let current = await api.run(id, { requestId: randomUUID(), expectedRevision: observed.revision, action: 'claim' });
  const runId = current.run!.id, plan = current.plan;
  const stop = new AbortController();
  const abort = () => stop.abort();
  signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
  const deadline = setTimeout(() => stop.abort(), Math.max(0, Date.parse(current.authorization!.expiresAt) - Date.now()));
  let polling: Promise<void> | undefined;
  let reserving = false;
  const heartbeat = async () => {
    const latest = await api.read(id);
    if (latest.state !== 'running' || latest.run?.id !== runId) { stop.abort(); return; }
    current = await api.run(id, { requestId: randomUUID(), expectedRevision: latest.revision, action: 'heartbeat', runId });
  };
  const timer = setInterval(() => {
    if (!polling && !reserving) polling = heartbeat().catch(() => stop.abort()).finally(() => { polling = undefined; });
  }, 5000);
  const result: RepairResult = { summary: '', provenance: execution.provenance, schemaVersion: '1.0', runId, sourceRevision: plan.sourceRevision, outcome: 'failed', reason: 'execution_unavailable', changedFiles: [], patch: '', tests: [], agentCalls: 0, costMicroUsd: 0 };
  const checkpoint = async (phase: RepairProgress['phase'], iteration: number, artifact = { changedFiles: [] as string[], patch: '' }, tests: RepairResult['tests'] = [], analysis = '') => {
    reserving = true;
    try {
      await polling;
      const latest = await api.read(id);
      if (latest.state !== 'running' || latest.run?.id !== runId) { stop.abort(); throw new Error('repair_stop_requested'); }
      current = await api.progress(id, { requestId: randomUUID(), expectedRevision: latest.revision, runId, phase, iteration, ...artifact, tests, analysis, provenance: execution.provenance });
    } finally { reserving = false; }
  };
  try {
    const context = await execution.prepare(plan);
    await checkpoint('snapshot_ready', 0);
    const baseline = await execution.test(plan, runId, stop.signal);
    const initial = baseline.tests.map(test => test.id === 'generated' ? { ...test, status: 'not_run' as const } : test);
    await checkpoint('baseline_checked', 0, undefined, initial);
    let feedback = 'Initial baseline, before any patch. A missing new generated test is not a regression.\n' + baseline.feedback.slice(0, 11000);
    for (let call = 0; call < plan.maxAgentCalls; call++) {
      stop.signal.throwIfAborted();
      // Do not race a reservation with our own heartbeat revision.
      reserving = true; await polling;
      const latest = await api.read(id);
      if (latest.state !== 'running' || latest.run?.id !== runId) { stop.abort(); break; }
      const reservation = execution.reservation(context, feedback);
      try {
        current = await api.run(id, { requestId: randomUUID(), expectedRevision: latest.revision, action: 'reserve', runId, reservationMicroUsd: reservation });
      } catch { result.reason = 'budget_exhausted'; break; }
      finally { reserving = false; }
      result.agentCalls++; result.costMicroUsd += reservation;
      const proposed = repairPatchSchema.parse(await execution.propose(plan, context, feedback, stop.signal));
      result.summary = proposed.analysis;
      const beforePatch = await api.read(id);
      if (beforePatch.state !== 'running' || beforePatch.run?.id !== runId) { stop.abort(); break; }
      if (proposed.decision === 'needs_human') { result.outcome = 'needs_human'; result.reason = 'agent_needs_human'; break; }
      await execution.apply(plan, proposed);
      const intermediate = await execution.artifact(plan);
      await checkpoint('patch_prepared', call + 1, intermediate, [], proposed.analysis);
      const verified = await execution.test(plan, runId, stop.signal);
      result.tests = verified.tests;
      await checkpoint('tests_finished', call + 1, intermediate, verified.tests, proposed.analysis);
      if (['compile', 'baseline', 'generated'].every(id => result.tests.some(test => test.id === id && test.status === 'passed'))) {
        Object.assign(result, await execution.artifact(plan));
        result.outcome = result.patch ? 'review_ready' : 'needs_human';
        result.reason = result.patch ? 'tests_passed' : 'agent_needs_human';
        break;
      }
      feedback = verified.feedback.slice(0, 12000);
      result.reason = 'tests_failed';
      Object.assign(context, Object.fromEntries(proposed.files.map(file => [file.path, file.content])));
    }
  } catch (error) {
    result.reason = error instanceof Error && error.message === 'repair_scope_violation' ? 'scope_violation'
      : error instanceof Error && error.message === 'repair_source_changed' ? 'source_changed' : 'execution_unavailable';
  } finally {
    clearInterval(timer); clearTimeout(deadline); signal?.removeEventListener('abort', abort); await polling;
    await execution.close();
  }
  current = await api.read(id);
  if (stop.signal.aborted || current.state === 'stop_requested' || !current.authorization || Date.parse(current.authorization.expiresAt) <= Date.now()) {
    result.outcome = 'stopped';
    result.reason = current.state === 'stop_requested' ? 'cancelled'
      : current.authorization && Date.parse(current.authorization.expiresAt) <= Date.now() ? 'authorization_expired'
      : current.run && Date.parse(current.run.leaseUntil) <= Date.now() ? 'lease_expired' : 'execution_unavailable';
    result.patch = ''; result.changedFiles = []; result.tests = [];
  }
  // Persist this exact request before transmission; a caller can reconcile it after a lost response.
  return api.complete(id, { requestId: randomUUID(), expectedRevision: current.revision, result });
}
