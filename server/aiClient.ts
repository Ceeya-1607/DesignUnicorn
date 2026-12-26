import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';

const MODEL_ID = 'gemini-helium';
const CACHE_TTL_MS = 1000 * 60 * 60; // 1 hour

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

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export type AiOperation =
  | 'interpret-bible'
  | 'evaluate-hierarchy'
  | 'propose-alternatives'
  | 'generate-instructions';

export interface AiAnalysisResponse {
  content: string;
  provider: 'gemini';
  model: string;
  cached: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  cacheKey: string;
}

export async function runOnDemandAiAnalysis(params: {
  operation: AiOperation;
  prompt: string;
  systemInstruction: string;
  maxContextChars?: number;
  bypassCache?: boolean;
  jsonSchema?: Record<string, unknown>;
}): Promise<AiAnalysisResponse> {
  const boundedPrompt = params.prompt.slice(0, params.maxContextChars ?? 16_000);
  const hash = crypto
    .createHash('sha256')
    .update(`${MODEL_ID}:${params.operation}:${params.systemInstruction}:${boundedPrompt}`)
    .digest('hex')
    .slice(0, 24);

  if (!params.bypassCache) {
    const cached = responseCache.get(hash);
    if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
      return {
        content: cached.text,
        provider: 'gemini',
        model: MODEL_ID,
        cached: true,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        cacheKey: hash,
      };
    }
  }

  const ai = getClient();
  const interaction = await ai.interactions.create({
    model: MODEL_ID,
    system_instruction: params.systemInstruction,
    input: boundedPrompt,
    store: false,
    ...(params.jsonSchema
      ? {
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: params.jsonSchema,
          },
        }
      : {}),
  });

  const text = interaction.output_text?.trim() ?? '';
  if (!text) {
    throw new Error('The AI provider returned an empty response.');
  }

  const inputTokens = estimateTokens(params.systemInstruction + boundedPrompt);
  const outputTokens = estimateTokens(text);
  const totalTokens = inputTokens + outputTokens;
  // Conservative accounting estimate for helium-tier usage tracking.
  const estimatedCostUsd = Number(((inputTokens * 0.0000003) + (outputTokens * 0.0000012)).toFixed(6));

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

  return {
    content: text,
    provider: 'gemini',
    model: MODEL_ID,
    cached: false,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd,
    cacheKey: hash,
  };
}

export function getCacheStats(): { entries: number; model: string; configured: boolean } {
  return {
    entries: responseCache.size,
    model: MODEL_ID,
    configured: Boolean(process.env.GEMINI_API_KEY),
  };
}
