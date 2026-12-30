import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import {
  getAiModelOption,
  redactUserApiKey,
  sanitizeCustomModelId,
  type AiKeyVerificationStatus,
  type AiModelId,
  type AiProviderId,
  type DiscoveredAiModel,
} from '../shared/aiModels.ts';
import { redactSecrets } from '../shared/secretRedaction.ts';
import { UNTRUSTED_DATA_SYSTEM_RULE, wrapUntrustedDataBlock } from '../shared/untrustedPrompt.ts';

const CACHE_TTL_MS = 1000 * 60 * 60; // 1 hour
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

interface CacheEntry {
  text: string;
  inputTokens: number;
  outputTokens: number;
  createdAt: number;
}

const responseCache = new Map<string, CacheEntry>();

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export type AiOperation =
  | 'interpret-bible'
  | 'evaluate-hierarchy'
  | 'propose-alternatives'
  | 'generate-instructions';

export interface AiAnalysisResponse {
  content: string;
  provider: AiProviderId;
  model: AiModelId;
  cached: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  costEstimated: boolean;
  cacheKey: string;
}

export interface AiConnectionTestResponse {
  ok: boolean;
  status: AiKeyVerificationStatus;
  provider: AiProviderId;
  model: string;
  usingServerKey: boolean;
  message: string;
}

export interface AiModelListResponse {
  ok: boolean;
  status: AiKeyVerificationStatus;
  provider: AiProviderId;
  models: DiscoveredAiModel[];
  usingServerKey: boolean;
  message: string;
}

export interface AiModelListAdapters {
  listModels?: (args: {
    provider: AiProviderId;
    apiKey: string;
  }) => Promise<DiscoveredAiModel[]>;
}

export interface AiSdkAdapters {
  callGemini?: (args: {
    apiKey: string;
    model: AiModelId;
    systemInstruction: string;
    input: string;
    jsonSchema?: Record<string, unknown>;
  }) => Promise<{ text: string; inputTokens?: number; outputTokens?: number }>;
  callAnthropic?: (args: {
    apiKey: string;
    model: AiModelId;
    systemInstruction: string;
    input: string;
  }) => Promise<{ text: string; inputTokens?: number; outputTokens?: number }>;
  callOpenAi?: (args: {
    apiKey: string;
    model: AiModelId;
    systemInstruction: string;
    input: string;
  }) => Promise<{ text: string; inputTokens?: number; outputTokens?: number }>;
  callOpenRouter?: (args: {
    apiKey: string;
    model: AiModelId;
    systemInstruction: string;
    input: string;
  }) => Promise<{ text: string; inputTokens?: number; outputTokens?: number }>;
}

export function sanitizeAiError(error: unknown, userApiKey?: string): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'AI request failed.';
  const withoutUserKey = redactUserApiKey(raw, userApiKey);
  return redactSecrets(withoutUserKey).slice(0, 500) || 'AI request failed.';
}

export function classifyAiErrorStatus(message: string): Exclude<AiKeyVerificationStatus, 'not-set' | 'untested' | 'testing' | 'verified'> {
  const lower = message.toLowerCase();
  if (
    lower.includes('insufficient_quota') ||
    lower.includes('insufficient quota') ||
    lower.includes('out of credits') ||
    lower.includes('credit balance') ||
    lower.includes('payment required') ||
    lower.includes('402') ||
    lower.includes('billing')
  ) {
    return 'quota_exhausted';
  }
  if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('invalid api key') ||
    lower.includes('invalid x-api-key') ||
    lower.includes('incorrect api key') ||
    lower.includes('unauthorized') ||
    lower.includes('authentication') ||
    lower.includes('api_key_invalid') ||
    lower.includes('no auth credentials')
  ) {
    return 'invalid_key';
  }
  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'rate_limited';
  }
  if (
    lower.includes('model_not_found') ||
    lower.includes('model not found') ||
    lower.includes('does not exist') ||
    lower.includes('unknown model') ||
    lower.includes('not a valid model')
  ) {
    return 'model_not_found';
  }
  return 'provider_error';
}

