import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RepairCase, RepairExecutionPort, RepairPatch } from '../packages/contracts/src/repair.js';
import type { AccessContext } from '../packages/contracts/src/index.js';
import { repairPlan, repairHash } from '../packages/engine/src/repair-policy.js';
import { repairClaim, repairReserve, repairHeartbeat, repairComplete, repairHumanCommand, repairProgress } from '../packages/engine/src/repair-state.js';
import { executeRepairCase, type RepairRunnerTransport } from '../packages/engine/src/repair-runner.js';
import { validateRepairPatch, IsolatedRepairExecutor } from '../packages/integrations/src/repair-executor.js';

const runner: AccessContext = { tenantId: 'synthetic', subject: 'runner', roles: ['service_integration'], applications: ['funding-platform'], correlationId: randomUUID() };
const owner: AccessContext = { ...runner, subject: 'owner', roles: ['administrator'] };
function fixture() {
  const at = Date.now(), plan = repairPlan({ schemaVersion: '1.0', requestId: randomUUID(), module: 'configuration', application: 'funding-platform', sourceRevision: 'a'.repeat(40), codes: ['not_configured'] });
  let current: RepairCase = { id: randomUUID(), tenantId: runner.tenantId, application: 'funding-platform', module: 'configuration', sourceRevision: plan.sourceRevision, codes: ['not_configured'], state: 'authorized', revision: 2,
    plan, planHash: repairHash(plan), createdAt: new Date(at).toISOString(), updatedAt: new Date(at).toISOString(),
    authorization: { actor: 'owner', at: new Date(at).toISOString(), expiresAt: new Date(at + 900000).toISOString() }, run: null, attempts: 0, agentCalls: 0, reservedCostMicroUsd: 0, result: null, progress: [] };
  const transport: RepairRunnerTransport = {
    read: async () => structuredClone(current),
    run: async (_id, input) => {
      current = input.action === 'claim' ? repairClaim(current, input.expectedRevision, runner, 'runner', Date.now())
        : input.action === 'reserve' ? repairReserve(current, input.expectedRevision, input.runId!, input.reservationMicroUsd!, runner, 'runner', Date.now())
        : repairHeartbeat(current, input.expectedRevision, input.runId!, runner, 'runner', Date.now());
      return structuredClone(current);
    },
    progress: async (_id, input) => { current = repairProgress(current, input, runner, 'runner', Date.now()); return structuredClone(current); },
    complete: async (_id, input) => { current = repairComplete(current, input.expectedRevision, input.result, runner, 'runner', Date.now()); return current; },
  };
  let calls = 0, closed = false, tests = 0;
  const path = plan.writableFiles[0]!;
  const execution: RepairExecutionPort = {
    provenance: { agent: 'fixture', simulated: true, testIsolation: 'fixture' },
    prepare: async () => ({ [path]: 'original' }), reservation: () => 1000,
    propose: async () => { calls++; return { analysis: 'Synthetic diagnosis for isolated tests only.', decision: 'patch', files: [{ path, content: 'fixed' }] }; },
    apply: async (_plan, patch) => { validateRepairPatch(plan, patch); },
    test: async () => { tests++; return { tests: ['compile', 'baseline', 'generated'].map(id => ({ id: id as 'compile' | 'baseline' | 'generated', status: tests < 3 ? 'failed' : 'passed' })), feedback: 'Synthetic test failure only.' }; },
    artifact: async () => ({ changedFiles: [path], patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-original\n+fixed\n` }),
    close: async () => { closed = true; },
  };
  return { plan, transport, execution, read: () => current, calls: () => calls, closed: () => closed,
    cancel: () => { current = repairHumanCommand(current, { action: 'stop', requestId: randomUUID(), expectedRevision: current.revision, confirmation: 'STOP_REPAIR' }, owner, Date.now()); } };
}
test('authorized runner iterates on test failures within durable reservations and returns a diff for review', async () => {
  const f = fixture(); const result = await executeRepairCase(f.read().id, f.transport, f.execution);
  assert.equal(result.state, 'review_ready'); assert.equal(f.calls(), 2); assert.equal(result.agentCalls, 2);
  assert.equal(result.reservedCostMicroUsd, 2000); assert.equal(result.result?.provenance.simulated, true); assert.equal(f.closed(), true);
  assert.equal(result.progress.length, 6);
  assert.equal(result.progress[3]?.tests[0]?.status, 'failed');
});
test('scope expansion is rejected before any patch is applied', async () => {
  const f = fixture(); f.execution.propose = async () => ({ analysis: 'Synthetic diagnosis for isolated tests only.', decision: 'patch', files: [{ path: '.env', content: 'not allowed' }] });
  const result = await executeRepairCase(f.read().id, f.transport, f.execution);
  assert.equal(result.state, 'failed'); assert.equal(result.result?.reason, 'scope_violation'); assert.equal(f.closed(), true);
  assert.throws(() => validateRepairPatch(f.plan, { analysis: 'Synthetic diagnosis for isolated tests only.', decision: 'patch', files: [{ path: '../escape', content: 'x' }] }));
});
test('human stop during inference discards the result and does not run tests', async () => {
  const f = fixture(); let applied = false;
  f.execution.propose = async () => { f.cancel(); return { analysis: 'Synthetic diagnosis for isolated tests only.', decision: 'patch', files: [{ path: f.plan.writableFiles[0]!, content: 'x' }] }; };
  f.execution.apply = async () => { applied = true; };
  const result = await executeRepairCase(f.read().id, f.transport, f.execution);
  assert.equal(result.state, 'cancelled'); assert.equal(applied, false); assert.equal(result.result?.patch, '');
});
test('a changed plan and an exhausted budget never invoke inference', async () => {
  const f = fixture(); f.read().plan.writableFiles.push('.env');
  await assert.rejects(executeRepairCase(f.read().id, f.transport, f.execution), /scope_violation/);
  assert.equal(f.calls(), 0);
  const g = fixture(); g.execution.reservation = () => 1000001;
  const result = await executeRepairCase(g.read().id, g.transport, g.execution);
  assert.equal(result.result?.reason, 'budget_exhausted'); assert.equal(g.calls(), 0);
});
test('OpenAI adapter has no tools, uses structured output and rejects invalid or incomplete responses', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'repair-agent-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const key = join(directory, 'key'); await writeFile(key, 'synthetic-key', { mode: 0o600 });
  const config = { repositoryRoot: directory, image: 'sha256:' + 'a'.repeat(64), model: 'synthetic-model', apiKeyFile: key, inputPriceMicroUsdPerMillion: 1000, outputPriceMicroUsdPerMillion: 1000 };
  const plan = fixture().plan; let status = 'completed';
  const executor = new IsolatedRepairExecutor(config, async (_url, options) => {
    const body = JSON.parse(String(options?.body)); assert.equal(body.store, false); assert.equal(body.tools, undefined); assert.equal(body.text.format.strict, true);
    return Response.json({ status, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ analysis: 'Synthetic diagnosis for isolated tests only.', decision: 'needs_human', files: [] } satisfies RepairPatch) }] }] });
  });
  assert.equal((await executor.propose(plan, {}, '', new AbortController().signal)).decision, 'needs_human');
  status = 'incomplete'; await assert.rejects(executor.propose(plan, {}, '', new AbortController().signal), /response_invalid/);
  assert.ok(executor.reservation({}, '') > 0);
});
