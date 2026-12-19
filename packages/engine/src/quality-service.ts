import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { qualityEvaluationSchema, qualityReportQuerySchema, qualityCriteria, qualityIssues, qualityOutcomes,
  type AccessContext, type QualityEvaluation, type QualityEvaluationInput, type QualityReport } from '../../contracts/src/index.js';
import { authorize, DomainError, hashInput, transaction } from './service.js';

interface EvaluationRow {
  id: string; proposal_id: string; proposal_version: number; source_version: number;
  evaluation: QualityEvaluationInput; created_at: Date | string; input_hash: string;
}
const dto = (row: EvaluationRow): QualityEvaluation => ({
  id: row.id, proposalId: row.proposal_id, proposalVersion: row.proposal_version, sourceVersion: row.source_version,
  ratings: row.evaluation.ratings, outcome: row.evaluation.outcome, issues: row.evaluation.issues,
  comment: row.evaluation.comment, createdAt: new Date(row.created_at).toISOString(),
});
async function audit(db: Pick<PoolClient, 'query'>, scope: AccessContext, action: string, objectId?: string) {
  await db.query('INSERT INTO access_audit(id,tenant_id,actor,source_applications,action,object_id,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [randomUUID(), scope.tenantId, scope.subject, scope.applications, action, objectId ?? null, scope.correlationId]);
}

/** Human feedback is an immutable observation, never a source business decision. */
export class QualityService {
  constructor(private readonly pool: Pool) {}

  async own(proposalId: string, scope: AccessContext) {
    authorize(scope);
    const proposal = await this.pool.query(`SELECT p.id,p.version FROM review_proposals p JOIN missions m ON m.tenant_id=p.tenant_id AND m.id=p.mission_id
      WHERE p.id=$1 AND p.tenant_id=$2 AND m.source_application=ANY($3::text[])`, [proposalId, scope.tenantId, scope.applications]);
    if (!proposal.rowCount) throw new DomainError('proposal_not_found', 404);
    const result = await this.pool.query(`SELECT * FROM quality_evaluations WHERE tenant_id=$1 AND proposal_id=$2 AND actor=$3 AND proposal_version=$4 ORDER BY created_at DESC LIMIT 1`,
      [scope.tenantId, proposalId, scope.subject, proposal.rows[0].version]);
    await audit(this.pool, scope, 'quality.read', proposalId);
    return {evaluation: result.rows[0] ? dto(result.rows[0]) : null};
  }

  async evaluate(proposalId: string, raw: unknown, scope: AccessContext) {
    authorize(scope, ['operator', 'administrator']);
    const input = qualityEvaluationSchema.parse(raw);
    const inputHash = hashInput({proposalId, ...input});
    try {
      return await transaction(this.pool, async client => {
        const found = await client.query(`SELECT p.*,m.source_application,m.workflow_type,m.source_version,m.status AS mission_status,m.created_at AS mission_created_at
          FROM review_proposals p JOIN missions m ON m.tenant_id=p.tenant_id AND m.id=p.mission_id
          WHERE p.id=$1 AND p.tenant_id=$2 AND m.source_application=ANY($3::text[]) FOR UPDATE OF p,m`,
          [proposalId, scope.tenantId, scope.applications]);
        const proposal = found.rows[0];
        if (!proposal) throw new DomainError('proposal_not_found', 404);
        const prior = await client.query('SELECT * FROM quality_evaluations WHERE tenant_id=$1 AND actor=$2 AND request_id=$3',
          [scope.tenantId, scope.subject, input.requestId]);
        if (prior.rows[0]) {
          if (prior.rows[0].input_hash !== inputHash) throw new DomainError('idempotency_conflict');
          return {evaluation: dto(prior.rows[0]), duplicate: true};
        }
        if (proposal.status !== 'prepared' || !['review_ready', 'completed'].includes(proposal.mission_status) ||
            proposal.version !== input.proposalVersion || proposal.source_version !== input.sourceVersion)
          throw new DomainError('obsolete_proposal');
        const draft = await client.query(`SELECT provenance FROM results WHERE id=$1 AND tenant_id=$2 AND mission_id=$3 AND kind='draft' AND obsolete=false`,
          [proposal.data.draftResultId, scope.tenantId, proposal.mission_id]);
        const provenance = draft.rows[0]?.provenance;
        if (!provenance || typeof provenance.provider !== 'string' || typeof provenance.model !== 'string' ||
            typeof provenance.simulated !== 'boolean' || provenance.inputVersion !== input.sourceVersion ||
            (provenance.estimatedCostUsd !== undefined && (!Number.isFinite(provenance.estimatedCostUsd) || provenance.estimatedCostUsd < 0)))
          throw new DomainError('quality_provenance_invalid');
        const result = await client.query(`INSERT INTO quality_evaluations
          (id,tenant_id,mission_id,proposal_id,proposal_version,source_version,actor,request_id,input_hash,evaluation,source_application,workflow,provider,model,simulated,preparation_ms,estimated_cost_usd)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
          [randomUUID(), scope.tenantId, proposal.mission_id, proposalId, input.proposalVersion, input.sourceVersion,
            scope.subject, input.requestId, inputHash, input, proposal.source_application, proposal.workflow_type, provenance.provider, provenance.model,
            provenance.simulated, Math.max(0, new Date(proposal.created_at).getTime() - new Date(proposal.mission_created_at).getTime()), provenance.estimatedCostUsd ?? null]);
        await audit(client, scope, 'quality.evaluated', proposalId);
        return {evaluation: dto(result.rows[0]!), duplicate: false};
      });
    } catch (error) {
      const failure = error as {code?: string; constraint?: string};
      if (failure.code === '23505') throw new DomainError(failure.constraint === 'quality_evaluations_tenant_id_actor_request_id_key' ? 'idempotency_conflict' : 'quality_already_evaluated');
      throw error;
    }
  }

  async report(raw: unknown, scope: AccessContext): Promise<QualityReport> {
    authorize(scope);
    const filters = qualityReportQuerySchema.parse(raw);
    if (filters.application) authorize(scope, undefined, filters.application);
    const until = filters.until ?? new Date().toISOString();
    const since = filters.since ?? new Date(Date.parse(until) - 30 * 86400000).toISOString();
    if (Date.parse(since) >= Date.parse(until) || Date.parse(until) - Date.parse(since) > 366 * 86400000)
      throw new DomainError('quality_period_invalid', 400);
    const args = [scope.tenantId, scope.applications, since, until, filters.application ?? null, filters.model ?? null];
    const result = await this.pool.query(`WITH scoped AS (
      SELECT e.*, (p.status='obsolete' OR m.status='superseded' OR p.version<>e.proposal_version OR m.source_version<>e.source_version) AS obsolete
      FROM quality_evaluations e JOIN review_proposals p ON p.id=e.proposal_id AND p.tenant_id=e.tenant_id
      JOIN missions m ON m.tenant_id=e.tenant_id AND m.id=e.mission_id
      WHERE e.tenant_id=$1 AND m.source_application=ANY($2::text[]) AND e.source_application=ANY($2::text[])
      AND e.created_at >= $3::timestamptz AND e.created_at < $4::timestamptz
      AND ($5::text IS NULL OR e.source_application=$5) AND ($6::text IS NULL OR e.model=$6)
    ) SELECT source_application AS application,workflow,provider,model,simulated,
      count(*)::int AS responses,count(DISTINCT proposal_id)::int AS proposals,
      count(*) FILTER(WHERE obsolete)::int AS obsolete_responses,
      ${qualityCriteria.map(key => `avg((evaluation->'ratings'->>'${key}')::numeric)::float8 AS ${key}`).join(',')},
      ${qualityOutcomes.map(key => `count(*) FILTER(WHERE evaluation->>'outcome'='${key}')::int AS ${key}`).join(',')},
      ${qualityIssues.map(key => `count(*) FILTER(WHERE evaluation->'issues' ? '${key}')::int AS issue_${key}`).join(',')},
      (SELECT avg(d.preparation_ms) FROM (SELECT DISTINCT ON (proposal_id) proposal_id,preparation_ms FROM scoped s
        WHERE s.source_application=e.source_application AND s.workflow=e.workflow AND s.provider=e.provider AND s.model=e.model AND s.simulated=e.simulated) d)::float8 AS duration,
      (SELECT CASE WHEN bool_or(d.estimated_cost_usd IS NULL) THEN NULL ELSE sum(d.estimated_cost_usd) END
        FROM (SELECT DISTINCT ON (proposal_id) proposal_id,estimated_cost_usd FROM scoped s
          WHERE s.source_application=e.source_application AND s.workflow=e.workflow AND s.provider=e.provider AND s.model=e.model AND s.simulated=e.simulated) d)::float8 AS cost
      FROM scoped e GROUP BY source_application,workflow,provider,model,simulated ORDER BY source_application,workflow,provider,model,simulated`, args);
    await audit(this.pool, scope, 'quality.report');
    const groups = result.rows.map(row => ({
      application: row.application, workflow: row.workflow, provider: row.provider, model: row.model, simulated: row.simulated,
      responses: row.responses, proposals: row.proposals, obsoleteResponses: row.obsolete_responses,
      averages: Object.fromEntries(qualityCriteria.map(key => [key, row[key]])) as QualityReport['groups'][number]['averages'],
      outcomes: Object.fromEntries(qualityOutcomes.map(key => [key, row[key]])) as QualityReport['groups'][number]['outcomes'],
      issues: Object.fromEntries(qualityIssues.map(key => [key, row[`issue_${key}`]])) as QualityReport['groups'][number]['issues'],
      easyUsePercent: 100 * (row.as_is + row.minor_edits) / row.responses,
      averagePreparationMs: row.duration, estimatedCostUsd: row.cost,
    }));
    return {since, until, groups, responses: groups.reduce((sum, group) => sum + group.responses, 0),
      evaluatedProposals: groups.reduce((sum, group) => sum + group.proposals, 0), costsAreEstimates: true};
  }
}