export function getServerConfiguredProviders(): Record<AiProviderId, boolean> {
  return {
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
    openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    anthropic: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
  };
}

function getServerEnvKey(provider: AiProviderId): string | undefined {
  if (provider === 'gemini') return process.env.GEMINI_API_KEY?.trim() || undefined;
  if (provider === 'openai') return process.env.OPENAI_API_KEY?.trim() || undefined;
  if (provider === 'openrouter') return process.env.OPENROUTER_API_KEY?.trim() || undefined;
  return process.env.ANTHROPIC_API_KEY?.trim() || undefined;
}

export function prepareAiRequestPayload(params: {
  operation: AiOperation;
  prompt: string;
  systemInstruction: string;
  maxContextChars?: number;
}): { systemInstruction: string; input: string } {
  const systemInstruction = params.systemInstruction.includes('UNTRUSTED UPLOADED CONTENT')
    ? params.systemInstruction
    : `${params.systemInstruction}\n\n${UNTRUSTED_DATA_SYSTEM_RULE}`;

  const maskedRaw = redactSecrets(params.prompt.slice(0, params.maxContextChars ?? 16_000));
  const input = wrapUntrustedDataBlock(`ai_${params.operation}`, maskedRaw);
  return { systemInstruction, input };
}

async function defaultCallGemini(args: {
  apiKey: string;
  model: AiModelId;
  systemInstruction: string;
  input: string;
  jsonSchema?: Record<string, unknown>;
}): Promise<{ text: string; inputTokens?: number; outputTokens?: number }> {
  const ai = new GoogleGenAI({
    apiKey: args.apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  const interaction = await ai.interactions.create({
    model: args.model,
    system_instruction: args.systemInstruction,
    input: args.input,
    store: false,
    ...(args.jsonSchema
      ? {
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: args.jsonSchema,
          },
        }
      : {}),
  });
  return { text: interaction.output_text?.trim() ?? '' };
}

async function defaultCallAnthropic(args: {
  apiKey: string;
  model: AiModelId;
  systemInstruction: string;
  input: string;
}): Promise<{ text: string; inputTokens?: number; outputTokens?: number }> {
  const client = new Anthropic({ apiKey: args.apiKey });
  // claude-opus-5-6 rejects temperature/top_p/top_k; omit all sampling params.
  const message = await client.messages.create({
    model: args.model,
    max_tokens: 4096,
    system: args.systemInstruction,
    messages: [{ role: 'user', content: args.input }],
  });
  const textParts: string[] = [];
  for (const block of message.content) {
    if (block.type === 'text' && typeof block.text === 'string') {
      textParts.push(block.text);
    }
  }
  return {
    text: textParts.join('\n').trim(),
    inputTokens: message.usage?.input_tokens,
    outputTokens: message.usage?.output_tokens,
  };
}

async function defaultCallOpenAi(args: {
  apiKey: string;
  model: AiModelId;
  systemInstruction: string;
  input: string;
}): Promise<{ text: string; inputTokens?: number; outputTokens?: number }> {
  const client = new OpenAI({ apiKey: args.apiKey });
  const response = await client.responses.create({
    model: args.model,
    instructions: args.systemInstruction,
    input: args.input,
  });
  return {
    text: response.output_text?.trim() ?? '',
    inputTokens: response.usage?.input_tokens,
    outputTokens: response.usage?.output_tokens,
  };
}

async function defaultCallOpenRouter(args: {
  apiKey: string;
  model: AiModelId;
  systemInstruction: string;
  input: string;
}): Promise<{ text: string; inputTokens?: number; outputTokens?: number }> {
  const client = new OpenAI({
    apiKey: args.apiKey,
    baseURL: OPENROUTER_BASE_URL,
    defaultHeaders: {
      'X-Title': 'DesignUnicorn',
    },
  });
  const completion = await client.chat.completions.create({
    model: args.model,
    messages: [
      { role: 'system', content: args.systemInstruction },
      { role: 'user', content: args.input },
    ],
  });
  const text = completion.choices?.[0]?.message?.content?.trim() ?? '';
  return {
    text,
    inputTokens: completion.usage?.prompt_tokens,
    outputTokens: completion.usage?.completion_tokens,
  };
}

export async function runOnDemandAiAnalysis(
  params: {
    provider?: AiProviderId;
    customModelId?: string;
    operation: AiOperation;
    prompt: string;
    systemInstruction: string;
    userApiKey?: string;
    maxContextChars?: number;
    bypassCache?: boolean;
    jsonSchema?: Record<string, unknown>;
  },
  adapters?: AiSdkAdapters,
): Promise<AiAnalysisResponse> {
  const provider: AiProviderId = params.provider || 'gemini';
  const modelMeta = getAiModelOption(provider);
  const customModel = sanitizeCustomModelId(params.customModelId);
  const modelId: AiModelId = customModel || modelMeta.modelId;
  const trimmedUserKey = params.userApiKey?.trim() || undefined;

  // Never include the user API key in any prompt, cache key, log, or returned object.
  const { systemInstruction: systemWithBoundary, input: boundedPrompt } = prepareAiRequestPayload({
    operation: params.operation,
    prompt: params.prompt,
    systemInstruction: params.systemInstruction,
    maxContextChars: params.maxContextChars,
  });

  // Never cache calls made with a user-supplied API key.
  const useCache = !params.bypassCache && !trimmedUserKey && provider === 'gemini';
  const hash = crypto
    .createHash('sha256')
    .update(`${provider}:${modelId}:${params.operation}:${systemWithBoundary}:${boundedPrompt}`)
    .digest('hex')
    .slice(0, 24);

  if (useCache) {
    const cached = responseCache.get(hash);
    if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
      return {
        content: cached.text,
        provider,
        model: modelId,
        cached: true,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        costEstimated: true,
        cacheKey: hash,
      };
    }
  }

  let effectiveKey: string | undefined = trimmedUserKey || getServerEnvKey(provider);
  if (!effectiveKey) {
    throw new Error(
      `${modelMeta.providerLabel} API key required. Add your key in Settings → AI models & keys to use ${modelId}.`,
    );
  }

  let rawResult: { text: string; inputTokens?: number; outputTokens?: number };
  try {
    if (provider === 'gemini') {
      const fn = adapters?.callGemini ?? defaultCallGemini;
      rawResult = await fn({
        apiKey: effectiveKey,
        model: modelId,
        systemInstruction: systemWithBoundary,
        input: boundedPrompt,
        jsonSchema: params.jsonSchema,
      });
    } else if (provider === 'anthropic') {
      const fn = adapters?.callAnthropic ?? defaultCallAnthropic;
      rawResult = await fn({
        apiKey: effectiveKey,
        model: modelId,
        systemInstruction: systemWithBoundary,
        input: boundedPrompt,
      });
    } else if (provider === 'openrouter') {
      const fn = adapters?.callOpenRouter ?? defaultCallOpenRouter;
      rawResult = await fn({
        apiKey: effectiveKey,
        model: modelId,
        systemInstruction: systemWithBoundary,
        input: boundedPrompt,
      });
    } else {
      const fn = adapters?.callOpenAi ?? defaultCallOpenAi;
      rawResult = await fn({
        apiKey: effectiveKey,
        model: modelId,
        systemInstruction: systemWithBoundary,
        input: boundedPrompt,
      });
    }
  } catch (err) {
    // Discard key immediately and never silently switch providers/models.
    effectiveKey = undefined;
    throw new Error(sanitizeAiError(err, trimmedUserKey));
  }
  effectiveKey = undefined;

  const text = redactSecrets(redactUserApiKey(rawResult.text, trimmedUserKey));
  if (!text) {
    throw new Error(`${modelMeta.providerLabel} (${modelId}) returned an empty response.`);
  }

  const inputTokens = rawResult.inputTokens ?? estimateTokens(systemWithBoundary + boundedPrompt);
  const outputTokens = rawResult.outputTokens ?? estimateTokens(text);
  const totalTokens = inputTokens + outputTokens;
  const costEstimated = provider === 'gemini';
  const estimatedCostUsd = costEstimated
    ? Number(((inputTokens * 0.0000003) + (outputTokens * 0.0000012)).toFixed(6))
    : 0;

  if (useCache) {
    responseCache.set(hash, {
      text,
      inputTokens,
      outputTokens,
      createdAt: Date.now(),
    });
    if (responseCache.size > 200) {
      const oldestKey = responseCache.keys().next().value;
      if (oldestKey) responseCache.delete(oldestKey);
    }
  }

  return {
    content: text,
    provider,
    model: modelId,
    cached: false,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd,
    costEstimated,
    cacheKey: hash,
  };
}

