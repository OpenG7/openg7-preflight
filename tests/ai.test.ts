import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAiProvider, OpenAiProvider, CohereProvider, createAiProvider, aiTaskResultSchema, type AiTaskInput } from '../packages/ai/src/index.js';

const input: AiTaskInput = { kind: 'editorial-brief', data: { topic: 'Sujet synthétique', facts: ['Exemple public'] }, maxCostUsd: 0.5, timeoutMs: 1000 };
const config = { apiKey: 'synthetic-test-key', model: 'fixture-model', inputPricePerMillion: 1, outputPricePerMillion: 2 };
const output = { title: 'Brouillon', summary: 'Résumé', body: 'Contenu proposé', warnings: ['À vérifier'] };
const payload = { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(output) }] }], usage: { input_tokens: 100, output_tokens: 50 } };
const respond = (value: unknown, status = 200): typeof fetch => async () => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

test('mock is deterministic, schema-valid and visibly simulated', async () => {
  const provider = new MockAiProvider();
  const a = await provider.generate(input); const b = await provider.generate(input);
  assert.deepEqual(a.output, b.output); assert.equal(a.provenance.inputHash, b.provenance.inputHash);
  assert.equal(a.provenance.simulated, true); assert.equal(a.provenance.provider, 'mock');
  assert.equal(a.provenance.estimatedCostUsd, 0); assert.match(a.output.warnings[0]!, /Simulation/);
  assert.ok(aiTaskResultSchema.safeParse(a).success);
});
test('no provider, external opt-in and production mock fail closed', () => {
  assert.throws(() => createAiProvider({}), /provider_not_configured/);
  assert.throws(() => createAiProvider({ AI_PROVIDER: 'openai' }), /external_provider_not_enabled/);
  assert.throws(() => createAiProvider({ AI_PROVIDER: 'openai', AI_EXTERNAL_ENABLED: 'true' }), /provider_configuration_invalid/);
  assert.throws(() => createAiProvider({ AI_PROVIDER: 'mock', NODE_ENV: 'production' }), /mock_provider_forbidden/);
});
test('Responses adapter sends strict structured contract without tools and validates provenance', async () => {
  let body: Record<string, unknown> | undefined;
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  const result = await new OpenAiProvider(config, fetcher).generate(input);
  assert.deepEqual(result.output, output); assert.equal(result.provenance.simulated, false);
  assert.equal(result.provenance.usage?.inputTokens, 100);
  assert.equal(result.provenance.estimatedCostUsd, 0.0002);
  assert.equal(body?.['store'], false); assert.equal(body?.['tools'], undefined);
  assert.equal((body?.['text'] as { format: { strict: boolean } }).format.strict, true);
});
test('budget reservation prevents external invocation', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return new Response('{}'); };
  await assert.rejects(new OpenAiProvider(config, fetcher).generate({ ...input, maxCostUsd: 0 }), /budget_exceeded/);
  assert.equal(calls, 0);
});
test('invalid model output, incomplete response, refusal and supplier failure are visible', async () => {
  await assert.rejects(new OpenAiProvider(config, respond({ ...payload, output: [{ type: 'message', content: [{ type: 'output_text', text: '{"body":"missing required fields"}' }] }] })).generate(input), /provider_output_invalid/);
  await assert.rejects(new OpenAiProvider(config, respond({ ...payload, status: 'incomplete' })).generate(input), /provider_response_incomplete/);
  await assert.rejects(new OpenAiProvider(config, respond({ ...payload, output: [{ type: 'message', content: [{ type: 'refusal' }] }] })).generate(input), /provider_refused/);
  await assert.rejects(new OpenAiProvider(config, respond({}, 503)).generate(input), error => error instanceof Error && error.message === 'provider_http_error' && 'retryable' in error && error.retryable === true);
  await assert.rejects(new OpenAiProvider(config, respond('not a response')).generate(input), /provider_response_invalid/);
});
test('timeout and caller cancellation terminate the provider wait', async () => {
  const blocked: typeof fetch = async (_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    if (init?.signal?.aborted) reject(new Error('already_aborted'));
  });
  // Keep the event loop active: AbortSignal.timeout deliberately uses an unref timer.
  const keepAlive = setTimeout(() => undefined, 1000);
  try { await assert.rejects(new OpenAiProvider(config, blocked).generate({ ...input, timeoutMs: 5 }), /provider_timeout/); }
  finally { clearTimeout(keepAlive); }
  const controller = new AbortController(); controller.abort();
  await assert.rejects(new OpenAiProvider(config, blocked).generate(input, { signal: controller.signal }), /provider_timeout/);
});

