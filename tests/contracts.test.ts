import assert from 'node:assert/strict';
import { test } from 'node:test';
import { qualityEvaluationSchema, qualityReportQuerySchema } from '../packages/contracts/src/index.js';
import { editorialContextSchema, editorialPreparationSchema, missionInputSchema, preparationOutputSchema, sourceEventSchema } from '../packages/contracts/src/index.js';
test('quality evaluation validates human ratings, bounded feedback and exact version references', () => {
  const input={schemaVersion:'1.0',requestId:'11111111-1111-4111-8111-111111111111',proposalVersion:1,sourceVersion:2,
    ratings:{accuracy:1,relevance:2,writing:3,usefulness:4,satisfaction:5},outcome:'minor_edits',issues:['invented_facts'],comment:'Synthetic feedback'};
  assert.ok(qualityEvaluationSchema.safeParse(input).success);
  for(const score of [0,6,1.5,'5',null]) assert.equal(qualityEvaluationSchema.safeParse({...input,ratings:{...input.ratings,accuracy:score}}).success,false);
  for(const patch of [{schemaVersion:'2.0'},{sourceVersion:0},{proposalVersion:0},{actor:'forged'},{tenantId:'other'},{issues:['tone','tone']},{outcome:'approved'},{comment:'x'.repeat(2001)}])
    assert.equal(qualityEvaluationSchema.safeParse({...input,...patch}).success,false);
  assert.equal(qualityReportQuerySchema.safeParse({since:'2030-02-01T00:00:00Z',until:'2030-01-01T00:00:00Z'}).success,false);
  assert.equal(qualityReportQuerySchema.safeParse({tenantId:'other'}).success,false);
});
const mission = {
  schemaVersion: '1.0', tenantId: 'tenant-a',
  source: { application: 'openg7-social', subjectType: 'editorial-topic', subjectId: 'subject-1', version: 1 },
  workflow: { type: 'editorial-brief-preparation-v1', version: '1.0' },
  constraints: {}, input: { topic: 'Un sujet synthétique' },
};
test('mission v1 applies bounded defaults and never permits autonomous business approval', () => {
  const result = missionInputSchema.parse(mission);
  assert.equal(result.constraints.humanApprovalRequired, true);
  assert.equal(result.constraints.maxAttempts, 3);
  assert.equal(missionInputSchema.safeParse({ ...mission, constraints: { humanApprovalRequired: false } }).success, false);
});
test('unknown versions, extra envelope fields and invalid source versions are rejected', () => {
  for (const value of [{ ...mission, schemaVersion: '2.0' }, { ...mission, approved: true }, { ...mission, source: { ...mission.source, version: 0 } }]) {
    assert.equal(missionInputSchema.safeParse(value).success, false);
  }
});
test('cost and attempt limits are validated before admission', () => {
  for (const constraints of [{ maxCostUsd: -1 }, { maxCostUsd: Infinity }, { maxAttempts: 100 }, { timeoutMs: 0 }]) {
    assert.equal(missionInputSchema.safeParse({ ...mission, constraints }).success, false);
  }
});
test('structured model output and versioned event envelopes reject invented authority', () => {
  assert.equal(preparationOutputSchema.safeParse({ title: 'Titre', summary: 'Résumé', body: 'Brouillon', warnings: [], approved: true }).success, false);
  assert.equal(sourceEventSchema.safeParse({ schemaVersion: '1.0', eventId: 'evt', type: 'mission.submitted', mission }).success, true);
  assert.equal(sourceEventSchema.safeParse({ schemaVersion: '1.0', eventId: 'evt', type: 'business.approved', mission }).success, false);
});

const context = {
  schemaVersion: '1.0', sourceCommitmentId: 'commitment-synthetic', sourceSnapshotDigest: 'a'.repeat(64), commitmentVersion: 2,
  publicIdentity: { consent: false }, sourceFacts: [], missingInformation: ['organization_name', 'contact_email'],
  destinations: [
    { destination: 'website', obligationId: 'web-synthetic', obligationVersion: 3, format: 'individual' },
    { destination: 'facebook', obligationId: 'social-synthetic', obligationVersion: 4, format: 'collective' },
  ], mediaReferences: [],
};