export async function testAiProviderConnection(
  params: {
    provider: AiProviderId;
    userApiKey?: string;
    customModelId?: string;
  },
  adapters?: AiSdkAdapters,
): Promise<AiConnectionTestResponse> {
  const modelMeta = getAiModelOption(params.provider);
  const customModel = sanitizeCustomModelId(params.customModelId);
  const modelId = customModel || modelMeta.modelId;
  const trimmedUserKey = params.userApiKey?.trim() || undefined;
  const usingServerKey = !trimmedUserKey && Boolean(getServerEnvKey(params.provider));
  const effectiveKey = trimmedUserKey || getServerEnvKey(params.provider);

  if (!effectiveKey) {
    return {
      ok: false,
      status: 'not-set',
      provider: params.provider,
      model: modelId,
      usingServerKey: false,
      message: `No ${modelMeta.providerLabel} key is set yet. Paste a key and click Save & test.`,
    };
  }

  try {
    await runOnDemandAiAnalysis(
      {
        provider: params.provider,
        customModelId: customModel,
        operation: 'evaluate-hierarchy',
        systemInstruction: 'Reply with OK only.',
        prompt: 'Connection check. Reply with OK.',
        userApiKey: trimmedUserKey,
        bypassCache: true,
      },
      adapters,
    );
    return {
      ok: true,
      status: 'verified',
      provider: params.provider,
      model: modelId,
      usingServerKey,
      message: usingServerKey
        ? `Connected using the app's ${modelMeta.providerLabel} key (${modelId}).`
        : `Key verified for ${modelMeta.providerLabel} (${modelId}). Kept in this tab only.`,
    };
  } catch (err) {
    const safeError = sanitizeAiError(err, trimmedUserKey);
    const status = classifyAiErrorStatus(safeError);
    return {
      ok: false,
      status,
      provider: params.provider,
      model: modelId,
      usingServerKey,
      message: safeError,
    };
  }
}

