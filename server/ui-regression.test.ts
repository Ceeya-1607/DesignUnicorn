import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { runDeterministicAudit } from './analyzer.ts';
import { computeMaxRippleRadius, resolveRippleOrigin, triggerThemeRipple } from '../src/lib/themeTransition';
import { SettingsView } from '../src/views/SettingsView';

describe('Theme ripple transition geometry & safety', () => {
  it('computes exact distance to farthest viewport corner from any click origin', () => {
    expect(computeMaxRippleRadius({ x: 0, y: 0 }, 300, 400)).toBe(500);
    expect(computeMaxRippleRadius({ x: 300, y: 400 }, 300, 400)).toBe(500);
    expect(computeMaxRippleRadius({ x: 150, y: 200 }, 300, 400)).toBe(250);
  });

  it('handles SSR / non-DOM calls gracefully without throwing', () => {
    expect(resolveRippleOrigin(null)).toEqual({ x: 0, y: 0 });
    let committed = false;
    triggerThemeRipple('dark', () => {
      committed = true;
    });
    expect(committed).toBe(true);
  });
});

describe('SettingsView cleanup & Back navigation', () => {
  it('renders only General and AI models & keys without Design System or Self-audit', () => {
    const html = renderToStaticMarkup(
      React.createElement(SettingsView, {
        theme: 'light',
        accountLabel: 'alex@example.com',
        isSignedIn: true,
        preferences: {
          userId: 'u1',
          displayName: 'Alex',
          email: 'alex@example.com',
          theme: 'light',
          aiEnabled: true,
          aiProvider: 'gemini',
          aiDailyTokenLimit: 25000,
          defaultViewport: 'mobile',
        },
        health: {
          status: 'ok',
          aiConfigured: true,
          aiProvider: 'gemini',
          aiModel: 'gemini-2.5-flash',
          aiCacheEntries: 0,
          playwrightAvailable: false,
          playwrightReason: 'not installed',
          axeCoreInstalled: true,
          nodeVersion: 'v22',
          githubOAuthConfigured: false,
        },
        logs: [],
        selectedAiProvider: 'gemini',
        sessionApiKeys: {},
        onSelectAiProvider: () => {},
        onSetSessionApiKey: () => {},
        onRemoveSessionApiKey: () => {},
        resetSignal: 0,
        onToggleTheme: () => {},
        onSignOutOrIn: async () => {},
        onOpenLegal: () => {},
        onSavePreferences: async () => {},
      }),
    );

    expect(html).toContain('General');
    expect(html).toContain('AI models &amp; keys');
    expect(html).not.toContain('Design System');
    expect(html).not.toContain('Self-audit');
  });

  it('resets mobileSection directly in closeMobileSection instead of relying solely on window.history.back()', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/views/SettingsView.tsx'), 'utf8');
    const closeMatch = src.match(/const closeMobileSection = \(\) => \{[\s\S]*?\n  \};/);
    expect(closeMatch).not.toBeNull();
    expect(closeMatch![0]).toContain('setMobileSection(null)');
    expect(src).toContain('aria-label="Back to settings"');
  });
});

