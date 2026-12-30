export type AiProviderId = 'gemini' | 'anthropic' | 'openai' | 'openrouter';
export type AiModelId = 'gemini-helium' | 'claude-opus-5-6' | 'gpt-6.3-astra' | 'openrouter/auto' | (string & {});

export interface AiModelOption {
  provider: AiProviderId;
  providerLabel: string;
  modelId: string;
  label: string;
  keyLabel: string;
  keyPlaceholder: string;
  requiresUserKey: boolean;
  supportsCustomModel?: boolean;
}

export type AiKeyVerificationStatus =
  | 'not-set'
  | 'untested'
  | 'testing'
  | 'verified'
  | 'invalid_key'
  | 'quota_exhausted'
  | 'model_not_found'
  | 'rate_limited'
  | 'provider_error';

export interface DiscoveredAiModel {
  id: string;
  label: string;
  provider: AiProviderId;
}

export interface AiKeyVerificationState {
  status: AiKeyVerificationStatus;
  message: string;
  modelUsed?: string;
  usingServerKey?: boolean;
  checkedAt?: number;
}

export const AI_MODEL_OPTIONS: AiModelOption[] = [
  {
    provider: 'gemini',
    providerLabel: 'Gemini',
    modelId: 'gemini-helium',
    label: 'Gemini',
    keyLabel: 'Gemini API key',
    keyPlaceholder: 'AIza...',
    requiresUserKey: false,
    supportsCustomModel: true,
  },
  {
    provider: 'openai',
    providerLabel: 'OpenAI',
    modelId: 'gpt-6.3-astra',
    label: 'OpenAI',
    keyLabel: 'OpenAI API key',
    keyPlaceholder: 'sk-...',
    requiresUserKey: true,
    supportsCustomModel: true,
  },
  {
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    modelId: 'openrouter/auto',
    label: 'OpenRouter',
    keyLabel: 'OpenRouter API key',
    keyPlaceholder: 'sk-or-...',
    requiresUserKey: true,
    supportsCustomModel: true,
  },
  {
    provider: 'anthropic',
    providerLabel: 'Anthropic',
    modelId: 'claude-opus-5-6',
    label: 'Anthropic (Claude)',
    keyLabel: 'Anthropic API key',
    keyPlaceholder: 'sk-ant-...',
    requiresUserKey: true,
    supportsCustomModel: true,
  },
];

export function isValidAiProviderId(val: unknown): val is AiProviderId {
  return val === 'gemini' || val === 'anthropic' || val === 'openai' || val === 'openrouter';
}

export function getAiModelOption(provider: AiProviderId): AiModelOption {
  return AI_MODEL_OPTIONS.find((m) => m.provider === provider) || AI_MODEL_OPTIONS[0];
}

export function sanitizeCustomModelId(raw: string | undefined): string | undefined {
  const trimmed = (raw || '').trim();
  if (!trimmed) return undefined;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{1,120}$/.test(trimmed)) return undefined;
  return trimmed;
}

export function redactUserApiKey(text: string, userApiKey?: string): string {
  let out = text || '';
  const trimmedKey = userApiKey?.trim() || '';
  if (trimmedKey.length >= 6) {
    out = out.split(trimmedKey).join('[REDACTED_API_KEY]');
  }
  out = out
    .replace(/\bsk-or-[A-Za-z0-9_-]{8,}/g, '[REDACTED_API_KEY]')
    .replace(/\bsk-ant-[A-Za-z0-9_-]{8,}/g, '[REDACTED_API_KEY]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/g, '[REDACTED_API_KEY]')
    .replace(/\bAIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_API_KEY]');
  return out;
}

const ALLOWED_BILLING_HOSTS = new Set([
  'platform.openai.com',
  'openrouter.ai',
  'console.anthropic.com',
  'aistudio.google.com',
  'console.cloud.google.com',
]);

export function extractOfficialBillingUrl(rawMessage: string): string | undefined {
  const matches = (rawMessage || '').match(/https:\/\/[^\s)]+/g) || [];
  for (const candidate of matches) {
    const cleaned = candidate.replace(/[.,;:'"]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'https:' && ALLOWED_BILLING_HOSTS.has(parsed.hostname)) {
        return parsed.toString();
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return undefined;
}

export function formatAiErrorSummary(
  status: AiKeyVerificationStatus,
  providerLabel: string,
  rawMessage: string,
): string {
  if (status === 'quota_exhausted') {
    return `No credits left on this ${providerLabel} account.`;
  }
  if (status === 'invalid_key') {
    return `This ${providerLabel} key was rejected.`;
  }
  if (status === 'rate_limited') {
    return 'Too many requests. Try again shortly.';
  }
  if (status === 'model_not_found') {
    return 'This model is not available for your key.';
  }
  const stripped = (rawMessage || '')
    .replace(/https:\/\/[^\s)]+/g, '')
    .replace(/^\s*(?:HTTP\s*)?\d{3}\s*[:\-–]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.,;:\s]+$/, '')
    .replace(/\s+(?:at|via|see)$/i, '')
    .trim();
  if (!stripped) return `${providerLabel} request failed.`;
  const firstSentence = stripped.split(/(?<=[.!?])\s+/)[0] || stripped;
  return firstSentence.length > 120 ? `${firstSentence.slice(0, 117).trim()}...` : `${firstSentence}.`;
}