const OPENAI_EXCLUDED_MODEL_RE =
  /(whisper|tts-|dall-e|gpt-image|text-embedding|embedding|omni-moderation|moderation|babbage|davinci|realtime|transcribe|audio-preview)/i;

async function defaultListProviderModels(args: {
  provider: AiProviderId;
  apiKey: string;
}): Promise<DiscoveredAiModel[]> {
  const { provider, apiKey } = args;
  if (provider === 'gemini') {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: {
        'x-goog-api-key': apiKey,
        'User-Agent': 'aistudio-build',
      },
    });
    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      throw new Error(`${resp.status} ${resp.statusText}${bodyText ? `: ${bodyText.slice(0, 240)}` : ''}`);
    }
    const json = (await resp.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    const items = (json.models || [])
      .filter((m) => {
        if (!m.name) return false;
        if (Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.length > 0) {
          return m.supportedGenerationMethods.includes('generateContent');
        }
        return true;
      })
      .map((m) => {
        const id = String(m.name).replace(/^models\//, '');
        return {
          id,
          label: m.displayName ? `${m.displayName} (${id})` : id,
          provider: 'gemini' as const,
        };
      })
      .filter((m) => Boolean(sanitizeCustomModelId(m.id)));
    return items.sort((a, b) => a.id.localeCompare(b.id));
  }

  if (provider === 'openai') {
    const client = new OpenAI({ apiKey });
    const page = await client.models.list();
    const seen = new Set<string>();
    const items: DiscoveredAiModel[] = [];
    for (const m of page.data || []) {
      const id = (m.id || '').trim();
      if (!id || seen.has(id) || OPENAI_EXCLUDED_MODEL_RE.test(id)) continue;
      if (!sanitizeCustomModelId(id)) continue;
      seen.add(id);
      items.push({ id, label: id, provider: 'openai' });
    }
    return items.sort((a, b) => a.id.localeCompare(b.id));
  }

  if (provider === 'openrouter') {
    const resp = await fetch(`${OPENROUTER_BASE_URL}/models`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'X-Title': 'DesignUnicorn',
      },
    });
    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      throw new Error(`${resp.status} ${resp.statusText}${bodyText ? `: ${bodyText.slice(0, 240)}` : ''}`);
    }
    const json = (await resp.json()) as {
      data?: Array<{ id?: string; name?: string }>;
    };
    const seen = new Set<string>();
    const items: DiscoveredAiModel[] = [];
    for (const m of json.data || []) {
      const id = (m.id || '').trim();
      if (!id || seen.has(id) || !sanitizeCustomModelId(id)) continue;
      seen.add(id);
      items.push({
        id,
        label: m.name && m.name !== id ? `${m.name} (${id})` : id,
        provider: 'openrouter',
      });
    }
    return items.sort((a, b) => a.id.localeCompare(b.id));
  }

  const client = new Anthropic({ apiKey });
  const page = await client.models.list();
  const seen = new Set<string>();
  const items: DiscoveredAiModel[] = [];
  for (const m of page.data || []) {
    const id = (m.id || '').trim();
    if (!id || seen.has(id) || !sanitizeCustomModelId(id)) continue;
    seen.add(id);
    items.push({
      id,
      label: m.display_name && m.display_name !== id ? `${m.display_name} (${id})` : id,
      provider: 'anthropic',
    });
  }
  return items;
}

