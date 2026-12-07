import { repairPlanSchema, type RepairObservation, type RepairPlan, type RepairResult } from '../../contracts/src/repair.js';
import { DomainError, hashInput } from './service.js';

const api = 'apps/funding-api/src/preflight/';
export const repairCatalog = {
  configuration: { writable: [api + 'config.ts', api + 'inbox-config.ts'], tests: ['tests/preflight-consumer.test.mjs', 'tests/preflight-connector-control.test.mjs', 'tests/preflight-inbox.test.mjs'] },
  connection: { writable: [api + 'client.ts'], tests: ['tests/preflight-consumer.test.mjs', 'tests/preflight-inbox.test.mjs'] },
  relay: { writable: [api + 'worker.ts'], tests: ['tests/preflight-connector-control.test.mjs', 'tests/preflight-producer.test.mjs'] },
  database: { writable: [api + 'repository.ts'], tests: ['tests/preflight-producer.test.mjs', 'tests/preflight-connector-control.test.mjs'] },
} as const;
export function repairPlan(observation: RepairObservation): RepairPlan {
  const expected = { configuration: 'not_configured', connection: 'connection_unavailable', relay: 'relay_unavailable', database: 'schema_required' } as const;
  if (!observation.codes.includes(expected[observation.module])) throw new DomainError('repair_module_mismatch', 400);
  const entry = repairCatalog[observation.module];
  const generated = `tests/preflight-repair-${observation.module}.test.mjs`;
  return repairPlanSchema.parse({
    schemaVersion: '1.0', repository: 'openg7-funding-platform', sourceRevision: observation.sourceRevision,
    writableFiles: [...entry.writable, generated],
    readFiles: ['AGENTS.md', 'apps/funding-api/AGENTS.md', 'docs/technical/preflight-connector.md', ...entry.writable, ...entry.tests],
    testSet: observation.module, maxAttempts: 2, maxAgentCalls: 2, maxMinutes: 15,
    maxPatchBytes: 65536, maxCostMicroUsd: 1000000, effects: 'isolated_patch_and_tests_only',
    maxMemoryMiB: 2048, maxCpu: 1, provider: 'openai',
  });
}
export const repairHash = hashInput;
export function validateRepairResult(plan: RepairPlan, result: RepairResult): void {
  const paths = [...result.patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)];
  if (result.sourceRevision !== plan.sourceRevision || Buffer.byteLength(result.patch) > plan.maxPatchBytes ||
      new Set(result.changedFiles).size !== result.changedFiles.length ||
      result.changedFiles.some(path => !plan.writableFiles.includes(path)) ||
      new Set(result.tests.map(test => test.id)).size !== result.tests.length ||
      paths.length !== result.changedFiles.length || paths.some(match => match[1] !== match[2] || !result.changedFiles.includes(match[1]!)) ||
      /(?:sk-[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:password|client_secret|api_key)\s*[:=]\s*["'][^"']{12,}["'])/i.test(result.patch + '\n' + result.summary))
    throw new DomainError('repair_scope_violation', 400);
  if (result.outcome === 'review_ready' && (!result.patch || !result.changedFiles.length ||
      ['compile', 'baseline', 'generated'].some(id => !result.tests.some(test => test.id === id && test.status === 'passed')) || result.reason !== 'tests_passed'))
    throw new DomainError('repair_evidence_required', 400);
  if (!result.provenance.simulated && (result.provenance.agent !== 'openai' || result.provenance.testIsolation !== 'offline_container' || !result.provenance.model || !result.provenance.testImage)) throw new DomainError('repair_provenance_invalid', 400);
}