test('calendar inference produces bounded selections with explicit simulation and trusted live instructions',async()=>{
 const context={items:[{id:'11111111-1111-4111-8111-111111111111',options:[{id:'fixed-option',startsAt:'2030-03-10T22:00:00Z',feedId:'openg7:facebook',timezone:'America/Toronto'}]}]};
 const request:AiTaskInput={kind:'publication-calendar',data:{calendarContext:context},maxCostUsd:0.5};
 const result=await new MockAiProvider().generate(request);
 assert.equal(result.provenance.simulated,true);assert.equal(JSON.parse(result.output.body).selections[0].optionId,'fixed-option');
 let instructions='';
 const provider=new OpenAiProvider(config,async(_url,init)=>{instructions=JSON.parse(String(init?.body)).instructions;return new Response(JSON.stringify({...payload,output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({...output,body:result.output.body})}]}]}),{status:200});});
 assert.equal((await provider.generate(request)).provenance.simulated,false);assert.match(instructions,/Never invent or change dates/);
 await assert.rejects(new OpenAiProvider(config,respond(payload)).generate(request),{code:'provider_output_invalid'});
});

const coherePayload = { finish_reason: 'COMPLETE', message: { content: [{ type: 'text', text: JSON.stringify(output) }] }, usage: { billed_units: { input_tokens: 100, output_tokens: 50 } } };
test('Command A+ calendar keeps the token limit for structured selections and rejects unfinished responses', async () => {
  const itemId = '11111111-1111-4111-8111-111111111111';
  const option = { id: 'fixed-option', startsAt: '2030-03-10T22:00:00Z', feedId: 'openg7:facebook', timezone: 'America/Toronto' };
  const request: AiTaskInput = { kind: 'publication-calendar', data: { calendarContext: { items: [{ id: itemId, options: [option] }] } }, maxCostUsd: 0.5 };
  const body = { selections: [{ itemId, optionId: option.id, reason: 'Seul créneau disponible.' }] };
  const response = { ...coherePayload, message: { content: [{ type: 'text', text: JSON.stringify({ ...output, body }) }] } };
  const settings = { apiKey: config.apiKey, model: 'command-a-plus-05-2026' };
  let requestBody = '';
  const result = await new CohereProvider(settings, async (_, init) => {
    requestBody = String(init?.body);
    return new Response(JSON.stringify(response));
  }).generate(request);
  const sent = JSON.parse(requestBody);
  assert.deepEqual(sent.thinking, { type: 'enabled', token_budget: 500 });
  assert.equal(sent.max_tokens, 1500);
  for (const [model, maxOutputTokens, budget] of [
    [settings.model, 800, 266], [settings.model, 4000, 500], ['fixture-model', 1500, undefined],
  ] as const) {
    await new CohereProvider({ ...settings, model, maxOutputTokens }, async (_, init) => {
      requestBody = String(init?.body);
      return new Response(JSON.stringify(response));
    }).generate(request);
    const custom = JSON.parse(requestBody);
    assert.equal(custom.max_tokens, maxOutputTokens);
    assert.deepEqual(custom.thinking, budget === undefined ? undefined : { type: 'enabled', token_budget: budget });
  }
  assert.deepEqual(sent.response_format.schema.properties.body.properties.selections.items.required, ['itemId', 'optionId', 'reason']);
  assert.deepEqual(JSON.parse(result.output.body), body);
  assert.equal(result.provenance.estimatedCostUsd, undefined);
  await assert.rejects(new CohereProvider(settings, respond(coherePayload)).generate(request), { code: 'provider_output_invalid' });
  for (const [finish_reason, code] of [['MAX_TOKENS', 'provider_output_limit'], ['ERROR', 'provider_response_incomplete']]) {
    await assert.rejects(new CohereProvider(settings, respond({ ...response, finish_reason })).generate(request), { code, retryable: false });
  }
  for (const status of [400, 401, 422, 429, 503]) {
    const provider = new CohereProvider(settings, respond({ message: 'synthetic provider details' }, status));
    await assert.rejects(provider.generate(request), {
      code: `provider_http_${status}`, message: `provider_http_${status}`, retryable: status === 429 || status >= 500,
    });
  }
});

