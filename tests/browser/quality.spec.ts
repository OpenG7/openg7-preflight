import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('human can read, evaluate, reload saved feedback and inspect the quality report', async ({page, request}, info) => {
  const session = await (await request.get('/api/session')).json();
  expect(session.authMode).toBe('development');
  const subject = `synthetic-quality-${randomUUID()}`;
  const response = await request.post('/api/missions', {data: {
    schemaVersion:'1.0',eventId:subject,tenantId:session.tenantId,
    source:{application:'openg7-social',subjectType:'demonstration',subjectId:subject,version:1},
    workflow:{type:'editorial-brief-preparation-v1',version:'1.0'},
    constraints:{humanApprovalRequired:true,maxCostUsd:0.5},input:{topic:'Synthetic quality review'},
  }});
  expect(response.status()).toBe(202);
  const mission = (await response.json()).mission;
  await expect.poll(async () => (await (await request.get(`/api/missions/${mission.id}`)).json()).mission.status,{timeout:25000}).toBe('review_ready');
  const detail = await (await request.get(`/api/missions/${mission.id}`)).json();
  expect(detail.results.find((r:{kind:string})=>r.kind==='draft').provenance.simulated).toBe(true);
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button',{name:'Propositions & lots',exact:true}).click();
  await page.getByLabel('Rechercher dans cette page').fill(subject);
  await page.locator('.dossier-row').first().click();
  const card = page.locator('.dossier-panel');
  await card.getByRole('button',{name:'Lire et évaluer le contenu'}).click();
  await expect(card.getByRole('region',{name:'Contenu à évaluer'})).toContainText('Synthetic quality review');
  await card.getByLabel('Exactitude des faits').selectOption({label:'4 / 5'});
  await card.getByLabel('Pertinence',{exact:true}).selectOption({label:'5 / 5'});
  await card.getByLabel('Qualité rédactionnelle').selectOption({label:'4 / 5'});
  await card.getByLabel('Utilité',{exact:true}).selectOption({label:'5 / 5'});
  await card.getByLabel('Satisfaction globale').selectOption({label:'4 / 5'});
  await card.getByLabel('Retouches nécessaires').selectOption('minor_edits');
  await card.getByLabel('Ton inadapté').check();
  await card.getByLabel('Commentaire',{exact:false}).fill('Synthetic feedback: useful draft with minor tone edits.');
  const savedResponse=page.waitForResponse(response=>response.url().endsWith('/quality')&&response.request().method()==='POST');
  await card.getByRole('button',{name:'Enregistrer mon évaluation définitive'}).click();
  expect((await savedResponse).status()).toBe(201);
  await expect(card.getByText('Votre évaluation est enregistrée',{exact:false})).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:'Propositions & lots',exact:true}).click();
  await page.getByLabel('Rechercher dans cette page').fill(subject);
  await page.locator('.dossier-row').first().click();
  await card.getByRole('button',{name:'Lire et évaluer le contenu'}).click();
  await expect(card.getByText('Synthetic feedback: useful draft with minor tone edits.',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Qualité & satisfaction',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Qualité & satisfaction.'})).toBeVisible();
  await page.getByLabel('Application',{exact:true}).selectOption('openg7-social');
  await page.getByLabel('Modèle exact').fill('deterministic-v1');
  await page.getByRole('button',{name:'Actualiser le rapport'}).click();
  await expect(page.getByText('Simulation',{exact:true})).toBeVisible();
  await expect(page.getByText(/100.*%.*utilisables tels quels/)).toBeVisible();
  await page.screenshot({path:info.outputPath('quality-report.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('quality-report-mobile.png'),fullPage:true});
  expect(errors).toEqual([]);
});
