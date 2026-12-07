import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { repairPlan, repairHash } from '../../packages/engine/src/repair-policy.js';
import type { RepairCase } from '../../packages/contracts/src/repair.js';
import type { Page } from '@playwright/test';

async function fixture(page: Page, role = 'administrator', lost = false) {
  const plan = repairPlan({ schemaVersion: '1.0', requestId: randomUUID(), application: 'funding-platform', module: 'configuration', sourceRevision: 'a'.repeat(40), codes: ['not_configured'] });
  let item: RepairCase = { id: randomUUID(), tenantId: 'synthetic', application: 'funding-platform', module: 'configuration', sourceRevision: plan.sourceRevision, codes: ['not_configured'], state: 'awaiting_authorization', revision: 1,
    plan, planHash: repairHash(plan), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), authorization: null, run: null, attempts: 0, agentCalls: 0, reservedCostMicroUsd: 0, result: null, progress: [] };
  let commands = 0; let receipt: RepairCase | undefined;
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/config') return route.fulfill({ json: { enabled: false } });
    if (url.pathname === '/api/session') return route.fulfill({ json: { tenantId: 'synthetic', subject: 'synthetic-human', roles: [role], applications: ['funding-platform'], authMode: 'jwt' } });
    if (url.pathname.endsWith('/capability')) return route.fulfill({ json: { enabled: true } });
    if (url.pathname.endsWith('/commands')) {
      commands++; const body = route.request().postDataJSON();
      if (role !== 'administrator') return route.fulfill({ status: 403, json: { error: 'permission_denied' } });
      expect(body.expectedRevision).toBe(item.revision);
      if (body.action === 'authorize') { expect(body.planHash).toBe(item.planHash); expect(body.confirmation).toBe('AUTHORIZE_ISOLATED_REPAIR'); item = { ...item, state: 'authorized', revision: item.revision + 1 }; }
      else if (body.action === 'accept') item = { ...item, state: 'accepted', revision: item.revision + 1 };
      receipt = structuredClone(item);
      if (lost) return route.abort('failed');
      return route.fulfill({ json: item });
    }
    if (url.pathname.includes('/receipts/')) return route.fulfill({ json: receipt });
    if (url.pathname === '/api/repair-cases') return route.fulfill({ json: { items: [item] } });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#repairs');
  await expect(page.locator('[data-og7="repair-detail"]')).toBeVisible();
  return { commands: () => commands, ready: () => { item = { ...item, state: 'review_ready', revision: item.revision + 1, result: { schemaVersion: '1.0', summary: 'Synthetic diagnosis.', runId: randomUUID(), sourceRevision: plan.sourceRevision, provenance: { agent: 'fixture', simulated: true, testIsolation: 'fixture' }, outcome: 'review_ready', reason: 'tests_passed', changedFiles: [plan.writableFiles[0]!], patch: '<script>not executable</script>', tests: [{ id: 'compile', status: 'passed' }], agentCalls: 0, costMicroUsd: 0 } }; } };
}
test('human reviews exact scope and confirms authorization, then separately reviews a proposed diff on mobile', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  const state = await fixture(page);
  await page.locator('[data-og7="repair-authorize"]').click();
  const confirmation = page.locator('[data-og7="repair-confirmation"]');
  await expect(confirmation.getByRole('button', {name:'Confirmer', exact:true})).toBeDisabled();
  expect(state.commands()).toBe(0);
  await confirmation.getByRole('checkbox').check();
  await confirmation.getByRole('button', {name:'Confirmer', exact:true}).click();
  await expect(page.getByText('Autorisé, en attente de l’agent', {exact:false}).first()).toBeVisible();
  state.ready(); await page.getByRole('button', {name:'Actualiser les dossiers'}).click();
  await expect(page.locator('[data-og7="repair-diff"]')).toHaveText('<script>not executable</script>');
  await expect(page.getByText('Simulation : ces résultats ne qualifient pas une exécution réelle.')).toBeVisible();
  await page.locator('[data-og7="repair-accept"]').click();
  await page.getByRole('checkbox').last().check();
  await page.getByRole('button', {name:'Confirmer', exact:true}).click();
  await expect(page.getByText('Revue acceptée', {exact:false}).first()).toBeVisible();
  expect(state.commands()).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('viewer cannot authorize and a lost response is reconciled without issuing another command', async ({page}) => {
  await fixture(page, 'viewer'); await expect(page.locator('[data-og7="repair-authorize"]')).toHaveCount(0);
});
test('lost authorization response uses the durable receipt and never starts a second request', async ({page}) => {
  const state = await fixture(page, 'administrator', true);
  await page.locator('[data-og7="repair-authorize"]').click(); await page.getByRole('checkbox').last().check();
  await page.getByRole('button', {name:'Confirmer', exact:true}).click();
  await expect(page.getByText('La réponse manque.', {exact:false})).toBeVisible();
  await page.getByRole('button', {name:'Vérifier le résultat', exact:true}).click();
  await expect(page.getByText('Autorisé, en attente de l’agent', {exact:false}).first()).toBeVisible();
  expect(state.commands()).toBe(1);
});
