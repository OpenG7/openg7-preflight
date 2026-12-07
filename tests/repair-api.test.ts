import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { generateKeyPair, SignJWT } from 'jose';
import { createApp } from '../apps/api/src/app.js';
import { loadApiConfig } from '../apps/api/src/auth.js';
import type { PreflightService } from '../packages/engine/src/service.js';
import type { RepairService } from '../packages/engine/src/repair-service.js';

test('repair HTTP enforces human authorization and machine-only execution roles; disabled capability is explicit', async t => {
  const keys = await generateKeyPair('RS256');
  const config = loadApiConfig({ NODE_ENV: 'test', AUTH_MODE: 'jwt', HOST: '127.0.0.1', DATABASE_URL: 'postgres://synthetic:test@127.0.0.1/synthetic_test',
    OIDC_ISSUER: 'https://identity.example.test', OIDC_AUDIENCE: 'preflight-api', OIDC_JWKS_URL: 'https://identity.example.test/keys' });
  const calls: string[] = [];
  const repairs = Object.fromEntries(['list', 'read', 'observe', 'command', 'run', 'complete', 'receipt', 'observationReceipt'].map(action => [action, async () => { calls.push(action); return {}; }])) as unknown as RepairService;
  const app = await createApp({ service: {} as PreflightService, repairs, config, health: async () => undefined, jwtKey: async () => keys.publicKey });
  t.after(() => app.close());
  const token = async (role: string) => new SignJWT({ tenant_id: 'synthetic', applications: ['funding-platform'], realm_access: { roles: [role] } })
    .setProtectedHeader({ alg: 'RS256' }).setSubject(role === 'service_integration' ? 'runner' : 'human').setIssuer(config.oidcIssuer!).setAudience(config.oidcAudience!).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
  const request = async (role: string, url: string, method: 'GET' | 'POST' = 'GET') => app.inject({ method, url, headers: { authorization: `Bearer ${await token(role)}` }, ...(method === 'POST' ? { payload: {} } : {}) });
  const id = randomUUID();
  assert.equal((await app.inject('/api/repair-cases')).statusCode, 401);
  assert.equal((await request('viewer', '/api/repair-cases')).statusCode, 200);
  assert.equal((await request('viewer', '/api/repair-cases', 'POST')).statusCode, 403);
  assert.equal((await request('service_integration', `/api/repair-cases/${id}/commands`, 'POST')).statusCode, 403);
  assert.equal((await request('operator', `/api/repair-cases/${id}/commands`, 'POST')).statusCode, 403);
  assert.equal((await request('administrator', `/api/repair-cases/${id}/commands`, 'POST')).statusCode, 200);
  assert.equal((await request('administrator', `/api/repair-cases/${id}/run`, 'POST')).statusCode, 403);
  assert.equal((await request('service_integration', `/api/repair-cases/${id}/run`, 'POST')).statusCode, 200);
  assert.equal((await request('viewer', '/api/repair-cases?tenantId=other')).statusCode, 400);
  assert.deepEqual(calls, ['list', 'command', 'run']);
  const disabled = await createApp({ service: {} as PreflightService, config, health: async () => undefined, jwtKey: async () => keys.publicKey });
  t.after(() => disabled.close());
  const capability = await disabled.inject({ url: '/api/repair-cases/capability', headers: { authorization: `Bearer ${await token('viewer')}` } });
  assert.equal(capability.json().enabled, false);
});
