import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runDeterministicAudit } from './analyzer.ts';
import { getCacheStats, runOnDemandAiAnalysis, sanitizeAiError, type AiSdkAdapters } from './aiClient.ts';
import { parseDesignBible } from './bibleParser.ts';
import { OFFICIAL_DESIGN_BIBLE_TEXT } from './designBibleReference.ts';
import { redactUserApiKey } from '../shared/aiModels.ts';
import { buildRuleCoverageSummary, classifyRuleCheckMode } from '../shared/ruleCoverage.ts';

describe('Multi-model AI routing, zero-storage API keys, and untrusted-data boundaries', () => {
  it('routes to gemini-helium, claude-opus-5-6, and gpt-6.3-astra with secret redaction and untrusted framing, never caching or logging user keys', async () => {
    const fakeGeminiKey = 'AIza' + 'SyFakeTestKeyForUnitTests9999999';
    const fakeAnthropicKey = 'sk-ant-' + 'api03-FakeAnthropicKey1234567890';
    const fakeOpenAiKey = 'sk-proj-' + 'FakeOpenAiKey1234567890abcdef';
    const stripeToken = 'sk_live_' + '51TestSecretValue999999';
    const leakedSecretInCode = `STRIPE_SECRET_KEY=${stripeToken}`;

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const captured: Array<{ provider: string; model: string; systemInstruction: string; input: string }> = [];
    const adapters: AiSdkAdapters = {
      callGemini: async (args) => {
        captured.push({ provider: 'gemini', model: args.model, systemInstruction: args.systemInstruction, input: args.input });
        return { text: `Gemini ok. Echoed ${args.apiKey} and ${leakedSecretInCode}` };
      },
      callAnthropic: async (args) => {
        captured.push({ provider: 'anthropic', model: args.model, systemInstruction: args.systemInstruction, input: args.input });
        return { text: `Claude ok. Echoed ${args.apiKey} and ${leakedSecretInCode}` };
      },
      callOpenAi: async (args) => {
        captured.push({ provider: 'openai', model: args.model, systemInstruction: args.systemInstruction, input: args.input });
        return { text: `OpenAI ok. Echoed ${args.apiKey} and ${leakedSecretInCode}` };
      },
    };

    try {
      const beforeCache = getCacheStats().entries;

      const geminiRes = await runOnDemandAiAnalysis(
        {
          provider: 'gemini',
          operation: 'evaluate-hierarchy',
          systemInstruction: 'Evaluate strictly against Bible.',
          prompt: `Code sample:\n${leakedSecretInCode}`,
          userApiKey: fakeGeminiKey,
        },
        adapters,
      );
      const claudeRes = await runOnDemandAiAnalysis(
        {
          provider: 'anthropic',
          operation: 'evaluate-hierarchy',
          systemInstruction: 'Evaluate strictly against Bible.',
          prompt: `Code sample:\n${leakedSecretInCode}`,
          userApiKey: fakeAnthropicKey,
        },
        adapters,
      );
      const openAiRes = await runOnDemandAiAnalysis(
        {
          provider: 'openai',
          operation: 'evaluate-hierarchy',
          systemInstruction: 'Evaluate strictly against Bible.',
          prompt: `Code sample:\n${leakedSecretInCode}`,
          userApiKey: fakeOpenAiKey,
        },
        adapters,
      );

      expect(geminiRes.model).toBe('gemini-helium');
      expect(claudeRes.model).toBe('claude-opus-5-6');
      expect(openAiRes.model).toBe('gpt-6.3-astra');

      // Zero cache entries added for user-supplied keys
      expect(getCacheStats().entries).toBe(beforeCache);

      for (const [res, key] of [
        [geminiRes, fakeGeminiKey],
        [claudeRes, fakeAnthropicKey],
        [openAiRes, fakeOpenAiKey],
      ] as const) {
        expect(res.cached).toBe(false);
        expect(res.content).not.toContain(key);
        expect(res.content).not.toContain(stripeToken);
        expect(res.cacheKey).not.toContain(key);
      }

      // All three providers receive untrusted-data framing and redacted inputs with zero key text
      expect(captured).toHaveLength(3);
      for (const call of captured) {
        expect(call.systemInstruction.toLowerCase()).toContain('untrusted');
        expect(call.input).toContain('<untrusted_data');
        expect(call.input).not.toContain(stripeToken);
        expect(call.input).not.toContain(fakeGeminiKey);
        expect(call.input).not.toContain(fakeAnthropicKey);
        expect(call.input).not.toContain(fakeOpenAiKey);
      }

      // Zero console logging of user keys
      const allLogs = [...logSpy.mock.calls, ...warnSpy.mock.calls, ...errorSpy.mock.calls]
        .flat()
        .join(' ');
      expect(allLogs).not.toContain(fakeGeminiKey);
      expect(allLogs).not.toContain(fakeAnthropicKey);
      expect(allLogs).not.toContain(fakeOpenAiKey);
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('propagates upstream errors with key redacted and never silently falls back to Gemini', async () => {
    const fakeAnthropicKey = 'sk-ant-' + 'api03-ShouldNeverLeakInError987654';
    const rawSkToken = 'sk-' + '1234567890abcdef';
    const geminiFallbackSpy = vi.fn(async () => ({ text: 'SHOULD NOT RUN' }));

    await expect(
      runOnDemandAiAnalysis(
        {
          provider: 'anthropic',
          operation: 'evaluate-hierarchy',
          systemInstruction: 'Evaluate strictly.',
          prompt: 'Check this button.',
          userApiKey: fakeAnthropicKey,
        },
        {
          callGemini: geminiFallbackSpy,
          callAnthropic: async () => {
            throw new Error(`401 invalid x-api-key: ${fakeAnthropicKey}`);
          },
        },
      ),
    ).rejects.toThrow(/401 invalid x-api-key: \[REDACTED_API_KEY\]/);

    expect(geminiFallbackSpy).not.toHaveBeenCalled();
    expect(sanitizeAiError(new Error(`Bad key ${fakeAnthropicKey}`), fakeAnthropicKey)).not.toContain(fakeAnthropicKey);
    expect(redactUserApiKey(`token ${rawSkToken} failed`)).toBe('token [REDACTED_API_KEY] failed');
  });

  it('never writes user API keys to localStorage, sessionStorage, cookies, or Firestore in client source', () => {
    const root = process.cwd();
    const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
    const aiViewSrc = fs.readFileSync(path.join(root, 'src/views/AiUsageView.tsx'), 'utf8');

    expect(aiViewSrc).toContain('type="password"');
    expect(aiViewSrc).toContain('autoComplete="off"');
    expect(aiViewSrc).toContain('Remove key');
    expect(aiViewSrc).toContain('Clears on refresh.');
    expect(aiViewSrc).not.toContain('localStorage');
    expect(aiViewSrc).not.toContain('sessionStorage');
    expect(aiViewSrc).not.toContain('document.cookie');

    expect(appSrc).not.toContain('sessionStorage');
    expect(appSrc).not.toContain('document.cookie');
    // Only non-secret keys are allowed in localStorage
    const lsMatches = Array.from(appSrc.matchAll(/localStorage\.setItem\(\s*['"]([^'"]+)['"]/g)).map((m) => m[1]);
    expect(lsMatches.every((k) => ['du-theme', 'du-ai-provider', 'du-last-auth-method', 'du-guest-mode'].includes(k))).toBe(true);
    expect(appSrc).toContain('setSessionApiKeys({})');
  });
});

describe('Official Design Bible rule parsing accuracy and honest rule coverage', () => {
  it('fixes false keyword matches (RULE-029 Goal-gradient, RULE-039 Drop the heading) and classifies every rule check mode', () => {
    const rules = parseDesignBible(OFFICIAL_DESIGN_BIBLE_TEXT, 'markdown');
    const goalGradient = rules.find((r) => /goal-gradient/i.test(r.title));
    expect(goalGradient).toBeDefined();
    expect(goalGradient?.automatedCheckId).toBe('');

    const dropHeading = rules.find((r) => /drop the heading/i.test(r.title));
    expect(dropHeading).toBeDefined();
    expect(dropHeading?.automatedCheckId).toBe('');

    const aiSlop = rules.find((r) => /sparkles|gradients|bento/i.test(r.originalWording) && r.automatedCheckId === 'generic-ai-signals');
    expect(aiSlop).toBeDefined();

    for (const r of rules) {
      expect(['automatic', 'ai_review', 'manual']).toContain(r.checkMode);
      expect(r.checkMode).toBe(classifyRuleCheckMode(r));
    }

    const withIds = rules.map((r, i) => ({ ...r, id: `r-${i}`, bibleId: 'official', status: 'active' as const }));
    const audit = runDeterministicAudit(
      [
        {
          path: 'src/app.css',
          language: 'css',
          size: 80,
          lineCount: 2,
          content: '.card-caption { color: #999999; background: #ffffff; }',
        },
      ],
      withIds,
    );

    const summary = audit.ruleCoverage!;
    expect(summary).toBeDefined();
    expect(summary.total).toBe(withIds.length);
    expect(summary.automaticTotal + summary.aiReviewCount + summary.manualCount).toBe(summary.total);
    expect(summary.notCheckedCount).toBe(summary.notChecked.length);

    // Every unchecked rule must NEVER appear as a finding or a pass
    const notCheckedIds = new Set(summary.notChecked.map((e) => e.ruleId).filter(Boolean));
    for (const f of audit.findings) {
      if (f.ruleId) {
        expect(notCheckedIds.has(f.ruleId)).toBe(false);
      }
    }

    // Recomputed summary matches server output deterministically
    const clientSummary = buildRuleCoverageSummary(withIds, audit.findings);
    expect(clientSummary).toEqual(summary);
  });

  it('provides a direct Code/Preview toggle above the contrast preview with no duplicate collapsed Show code row', () => {
    const root = process.cwd();
    const previewSrc = fs.readFileSync(path.join(root, 'src/components/ContrastVisualPreview.tsx'), 'utf8');
    const codeBlockSrc = fs.readFileSync(path.join(root, 'src/components/CodeComparisonBlock.tsx'), 'utf8');

    expect(previewSrc).toContain("viewMode === 'preview' ? 'Code' : 'Preview'");
    expect(previewSrc).not.toContain('Show code');
    expect(previewSrc).toContain('mobileSide={mobileTab}');
    expect(codeBlockSrc).toContain('mobileSide');
    expect(codeBlockSrc).toContain('onMobileSideChange');
  });
});
