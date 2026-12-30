import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  classifyAiErrorStatus,
  getCacheStats,
  listProviderModels,
  runOnDemandAiAnalysis,
  testAiProviderConnection,
} from './aiClient.ts';
import {
  extractOfficialBillingUrl,
  formatAiErrorSummary,
  redactUserApiKey,
  sanitizeCustomModelId,
} from '../shared/aiModels.ts';
import { AiUsageView } from '../src/views/AiUsageView';

const ORIGINAL_ENV = {
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
};

afterEach(() => {
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('OpenRouter routing, server env fallback, and honest key verification', () => {
  it('routes OpenRouter requests with optional custom model ID, redacts sk-or- keys, and sets costEstimated=false', async () => {
    const fakeKey = 'sk-or-v1-' + 'TestOpenRouterKey9876543210';
    let receivedModel = '';
    const beforeCache = getCacheStats().entries;

    const result = await runOnDemandAiAnalysis(
      {
        provider: 'openrouter',
        customModelId: 'anthropic/claude-3.5-sonnet',
        operation: 'evaluate-hierarchy',
        systemInstruction: 'Evaluate strictly.',
        prompt: 'Check button hierarchy.',
        userApiKey: fakeKey,
      },
      {
        callOpenRouter: async (args) => {
          receivedModel = args.model;
          return { text: `Done with ${args.apiKey}`, inputTokens: 120, outputTokens: 40 };
        },
      },
    );

    expect(receivedModel).toBe('anthropic/claude-3.5-sonnet');
    expect(result.provider).toBe('openrouter');
    expect(result.model).toBe('anthropic/claude-3.5-sonnet');
    expect(result.costEstimated).toBe(false);
    expect(result.estimatedCostUsd).toBe(0);
    expect(result.cached).toBe(false);
    expect(result.content).not.toContain(fakeKey);
    expect(getCacheStats().entries).toBe(beforeCache);
    expect(redactUserApiKey(`Error: ${fakeKey}`)).toBe('Error: [REDACTED_API_KEY]');
    expect(sanitizeCustomModelId('bad model with spaces!')).toBeUndefined();
    expect(sanitizeCustomModelId('openrouter/auto')).toBe('openrouter/auto');
  });

  it('uses server env keys when no user key is supplied and lets a user key override', async () => {
    const serverOpenAiKey = 'sk-' + 'server-default-openai-key-12345';
    const serverOrKey = 'sk-or-' + 'server-default-key-12345';
    const userOverrideKey = 'sk-' + 'user-override-key-99999';
    process.env.OPENAI_API_KEY = serverOpenAiKey;
    process.env.OPENROUTER_API_KEY = serverOrKey;

    const stats = getCacheStats();
    expect(stats.configuredProviders.openai).toBe(true);
    expect(stats.configuredProviders.openrouter).toBe(true);

    const seenKeys: string[] = [];
    const serverTest = await testAiProviderConnection(
      { provider: 'openai' },
      {
        callOpenAi: async (args) => {
          seenKeys.push(args.apiKey);
          return { text: 'OK' };
        },
      },
    );
    expect(serverTest.ok).toBe(true);
    expect(serverTest.status).toBe('verified');
    expect(serverTest.usingServerKey).toBe(true);
    expect(seenKeys[0]).toBe(serverOpenAiKey);

    const userOverride = await testAiProviderConnection(
      { provider: 'openai', userApiKey: userOverrideKey },
      {
        callOpenAi: async (args) => {
          seenKeys.push(args.apiKey);
          return { text: 'OK' };
        },
      },
    );
    expect(userOverride.ok).toBe(true);
    expect(userOverride.usingServerKey).toBe(false);
    expect(seenKeys[1]).toBe(userOverrideKey);
  });

  it('classifies real provider failures accurately and returns not-set when no key exists', async () => {
    delete process.env.OPENROUTER_API_KEY;

    const missing = await testAiProviderConnection({ provider: 'openrouter' });
    expect(missing.ok).toBe(false);
    expect(missing.status).toBe('not-set');

    const badOrKey = 'sk-or-' + 'bad-key-123456';
    const badKey = await testAiProviderConnection(
      { provider: 'openrouter', userApiKey: badOrKey },
      {
        callOpenRouter: async () => {
          throw new Error(`401 Unauthorized: invalid api key ${badOrKey}`);
        },
      },
    );
    expect(badKey.ok).toBe(false);
    expect(badKey.status).toBe('invalid_key');
    expect(badKey.message).not.toContain(badOrKey);

    expect(classifyAiErrorStatus('402 Payment Required: insufficient credits')).toBe('quota_exhausted');
    expect(classifyAiErrorStatus('429 Too Many Requests: rate limit')).toBe('rate_limited');
    expect(classifyAiErrorStatus('model_not_found: unknown model foo/bar')).toBe('model_not_found');
  });

  it('shows honest status, Save & test button, and Not reported cost in AiUsageView', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiUsageView, {
        preferences: {
          userId: 'u1',
          displayName: 'Alex',
          theme: 'light',
          aiEnabled: true,
          aiProvider: 'gemini',
          aiDailyTokenLimit: 100000,
          defaultViewport: 'desktop',
        },
        health: {
          status: 'ok',
          aiConfigured: false,
          aiProvider: 'gemini',
          aiModel: 'gemini-helium',
          aiCacheEntries: 0,
          playwrightAvailable: false,
          playwrightReason: 'not installed',
          axeCoreInstalled: true,
          nodeVersion: 'v22',
          githubOAuthConfigured: false,
          configuredProviders: { gemini: false, openai: false, openrouter: false, anthropic: false },
        },
        logs: [
          {
            id: 'log-1',
            ownerId: 'u1',
            operation: 'evaluate-hierarchy',
            provider: 'openrouter',
            model: 'openrouter/auto',
            cached: false,
            inputTokens: 100,
            outputTokens: 50,
            totalTokens: 150,
            estimatedCostUsd: 0,
            costEstimated: false,
            contextFiles: [],
          },
        ],
        selectedAiProvider: 'openrouter',
        sessionApiKeys: { openrouter: 'sk-or-' + 'untested-123456' },
        aiKeyStatuses: {
          openrouter: {
            status: 'quota_exhausted',
            message: '429 You have no credits remaining. Add credits at https://openrouter.ai/credits.',
          },
        },
        onSelectAiProvider: () => {},
        onSetSessionApiKey: () => {},
        onRemoveSessionApiKey: () => {},
        onSavePreferences: async () => {},
      }),
    );

    expect(html).toContain('AI models &amp; keys');
    expect(html).toContain('No credits left on this OpenRouter account.');
    expect(html).toContain('Add credits');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('ring-[var(--status-fail)]');
    expect(html).toContain('!h-14');
    expect(html).not.toContain('!bg-[#b91c1c]');
    expect(html).not.toContain('429 You have no credits');
    expect(html).not.toContain('Out of credits:');
    expect(html).not.toContain('Load models');
    expect(html).not.toContain('OpenRouter model ID (optional)');
    expect(html).not.toContain('Stored in this tab');
    expect(html).toContain('aria-label="AI model"');
    expect(html).toContain('Not reported');
    expect(html).not.toContain('$0.00000');
    expect(html).not.toContain('>Connected<');
    expect(html).toContain('Remove key');
    expect(html).toContain('Next request');

    expect(
      extractOfficialBillingUrl('Add credits at https://platform.openai.com/settings/organization/billing/.'),
    ).toBe('https://platform.openai.com/settings/organization/billing/');
    expect(extractOfficialBillingUrl('Visit https://evil.example/phish')).toBeUndefined();
    expect(
      formatAiErrorSummary(
        'provider_error',
        'OpenAI',
        '429 Request failed at https://platform.openai.com/docs.',
      ),
    ).toBe('Request failed.');
  });

  it('supports custom model IDs for all providers and lists live models cleanly', async () => {
    delete process.env.GEMINI_API_KEY;
    expect(getCacheStats().model).toBe('');

    let openAiModelUsed = '';
    const testCustomKey = 'sk-' + 'test-openai-custom-123456';
    await runOnDemandAiAnalysis(
      {
        provider: 'openai',
        customModelId: 'gpt-4o-mini',
        operation: 'evaluate-hierarchy',
        systemInstruction: 'Evaluate strictly.',
        prompt: 'Check card spacing.',
        userApiKey: testCustomKey,
      },
      {
        callOpenAi: async (args) => {
          openAiModelUsed = args.model;
          return { text: 'OK' };
        },
      },
    );
    expect(openAiModelUsed).toBe('gpt-4o-mini');

    const missingList = await listProviderModels({ provider: 'openai' });
    expect(missingList.ok).toBe(false);
    expect(missingList.status).toBe('not-set');

    const testListKey = 'sk-' + 'test-openai-list-123456';
    const loaded = await listProviderModels(
      { provider: 'openai', userApiKey: testListKey },
      {
        listModels: async () => [
          { id: 'gpt-4o', label: 'gpt-4o', provider: 'openai' },
          { id: 'gpt-4o-mini', label: 'gpt-4o-mini', provider: 'openai' },
        ],
      },
    );
    expect(loaded.ok).toBe(true);
    expect(loaded.models).toHaveLength(2);
    expect(loaded.message).toContain('Loaded 2 model(s)');

    const badListKey = 'sk-' + 'bad-list-key-123456';
    const badList = await listProviderModels(
      { provider: 'openai', userApiKey: badListKey },
      {
        listModels: async () => {
          throw new Error(`401 Unauthorized: ${badListKey}`);
        },
      },
    );
    expect(badList.ok).toBe(false);
    expect(badList.status).toBe('invalid_key');
    expect(badList.message).not.toContain(badListKey);
  });

  it('shows Load models, custom model input, and history explanation when active model differs from logs', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiUsageView, {
        preferences: {
          userId: 'u1',
          displayName: 'Alex',
          theme: 'light',
          aiEnabled: true,
          aiProvider: 'gemini',
          aiDailyTokenLimit: 100000,
          defaultViewport: 'desktop',
        },
        health: {
          status: 'ok',
          aiConfigured: false,
          aiProvider: 'none',
          aiModel: '',
          aiCacheEntries: 0,
          playwrightAvailable: false,
          playwrightReason: 'not installed',
          axeCoreInstalled: true,
          nodeVersion: 'v22',
          githubOAuthConfigured: false,
          configuredProviders: { gemini: false, openai: false, openrouter: false, anthropic: false },
        },
        logs: [
          {
            id: 'log-g1',
            ownerId: 'u1',
            operation: 'propose-alternatives',
            provider: 'gemini',
            model: 'gemini-helium',
            cached: false,
            inputTokens: 100,
            outputTokens: 50,
            totalTokens: 150,
            estimatedCostUsd: 0.0001,
            costEstimated: true,
            contextFiles: [],
          },
          {
            id: 'log-o1',
            ownerId: 'u1',
            operation: 'evaluate-hierarchy',
            provider: 'openai',
            model: 'gpt-4o-mini',
            cached: false,
            inputTokens: 100,
            outputTokens: 50,
            totalTokens: 150,
            estimatedCostUsd: 0,
            costEstimated: false,
            contextFiles: [],
          },
        ],
        selectedAiProvider: 'openai',
        selectedModels: { openai: 'gpt-4o' },
        sessionApiKeys: { openai: 'sk-' + 'test-123456' },
        onSelectAiProvider: () => {},
        onSetSessionApiKey: () => {},
        onRemoveSessionApiKey: () => {},
        onFetchProviderModels: async () => {},
        onSavePreferences: async () => {},
      }),
    );

    expect(html).not.toContain('Load models');
    expect(html).not.toContain('OpenAI model ID (optional)');
    expect(html).toContain('Clears on refresh.');
    expect(html).toContain('aria-label="AI model"');
    expect(html).toContain('gpt-4o');
    expect(html).toContain('Past requests keep the model they ran with. Next request uses gpt-4o.');
  });
});

