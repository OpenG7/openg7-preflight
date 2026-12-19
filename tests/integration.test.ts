import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { PgBoss } from 'pg-boss';
import { runMigrations } from '../scripts/migrate.js';
import { editorialPreparationSchema, missionInputSchema, type AccessContext, type MissionInput } from '../packages/contracts/src/index.js';
import { AiProviderError, MockAiProvider, type AiProvider } from '../packages/ai/src/index.js';
import { PreflightService, QualityService, startWorker, processTask, DomainError } from '../packages/engine/src/index.js';
import { editorialProviderData } from '../packages/engine/src/editorial.js';

const url=process.env['TEST_DATABASE_URL'];
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
async function until<T>(read:()=>Promise<T>,accept:(value:T)=>boolean,timeout=20000):Promise<T>{
  const end=Date.now()+timeout;
  while(Date.now()<end){const value=await read();if(accept(value))return value;await pause(100);}
  throw new Error('condition_timeout');
}
const scope:AccessContext={tenantId:'integration',subject:'tester',roles:['administrator','service_integration'],applications:['funding-platform','openg7-social'],correlationId:randomUUID()};
function input(kind:'funding'|'social'='funding',overrides:Partial<MissionInput>={}):MissionInput{
  return missionInputSchema.parse({schemaVersion:'1.0',eventId:randomUUID(),tenantId:scope.tenantId,
    source:{application:kind==='funding'?'funding-platform':'openg7-social',subjectType:kind==='funding'?'sponsorship':'editorial-topic',subjectId:randomUUID(),version:1},
    workflow:{type:kind==='funding'?'sponsorship-preparation-v1':'editorial-brief-preparation-v1',version:'1.0'},constraints:{timeoutMs:2000,maxAttempts:3},
    input:kind==='funding'?{title:'Synthetic local agreement',description:'Community energy project',benefits:['Draft Web presentation only']}:{topic:'Community energy',audience:'Local community'},...overrides});
}