test('Cohere sends Chat v2 structured output and records billed usage', async () => {
  const provider = new CohereProvider(config, async (url, init) => {
    assert.equal(url, 'https://api.cohere.com/v2/chat');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.response_format.type, 'json_object');
    assert.equal(body.response_format.schema.properties.body.type, 'string');
    assert.equal(body.thinking, undefined);
    assert.equal(body.tools, undefined);
    assert.match(body.messages[0].content, /Generate a JSON/);
    return new Response(JSON.stringify(coherePayload));
  });
  const result = await provider.generate(input);
  assert.deepEqual(result.output, output);
  assert.equal(result.provenance.provider, 'cohere');
  assert.equal(result.provenance.estimatedCostUsd, 0.0002);
  assert.equal(result.provenance.simulated, false);
});
test('Cohere accepts missing tariffs, leaves cost unknown, and still honors response limits', async () => {
  let calls = 0;
  const provider = new CohereProvider({ apiKey: 'synthetic-test-key', model: 'fixture-model' }, async () => {
    calls++;
    return new Response(JSON.stringify(coherePayload));
  });
  const result = await provider.generate({ ...input, maxCostUsd: 0 });
  assert.equal(calls, 1);
  assert.equal(Object.hasOwn(result.provenance, 'estimatedCostUsd'), false);

  const partialPrices = new CohereProvider({ ...config, outputPricePerMillion: undefined }, respond(coherePayload));
  const partial = await partialPrices.generate({ ...input, maxCostUsd: 0 });
  assert.equal(Object.hasOwn(partial.provenance, 'estimatedCostUsd'), false);
});
test('Cohere reads a mounted key file without exposing it through provider configuration', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'preflight-cohere-key-'));
  const keyFile = join(directory, 'key');
  const previousFetch = globalThis.fetch;
  try {
    writeFileSync(keyFile, 'synthetic-file-key\n', { mode: 0o600 });
    globalThis.fetch = async (_url, init) => {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-file-key');
      return new Response(JSON.stringify(coherePayload));
    };
    const provider = createAiProvider({
      AI_PROVIDER: 'cohere',
      AI_EXTERNAL_ENABLED: 'true',
      COHERE_API_KEY_FILE: keyFile,
      COHERE_MODEL: 'fixture-model'
    });
    const result = await provider.generate(input);
    assert.equal(result.provenance.provider, 'cohere');
  } finally {
    globalThis.fetch = previousFetch;
    rmSync(directory, { recursive: true, force: true });
  }
});
test('Cohere rejects unsafe configuration, missing opt-in, budget and invalid responses', async () => {
  assert.throws(() => createAiProvider({ AI_PROVIDER: 'cohere' }), /external_provider_not_enabled/);
  assert.throws(() => createAiProvider({ AI_PROVIDER: 'cohere', AI_EXTERNAL_ENABLED: 'true', COHERE_API_KEY: 'inline', COHERE_API_KEY_FILE: 'secret-file' }), /provider_configuration_invalid/);
  assert.throws(() => new CohereProvider({ ...config, apiUrl: 'https://example.com' }), /provider_configuration_invalid/);
  assert.throws(() => new CohereProvider({ ...config, timeoutMs: 0 }), /provider_configuration_invalid/);
  await assert.rejects(new CohereProvider(config, respond(coherePayload)).generate({ ...input, maxCostUsd: 0 }), /budget_exceeded/);
  await assert.rejects(new CohereProvider(config, respond({ ...coherePayload, finish_reason: 'MAX_TOKENS' })).generate(input), /provider_response_incomplete/);
  await assert.rejects(new CohereProvider(config, respond({ ...coherePayload, message: { content: [{ type: 'text', text: '{}' }] } })).generate(input), /provider_output_invalid/);
  await assert.rejects(new CohereProvider(config, respond({}, 503)).generate(input), /provider_http_error/);
  await assert.rejects(new CohereProvider(config, respond({})).generate(input), /provider_response_invalid/);
});
