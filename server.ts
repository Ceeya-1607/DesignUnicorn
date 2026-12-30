import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { createServer as createViteServer } from 'vite';
import { runDeterministicAudit } from './server/analyzer.ts';
import { parseDesignBible } from './server/bibleParser.ts';
import {
  extractZipBuffer,
  extractZipRawBuffer,
  fetchGitHubRepoFreshness,
  fetchGitHubSourceFiles,
  listUserGitHubRepos,
} from './server/zipIngest.ts';
import {
  getCacheStats,
  listProviderModels,
  runOnDemandAiAnalysis,
  sanitizeAiError,
  testAiProviderConnection,
  type AiOperation,
} from './server/aiClient.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSession,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSession,
} from './server/oauthHelpers.ts';
import {
  buildBibleSystemPrompt,
  OFFICIAL_DESIGN_BIBLE_SOURCE,
  OFFICIAL_DESIGN_BIBLE_TEXT,
  OFFICIAL_DESIGN_BIBLE_TITLE,
} from './server/designBibleReference.ts';
import type { AssignedRuleInput, SourceFileInput } from './server/types.ts';
import { isValidAiProviderId } from './shared/aiModels.ts';
import { wrapUntrustedDataBlock } from './shared/untrustedPrompt.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_SCOPE = 'repo read:user';

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

const PORT = 3000;
const app = express();

app.set('trust proxy', 1);
app.use(cookieParser());
app.use(express.json({ limit: '22mb' }));

function checkPlaywrightAvailable(): { available: boolean; reason: string } {
  try {
    const output = execFileSync('which', ['chromium', 'chromium-browser', 'google-chrome'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    }).toString().trim();
    if (output) {
      return { available: false, reason: 'Chromium binary detected, but isolated sandbox execution of untrusted uploaded code is disabled on this host.' };
    }
  } catch {
    // No browser binary installed in container.
  }
  return {
    available: false,
    reason: 'Playwright browser binaries are not installed in this runtime container. Export the verification script to run against a staging URL inside an isolated container.',
  };
}

app.get('/api/health', (_req, res) => {
  const pw = checkPlaywrightAvailable();
  const ai = getCacheStats();
  res.json({
    status: 'ok',
    aiConfigured: ai.configured,
    aiProvider: ai.configured ? 'gemini' : 'none',
    aiModel: ai.model,
    aiCacheEntries: ai.entries,
    configuredProviders: ai.configuredProviders,
    playwrightAvailable: pw.available,
    playwrightReason: pw.reason,
    axeCoreInstalled: true,
    nodeVersion: process.version,
    officialBibleTitle: OFFICIAL_DESIGN_BIBLE_TITLE,
    githubOAuthConfigured: Boolean(process.env['GITHUB_CLIENT_ID'] && process.env['GITHUB_CLIENT_SECRET']),
  });
});

