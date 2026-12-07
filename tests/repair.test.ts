import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AccessContext } from '../packages/contracts/src/index.js';
import { repairObserveSchema, repairCommandSchema, repairResultSchema, type RepairCase, type RepairResult } from '../packages/contracts/src/repair.js';
import { repairPlan, repairHash, validateRepairResult } from '../packages/engine/src/repair-policy.js';
import { repairHumanCommand, repairClaim, repairHeartbeat, repairComplete } from '../packages/engine/src/repair-state.js';

const now = Date.parse('2026-11-30T12:00:00Z');
const owner: AccessContext = { tenantId: 'synthetic', subject: 'human-owner', roles: ['administrator'], applications: ['funding-platform'], correlationId: randomUUID() };
const runner: AccessContext = { ...owner, subject: 'isolated-runner', roles: ['service_integration'] };
function fixture(): RepairCase {
  const observation = repairObserveSchema.parse({ schemaVersion: '1.0', application: 'funding-platform', module: 'configuration', sourceRevision: 'a'.repeat(40), codes: ['not_configured'], requestId: randomUUID() });
  const plan = repairPlan(observation);
  return { id: randomUUID(), tenantId: 'synthetic', application: 'funding-platform', module: observation.module, sourceRevision: observation.sourceRevision, codes: observation.codes,
    state: 'awaiting_authorization', revision: 1, plan, planHash: repairHash(plan), createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), attempts: 0, agentCalls: 0, reservedCostMicroUsd: 0, result: null, progress: [], authorization: null, run: null };
}
function authorize(current = fixture()) {
  return repairHumanCommand(current, { requestId: randomUUID(), expectedRevision: current.revision, action: 'authorize', planHash: current.planHash, confirmation: 'AUTHORIZE_ISOLATED_REPAIR' }, owner, now);
}
function result(current: RepairCase): RepairResult {
  return repairResultSchema.parse({ provenance: { agent: 'fixture', simulated: true, testIsolation: 'fixture' }, schemaVersion: '1.0', summary: 'Synthetic diagnosis.', runId: current.run!.id, outcome: 'review_ready', reason: 'tests_passed', sourceRevision: current.sourceRevision,
    changedFiles: [current.plan.writableFiles[0]], patch: `diff --git a/${current.plan.writableFiles[0]} b/${current.plan.writableFiles[0]}\n--- a/${current.plan.writableFiles[0]}\n+++ b/${current.plan.writableFiles[0]}\n@@ -1 +1 @@\n-old\n+fixed\n`,
    tests: ['compile', 'baseline', 'generated'].map(id => ({ id, status: 'passed' })), agentCalls: 0, costMicroUsd: 0 });
}
test('repair contracts refuse commands, arbitrary paths and unknown observation fields', () => {
  assert.throws(() => repairObserveSchema.parse({ schemaVersion: '1.0', application: 'funding-platform', module: 'shell', requestId: randomUUID() }));
  assert.throws(() => repairCommandSchema.parse({ action: 'authorize', requestId: randomUUID(), expectedRevision: 1, planHash: 'a'.repeat(64), confirmation: 'yes', shell: 'ignored' }));
  const current = fixture();
  assert.equal(current.plan.effects, 'isolated_patch_and_tests_only');
  assert.equal(current.plan.writableFiles.some(path => /\.env|package\.json|migrations/.test(path)), false);
});
test('a detected issue cannot run before exact human authorization; roles, revision and plan remain enforced', () => {
  const current = fixture();
  assert.throws(() => repairClaim(current, 1, runner, runner.subject, now), /authorization_expired/);
  const command = { requestId: randomUUID(), action: 'authorize' as const, expectedRevision: 1, planHash: current.planHash, confirmation: 'AUTHORIZE_ISOLATED_REPAIR' as const };
  assert.throws(() => repairHumanCommand(current, command, runner, now), /permission_denied/);
  assert.throws(() => repairHumanCommand(current, command, { ...owner, roles: ['administrator', 'service_integration'] }, now), /permission_denied/);
  assert.throws(() => repairHumanCommand(current, { ...command, planHash: 'b'.repeat(64) }, owner, now), /plan_changed/);
  assert.throws(() => repairHumanCommand(current, { ...command, expectedRevision: 2 }, owner, now), /revision_conflict/);
  const authorized = authorize(current);
  assert.throws(() => repairClaim(authorized, authorized.revision, owner, runner.subject, now), /runner_forbidden/);
  assert.throws(() => repairClaim(authorized, authorized.revision, { ...runner, applications: ['openg7-social'] }, runner.subject, now), /application_forbidden/);
  assert.throws(() => repairClaim(authorized, authorized.revision, runner, runner.subject, now + 900000), /authorization_expired/);
  assert.equal(current.state, 'awaiting_authorization');
});
test('bounded execution produces evidence for human review; acceptance does not merge or publish', () => {
  let current = authorize();
  current = repairClaim(current, current.revision, runner, runner.subject, now);
  assert.equal(current.attempts, 1);
  assert.throws(() => repairClaim(current, current.revision, runner, runner.subject, now), /not_claimable/);
  current = repairHeartbeat(current, current.revision, current.run!.id, runner, runner.subject, now + 1000);
  current = repairComplete(current, current.revision, result(current), runner, runner.subject, now + 2000);
  assert.equal(current.state, 'review_ready');
  assert.equal(current.authorization, null);
  const accepted = repairHumanCommand(current, { requestId: randomUUID(), expectedRevision: current.revision, action: 'accept', confirmation: 'ACCEPT_REPAIR_REVIEW' }, owner, now + 3000);
  assert.equal(accepted.state, 'accepted');
  assert.equal(accepted.plan.effects, 'isolated_patch_and_tests_only');
});
test('cancellation invalidates active results, requires runner acknowledgement and prevents replay', () => {
  let current = authorize(); current = repairClaim(current, current.revision, runner, runner.subject, now);
  const late = result(current);
  current = repairHumanCommand(current, { requestId: randomUUID(), expectedRevision: current.revision, action: 'stop', confirmation: 'STOP_REPAIR' }, owner, now + 1000);
  assert.equal(current.state, 'stop_requested');
  assert.throws(() => repairComplete(current, current.revision, late, runner, runner.subject, now + 2000), /stop_requested/);
  const stopped = { ...late, outcome: 'stopped' as const, reason: 'cancelled' as const, patch: '', changedFiles: [], tests: [] };
  current = repairComplete(current, current.revision, stopped, runner, runner.subject, now + 2000);
  assert.equal(current.state, 'cancelled');
  assert.throws(() => repairComplete(current, current.revision, stopped, runner, runner.subject, now + 2000), /run_mismatch/);
});
test('lease expiry and attempt caps prevent silent continuation and unbounded retries', () => {
  let current = authorize(); current = repairClaim(current, current.revision, runner, runner.subject, now);
  assert.throws(() => repairComplete(current, current.revision, result(current), runner, runner.subject, now + 30001), /lease_expired/);
  assert.throws(() => repairHeartbeat(current, current.revision, current.run!.id, runner, runner.subject, now + 30001), /lease_expired/);
  const terminal = { ...fixture(), state: 'failed' as const, attempts: 2 };
  assert.throws(() => authorize(terminal), /authorization_refused/);
});
test('review requires complete test evidence and rejects secrets, unexpected paths and stale revisions', () => {
  let current = authorize(); current = repairClaim(current, current.revision, runner, runner.subject, now);
  const evidence = result(current);
  for (const patch of [
    { changedFiles: ['.env'] }, { sourceRevision: 'b'.repeat(40) }, { patch: '-----BEGIN PRIVATE KEY-----' },
    { tests: [] }, { changedFiles: [] }, { tests: [{ id: 'compile', status: 'passed' }, { id: 'baseline', status: 'passed' }] },
  ]) assert.throws(() => validateRepairResult(current.plan, { ...evidence, ...patch } as RepairResult));
});
