import { z } from 'zod';

export const repairModules = ['configuration', 'connection', 'relay', 'database'] as const;
export const repairCodes = ['not_configured', 'connection_unavailable', 'relay_unavailable', 'schema_required'] as const;
export const repairObserveSchema = z.object({
  schemaVersion: z.literal('1.0'), requestId: z.uuid(), application: z.literal('funding-platform'),
  module: z.enum(repairModules), sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
  codes: z.array(z.enum(repairCodes)).min(1).max(4),
}).strict();
export type RepairObservation = z.infer<typeof repairObserveSchema>;
export const repairPlanSchema = z.object({
  schemaVersion: z.literal('1.0'), repository: z.literal('openg7-funding-platform'),
  sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
  writableFiles: z.array(z.string()).min(1).max(8), readFiles: z.array(z.string()).min(1).max(16),
  testSet: z.enum(repairModules), maxAttempts: z.literal(2), maxAgentCalls: z.literal(2),
  maxMinutes: z.literal(15), maxPatchBytes: z.literal(65536), maxCostMicroUsd: z.literal(1000000),
  maxMemoryMiB: z.literal(2048), maxCpu: z.literal(1),
  effects: z.literal('isolated_patch_and_tests_only'),
  provider: z.literal('openai'),
}).strict();
export type RepairPlan = z.infer<typeof repairPlanSchema>;
export const repairTestResultSchema = z.object({
  id: z.enum(['compile', 'baseline', 'generated']), status: z.enum(['passed', 'failed', 'not_run']),
}).strict();
export const repairResultSchema = z.object({
  provenance: z.object({ agent: z.enum(['openai', 'fixture']), simulated: z.boolean(), testIsolation: z.enum(['offline_container', 'fixture']), model: z.string().min(1).max(128).optional(), testImage: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional() }).strict(),
  schemaVersion: z.literal('1.0'), runId: z.uuid(),
  summary: z.string().max(4000),
  outcome: z.enum(['review_ready', 'needs_human', 'failed', 'stopped']),
  reason: z.enum(['tests_passed', 'tests_failed', 'agent_needs_human', 'cancelled', 'authorization_expired', 'lease_expired', 'execution_unavailable', 'scope_violation', 'source_changed', 'budget_exhausted']),
  sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
  changedFiles: z.array(z.string()).max(8), patch: z.string().max(65536),
  tests: z.array(repairTestResultSchema).max(3), agentCalls: z.number().int().min(0).max(2),
  costMicroUsd: z.number().int().min(0).max(1000000),
}).strict();
export type RepairResult = z.infer<typeof repairResultSchema>;
export const repairProgressSchema = z.object({
  requestId: z.uuid(), expectedRevision: z.number().int().positive(), runId: z.uuid(),
  phase: z.enum(['snapshot_ready', 'baseline_checked', 'patch_prepared', 'tests_finished']), iteration: z.number().int().min(0).max(2),
  analysis: z.string().max(4000),
  changedFiles: z.array(z.string()).max(8), patch: z.string().max(65536), tests: z.array(repairTestResultSchema).max(3),
  provenance: repairResultSchema.shape.provenance,
}).strict();
export type RepairProgress = z.infer<typeof repairProgressSchema> & { at: string };
const command = { requestId: z.uuid(), expectedRevision: z.number().int().positive() };
export const repairCommandSchema = z.discriminatedUnion('action', [
  z.object({ ...command, action: z.literal('authorize'), planHash: z.string().regex(/^[a-f0-9]{64}$/), confirmation: z.literal('AUTHORIZE_ISOLATED_REPAIR') }).strict(),
  z.object({ ...command, action: z.literal('stop'), confirmation: z.literal('STOP_REPAIR') }).strict(),
  z.object({ ...command, action: z.literal('accept'), confirmation: z.literal('ACCEPT_REPAIR_REVIEW') }).strict(),
  z.object({ ...command, action: z.literal('revise'), confirmation: z.literal('REQUEST_REPAIR_REVISION') }).strict(),
]);
export type RepairCommand = z.infer<typeof repairCommandSchema>;
export const repairRunSchema = z.object({ requestId: z.uuid(), expectedRevision: z.number().int().positive(), action: z.enum(['claim', 'heartbeat', 'reserve']), runId: z.uuid().optional(), reservationMicroUsd: z.number().int().positive().max(1000000).optional() }).strict();
export const repairCompleteSchema = z.object({ requestId: z.uuid(), expectedRevision: z.number().int().positive(), result: repairResultSchema }).strict();
export const repairPatchSchema = z.object({
  analysis: z.string().min(1).max(4000),
  decision: z.enum(['patch', 'needs_human']),
  files: z.array(z.object({ path: z.string().min(1).max(256), content: z.string().max(32768) }).strict()).max(8),
}).strict();
export type RepairPatch = z.infer<typeof repairPatchSchema>;
export interface RepairExecutionPort {
  readonly provenance: RepairResult['provenance'];
  prepare(plan: RepairPlan): Promise<Record<string, string>>;
  reservation(context: Record<string, string>, feedback: string): number;
  propose(plan: RepairPlan, context: Record<string, string>, feedback: string, signal: AbortSignal): Promise<RepairPatch>;
  apply(plan: RepairPlan, patch: RepairPatch): Promise<void>;
  test(plan: RepairPlan, runId: string, signal: AbortSignal): Promise<{ tests: RepairResult['tests']; feedback: string }>;
  artifact(plan: RepairPlan): Promise<{ changedFiles: string[]; patch: string }>;
  close(): Promise<void>;
}
export type RepairState = 'awaiting_authorization' | 'authorized' | 'running' | 'stop_requested' | 'cancelled' | 'needs_human' | 'failed' | 'review_ready' | 'accepted' | 'changes_requested';
export interface RepairCase {
  id: string; tenantId: string; application: 'funding-platform'; module: typeof repairModules[number];
  sourceRevision: string; codes: typeof repairCodes[number][]; state: RepairState; revision: number;
  plan: RepairPlan; planHash: string; createdAt: string; updatedAt: string;
  authorization: { actor: string; at: string; expiresAt: string } | null;
  run: { id: string; actor: string; leaseUntil: string } | null;
  attempts: number; agentCalls: number; reservedCostMicroUsd: number; result: RepairResult | null; progress: RepairProgress[];
}