export async function listProviderModels(
  params: {
    provider: AiProviderId;
    userApiKey?: string;
  },
  adapters?: AiModelListAdapters,
): Promise<AiModelListResponse> {
  const modelMeta = getAiModelOption(params.provider);
  const trimmedUserKey = params.userApiKey?.trim() || undefined;
  const usingServerKey = !trimmedUserKey && Boolean(getServerEnvKey(params.provider));
  const effectiveKey = trimmedUserKey || getServerEnvKey(params.provider);

  if (!effectiveKey) {
    return {
      ok: false,
      status: 'not-set',
      provider: params.provider,
      models: [],
      usingServerKey: false,
      message: `Add a ${modelMeta.providerLabel} key to load available models.`,
    };
  }

  try {
    const fn = adapters?.listModels ?? defaultListProviderModels;
    const models = await fn({ provider: params.provider, apiKey: effectiveKey });
    return {
      ok: true,
      status: 'verified',
      provider: params.provider,
      models: models.slice(0, 400),
      usingServerKey,
      message:
        models.length > 0
          ? `Loaded ${models.length} model(s) from ${modelMeta.providerLabel}.`
          : `${modelMeta.providerLabel} returned no models for this key.`,
    };
  } catch (err) {
    const safeError = sanitizeAiError(err, trimmedUserKey);
    const status = classifyAiErrorStatus(safeError);
    return {
      ok: false,
      status,
      provider: params.provider,
      models: [],
      usingServerKey,
      message: safeError,
    };
  }
}

export function getCacheStats(): {
  entries: number;
  model: string;
  configured: boolean;
  configuredProviders: Record<AiProviderId, boolean>;
} {
  const configuredProviders = getServerConfiguredProviders();
  return {
    entries: responseCache.size,
    model: configuredProviders.gemini ? 'gemini-helium' : '',
    configured: configuredProviders.gemini,
    configuredProviders,
  };
}