describe('Login branding, AmbientBackground canvas, and auth fail-safe', () => {
  it('includes authentic 4-color Google G SVG, email icon, AmbientBackground, and auth timeout fail-safe', () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSrc).toContain('function GoogleBrandLogo');
    expect(appSrc).toContain('#4285F4');
    expect(appSrc).toContain('#34A853');
    expect(appSrc).toContain('#FBBC05');
    expect(appSrc).toContain('#EA4335');
    expect(appSrc).toContain('function EmailEnvelopeIcon');
    expect(appSrc).toContain('Continue with Google');
    expect(appSrc).toContain('Continue with email');
    expect(appSrc).toContain('<AmbientBackground');
    expect(appSrc).toContain('fallbackTimer');
    expect(appSrc).toContain('handleToggleTheme(e)');

    const cssSrc = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
    expect(cssSrc).toContain('::view-transition-new(root)');
    expect(cssSrc).toContain('::view-transition-old(root)');
  });

  it('uses open-source Vanta.js FOG only on the Login screen in both light and dark modes', () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    const mountMatches = appSrc.match(/<AmbientBackground\b/g) || [];
    expect(mountMatches).toHaveLength(1);

    const bgSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AmbientBackground.tsx'), 'utf8');
    expect(bgSrc).toContain("vanta/dist/vanta.fog.min");
    expect(bgSrc).toContain("from 'three'");
    expect(bgSrc).toContain('prefers-reduced-motion');
    expect(bgSrc).toContain("theme === 'dark'");
    expect(bgSrc).toContain('0xeef0f4');
    expect(bgSrc).toContain('0x0b0e13');
    expect(bgSrc).not.toContain('requestAnimationFrame');

    const uiSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ui.tsx'), 'utf8');
    expect(uiSrc).toContain('--du-dialog-origin-x');
    expect(uiSrc).toContain('--du-dialog-origin-y');
    expect(uiSrc).toContain('originTracker');
  });

  it('keeps edited views clean of shared button state, pulse classes, and star icons', () => {
    const targets = [
      'src/components/AmbientBackground.tsx',
      'src/components/ContrastVisualPreview.tsx',
      'src/components/VibeCodedSection.tsx',
      'src/views/SettingsView.tsx',
      'src/views/ProjectsView.tsx',
      'src/views/DesignBiblesView.tsx',
      'src/views/AiUsageView.tsx',
    ];
    const inputs = targets.map((rel) => {
      const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      expect(content).not.toContain('animate-pulse');
      expect(content).not.toMatch(/name=["']star["']/);
      return {
        path: rel,
        language: 'tsx',
        size: content.length,
        lineCount: content.split('\n').length,
        content,
      };
    });

    const check = runDeterministicAudit(inputs);
    expect(check.findings.some((f) => f.description.includes('sibling buttons'))).toBe(false);
    expect(check.findings.some((f) => f.description.includes('reuse the identical `copiedKey'))).toBe(false);
  });
});

describe('ProjectDetailView file source priority & repo-over-ZIP notice', () => {
  it('shows the active file source, prioritizes GitHub repo when connected/configured, demotes ZIP, and confirms switching from ZIP to repo', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/views/ProjectDetailView.tsx'), 'utf8');

    // Active source summary & labels
    expect(src).toContain('Current source:');
    expect(src).toContain('activeSourceLabel');
    expect(src).toContain("'GitHub repo'");
    expect(src).toContain("'GitHub repo (not pulled yet)'");
    expect(src).toContain("'GitHub connected'");
    expect(src).toContain("'Loading files...'");
    expect(src).toContain("'ZIP file'");
    expect(src).toContain('Main source');

    // Start your first check recognizes connected GitHub account & un-pulled repo URL
    expect(src).toContain("'Pull repo files'");
    expect(src).toContain("'Import a GitHub repo'");
    expect(src).toContain("'Import repo'");
    expect(src).toContain('Choose a GitHub repository');
    expect(src).toContain('/api/github/repos');

    // Repo-first ordering & collapsed ZIP fallback when repo is connected or configured
    expect(src).toContain('const repoIsPrimary = hasGithubRepoSource || githubAuth.connected;');
    expect(src).toContain('if (repoIsPrimary)');
    expect(src).toContain('Upload ZIP instead');
    expect(src).toContain('Pull latest');

    // Notice & confirmation when connecting/importing a repo while a ZIP source is loaded
    expect(src).toContain('hasZipSourceRef');
    expect(src).toContain('Your ZIP file is still loaded');
    expect(src).toContain('Switch source to GitHub repo?');
    expect(src).toContain('Keep ZIP');
    expect(src).toContain('Use GitHub repo');
    expect(src).toContain('stays up to date as you push changes');

    // Keep ZIP file input mounted regardless of collapse state and avoid invalid icon names
    expect(src).not.toContain("'file-zip'");
    expect(src).not.toContain('animate-pulse');
    expect(src).not.toMatch(/name=["']star["']/);

    // Design Check & Vibe Check centered underneath Design rules; 3 tabs only (no vibe tab)
    expect(src).toContain('Design Check');
    expect(src).toContain('Vibe Check');
    expect(src).not.toContain('>Run audit<');
    expect(src).not.toContain('<TabsTrigger value="vibe">');

    // Server route & helper exist
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
    expect(serverSrc).toContain("app.get('/api/github/repos'");
    expect(serverSrc).toContain('listUserGitHubRepos');
  });
});