app.get('/api/auth/url', (_req, res) => {
  const clientId = process.env['GITHUB_CLIENT_ID'];
  if (!clientId || !process.env['GITHUB_CLIENT_SECRET']) {
    res.status(500).json({
      error: 'GitHub OAuth is not configured yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in Settings > Secrets.',
    });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_OPTIONS,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_SCOPE,
    state,
  });
  res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, error || 'Invalid OAuth state'));
    return;
  }

  try {
    const tokenResp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env['GITHUB_CLIENT_ID'] || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as { access_token?: string; error?: string; error_description?: string };
    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
    }

    let login: string | undefined;
    try {
      const userResp = await fetch('https://api.github.com/user', {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${tokenData.access_token}`,
          'User-Agent': 'DesignUnicorn-QA',
        },
      });
      if (userResp.ok) {
        const userJson = (await userResp.json()) as { login?: string };
        if (typeof userJson.login === 'string') login = userJson.login;
      }
    } catch {
      // Non-fatal: login display is optional.
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSession(sessionId, tokenData.access_token, login);
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('GitHub OAuth callback error:', err);
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'Token exchange failed'));
  }
});

app.get('/api/auth/status', (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSession(sid);
  res.json({
    connected: Boolean(session),
    login: session?.login || null,
    configured: Boolean(process.env['GITHUB_CLIENT_ID'] && process.env['GITHUB_CLIENT_SECRET']),
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSessionToken(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

app.get('/api/bible/official', (_req, res) => {
  res.json({
    title: OFFICIAL_DESIGN_BIBLE_TITLE,
    sourceName: OFFICIAL_DESIGN_BIBLE_SOURCE,
    rawText: OFFICIAL_DESIGN_BIBLE_TEXT,
  });
});

app.post(
  '/api/zip/extract-raw',
  express.raw({ type: 'application/octet-stream', limit: '16mb' }),
  (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Missing raw ZIP archive payload.' });
        return;
      }
      const result = extractZipRawBuffer(req.body);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to extract ZIP archive.';
      res.status(400).json({ error: message });
    }
  },
);

app.post('/api/zip/extract', (req, res) => {
  try {
    const { base64 } = req.body as { base64?: string };
    if (!base64 || typeof base64 !== 'string') {
      res.status(400).json({ error: 'Missing base64 ZIP archive payload.' });
      return;
    }
    const result = extractZipBuffer(base64);
    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to extract ZIP archive.';
    res.status(400).json({ error: message });
  }
});

app.get('/api/github/repos', async (req, res) => {
  try {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const accessToken = getSessionToken(sid) || undefined;
    if (!accessToken) {
      res.status(401).json({ error: 'Connect GitHub first to load your repositories.' });
      return;
    }
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const repos = await listUserGitHubRepos(accessToken);
    res.json({ repos });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to load GitHub repositories.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/github/info', async (req, res) => {
  try {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const accessToken = getSessionToken(sid) || undefined;
    if (accessToken && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const { repoUrl } = req.body as { repoUrl?: string };
    if (!repoUrl || typeof repoUrl !== 'string') {
      res.status(400).json({ error: 'Missing GitHub repository URL.' });
      return;
    }
    const info = await fetchGitHubRepoFreshness(repoUrl, accessToken);
    res.json(info);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to check GitHub repository dates.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/github/fetch', async (req, res) => {
  try {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const accessToken = getSessionToken(sid) || undefined;
    if (accessToken && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const { repoUrl } = req.body as { repoUrl?: string };
    if (!repoUrl || typeof repoUrl !== 'string') {
      res.status(400).json({ error: 'Missing GitHub repository URL.' });
      return;
    }
    const result = await fetchGitHubSourceFiles(repoUrl, accessToken);
    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to fetch GitHub repository.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/bible/parse', (req, res) => {
  try {
    const { rawText, sourceType } = req.body as { rawText?: string; sourceType?: string };
    if (!rawText || typeof rawText !== 'string') {
      res.status(400).json({ error: 'Provide Design Bible text to parse.' });
      return;
    }
    const bounded = rawText.slice(0, 200_000);
    const rules = parseDesignBible(bounded, sourceType || 'text');
    const conflictCount = rules.filter((r) => Boolean(r.conflictNote)).length;
    res.json({ rules, ruleCount: rules.length, conflictCount });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to parse Design Bible.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/audit/run', (req, res) => {
  try {
    const { files, rules } = req.body as {
      files?: SourceFileInput[];
      rules?: AssignedRuleInput[];
    };
    if (!Array.isArray(files) || files.length === 0) {
      res.status(400).json({ error: 'Upload source files before running an audit.' });
      return;
    }
    const pw = checkPlaywrightAvailable();
    const audit = runDeterministicAudit(files.slice(0, 150), Array.isArray(rules) ? rules : [], {
      playwrightAvailable: pw.available,
    });
    res.json(audit);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Audit execution failed.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/ai/models', async (req, res) => {
  const rawHeaderKey = req.get('x-provider-api-key');
  const userApiKey =
    typeof rawHeaderKey === 'string' && rawHeaderKey.trim().length > 0
      ? rawHeaderKey.trim()
      : undefined;
  try {
    const { provider } = req.body as { provider?: string };
    if (!isValidAiProviderId(provider)) {
      res.status(400).json({ ok: false, status: 'provider_error', models: [], message: 'Invalid AI provider.' });
      return;
    }
    const result = await listProviderModels({ provider, userApiKey });
    res.status(result.ok ? 200 : 400).json(result);
  } catch (error) {
    const message = sanitizeAiError(error, userApiKey);
    res.status(500).json({ ok: false, status: 'provider_error', models: [], message });
  }
});

app.post('/api/ai/test', async (req, res) => {
  const rawHeaderKey = req.get('x-provider-api-key');
  const userApiKey =
    typeof rawHeaderKey === 'string' && rawHeaderKey.trim().length > 0
      ? rawHeaderKey.trim()
      : undefined;
  try {
    const { provider, customModelId } = req.body as {
      provider?: string;
      customModelId?: string;
    };
    if (!isValidAiProviderId(provider)) {
      res.status(400).json({ ok: false, status: 'provider_error', message: 'Invalid AI provider.' });
      return;
    }
    const result = await testAiProviderConnection({
      provider,
      userApiKey,
      customModelId,
    });
    res.status(result.ok ? 200 : 400).json(result);
  } catch (error) {
    const message = sanitizeAiError(error, userApiKey);
    res.status(500).json({ ok: false, status: 'provider_error', message });
  }
});

app.post('/api/ai/analyze', async (req, res) => {
  const rawHeaderKey = req.get('x-provider-api-key');
  const userApiKey = typeof rawHeaderKey === 'string' && rawHeaderKey.trim().length > 0
    ? rawHeaderKey.trim()
    : undefined;
  try {
    const { operation, context, bypassCache, provider, customModelId } = req.body as {
      operation?: AiOperation;
      context?: string;
      bypassCache?: boolean;
      provider?: string;
      customModelId?: string;
    };
    const allowedOps: AiOperation[] = [
      'interpret-bible',
      'evaluate-hierarchy',
      'propose-alternatives',
      'generate-instructions',
    ];
    if (!operation || !allowedOps.includes(operation)) {
      res.status(400).json({ error: 'Invalid AI analysis operation.' });
      return;
    }
    if (provider !== undefined && !isValidAiProviderId(provider)) {
      res.status(400).json({ error: 'Invalid AI provider.' });
      return;
    }
    if (!context || typeof context !== 'string' || context.trim().length < 5) {
      res.status(400).json({ error: 'Provide context for on-demand AI analysis.' });
      return;
    }

    const systemMap: Record<AiOperation, string> = {
      'interpret-bible': buildBibleSystemPrompt(
        'You are a senior UI/UX design systems architect. Interpret the provided design guideline excerpt into concise, actionable design principles. For each principle, clearly classify it as REQUIRED, DEFAULT, or OPTIONAL—never mark every preference as mandatory. Preserve the original intent.',
      ),
      'evaluate-hierarchy': buildBibleSystemPrompt(
        'You are an independent UI/UX design QA evaluator. Evaluate the provided component excerpt and finding context strictly against the rules written in the Design Knowledge Reference below. Do NOT invent rules, thresholds, or unrequested design/animation tweaks that are not written in the reference. If the code satisfies the written rules, say so plainly and do not force extra changes. Never invent rendered screenshot observations.',
      ),
      'propose-alternatives': buildBibleSystemPrompt(
        'You are a principal product designer. Propose 1 to 3 concrete fix options strictly tied to the provided finding and written Design Bible rules (always respecting prefers-reduced-motion where motion applies). Do NOT add unrelated improvements or invented rules. Keep each option brief with exact CSS/JSX snippet and trade-offs. If no change is needed under the written rules, say so plainly.',
      ),
      'generate-instructions': buildBibleSystemPrompt(
        'You are a staff frontend engineer writing precise, copy-ready improvement instructions for an external coding agent. Follow the written Design Bible rules strictly—never exaggerate severity or invent rules not in the Bible. For EVERY item, explicitly state: File, Line, Reason, Recommended fix, and What must not break. Reference exact files, lines, expected outcomes, and minimal targeted changes based strictly on the provided items.',
      ),
    };

    const safeContext = wrapUntrustedDataBlock(
      operation === 'interpret-bible' ? 'uploaded_guidelines' : 'uploaded_project_context',
      context,
    );

    const result = await runOnDemandAiAnalysis({
      provider: isValidAiProviderId(provider) ? provider : 'gemini',
      customModelId,
      operation,
      systemInstruction: systemMap[operation],
      prompt: safeContext,
      userApiKey,
      bypassCache: Boolean(bypassCache),
    });

    res.json(result);
  } catch (error) {
    const message = sanitizeAiError(error, userApiKey);
    const status = message.includes('not configured') || message.includes('API key required') ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

app.post('/api/playwright/script', (req, res) => {
  const { targetUrl, projectName, viewports } = req.body as {
    targetUrl?: string;
    projectName?: string;
    viewports?: Array<{ name: string; width: number; height: number }>;
  };
  const safeUrl = typeof targetUrl === 'string' && /^https?:\/\//.test(targetUrl) ? targetUrl : 'http://localhost:3000';
  const safeName = (projectName || 'app').replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase();
  const profileList = Array.isArray(viewports) && viewports.length > 0
    ? viewports.slice(0, 6)
    : [
        { name: 'mobile', width: 390, height: 844 },
        { name: 'tablet', width: 768, height: 1024 },
        { name: 'desktop', width: 1440, height: 900 },
      ];

  const script = `// DesignUnicorn Verification Suite — ${safeName}
// Run inside an isolated container with: npm i -D @playwright/test @axe-core/playwright
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import fs from 'fs';

const TARGET_URL = ${JSON.stringify(safeUrl)};
const VIEWPORTS = ${JSON.stringify(profileList, null, 2)};

async function run() {
  fs.mkdirSync('./du-artifacts', { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const report = { url: TARGET_URL, capturedAt: new Date().toISOString(), viewports: [] };

  try {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: 'reduce' });
      const page = await context.newPage();
      await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });

      const layout = await page.evaluate(() => {
        const overflowX = document.documentElement.scrollWidth > window.innerWidth;
        const offscreen = Array.from(document.querySelectorAll('button, a, input, select'))
          .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).length;
        return { overflowX, offscreenInteractiveCount: offscreen, scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth };
      });

      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      const screenshotPath = \`./du-artifacts/${safeName}-\${vp.name}.png\`;
      await page.screenshot({ path: screenshotPath, fullPage: true });

      report.viewports.push({
        viewport: vp,
        screenshotPath,
        layout,
        axeViolations: axe.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length })),
      });
      await context.close();
    }
    fs.writeFileSync('./du-artifacts/report.json', JSON.stringify(report, null, 2));
    console.log('Saved DesignUnicorn report to ./du-artifacts/report.json');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
`;
  res.json({ script, filename: `designunicorn-verify-${safeName}.mjs` });
});

async function start() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== 'true' },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DesignUnicorn listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start DesignUnicorn server:', err);
  process.exit(1);
});
