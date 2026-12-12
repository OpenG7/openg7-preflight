import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error; });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const source = { application: 'funding-platform', subjectType: 'demonstration', subjectId: 'synthetic-subject', version: 1 };
    const proposals = [1, 2].map(n => ({ id: `proposal-${n}`, missionId: `mission-${n}`, source, status: 'prepared', risk: 'exception', anomalies: ['Information synthétique manquante'], checks: [{kind:'completeness',passed:true,resultId:'check-1'}], provenance:{provider:'mock',simulated:true} }));
    let body: unknown = {};
    if(path.endsWith('/auth/config')) body = {enabled:false};
    else if(path.endsWith('/session')) body = {subject:'synthetic-reviewer',tenantId:'synthetic-test',applications:['funding-platform'],roles:['administrator'],authMode:'development'};
    else if(path.endsWith('/briefing')) body = {counts:{total:2,proposalsReady:2},proposals};
    else if(path.endsWith('/proposals')) body = {items:proposals,total:2,page:1,pageSize:20};
    else if(path.endsWith('/missions')) body = {items:[1,2].map(n => ({id:`mission-${n}`,source,status:n === 1 ? 'review_ready' : 'running',workflow:{type:'sponsorship-preparation-v1',version:'1.0'},updatedAt:'2026-12-12T16:39:00Z',input:{title:`Mission synthétique ${n}`}})),total:2,page:1,pageSize:15};
    else if(path.includes('/missions/')) body = {mission:{id:path.split('/').pop(),source,status:'review_ready',workflow:{type:'sponsorship-preparation-v1',version:'1.0'},input:{title:'Dossier synthétique'}},tasks:[],results:[],proposals:proposals.filter(p => path.endsWith(p.missionId)),history:[]};
    else if(path.endsWith('/review-batches')) body = {items:[]};
    await route.fulfill({json:body});
  });
});

test('consultation preserves queue and distinguishes evidence, exceptions and batch selection', async ({page}, info) => {
  await page.goto('/');
  await expect(page.locator('.dossier-row')).toHaveCount(2);
  await page.locator('.dossier-row').first().click();
  await expect(page.locator('.dossier-title')).toHaveText('Dossier synthétique');
  await expect(page.locator('.preparation-cycle [data-state=unknown]')).toHaveCount(2);
  await expect(page.getByRole('heading',{name:'Attention humaine requise'})).toBeVisible();
  await page.screenshot({path:info.outputPath('radiant-briefing.png'),fullPage:true});
  await expect(page.locator('.technical-trace')).not.toHaveAttribute('open','');
  await page.getByRole('button',{name:'Propositions & lots',exact:true}).click();
  await page.locator('.dossier-row').first().click();
  await expect(page.getByRole('checkbox').first()).not.toBeChecked();
  await page.getByRole('checkbox').first().check();
  await page.locator('.dossier-row').last().click();
  await expect(page.getByRole('checkbox').first()).toBeChecked();
  await expect(page.locator('.batch-action-bar')).toContainText('1');
});

test('missions show source metadata, evidence and persistent scenery preference', async ({page}, info) => {
  await page.setViewportSize({width:1600,height:1100});
  await page.goto('/');
  await page.getByRole('button',{name:'Missions',exact:true}).click();
  await expect(page.locator('.mission-row')).toHaveCount(2);
  await page.getByRole('button',{name:/Mission synthétique 1/}).click();
  await expect(page.locator('.dossier-title')).toHaveText('Dossier synthétique');
  await expect(page.locator('.dossier-versions')).toContainText('Version source 1');
  await page.screenshot({path:info.outputPath('radiant-missions.png'),fullPage:true});
  await page.getByRole('button',{name:'Décor illustré'}).click();
  await expect(page.locator('.horizon-art')).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button',{name:'Décor illustré'})).toHaveAttribute('aria-pressed','false');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.getByRole('button',{name:'Décor illustré'}).click();
  await expect(page.locator('.horizon-art')).toBeHidden();
});

test('mobile return preserves search and prevents page overflow', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.getByLabel('Rechercher un dossier').fill('funding');
  await page.locator('.dossier-row').first().click();
  await page.getByRole('button',{name:'← Retour à la file'}).click();
  await expect(page.getByLabel('Rechercher un dossier')).toHaveValue('funding');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('missions keep mobile context and send the exact quick filter to the existing API', async ({page}, info) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.getByRole('button',{name:'Missions',exact:true}).click();
  const request = page.waitForRequest(r => new URL(r.url()).pathname === '/api/missions' && new URL(r.url()).searchParams.get('status') === 'running');
  await page.getByRole('button',{name:'En cours',exact:true}).click();
  await request;
  await page.getByLabel('Recherche',{exact:true}).fill('synthetic');
  await page.locator('.mission-row').first().click();
  await expect(page.locator('.queue-panel')).toBeHidden();
  await expect(page.locator('.dossier-title')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('radiant-missions-mobile.png'),fullPage:true});
  await page.getByRole('button',{name:'← Retour à la file'}).click();
  await expect(page.getByLabel('Recherche',{exact:true})).toHaveValue('synthetic');
  await expect(page.getByRole('button',{name:'En cours',exact:true})).toHaveAttribute('aria-pressed','true');
});