test('PostgreSQL durable engine: complete workflows, tenants, versions, batching, retries and recovery',{skip:!url,timeout:120000},async t=>{
  const schema=`engine_test_${randomUUID().replaceAll('-','')}`;
  const bossSchema=`boss_${schema}`;
  const bootstrap=new pg.Pool({connectionString:url});
  await bootstrap.query(`CREATE SCHEMA ${schema}`);
  const pool=new pg.Pool({connectionString:url,options:`-c search_path=${schema}`,max:15});
  let worker:Awaited<ReturnType<typeof startWorker>>|undefined;
  const service=new PreflightService(pool);
  const boss=new PgBoss({connectionString:url,schema:bossSchema,monitorIntervalSeconds:1});
  try{
    assert.deepEqual(await runMigrations(pool),['001_preflight.sql','002_batch_selection_history.sql','003_repair_cases.sql','004_quality_evaluations.sql','005_allow_unknown_quality_cost.sql']);assert.deepEqual(await runMigrations(pool),[]);
    await t.test('submission is persistent, transactional and idempotent even under concurrent reception',async()=>{
      const mission=input();const [a,b]=await Promise.all([service.submit(mission,scope),service.submit(mission,scope)]);
      assert.equal(a.mission.id,b.mission.id);assert.equal(Number(a.duplicate)+Number(b.duplicate),1);
      const detail=await service.detail(a.mission.id,scope);assert.equal(detail?.tasks.length,5);assert.equal(detail?.mission.status,'ready');
      await assert.rejects(()=>service.submit({...mission,input:{...mission.input,title:'Changed'}},scope),/idempotency_conflict/);
      await assert.rejects(()=>service.submit({...mission,tenantId:'another'},scope),/tenant_forbidden/);
      assert.equal(await service.detail(a.mission.id,{...scope,tenantId:'another'}),null);
      assert.equal(await service.detail(a.mission.id,{...scope,applications:['openg7-social']}),null);
      await assert.rejects(()=>service.cancel(a.mission.id,{...scope,roles:['viewer']}),/forbidden/);
      await assert.rejects(()=>service.submit(input('social',{input:{topic:123}}),scope),/workflow_input_invalid/);
      const eventId=randomUUID();const one=input('social',{eventId});const two=input('social',{eventId});
      const concurrent=await Promise.allSettled([service.submit(one,scope),service.submit(two,scope)]);
      assert.equal(concurrent.filter(result=>result.status==='fulfilled').length,1);
      assert.match(String((concurrent.find(result=>result.status==='rejected') as PromiseRejectedResult).reason),/idempotency_conflict/);
    });
    await t.test('source service cancellation is versioned, scoped and idempotent',async()=>{
      const mission=await service.submit(input(),scope);
      const sourceScope:AccessContext={...scope,roles:['service_integration']};
      await assert.rejects(()=>service.cancel(mission.mission.id,sourceScope),/source_version_required/);
      await assert.rejects(()=>service.cancel(mission.mission.id,sourceScope,{sourceVersion:2,eventId:randomUUID()}),/stale_source_version/);
      await assert.rejects(()=>service.cancel(mission.mission.id,{...sourceScope,tenantId:'other'},{sourceVersion:1,eventId:randomUUID()}),/mission_not_found/);
      const eventId=randomUUID();
      assert.equal((await service.cancel(mission.mission.id,sourceScope,{sourceVersion:1,eventId}))?.mission.status,'cancelled');
      assert.equal((await service.cancel(mission.mission.id,sourceScope,{sourceVersion:1,eventId}))?.mission.status,'cancelled');
      const second=await service.submit(input(),scope);
      await assert.rejects(()=>service.cancel(second.mission.id,sourceScope,{sourceVersion:1,eventId}),/idempotency_conflict/);
      assert.equal((await service.detail(second.mission.id,scope))?.mission.status,'ready');
    });
    worker=await startWorker({pool,boss,provider:new MockAiProvider(),concurrency:4,pollIntervalSeconds:0.5,dispatchIntervalMs:50});
    let firstProposalId='',secondProposalId='',socialProposalId='',firstMissionId='';
    await t.test('two unrelated workflows use real PostgreSQL and the same worker, results and briefing',async()=>{
      const funding=await service.submit(input(),scope);firstMissionId=funding.mission.id;
      const funding2=await service.submit(input(),scope);
      const social=await service.submit(input('social'),scope);
      for(const mission of [funding,funding2,social]){
        const detail=await until(()=>service.detail(mission.mission.id,scope),d=>d?.mission.status==='review_ready');
        assert.equal(detail?.results.length,5);assert.equal(detail?.tasks.filter(task=>task.status==='completed').length,5);
        assert.equal(detail?.proposals.length,1);assert.equal(detail?.proposals[0]?.status,'prepared');
        const draft=detail?.results.find(result=>result.kind==='draft');assert.equal(draft?.provenance['simulated'],true);assert.equal(draft?.provenance['provider'],'mock');
        assert.equal((detail?.proposals[0] as Record<string,unknown>)?.['businessDecisionExecuted'],false);
        if(mission===funding)firstProposalId=detail!.proposals[0]!.id;
        if(mission===funding2)secondProposalId=detail!.proposals[0]!.id;
        if(mission===social)socialProposalId=detail!.proposals[0]!.id;
      }
      const briefing=await service.briefing(scope);assert.ok(briefing.counts['review_ready']!>=3);assert.ok(briefing.recentActivity.length>0);
      await service.checkpoint(scope);const next=await service.briefing(scope);assert.equal(next.recentActivity.length,0);
      assert.equal(next.counts['review_ready'],briefing.counts['review_ready']);
      assert.equal(next.countsSince.prepared,0);assert.equal(next.metrics.costsAreEstimates,true);
    });
    await t.test('editorial partial proposals persist without consent, then become obsolete when source facts change',async()=>{
      const commitmentId=randomUUID();
      const context={schemaVersion:'1.0',sourceCommitmentId:commitmentId,sourceSnapshotDigest:'a'.repeat(64),commitmentVersion:1,
        publicIdentity:{consent:false},sourceFacts:[],missingInformation:['organization_name','contact_email'],mediaReferences:[],
        destinations:[{destination:'website',obligationId:randomUUID(),obligationVersion:2,format:'individual'},{destination:'facebook',obligationId:randomUUID(),obligationVersion:3,format:'collective'}]};
      const submitted=input('funding',{source:{application:'funding-platform',subjectType:'sponsorship-commitment',subjectId:commitmentId,version:1},
        input:{editorialContext:context}});
      const mission=await service.submit(submitted,scope);
      const detail=await until(()=>service.detail(mission.mission.id,scope),value=>value?.mission.status==='review_ready');
      const proposal=editorialPreparationSchema.parse((detail!.proposals[0] as Record<string,unknown>)['editorialPreparation']);
      assert.equal(proposal.state,'partial');assert.equal(proposal.publicationAuthorized,false);
      assert.ok(proposal.common.missingInformation.includes('public_name_consent'));
      assert.ok(proposal.variants.every(variant=>variant.body===''&&!variant.publicationAuthorized));
      assert.deepEqual(proposal.variants.map(variant=>variant.obligationVersion),[2,3]);
      const provenance=(detail!.proposals[0] as Record<string,unknown>)['provenance'] as Record<string,unknown>;
      assert.equal(provenance['simulated'],true);
      const draft=detail!.results.find(result=>result.kind==='draft')!;
      const expectedHash=createHash('sha256').update(JSON.stringify(detail!.mission.input)).digest('hex');
      assert.equal(draft.provenance['inputHash'],expectedHash);
      assert.equal(provenance['inputHash'],expectedHash);
      const providerResult=await new MockAiProvider().generate({kind:'web-presentation',data:editorialProviderData(detail!.mission.input),maxCostUsd:0});
      assert.notEqual(providerResult.provenance.inputHash,expectedHash);
      const source={...submitted.source,version:2};
      await service.sourceUpdate({eventId:randomUUID(),tenantId:scope.tenantId,source},scope);
      const obsolete=await service.detail(mission.mission.id,scope);
      assert.equal(obsolete!.proposals[0]!.status,'obsolete');assert.ok(obsolete!.results.every(result=>result.obsolete));
      const revised=await service.submit({...submitted,eventId:randomUUID(),source,input:{...submitted.input,
        editorialContext:{...context,sourceSnapshotDigest:'b'.repeat(64),publicIdentity:{consent:true,displayName:'Organisation synthétique'},missingInformation:[],sourceFacts:[{key:'public_name',value:'Organisation synthétique'}]}}},scope);
      const updated=await until(()=>service.detail(revised.mission.id,scope),value=>value?.mission.status==='review_ready');
      const preparation=editorialPreparationSchema.parse((updated!.proposals[0] as Record<string,unknown>)['editorialPreparation']);
      assert.equal(preparation.state,'ready_for_review');assert.equal(preparation.sourceVersion,2);
      assert.equal(preparation.commitmentVersion,1);assert.equal(preparation.common.version,1);
      assert.equal(preparation.publicationAuthorized,false);assert.equal(preparation.variants.length,2);
    });
    await t.test('versioned homogeneous proposal batches allow exclusion and prevent direct business approval',async()=>{
      const batch=await service.buildBatch({proposalIds:[firstProposalId,secondProposalId]},scope);assert.equal(batch.items.length,2);
      const excluded=await service.excludeBatch(batch.id,secondProposalId,batch.version,scope);assert.equal(excluded.version,batch.version+1);
      assert.equal(excluded.selectionHistory.length,2);assert.equal(batch.selectionHistory.length,1);
      await assert.rejects(()=>service.exportBatch(batch.id,batch.version,scope),/version_conflict/);
      const exported=await service.exportBatch(batch.id,excluded.version,scope);assert.equal(exported.proposals.length,1);assert.equal(exported.businessDecisionExecuted,false);
      await assert.rejects(()=>service.recordDecision(firstMissionId,{sourceVersion:1,eventId:randomUUID(),decision:'approved'},{...scope,roles:['administrator']}),/forbidden/);
      await assert.rejects(()=>service.buildBatch({proposalIds:[firstProposalId,socialProposalId]},scope),/heterogeneous_batch/);
    });
    await t.test('calendar workflow completes with a simulated structured proposal and no business decision',async()=>{
      const itemId=randomUUID();
      const context={items:[{id:itemId,options:[{id:'fixed-calendar-slot',startsAt:'2030-03-10T22:00:00Z',feedId:'openg7:facebook',timezone:'America/Toronto'}]}]};
      const request=input('funding',{source:{application:'funding-platform',subjectType:'publication-calendar',subjectId:randomUUID(),version:1},workflow:{type:'publication-calendar-preparation-v1',version:'1.0'},input:{calendarContext:context}});
      const mission=await service.submit(request,scope);
      const detail=await until(()=>service.detail(mission.mission.id,scope),d=>d?.mission.status==='review_ready');
      const draft=detail!.results.find(r=>r.kind==='draft')!;
      assert.equal(draft.provenance.simulated,true);
      assert.equal(JSON.parse(String(draft.output['body'])).selections[0].optionId,'fixed-calendar-slot');
      assert.equal(detail!.proposals[0]!.businessDecisionExecuted,false);
      assert.equal((await service.submit(request,scope)).duplicate,true);
    });
    await t.test('new source versions invalidate proposals, results and previously prepared batches',async()=>{
      const batch=await service.buildBatch({proposalIds:[firstProposalId]},scope);
      const detail=await service.detail(firstMissionId,scope);assert.ok(detail);
      const update={eventId:randomUUID(),tenantId:scope.tenantId,source:{...detail.mission.source,version:2}};
      assert.equal((await service.sourceUpdate(update,scope)).invalidated,1);assert.equal((await service.sourceUpdate(update,scope)).duplicate,true);
      const obsolete=await service.detail(firstMissionId,scope);assert.equal(obsolete?.mission.status,'superseded');assert.ok(obsolete?.results.every(result=>result.obsolete));
      await assert.rejects(()=>service.exportBatch(batch.id,batch.version,scope),/obsolete_proposal/);
      const late=await service.submit(input('funding',{source:{...detail.mission.source,version:1},workflow:{...detail.mission.workflow,version:'1.0'},eventId:randomUUID(),missionId:randomUUID(),input:detail.mission.input,constraints:detail.mission.constraints,priority:detail.mission.priority as MissionInput['priority']}),scope);
      assert.equal(late.mission.status,'superseded');
      const unknownSource={application:'openg7-social',subjectType:'topic',subjectId:randomUUID(),version:5};
      await service.sourceUpdate({tenantId:scope.tenantId,eventId:randomUUID(),source:unknownSource},scope);
      const outOfOrder=await service.submit(input('social',{source:{...unknownSource,version:4}}),scope);
      assert.equal(outOfOrder.mission.status,'superseded');assert.equal((await service.detail(outOfOrder.mission.id,scope))?.tasks.length,0);
    });
    await t.test('missing inputs wait durably and resume without a second mission',async()=>{
      const mission=await service.submit(input('social',{input:{}}),scope);
      await until(()=>service.detail(mission.mission.id,scope),d=>d?.mission.status==='waiting_input');
      await service.provideInput(mission.mission.id,{topic:'A supplied topic'},scope);
      const ready=await until(()=>service.detail(mission.mission.id,scope),d=>d?.mission.status==='review_ready');assert.equal(ready?.proposals.length,1);
    });
    await t.test('cancellation prevents queued work and a restart resumes persisted submissions',async()=>{
      await worker!.stop();worker=undefined;
      const cancelled=await service.submit(input('social'),scope);await service.cancel(cancelled.mission.id,scope);
      const pending=await service.submit(input('social'),scope);
      worker=await startWorker({pool,boss,provider:new MockAiProvider(),pollIntervalSeconds:0.5,dispatchIntervalMs:50});
      await until(()=>service.detail(pending.mission.id,scope),d=>d?.mission.status==='review_ready');
      const detail=await service.detail(cancelled.mission.id,scope);assert.equal(detail?.mission.status,'cancelled');assert.equal(detail?.results.length,0);
    });
    await worker.stop();worker=undefined;
    await t.test('retry attempts preserve errors; invalid provider output is never persisted',async()=>{
      let calls=0;
      const provider:AiProvider={id:'mock',simulated:true,generate:async(i,o)=>{calls++;if(calls===1)throw new AiProviderError('temporary_failure',true);return new MockAiProvider().generate(i,o);}};
      const mission=await service.submit(input('social'),scope);
      worker=await startWorker({pool,boss,provider,pollIntervalSeconds:0.5,dispatchIntervalMs:50});
      const ready=await until(()=>service.detail(mission.mission.id,scope),d=>d?.mission.status==='review_ready');
      assert.equal(ready?.tasks.find(task=>task.kind==='draft')?.attempts,2);assert.ok(ready?.history.some(event=>event.action==='task.retry_scheduled'));
      await worker.stop();worker=undefined;
      const invalid:AiProvider={id:'mock',simulated:true,generate:async()=>({output:{title:''},provenance:{}} as never)};
      const bad=await service.submit(input('social'),scope);worker=await startWorker({pool,boss,provider:invalid,pollIntervalSeconds:0.5,dispatchIntervalMs:50});
      const failed=await until(()=>service.detail(bad.mission.id,scope),d=>d?.mission.status==='failed');
      assert.equal(failed?.mission.errorCode,'provider_output_invalid');assert.equal(failed?.results.filter(result=>result.kind==='draft').length,0);
    });
    await worker!.stop();worker=undefined;
    await t.test('timeouts are bounded, stale attempts are fenced, and conservative cost survives retries',async()=>{
      const timed=await service.submit(input('social',{constraints:{humanApprovalRequired:true,maxCostUsd:0.3,maxAttempts:1,timeoutMs:100}}),scope);
      const hanging:AiProvider={id:'mock',simulated:true,generate:()=>new Promise(()=>{})};
      worker=await startWorker({pool,boss,provider:hanging,pollIntervalSeconds:0.5,dispatchIntervalMs:50});
      const failed=await until(()=>service.detail(timed.mission.id,scope),d=>d?.mission.status==='failed');assert.equal(failed?.mission.errorCode,'task_timeout');
      await worker.stop();worker=undefined;
      const charged=await service.submit(input('social',{constraints:{humanApprovalRequired:true,maxCostUsd:0.3,maxAttempts:2,timeoutMs:1000}}),scope);
      const unavailable:AiProvider={id:'real-test',simulated:false,generate:async()=>{throw new AiProviderError('provider_unavailable',true);}};
      worker=await startWorker({pool,boss,provider:unavailable,pollIntervalSeconds:0.5,dispatchIntervalMs:50});
      const exhausted=await until(()=>service.detail(charged.mission.id,scope),d=>d?.mission.status==='failed');
      assert.ok(Math.abs(exhausted!.mission.reservedCostUsd-0.3)<1e-9);assert.equal(exhausted?.tasks.find(task=>task.kind==='draft')?.attempts,2);
    });
    await worker!.stop();worker=undefined;
    await t.test('an abandoned running lease can be reclaimed and original attempt cannot overwrite newer result',async()=>{
      const submitted=await service.submit(input('social'),scope);
      const task=(await pool.query('SELECT * FROM tasks WHERE tenant_id=$1 AND mission_id=$2 AND key=$3',[scope.tenantId,submitted.mission.id,'inspect'])).rows[0];
      await pool.query("UPDATE tasks SET status='running',attempts=1,attempt_token=$2,lease_until=now()-interval '1 second' WHERE id=$1",[task.id,randomUUID()]);
      await processTask(pool,{taskId:task.id,tenantId:scope.tenantId,missionId:submitted.mission.id,runRevision:1},new MockAiProvider());
      const detail=await service.detail(submitted.mission.id,scope);assert.equal(detail?.tasks.find(t=>t.key==='inspect')?.status,'completed');assert.equal(detail?.tasks.find(t=>t.key==='inspect')?.attempts,2);
      const policy=detail!.tasks.find(task=>task.key==='policy')!;
      await processTask(pool,{taskId:policy.id,tenantId:scope.tenantId,missionId:submitted.mission.id,runRevision:1},new MockAiProvider());
      const draft=(await service.detail(submitted.mission.id,scope))!.tasks.find(task=>task.key==='draft')!;
      const job={taskId:draft.id,tenantId:scope.tenantId,missionId:submitted.mission.id,runRevision:1};
      let release:(value:Awaited<ReturnType<AiProvider['generate']>>)=>void=()=>{};
      const delayed:AiProvider={id:'mock',simulated:true,generate:()=>new Promise(resolve=>{release=resolve;})};
      const oldAttempt=processTask(pool,job,delayed);
      await until(()=>service.detail(submitted.mission.id,scope),d=>d?.tasks.find(task=>task.id===draft.id)?.status==='running');
      await pool.query("UPDATE tasks SET lease_until=now()-interval '1 second' WHERE id=$1",[draft.id]);
      await processTask(pool,job,new MockAiProvider());
      release(await new MockAiProvider().generate({kind:'editorial-brief',data:{topic:'Stale draft'},maxCostUsd:0}));await oldAttempt;
      const fenced=await service.detail(submitted.mission.id,scope);assert.equal(fenced?.results.filter(result=>result.kind==='draft').length,1);
      assert.notEqual(fenced?.results.find(result=>result.kind==='draft')?.output['title'],'[Démonstration] Stale draft');
    });
    await t.test('quality feedback is durable, versioned, idempotent, isolated and correctly aggregated',async()=>{
      const quality=new QualityService(pool);
      const submitted=await service.submit(input('social'),scope);
      for(const key of ['inspect','policy','draft','verify','proposal']) {
        const current=await service.detail(submitted.mission.id,scope);
        const task=current!.tasks.find(task=>task.key===key)!;
        await processTask(pool,{taskId:task.id,tenantId:scope.tenantId,missionId:submitted.mission.id,runRevision:1},new MockAiProvider());
      }
      const detail=await service.detail(submitted.mission.id,scope);
      assert.equal(detail!.mission.status,'review_ready');
      const proposal=detail!.proposals[0]!;
      const feedback={schemaVersion:'1.0',requestId:randomUUID(),proposalVersion:proposal.version,sourceVersion:proposal.source.version,
        ratings:{accuracy:2,relevance:4,writing:4,usefulness:3,satisfaction:3},outcome:'minor_edits',issues:['invented_facts'],comment:'Synthetic review: unsupported claim.'};
      assert.equal((await quality.own(proposal.id,scope)).evaluation,null);
      for(const roles of [['viewer'],['service_integration']] as AccessContext['roles'][])
        await assert.rejects(()=>quality.evaluate(proposal.id,feedback,{...scope,roles}),/forbidden/);
      await assert.rejects(()=>quality.evaluate(proposal.id,feedback,{...scope,tenantId:'other'}),/proposal_not_found/);
      await assert.rejects(()=>quality.own(proposal.id,{...scope,applications:['funding-platform']}),/proposal_not_found/);
      await assert.rejects(()=>quality.evaluate(proposal.id,{...feedback,sourceVersion:99},scope),/obsolete_proposal/);
      await assert.rejects(()=>quality.evaluate(proposal.id,{...feedback,proposalVersion:99},scope),/obsolete_proposal/);
      const concurrent=await Promise.all([quality.evaluate(proposal.id,feedback,scope),quality.evaluate(proposal.id,feedback,scope)]);
      assert.equal(concurrent.filter(result=>result.duplicate).length,1);
      assert.equal(concurrent[0]!.evaluation.id,concurrent[1]!.evaluation.id);
      await assert.rejects(()=>quality.evaluate(proposal.id,{...feedback,comment:'Changed'},scope),/idempotency_conflict/);
      await assert.rejects(()=>quality.evaluate(proposal.id,{...feedback,requestId:randomUUID()},scope),/quality_already_evaluated/);
      const second={...scope,subject:'second-reviewer'};
      assert.equal((await quality.own(proposal.id,second)).evaluation,null);
      await quality.evaluate(proposal.id,{...feedback,requestId:randomUUID(),ratings:{accuracy:4,relevance:4,writing:4,usefulness:5,satisfaction:5},outcome:'major_rewrite',issues:[]},second);
      assert.equal((await new QualityService(pool).own(proposal.id,scope)).evaluation?.comment,feedback.comment);
      const report=await quality.report({application:'openg7-social'},scope);
      assert.equal(report.responses,2);assert.equal(report.evaluatedProposals,1);
      assert.equal(report.groups[0]!.averages.accuracy,3);assert.equal(report.groups[0]!.averages.satisfaction,4);
      assert.equal(report.groups[0]!.issues.invented_facts,1);assert.equal(report.groups[0]!.easyUsePercent,50);
      assert.equal(report.groups[0]!.simulated,true);assert.equal(report.groups[0]!.estimatedCostUsd,0);
      assert.ok(report.groups[0]!.averagePreparationMs>=0);
      assert.equal((await quality.report({model:'unrelated-model'},scope)).responses,0);
      assert.equal((await quality.report({since:'2020-01-01T00:00:00Z',until:'2020-02-01T00:00:00Z'},scope)).responses,0);
      assert.equal((await quality.report({}, {...scope,tenantId:'other'})).responses,0);
      assert.equal((await quality.report({}, {...scope,applications:['funding-platform']})).responses,0);
      await assert.rejects(()=>quality.report({application:'openg7-social'},{...scope,applications:['funding-platform']}),/application_forbidden/);
      await assert.rejects(()=>quality.report({since:'2020-01-01T00:00:00Z',until:'2022-01-01T00:00:00Z'},scope),/quality_period_invalid/);
      await service.sourceUpdate({eventId:randomUUID(),tenantId:scope.tenantId,source:{...submitted.mission.source,version:2}},scope);
      assert.equal((await quality.evaluate(proposal.id,feedback,scope)).duplicate,true);
      await assert.rejects(()=>quality.evaluate(proposal.id,{...feedback,requestId:randomUUID()},{...scope,subject:'third-reviewer'}),/obsolete_proposal/);
      assert.equal((await quality.report({},scope)).groups[0]!.obsoleteResponses,2);
      const audits=await pool.query("SELECT action FROM access_audit WHERE tenant_id=$1 AND action='quality.evaluated' AND object_id=$2",[scope.tenantId,proposal.id]);
      assert.equal(audits.rowCount,2);
      // Injected fixture only: no external inference. Verify separate live/model grouping and cost deduplication.
      const liveFixture:AiProvider={id:'fixture-real',simulated:false,generate:async(raw)=>{
        const result=await new MockAiProvider().generate(raw);
        return {...result,provenance:{...result.provenance,provider:'fixture-real',model:'fixture-live',simulated:false,estimatedCostUsd:0.01}};
      }};
      const live=await service.submit(input('social'),scope);
      for(const key of ['inspect','policy','draft','verify','proposal']) {
        const current=await service.detail(live.mission.id,scope);
        const task=current!.tasks.find(task=>task.key===key)!;
        await processTask(pool,{taskId:task.id,tenantId:scope.tenantId,missionId:live.mission.id,runRevision:1},liveFixture);
      }
      const liveProposal=(await service.detail(live.mission.id,scope))!.proposals[0]!;
      for(const reviewer of [scope,second]) await quality.evaluate(liveProposal.id,{...feedback,requestId:randomUUID()},reviewer);
      const liveReport=await quality.report({model:'fixture-live'},scope);
      assert.equal(liveReport.responses,2);assert.equal(liveReport.evaluatedProposals,1);
      assert.equal(liveReport.groups[0]!.simulated,false);assert.equal(liveReport.groups[0]!.estimatedCostUsd,0.01);
      assert.equal((await quality.report({},scope)).groups.length,2);
      const unpricedFixture:AiProvider={id:'fixture-unpriced',simulated:false,generate:async(raw)=>{
        const result=await new MockAiProvider().generate(raw);
        const provenance={...result.provenance,provider:'fixture-unpriced',model:'fixture-unpriced',simulated:false};
        delete (provenance as Partial<typeof provenance>).estimatedCostUsd;
        return {...result,provenance};
      }};
      const unpriced=await service.submit(input('social'),scope);
      for(const key of ['inspect','policy','draft','verify','proposal']) {
        const current=await service.detail(unpriced.mission.id,scope);
        const task=current!.tasks.find(task=>task.key===key)!;
        await processTask(pool,{taskId:task.id,tenantId:scope.tenantId,missionId:unpriced.mission.id,runRevision:1},unpricedFixture);
      }
      const unpricedProposal=(await service.detail(unpriced.mission.id,scope))!.proposals[0]!;
      await quality.evaluate(unpricedProposal.id,{...feedback,requestId:randomUUID()},scope);
      const unpricedReport=await quality.report({model:'fixture-unpriced'},scope);
      assert.equal(unpricedReport.groups[0]!.estimatedCostUsd,null);
      assert.equal((await service.briefing(scope)).metrics.estimatedCostUsd,null);
    });
    await t.test('list pagination and filters are server-side and unauthorized application is rejected',async()=>{
      const listed=await service.list(scope,{page:1,pageSize:2,application:'openg7-social'});assert.equal(listed.items.length,2);assert.ok(listed.total>=2);
      assert.ok(listed.items.every(m=>m.source.application==='openg7-social'));
      await assert.rejects(()=>service.list({...scope,applications:['openg7-social']},{application:'funding-platform'}),DomainError);
    });
  }finally{
    if(worker)await worker.stop();else{try{await boss.stop();}catch{}}
    await pool.end();
    await bootstrap.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`);await bootstrap.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await bootstrap.end();
  }
});
