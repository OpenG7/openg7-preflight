import { randomUUID } from 'node:crypto';
import type { AccessContext } from '../../contracts/src/index.js';
import type { RepairCase, RepairCommand, RepairResult, RepairProgress } from '../../contracts/src/repair.js';
import { DomainError } from './service.js';
import { validateRepairResult } from './repair-policy.js';

export function assertRepairScope(scope: AccessContext): void {
  if (!scope.applications.includes('funding-platform')) throw new DomainError('application_forbidden', 403);
}
export function assertRepairRunner(scope: AccessContext, runnerSubject: string): void {
  assertRepairScope(scope);
  if (!runnerSubject || scope.subject !== runnerSubject || !scope.roles.length || scope.roles.some(role => role !== 'service_integration'))
    throw new DomainError('repair_runner_forbidden', 403);
}
export function assertRepairRevision(current: RepairCase, revision: number): void {
  if (current.revision !== revision) throw new DomainError('repair_revision_conflict');
}
export function repairHumanCommand(current: RepairCase, command: RepairCommand, scope: AccessContext, now: number): RepairCase {
  assertRepairScope(scope);
  if (current.tenantId !== scope.tenantId) throw new DomainError('repair_not_found', 404);
  if (!scope.roles.includes('administrator') || scope.roles.includes('service_integration')) throw new DomainError('permission_denied', 403);
  assertRepairRevision(current, command.expectedRevision);
  const next = structuredClone(current);
  if (command.action === 'authorize') {
    if (!['awaiting_authorization', 'changes_requested', 'failed', 'needs_human', 'cancelled'].includes(current.state) || current.attempts >= current.plan.maxAttempts)
      throw new DomainError('repair_authorization_refused');
    if (command.planHash !== current.planHash) throw new DomainError('repair_plan_changed');
    next.authorization = { actor: scope.subject, at: new Date(now).toISOString(), expiresAt: new Date(now + current.plan.maxMinutes * 60000).toISOString() };
    next.state = 'authorized';
  } else if (command.action === 'stop') {
    if (['accepted', 'cancelled'].includes(current.state)) throw new DomainError('repair_already_closed');
    next.state = ['running', 'stop_requested'].includes(current.state) ? 'stop_requested' : 'cancelled';
    next.authorization = null;
  } else {
    if (current.state !== 'review_ready') throw new DomainError('repair_review_unavailable');
    next.state = command.action === 'accept' ? 'accepted' : 'changes_requested';
    next.authorization = null;
  }
  return finish(next, now);
}
function liveAuthorization(current: RepairCase, now: number): void {
  if (!current.authorization || Date.parse(current.authorization.expiresAt) <= now) throw new DomainError('repair_authorization_expired');
}
export function repairClaim(current: RepairCase, revision: number, scope: AccessContext, runner: string, now: number): RepairCase {
  if (current.tenantId !== scope.tenantId) throw new DomainError('repair_not_found', 404);
  assertRepairRunner(scope, runner); assertRepairRevision(current, revision); liveAuthorization(current, now);
  if (current.state !== 'authorized' || current.attempts >= current.plan.maxAttempts) throw new DomainError('repair_not_claimable');
  const next = structuredClone(current);
  next.state = 'running'; next.attempts++; next.result = null;
  next.run = { id: randomUUID(), actor: scope.subject, leaseUntil: new Date(Math.min(now + 30000, Date.parse(current.authorization!.expiresAt))).toISOString() };
  return finish(next, now);
}
export function repairHeartbeat(current: RepairCase, revision: number, runId: string, scope: AccessContext, runner: string, now: number): RepairCase {
  if (current.tenantId !== scope.tenantId) throw new DomainError('repair_not_found', 404);
  assertRepairRunner(scope, runner); assertRepairRevision(current, revision); liveAuthorization(current, now);
  if (current.state !== 'running' || current.run?.id !== runId || current.run.actor !== scope.subject || Date.parse(current.run.leaseUntil) <= now)
    throw new DomainError('repair_lease_expired');
  const next = structuredClone(current);
  next.run!.leaseUntil = new Date(Math.min(now + 30000, Date.parse(current.authorization!.expiresAt))).toISOString();
  return finish(next, now);
}
export function repairComplete(current: RepairCase, revision: number, result: RepairResult, scope: AccessContext, runner: string, now: number): RepairCase {
  if (current.tenantId !== scope.tenantId) throw new DomainError('repair_not_found', 404);
  assertRepairRunner(scope, runner); assertRepairRevision(current, revision);
  if (current.run?.id !== result.runId || current.run.actor !== scope.subject || !['running', 'stop_requested'].includes(current.state))
    throw new DomainError('repair_run_mismatch');
  if (result.outcome !== 'stopped') {
    if (current.state === 'stop_requested') throw new DomainError('repair_stop_requested');
    liveAuthorization(current, now);
    if (Date.parse(current.run.leaseUntil) <= now) throw new DomainError('repair_lease_expired');
  } else if (result.patch || result.changedFiles.length || !['cancelled', 'authorization_expired', 'lease_expired', 'execution_unavailable'].includes(result.reason)) throw new DomainError('repair_scope_violation', 400);
  validateRepairResult(current.plan, result);
  if (result.agentCalls > current.agentCalls || result.costMicroUsd > current.reservedCostMicroUsd) throw new DomainError('repair_budget_exceeded');
  const next = structuredClone(current);
  next.state = result.outcome === 'stopped' ? result.reason === 'cancelled' ? 'cancelled' : 'needs_human' : result.outcome;
  next.result = result; next.authorization = null;
  return finish(next, now);
}
export function repairReserve(current: RepairCase, revision: number, runId: string, amount: number, scope: AccessContext, runner: string, now: number): RepairCase {
  const next = repairHeartbeat(current, revision, runId, scope, runner, now);
  if (!Number.isSafeInteger(amount) || amount <= 0 || current.agentCalls >= current.plan.maxAgentCalls || current.reservedCostMicroUsd + amount > current.plan.maxCostMicroUsd)
    throw new DomainError('repair_budget_exceeded');
  next.agentCalls++; next.reservedCostMicroUsd += amount;
  return next;
}
function finish(next: RepairCase, now: number): RepairCase {
  next.revision++; next.updatedAt = new Date(now).toISOString(); return next;
}
export function repairProgress(current: RepairCase, input: Omit<RepairProgress, 'at'>, scope: AccessContext, runner: string, now: number): RepairCase {
  const next = repairHeartbeat(current, input.expectedRevision, input.runId, scope, runner, now);
  if ((current.progress ?? []).length >= 12 || (input.phase === 'snapshot_ready' && (input.patch || input.changedFiles.length || input.tests.length || input.iteration !== 0)) ||
      (!['snapshot_ready', 'baseline_checked'].includes(input.phase) && input.iteration < 1) ||
      (current.progress ?? []).some(step => step.runId === input.runId && step.phase === input.phase && step.iteration === input.iteration)) throw new DomainError('repair_progress_invalid', 400);
  validateRepairResult(current.plan, { schemaVersion: '1.0', sourceRevision: current.sourceRevision, runId: input.runId,
    outcome: 'failed', reason: 'tests_failed', summary: input.analysis, changedFiles: input.changedFiles, patch: input.patch, tests: input.tests,
    agentCalls: 0, costMicroUsd: 0, provenance: input.provenance });
  next.progress = [...(current.progress ?? []), { ...input, at: new Date(now).toISOString() }];
  if (Buffer.byteLength(JSON.stringify(next)) > 512000) throw new DomainError('repair_progress_limit', 400);
  return next;
}