test('optional editorial snapshot permits missing identity and preserves independent obligation versions', () => {
  const value = editorialContextSchema.parse(context);
  assert.equal(value.publicIdentity.consent, false);
  assert.deepEqual(value.destinations.map(destination => destination.obligationVersion), [3, 4]);
  assert.equal(missionInputSchema.safeParse({ ...mission, input: { editorialContext: context } }).success, true);
});

test('editorial snapshot rejects unconsented names, private fields, duplicate obligations and unknown destinations', () => {
  for (const value of [
    { ...context, publicIdentity: { consent: false, displayName: 'Nom privé synthétique' } },
    { ...context, privateEmail: 'synthetic@example.invalid' },
    { ...context, destinations: [context.destinations[0], context.destinations[0]] },
    { ...context, destinations: [{ ...context.destinations[0], destination: 'instagram' }] },
    { ...context, destinations: [{ ...context.destinations[0], format: 'collective' }] },
    { ...context, commitmentVersion: 0 },
    { ...context, mediaReferences: [{ id: 'media-synthetic', publicUseAllowed: false }] },
  ]) assert.equal(editorialContextSchema.safeParse(value).success, false);
});

test('editorial result contracts never accept publication authority or completed delivery', () => {
  const preparation = {
    schemaVersion: '1.0', sourceVersion: 7, sourceCommitmentId: context.sourceCommitmentId,
    sourceSnapshotDigest: context.sourceSnapshotDigest, commitmentVersion: 2, state: 'partial', publicationAuthorized: false,
    common: { version: 1, title: 'Partiel', presentation: '', recognition: '', sourceFacts: [], mediaReferences: [], missingInformation: ['public_name_consent'] },
    variants: context.destinations.map(destination => ({ ...destination, version: 1, title: 'Partiel', body: '', summary: '', mediaReferences: [], publicationAuthorized: false })),
  };
  assert.equal(editorialPreparationSchema.safeParse(preparation).success, true);
  assert.equal(editorialPreparationSchema.safeParse({ ...preparation, publicationAuthorized: true }).success, false);
  assert.equal(editorialPreparationSchema.safeParse({ ...preparation, state: 'published' }).success, false);
  assert.equal(editorialPreparationSchema.safeParse({ ...preparation, state: 'ready_for_review' }).success, false);
  assert.equal(editorialPreparationSchema.safeParse({ ...preparation, variants: [{ ...preparation.variants[0], delivered: true }] }).success, false);
});

test('LinkedIn individual and collective contracts enforce Funding limits and deny publication authority', () => {
  for (const format of ['individual', 'collective']) {
    const destination = { destination: 'linkedin', obligationId: 'linkedin-obligation', obligationVersion: 5, format };
    assert.equal(editorialContextSchema.safeParse({ ...context, destinations: [destination], mediaReferences: [
      { id: 'shared-media', publicUseAllowed: true, destinations: ['website', 'facebook', 'linkedin'] },
    ] }).success, true);
    const variant = { ...destination, version: 1, title: 'Public draft', body: 'S'.repeat(2500), summary: '', mediaReferences: [], publicationAuthorized: false };
    const preparation = {
      schemaVersion: '1.0', sourceVersion: 7, sourceCommitmentId: context.sourceCommitmentId,
      sourceSnapshotDigest: context.sourceSnapshotDigest, commitmentVersion: 2, state: 'ready_for_review', publicationAuthorized: false,
      common: { version: 1, title: 'Public draft', presentation: '', recognition: '', sourceFacts: [], mediaReferences: [], missingInformation: [] },
      variants: [variant],
    };
    assert.equal(editorialPreparationSchema.safeParse(preparation).success, true);
    assert.equal(editorialPreparationSchema.safeParse({ ...preparation, variants: [{ ...variant, body: 'S'.repeat(2501) }] }).success, false);
    assert.equal(editorialPreparationSchema.safeParse({ ...preparation, variants: [{ ...variant, publicationAuthorized: true }] }).success, false);
  }
});
