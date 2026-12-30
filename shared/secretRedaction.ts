export interface SecretRedactionResult {
  masked: string;
  count: number;
  kinds: string[];
}

const PLACEHOLDER_VALUE_RE =
  /^(?:your[_-]?|my[_-]?|example|placeholder|changeme|change[_-]?me|dummy|sample|replace[_-]?me|todo|xxx+|\*+|<[^>]+>|\[REDACTED[^\]]*\]|process\.env\.|import\.meta\.env\.|\$\{[^}]+\}|\$[A-Z0-9_]+|enter\b|invalid\b|missing\b|incorrect\b|forgot\b|reset\b|confirm\b|required\b|minimum\b|must\s+be\b)/i;

function isSafeNonSecretValue(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed || trimmed.length < 8) return true;
  if (PLACEHOLDER_VALUE_RE.test(trimmed)) return true;
  if (trimmed.startsWith('--') || trimmed.startsWith('var(') || /^#[0-9a-f]{3,8}$/i.test(trimmed)) return true;
  if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(trimmed)) return true;
  return false;
}

/**
 * Detects and masks likely API keys, tokens, private keys, JWTs, credentialed URLs,
 * and hardcoded secret/password assignments. Preserves line counts so file line numbers do not shift.
 */
export function maskSecrets(input: string): SecretRedactionResult {
  if (!input) return { masked: input, count: 0, kinds: [] };

  let out = input;
  let count = 0;
  const kindsSet = new Set<string>();

  const track = (kind: string) => {
    count += 1;
    kindsSet.add(kind);
  };

  // 1. Multi-line or single-line PEM private key blocks (preserve newline count)
  out = out.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    (match) => {
      track('private-key');
      const nlCount = (match.match(/\n/g) || []).length;
      if (nlCount === 0) return '[REDACTED_PRIVATE_KEY]';
      return ['[REDACTED_PRIVATE_KEY]', ...Array.from({ length: nlCount }, () => '[REDACTED]')].join('\n');
    },
  );

  // 2. Credentialed URLs (postgres://user:pass@host, https://user:token@host)
  out = out.replace(
    /((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|https?|ftp):\/\/)([^\s:@/'"`\\]+):([^\s@/'"`\\]+)@/gi,
    (full, scheme: string, user: string, pass: string) => {
      if (user === '[REDACTED_USER]' || pass.startsWith('[REDACTED')) return full;
      track('credential-url');
      return `${scheme}[REDACTED_USER]:[REDACTED_SECRET]@`;
    },
  );

  // 3. Well-known provider tokens & API keys
  out = out.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, () => {
    track('google-api-key');
    return '[REDACTED_GOOGLE_API_KEY]';
  });

  out = out.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, () => {
    track('github-token');
    return '[REDACTED_GITHUB_TOKEN]';
  });

  out = out.replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, () => {
    track('github-token');
    return '[REDACTED_GITHUB_TOKEN]';
  });

  out = out.replace(/\bglpat-[A-Za-z0-9_-]{16,}\b/g, () => {
    track('gitlab-token');
    return '[REDACTED_GITLAB_TOKEN]';
  });

  out = out.replace(/\b(?:AKIA|ASIA|AROA|AIDA)[0-9A-Z]{16}\b/g, () => {
    track('aws-key');
    return '[REDACTED_AWS_KEY_ID]';
  });

  out = out.replace(/\b(?:sk|pk|rk)_(?:live|test)_[0-9A-Za-z]{12,}\b/g, () => {
    track('stripe-key');
    return '[REDACTED_STRIPE_KEY]';
  });

  out = out.replace(/\bwhsec_[0-9A-Za-z]{16,}\b/g, () => {
    track('stripe-webhook-secret');
    return '[REDACTED_STRIPE_WEBHOOK_SECRET]';
  });

  out = out.replace(/\bsk-(?:proj-|ant-[A-Za-z0-9-]+-)?[A-Za-z0-9_-]{20,}\b/g, () => {
    track('api-key');
    return '[REDACTED_API_KEY]';
  });

  out = out.replace(/\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/g, () => {
    track('sendgrid-key');
    return '[REDACTED_SENDGRID_KEY]';
  });

  out = out.replace(/\b(?:sbp|hf|npm)_[A-Za-z0-9]{20,}\b/g, () => {
    track('provider-token');
    return '[REDACTED_TOKEN]';
  });

  out = out.replace(/\bpypi-[A-Za-z0-9_-]{20,}\b/g, () => {
    track('pypi-token');
    return '[REDACTED_TOKEN]';
  });

  out = out.replace(/\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, () => {
    track('slack-token');
    return '[REDACTED_SLACK_TOKEN]';
  });

  out = out.replace(
    /https:\/\/hooks\.slack\.com\/services\/T[A-Za-z0-9_]+\/B[A-Za-z0-9_]+\/[A-Za-z0-9_]+/g,
    () => {
      track('slack-webhook');
      return 'https://hooks.slack.com/services/[REDACTED_SLACK_WEBHOOK]';
    },
  );

  // 4. JWTs (3 dot-separated base64url parts starting with eyJ)
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, () => {
    track('jwt');
    return '[REDACTED_JWT]';
  });

  // 5. Authorization headers & Bearer tokens
  out = out.replace(
    /(\bAuthorization\s*[:=]\s*['"`]?(?:Bearer|Basic|Token)\s+)([A-Za-z0-9._~+/=-]{12,})/gi,
    (full, prefix: string, tok: string) => {
      if (tok.startsWith('[REDACTED')) return full;
      track('auth-header');
      return `${prefix}[REDACTED_TOKEN]`;
    },
  );

  out = out.replace(/\b(Bearer\s+)([A-Za-z0-9._~+/=-]{20,})\b/g, (full, prefix: string, tok: string) => {
    if (tok.startsWith('[REDACTED')) return full;
    track('bearer-token');
    return `${prefix}[REDACTED_TOKEN]`;
  });

  // 6. Quoted secret / key / password assignments in JS, TS, JSON, etc.
  out = out.replace(
    /(\b(?:api[_-]?key|secret[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|auth[_-]?token|private[_-]?key|signing[_-]?secret|webhook[_-]?secret|jwt[_-]?secret|session[_-]?secret|db[_-]?password|database[_-]?password|aws[_-]?secret[_-]?access[_-]?key|gemini[_-]?api[_-]?key|openai[_-]?api[_-]?key|password|passwd|secret)\s*['"]?\s*[:=]\s*(['"`]))([^'"`\n]{8,})(\2)/gi,
    (full, prefix: string, quote: string, val: string) => {
      if (isSafeNonSecretValue(val)) return full;
      track('secret-assignment');
      return `${prefix}[REDACTED_SECRET]${quote}`;
    },
  );

  // 7. Unquoted .env / config key=value assignments
  out = out.replace(
    /^([ \t]*(?:export[ \t]+)?[A-Z0-9_]*(?:API_KEY|SECRET_KEY|SECRET|ACCESS_TOKEN|REFRESH_TOKEN|AUTH_TOKEN|PRIVATE_KEY|PASSWORD|PASSWD|CLIENT_SECRET|WEBHOOK_SECRET|SIGNING_KEY|DATABASE_URL)[ \t]*=[ \t]*)([^\s#'"`\r\n][^\s#\r\n]{7,})/gm,
    (full, prefix: string, val: string) => {
      if (isSafeNonSecretValue(val)) return full;
      track('env-secret');
      return `${prefix}[REDACTED_SECRET]`;
    },
  );

  return {
    masked: out,
    count,
    kinds: Array.from(kindsSet),
  };
}

export function redactSecrets(input: string): string {
  return maskSecrets(input).masked;
}
