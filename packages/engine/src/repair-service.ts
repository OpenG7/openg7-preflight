import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { AccessContext } from '../../contracts/src/index.js';
import { repairObserveSchema, repairCommandSchema, repairRunSchema, repairCompleteSchema, repairProgressSchema, type RepairCase } from '../../contracts/src/repair.js';
import { repairHash, repairPlan } from './repair-policy.js';
import { assertRepairScope, assertRepairRunner, repairHumanCommand, repairClaim, repairHeartbeat, repairComplete, repairReserve, repairProgress } from './repair-state.js';
import { DomainError } from './service.js';

/** Dedicated preparation ledger. Neither this service nor acceptance applies a patch. */
export class RepairService {
  constructor(private readonly pool: Pool, private readonly runnerSubject: string, private readonly now = Date.now) {}
  async list(scope: AccessContext, state?: 'authorized'): Promise<{ items: RepairCase[] }> {
    assertRepairScope(scope);
    const { rows } = await this.pool.query<{ document: RepairCase }>("SELECT document FROM repair_cases WHERE tenant_id=$1 AND source_application=$2 AND ($3::text IS NULL OR (document->>'state'=$3 AND (document->'authorization'->>'expiresAt')::timestamptz>now())) ORDER BY CASE WHEN $3::text IS NOT NULL THEN updated_at END ASC,updated_at DESC LIMIT 50", [scope.tenantId, 'funding-platform', state ?? null]);
    return { items: rows.map(row => state ? { ...row.document, result: null, progress: [] } : row.document) };
  }
  async read(id: string, scope: AccessContext): Promise<RepairCase> {
    assertRepairScope(scope);
    const { rows } = await this.pool.query<{ document: RepairCase }>('SELECT document FROM repair_cases WHERE id=$1 AND tenant_id=$2 AND source_application=$3', [id, scope.tenantId, 'funding-platform']);
    if (!rows[0]) throw new DomainError('repair_not_found', 404);
    return rows[0].document;
  }
  async receipt(id: string, requestId: string, scope: AccessContext): Promise<RepairCase> {
    assertRepairScope(scope);
    const row = (await this.pool.query<{ response: RepairCase }>('SELECT response FROM repair_command_receipts WHERE tenant_id=$1 AND source_application=$2 AND request_id=$3 AND case_id=$4 AND actor=$5', [scope.tenantId, 'funding-platform', requestId, id, scope.subject])).rows[0];
    if (!row) throw new DomainError('repair_receipt_not_found', 404);
    return row.response;
  }
  async observationReceipt(requestId: string, scope: AccessContext): Promise<RepairCase> {
    assertRepairScope(scope);
    const row = (await this.pool.query<{ response: RepairCase }>('SELECT response FROM repair_command_receipts WHERE tenant_id=$1 AND source_application=$2 AND request_id=$3 AND actor=$4', [scope.tenantId, 'funding-platform', requestId, scope.subject])).rows[0];
    if (!row) throw new DomainError('repair_receipt_not_found', 404);
    return row.response;
  }
  async observe(raw: unknown, scope: AccessContext): Promise<RepairCase> {
    assertRepairScope(scope);
    if (!scope.roles.some(role => ['administrator', 'operator', 'service_integration'].includes(role))) throw new DomainError('permission_denied', 403);
    const input = repairObserveSchema.parse(raw);
    input.codes = [...new Set(input.codes)].sort();
    return this.transaction(input.requestId, input, scope, async db => {
      const fingerprint = repairHash({ module: input.module, codes: input.codes, sourceRevision: input.sourceRevision });
      // Serialize duplicate observations as well as duplicate transport requests.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [scope.tenantId + ':repair:' + fingerprint]);
      const existing = await db.query<{ document: RepairCase }>('SELECT document FROM repair_cases WHERE tenant_id=$1 AND source_application=$2 AND incident_hash=$3', [scope.tenantId, input.application, fingerprint]);
      if (existing.rows[0]) return existing.rows[0].document;
      const plan = repairPlan(input), at = new Date(this.now()).toISOString();
      const document: RepairCase = { id: randomUUID(), tenantId: scope.tenantId, application: input.application, module: input.module,
        sourceRevision: input.sourceRevision, codes: input.codes, state: 'awaiting_authorization', revision: 1,
        plan, planHash: repairHash(plan), createdAt: at, updatedAt: at, authorization: null, run: null, attempts: 0, agentCalls: 0, reservedCostMicroUsd: 0, result: null, progress: [] };
      await db.query('INSERT INTO repair_cases(id,tenant_id,source_application,incident_hash,document) VALUES($1,$2,$3,$4,$5)', [document.id, scope.tenantId, input.application, fingerprint, document]);
      await this.audit(db, scope, 'repair.observed', document.id);
      return document;
    });
  }
  command(id: string, raw: unknown, scope: AccessContext): Promise<RepairCase> {
    if (!scope.roles.includes('administrator') || scope.roles.includes('service_integration')) throw new DomainError('permission_denied', 403);
    const input = repairCommandSchema.parse(raw);
    return this.mutate(id, input.requestId, input, scope, current => repairHumanCommand(current, input, scope, this.now()), 'repair.' + input.action);
  }
  run(id: string, raw: unknown, scope: AccessContext): Promise<RepairCase> {
    assertRepairRunner(scope, this.runnerSubject);
    const input = repairRunSchema.parse(raw);
    if ((input.action === 'claim' && (input.runId || input.reservationMicroUsd)) || (input.action !== 'claim' && !input.runId) ||
        (input.action === 'reserve' ? !input.reservationMicroUsd : Boolean(input.reservationMicroUsd))) throw new DomainError('invalid_contract', 400);
    return this.mutate(id, input.requestId, input, scope, current => input.action === 'claim'
      ? repairClaim(current, input.expectedRevision, scope, this.runnerSubject, this.now())
      : input.action === 'reserve' ? repairReserve(current, input.expectedRevision, input.runId!, input.reservationMicroUsd!, scope, this.runnerSubject, this.now())
      : repairHeartbeat(current, input.expectedRevision, input.runId!, scope, this.runnerSubject, this.now()), 'repair.' + input.action);
  }
  complete(id: string, raw: unknown, scope: AccessContext): Promise<RepairCase> {
    assertRepairRunner(scope, this.runnerSubject);
    const input = repairCompleteSchema.parse(raw);
    return this.mutate(id, input.requestId, input, scope, current => repairComplete(current, input.expectedRevision, input.result, scope, this.runnerSubject, this.now()), 'repair.result');
  }
  progress(id: string, raw: unknown, scope: AccessContext): Promise<RepairCase> {
    assertRepairRunner(scope, this.runnerSubject);
    const input = repairProgressSchema.parse(raw);
    return this.mutate(id, input.requestId, input, scope, current => repairProgress(current, input, scope, this.runnerSubject, this.now()), 'repair.progress.' + input.phase);
  }
  private mutate(id: string, requestId: string, input: unknown, scope: AccessContext, change: (current: RepairCase) => RepairCase, action: string): Promise<RepairCase> {
    assertRepairScope(scope);
    return this.transaction(requestId, { id, input }, scope, async db => {
      const { rows } = await db.query<{ document: RepairCase }>('SELECT document FROM repair_cases WHERE id=$1 AND tenant_id=$2 AND source_application=$3 FOR UPDATE', [id, scope.tenantId, 'funding-platform']);
      if (!rows[0]) throw new DomainError('repair_not_found', 404);
      const next = change(rows[0].document);
      await db.query('UPDATE repair_cases SET document=$1,updated_at=now() WHERE id=$2 AND tenant_id=$3 AND source_application=$4', [next, id, scope.tenantId, 'funding-platform']);
      await this.audit(db, scope, action, id);
      return next;
    });
  }
  private async transaction(requestId: string, input: unknown, scope: AccessContext, execute: (db: PoolClient) => Promise<RepairCase>): Promise<RepairCase> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [scope.tenantId + ':repair-request:' + requestId]);
      const digest = repairHash(input);
      const prior = (await db.query<{ actor: string; request_hash: string; response: RepairCase }>('SELECT actor,request_hash,response FROM repair_command_receipts WHERE tenant_id=$1 AND source_application=$2 AND request_id=$3', [scope.tenantId, 'funding-platform', requestId])).rows[0];
      if (prior) {
        if (prior.actor !== scope.subject || prior.request_hash !== digest) throw new DomainError('repair_request_conflict');
        await db.query('COMMIT'); return prior.response;
      }
      const document = await execute(db);
      await db.query('INSERT INTO repair_command_receipts(tenant_id,source_application,request_id,actor,request_hash,case_id,response) VALUES($1,$2,$3,$4,$5,$6,$7)', [scope.tenantId, 'funding-platform', requestId, scope.subject, digest, document.id, document]);
      await db.query('COMMIT'); return document;
    } catch (error) { await db.query('ROLLBACK'); throw error; }
    finally { db.release(); }
  }
  private async audit(db: PoolClient, scope: AccessContext, action: string, id: string): Promise<void> {
    await db.query('INSERT INTO access_audit(id,tenant_id,actor,source_applications,action,object_id,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), scope.tenantId, scope.subject, ['funding-platform'], action, id, scope.correlationId]);
  }
}
