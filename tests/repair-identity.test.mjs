import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, lstatSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { desiredSharedRealmClients, resolveRepairRunnerSubject } from '../infrastructure/identity/shared-realm.mjs';
import { prepareRepairRunnerIdentity, saveRepairRunnerSubject } from '../scripts/prepare-repair-runner-identity.mjs';

const config = { issuer: 'https://identity.example.test/realms/openg7', consoleClientId: 'preflight-console', audience: 'preflight-api', redirectUri: 'https://preflight.example.test/', tenantId: 'synthetic', applications: ['funding-platform'], fundingService: { clientId: 'funding-service', secretFile: resolve('unused-secret') } };
const runnerClientId = 'repair-runner';
const apiId = '11111111-1111-4111-8111-111111111111';
const runnerId = '22222222-2222-4222-8222-222222222222';
const subject = '33333333-3333-4333-8333-333333333333';
const roleId = '44444444-4444-4444-8444-444444444444';
const adminToken = 'synthetic-private-admin-token';

function fixture() {
  const api = { ...desiredSharedRealmClients(config)[0], id: apiId };
  const runner = { ...desiredSharedRealmClients({ ...config, fundingService: { ...config.fundingService, clientId: runnerClientId } }).at(-1), id: runnerId };
  const account = { id: subject, enabled: true, serviceAccountClientId: runnerClientId };
  const role = { id: roleId, name: 'service_integration', clientRole: true, composite: false, containerId: apiId };
  const routes = new Map([
    ['', { realm: 'openg7', enabled: true }],
    [`/clients/${apiId}`, api], [`/clients/${runnerId}`, runner],
    [`/clients/${runnerId}/default-client-scopes`, []], [`/clients/${runnerId}/optional-client-scopes`, []],
    [`/clients/${runnerId}/protocol-mappers/models`, runner.protocolMappers],
    [`/clients/${runnerId}/service-account-user`, account],
    [`/clients/${runnerId}/scope-mappings/clients/${apiId}/composite`, [structuredClone(role)]],
    [`/users/${subject}/role-mappings/clients/${apiId}/composite`, [structuredClone(role)]]
  ]);
  const calls = [];
  const fetcher = async (raw, options) => {
    const url = new URL(raw); assert.equal(url.origin, 'https://identity.example.test');
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    assert.equal(options.headers.authorization, `Bearer ${adminToken}`);
    assert.equal(options.body, undefined);
    const route = url.pathname.slice('/admin/realms/openg7'.length); calls.push(route);
    const data = route === '/clients' ? [...routes.values()].filter(value => value?.clientId === url.searchParams.get('clientId')) : routes.get(route);
    assert.notEqual(data, undefined, route);
    return new Response(JSON.stringify(data), { status: 200 });
  };
  return { api, runner, account, routes, calls, options: { runnerClientId, adminToken, fetcher } };
}
function directory(t) {
  const root = mkdtempSync(join(tmpdir(), 'preflight-repair-identity-'));
  t.after(() => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith('preflight-repair-identity-'));
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

test('runner subject is obtained through GET only, persisted without credentials or activation and remains idempotent', async t => {
  const state = fixture(), root = directory(t), output = join(root, '.env.repair-runner.local');
  await prepareRepairRunnerIdentity(config, { ...state.options, root, check: true });
  assert.equal(existsSync(output), false);
  const identity = await prepareRepairRunnerIdentity(config, { ...state.options, root });
  assert.equal(identity.subject, subject);
  const content = readFileSync(output, 'utf8');
  assert.match(content, new RegExp(`PREFLIGHT_REPAIR_RUNNER_SUBJECT=${subject}\\n$`));
  assert.ok(!content.includes(adminToken)); assert.ok(!content.includes('PREFLIGHT_REPAIR_ENABLED'));
  if (process.platform !== 'win32') assert.equal(lstatSync(output).mode & 0o077, 0);
  await prepareRepairRunnerIdentity(config, { ...state.options, root });
  assert.equal(readFileSync(output, 'utf8'), content);
  assert.ok(state.calls.every(route => !route.includes('client-secret')));
});

test('source, API and console clients cannot be selected as runner and invalid scope fails before any network request', async () => {
  const state = fixture();
  for (const client of ['funding-service', 'preflight-api', 'preflight-console', '', 123])
    await assert.rejects(resolveRepairRunnerSubject(config, { ...state.options, runnerClientId: client }), /identity_runner_client_must_be_distinct/);
  await assert.rejects(resolveRepairRunnerSubject({ ...config, applications: ['other'] }, state.options), /application_forbidden/);
  const { fundingService, ...withoutSource } = config;
  await assert.rejects(resolveRepairRunnerSubject(withoutSource, state.options), /funding_client_required/);
  await assert.rejects(resolveRepairRunnerSubject({ ...config, issuer: 'http://localhost/realms/openg7' }, state.options), /identity_url_invalid/);
  assert.equal(state.calls.length, 0);
});

test('disabled accounts, changed tenant or claims, inherited human roles and excess scopes never generate configuration', async t => {
  const root = directory(t);
  const mutations = [
    s => { s.routes.get('').enabled = false; },
    s => { s.account.enabled = false; },
    s => { s.account.serviceAccountClientId = 'funding-service'; },
    s => { s.runner.attributes['openg7.preflight.tenant-id'] = 'foreign'; },
    s => { s.runner.attributes['openg7.preflight.applications'] = '["other"]'; },
    s => { s.runner.fullScopeAllowed = true; },
    s => { s.runner.protocolMappers.push({ name: 'unexpected' }); },
    s => { s.runner.protocolMappers.find(item => item.name === 'preflight-subject').protocolMapper = 'oidc-pairwise-sub-mapper'; },
    s => { s.routes.get(`/clients/${runnerId}/default-client-scopes`).push({ name: 'roles' }); },
    s => { s.routes.get(`/clients/${runnerId}/scope-mappings/clients/${apiId}/composite`).push({ name: 'administrator' }); },
    s => { s.routes.get(`/users/${subject}/role-mappings/clients/${apiId}/composite`).push({ name: 'administrator' }); },
    s => { s.routes.get(`/users/${subject}/role-mappings/clients/${apiId}/composite`)[0].composite = true; },
    s => { s.routes.delete(`/clients/${runnerId}`); }
  ];
  for (const mutate of mutations) {
    const state = fixture(); mutate(state);
    await assert.rejects(prepareRepairRunnerIdentity(config, { ...state.options, root }));
    assert.equal(existsSync(join(root, '.env.repair-runner.local')), false);
  }
});

test('manual output and an identity change require review; a failed remote lookup preserves previous configuration', async t => {
  const root = directory(t), output = join(root, '.env.repair-runner.local');
  saveRepairRunnerSubject(root, subject);
  const previous = readFileSync(output, 'utf8');
  assert.throws(() => saveRepairRunnerSubject(root, '55555555-5555-4555-8555-555555555555'), /subject_changed_requires_review/);
  assert.throws(() => saveRepairRunnerSubject(root, '55555555-5555-4555-8555-555555555555', { check: true }), /subject_changed_requires_review/);
  await assert.rejects(prepareRepairRunnerIdentity(config, { ...fixture().options, root, fetcher: async () => { throw new Error(adminToken); } }), /read_unavailable/);
  assert.equal(readFileSync(output, 'utf8'), previous);
  writeFileSync(output, 'PREFLIGHT_REPAIR_ENABLED=true\n');
  assert.throws(() => saveRepairRunnerSubject(root, subject), /manual_configuration_preserved/);
  assert.equal(readFileSync(output, 'utf8'), 'PREFLIGHT_REPAIR_ENABLED=true\n');
});

test('CLI help is offline and errors never print configuration contents or token paths', t => {
  const root = directory(t), configFile = join(root, 'private.json');
  writeFileSync(configFile, 'synthetic-private-invalid-content', { mode: 0o600 });
  const command = resolve('scripts/prepare-repair-runner-identity.mjs');
  const help = spawnSync(process.execPath, [command, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0); assert.match(help.stdout, /Reads Keycloak only/);
  const result = spawnSync(process.execPath, [command, '--config', configFile, '--admin-token-file', join(root, 'missing-secret'), '--runner-client-id', runnerClientId], { encoding: 'utf8' });
  assert.equal(result.status, 1); assert.match(result.stderr, /identity_runner_preparation_failed/);
  assert.ok(!result.stderr.includes(root)); assert.ok(!result.stderr.includes('synthetic-private-invalid-content'));
});
