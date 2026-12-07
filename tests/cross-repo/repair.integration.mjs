import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateKeyPair, SignJWT } from 'jose';
import { runMigrations } from '../../dist/scripts/migrate.js';
import { RepairService } from '../../dist/packages/engine/src/repair-service.js';
import { PreflightService } from '../../dist/packages/engine/src/service.js';
import { createApp } from '../../dist/apps/api/src/app.js';
import { loadApiConfig } from '../../dist/apps/api/src/auth.js';
import { executeRepairCase } from '../../dist/packages/engine/src/repair-runner.js';

const root = resolve(process.env.OPENG7_FUNDING_ROOT ?? '../openg7-funding-platform');
const funding = file => import(pathToFileURL(resolve(root, file)).href);

test('Funding observation -> durable Preflight authorization -> simulated isolated repair -> human review, without business effects', { timeout: 120000 }, async t => {
  const { startDisposablePostgres } = await funding('tests/integration/support/disposable-postgres.mjs');
  const { PreflightClient } = await funding('dist/apps/funding-api/src/preflight/client.js');
  const { pool, stop } = await startDisposablePostgres({ migrate: false });
  t.after(stop);
  await runMigrations(pool);
  const keys = await generateKeyPair('RS256');
  const tenant = 'synthetic-repair', revision = 'a'.repeat(40);
  const config = loadApiConfig({ NODE_ENV: 'test', AUTH_MODE: 'jwt', HOST: '127.0.0.1', DATABASE_URL: 'postgres://unused/isolated_test',
    OIDC_ISSUER: 'https://synthetic-identity.example.test', OIDC_AUDIENCE: 'preflight-api', OIDC_JWKS_URL: 'https://synthetic-identity.example.test/keys' });
  const token = async (subject, roles, tenantId = tenant) => new SignJWT({ tenant_id: tenantId, applications: ['funding-platform'], realm_access: { roles } })
    .setProtectedHeader({ alg: 'RS256' }).setSubject(subject).setIssuer(config.oidcIssuer).setAudience(config.oidcAudience).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
  const repairs = new RepairService(pool, 'synthetic-runner');
  const app = await createApp({ service: new PreflightService(pool), repairs, config, health: async () => undefined, jwtKey: async () => keys.publicKey });
  await app.listen({ host: '127.0.0.1', port: 0 }); t.after(() => app.close());
  const sourceToken = await token('synthetic-funding', ['service_integration']);
  const grant = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ access_token: sourceToken, expires_in: 300, token_type: 'Bearer' })); });
  grant.listen(0, '127.0.0.1'); await once(grant, 'listening'); t.after(() => { grant.closeAllConnections(); grant.close(); });
  const client = new PreflightClient({ enabled: true, baseUrl: 'http://127.0.0.1:' + app.server.address().port, tenantId: tenant,
    tokenUrl: 'http://127.0.0.1:' + grant.address().port + '/token', clientId: 'synthetic-funding', clientSecret: 'synthetic-test-only', requestTimeoutMs: 10000, maxCostUsd: 0 });
  const observation = { schemaVersion: '1.0', requestId: randomUUID(), application: 'funding-platform', module: 'configuration', sourceRevision: revision, codes: ['not_configured'] };
  const [one, duplicate] = await Promise.all([client.observeRepair(observation), client.observeRepair(observation)]);
  assert.equal(one.id, duplicate.id);
  assert.equal((await client.observeRepair({ ...observation, requestId: randomUUID() })).id, one.id);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM repair_cases')).rows[0].n, 1);
  assert.equal((await client.repairObservationReceipt(observation.requestId)).id, one.id);
  const human = await token('synthetic-owner', ['administrator']), machine = await token('synthetic-runner', ['service_integration']);
  const call = async (path, bearer, body) => {
    const response = await app.inject({ url: '/api' + path, method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${bearer}` }, ...(body ? { payload: body } : {}) });
    if (response.statusCode !== 200) throw new Error(response.json().error);
    return response.json();
  };
  let dossier = await call('/repair-cases/' + one.id, human);
  const authorize = { requestId: randomUUID(), expectedRevision: dossier.revision, action: 'authorize', confirmation: 'AUTHORIZE_ISOLATED_REPAIR', planHash: dossier.planHash };
  await assert.rejects(call(`/repair-cases/${one.id}/commands`, sourceToken, authorize), /permission_denied/);
  await assert.rejects(call(`/repair-cases/${one.id}`, await token('other', ['administrator'], 'other-tenant')), /repair_not_found/);
  dossier = await call(`/repair-cases/${one.id}/commands`, human, authorize);
  assert.deepEqual(await call(`/repair-cases/${one.id}/commands`, human, authorize), dossier);
  let inferenceCalls = 0, closed = false, resultRequest;
  const path = dossier.plan.writableFiles[0];
  const execution = {
    provenance: { agent: 'fixture', simulated: true, testIsolation: 'fixture' },
    prepare: async () => ({ [path]: 'original' }), reservation: () => 1000,
    propose: async () => { inferenceCalls++; return { analysis: 'Synthetic diagnosis for isolated tests only.', decision: 'patch', files: [{ path, content: 'fixed' }] }; },
    apply: async () => undefined,
    test: async () => ({ tests: ['compile', 'baseline', 'generated'].map(id => ({ id, status: 'passed' })), feedback: '' }),
    artifact: async () => ({ changedFiles: [path], patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-original\n+fixed\n` }),
    close: async () => { closed = true; },
  };
  const transport = { progress: (id, body) => call(`/repair-cases/${id}/progress`, machine, body), read: id => call('/repair-cases/' + id, machine), run: (id, body) => call(`/repair-cases/${id}/run`, machine, body),
    complete: async (id, body) => { resultRequest = body; await call(`/repair-cases/${id}/result`, machine, body); throw new Error('synthetic_lost_result_response'); } };
  await assert.rejects(executeRepairCase(one.id, transport, execution), /synthetic_lost_result_response/);
  assert.equal(closed, true); assert.equal(inferenceCalls, 1);
  const receipt = await call(`/repair-cases/${one.id}/receipts/${resultRequest.requestId}`, machine);
  assert.equal(receipt.state, 'review_ready'); assert.equal(receipt.result.provenance.simulated, true);
  assert.equal(receipt.progress.length, 4);
  const accepted = await call(`/repair-cases/${one.id}/commands`, human, { requestId: randomUUID(), expectedRevision: receipt.revision, action: 'accept', confirmation: 'ACCEPT_REPAIR_REVIEW' });
  assert.equal(accepted.state, 'accepted');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM missions')).rows[0].n, 0);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM access_audit WHERE action='repair.reserve'")).rows[0].n, 1);
  // Auditing and authorization must commit together; a failed audit grants nothing.
  await pool.query(`CREATE FUNCTION synthetic_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.actor='blocked-owner' THEN RAISE EXCEPTION 'synthetic'; END IF; RETURN NEW; END $$`);
  await pool.query('CREATE TRIGGER synthetic_failure BEFORE INSERT ON access_audit FOR EACH ROW EXECUTE FUNCTION synthetic_audit_failure()');
  const second = await client.observeRepair({ ...observation, requestId: randomUUID(), sourceRevision: 'b'.repeat(40) });
  const waiting = await call('/repair-cases/' + second.id, human), refusedId = randomUUID();
  await assert.rejects(call(`/repair-cases/${second.id}/commands`, await token('blocked-owner', ['administrator']), { ...authorize, requestId: refusedId, expectedRevision: waiting.revision, planHash: waiting.planHash }));
  assert.equal((await call('/repair-cases/' + second.id, human)).state, 'awaiting_authorization');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM repair_command_receipts WHERE request_id=$1', [refusedId])).rows[0].n, 0);
});
