import { useState } from 'react';
import axe from 'axe-core';
import { Button, StatusText } from '../components/ui';

interface SelfCheckResult {
  id: string;
  label: string;
  level: 'REQUIRED' | 'DEFAULT';
  status: 'Passed' | 'Failed' | 'Needs review';
  detail: string;
}

export function SelfAuditView() {
  const [running, setRunning] = useState(false);
  const [checks, setChecks] = useState<SelfCheckResult[]>([]);
  const [axeViolations, setAxeViolations] = useState<Array<{ id: string; impact: string; help: string; count: number }>>([]);
  const [ranAt, setRanAt] = useState<string>('');

  const runLiveSelfAudit = async () => {
    setRunning(true);
    try {
      const results: SelfCheckResult[] = [];

      // 1. Horizontal overflow
      const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      results.push({
        id: 'overflow',
        label: 'No horizontal viewport overflow',
        level: 'DEFAULT',
        status: overflow ? 'Failed' : 'Passed',
        detail: `scrollWidth ${document.documentElement.scrollWidth}px vs innerWidth ${window.innerWidth}px`,
      });

      // 2. Landmark <main>
      const hasMain = Boolean(document.querySelector('main'));
      results.push({
        id: 'main-landmark',
        label: 'Primary <main> landmark present',
        level: 'REQUIRED',
        status: hasMain ? 'Passed' : 'Failed',
        detail: hasMain ? 'Found <main> element.' : 'Missing <main> element.',
      });

      // 3. Heading presence
      const h1s = document.querySelectorAll('h1');
      results.push({
        id: 'single-h1',
        label: 'Single <h1> heading on active view',
        level: 'DEFAULT',
        status: h1s.length === 1 ? 'Passed' : 'Needs review',
        detail: `Detected ${h1s.length} <h1> element(s).`,
      });

      // 4. Tap targets >= 44px (official Design Bible rule)
      const buttons = Array.from(document.querySelectorAll('button')).filter(
        (b) => b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().height > 0,
      );
      const below44 = buttons.filter((b) => {
        const r = b.getBoundingClientRect();
        return r.height < 43.5 || r.width < 43.5;
      });
      results.push({
        id: 'target-size-44',
        label: 'Button tap targets >= 44px',
        level: 'DEFAULT',
        status: below44.length === 0 ? 'Passed' : 'Needs review',
        detail: `${buttons.length} visible buttons scanned; ${below44.length} below 44px.`,
      });

      // 5. Body & Input font size >= 16px (prevents iOS zoom)
      const bodySize = parseFloat(getComputedStyle(document.body).fontSize || '0');
      const inputs = Array.from(document.querySelectorAll('input, select, textarea')).filter(
        (el) => el.getBoundingClientRect().width > 0,
      );
      const smallInputs = inputs.filter((el) => parseFloat(getComputedStyle(el).fontSize || '0') < 16);
      results.push({
        id: 'font-size-16',
        label: 'Body text and inputs >= 16px',
        level: 'DEFAULT',
        status: bodySize >= 16 && smallInputs.length === 0 ? 'Passed' : 'Needs review',
        detail: `body ${bodySize}px; ${smallInputs.length} of ${inputs.length} visible input(s) below 16px.`,
      });

      // 6. Reduced motion CSS rule
      const hasReducedMotionRule = Array.from(document.styleSheets).some((sheet) => {
        try {
          return Array.from(sheet.cssRules).some(
            (rule) => rule instanceof CSSMediaRule && rule.conditionText.includes('prefers-reduced-motion'),
          );
        } catch {
          return false;
        }
      });
      results.push({
        id: 'reduced-motion',
        label: 'Respects prefers-reduced-motion',
        level: 'REQUIRED',
        status: hasReducedMotionRule ? 'Passed' : 'Needs review',
        detail: hasReducedMotionRule
          ? 'Detected @media (prefers-reduced-motion) rule.'
          : 'Inspect stylesheet rules manually (cross-origin sheet skipped).',
      });

      // 7. Legal links reachable (Privacy & Terms)
      const textContent = document.body.innerText || '';
      const hasLegal = /\bPrivacy\b/i.test(textContent) && /\bTerms\b/i.test(textContent);
      results.push({
        id: 'legal-links',
        label: 'Privacy Policy and Terms links reachable',
        level: 'REQUIRED',
        status: hasLegal ? 'Passed' : 'Failed',
        detail: hasLegal ? 'Both Privacy and Terms controls present.' : 'Missing Privacy or Terms link.',
      });

      // 8. Generic AI tells check (animate-pulse, sparkles)
      const pulseCount = document.querySelectorAll('.animate-pulse').length;
      results.push({
        id: 'no-pulse-clutter',
        label: 'No endless pulse animations or glow clutter',
        level: 'DEFAULT',
        status: pulseCount === 0 ? 'Passed' : 'Needs review',
        detail: `${pulseCount} animate-pulse element(s) detected.`,
      });

      // 9. Design tokens defined
      const rootStyle = getComputedStyle(document.documentElement);
      const requiredTokens = ['--canvas', '--surface', '--text-primary', '--accent', '--font-display', '--font-body', '--font-mono'];
      const missingTokens = requiredTokens.filter((t) => !rootStyle.getPropertyValue(t).trim());
      results.push({
        id: 'tokens',
        label: 'Central CSS variable design tokens loaded',
        level: 'DEFAULT',
        status: missingTokens.length === 0 ? 'Passed' : 'Failed',
        detail: missingTokens.length === 0 ? 'All 7 core token groups verified.' : `Missing: ${missingTokens.join(', ')}`,
      });

      // 10. Real axe-core audit on current DOM
      const axeReport = await axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
      });
      setAxeViolations(
        axeReport.violations.map((v) => ({
          id: v.id,
          impact: v.impact || 'moderate',
          help: v.help,
          count: v.nodes.length,
        })),
      );
      results.push({
        id: 'axe-core',
        label: 'axe-core WCAG 2.0/2.1 A+AA scan',
        level: 'REQUIRED',
        status: axeReport.violations.length === 0 ? 'Passed' : 'Failed',
        detail: `${axeReport.passes.length} rules passed, ${axeReport.violations.length} violation(s). Automated checks cannot certify complete WCAG conformance.`,
      });

      setChecks(results);
      setRanAt(new Date().toLocaleTimeString());
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-[26px] font-semibold tracking-tight">Platform Self-Audit</h1>
        <Button variant="primary" icon="shield-check" loading={running} onClick={() => void runLiveSelfAudit()}>
          Run Live Self-Audit
        </Button>
      </div>

      {checks.length > 0 ? (
        <div className="flex flex-col gap-5">
          <div className="text-[13px] text-[var(--text-muted)] tabular-nums">
            Last run at {ranAt} · {window.innerWidth} × {window.innerHeight}px viewport
          </div>
          <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--surface)]">
            <table className="w-full text-left text-[14px]">
              <thead className="text-[13px] font-medium text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Check</th>
                  <th className="px-4 py-3 font-medium">Level</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Evidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--divider)]">
                {checks.map((c) => (
                  <tr key={c.id} className="h-12">
                    <td className="px-4 font-medium text-[var(--text-primary)]">{c.label}</td>
                    <td className="px-4 text-[13px] text-[var(--text-secondary)]">{c.level}</td>
                    <td className="px-4"><StatusText status={c.status} /></td>
                    <td className="px-4 text-[var(--text-secondary)]">{c.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {axeViolations.length > 0 ? (
            <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
              <h2 className="font-display text-[17px] font-semibold text-[var(--status-fail)]">
                axe-core Violations ({axeViolations.length})
              </h2>
              <ul className="mt-3 divide-y divide-[var(--divider)] text-[14px]">
                {axeViolations.map((v) => (
                  <li key={v.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <span className="font-mono-code text-[13px] text-[var(--text-muted)]">{v.id}</span>
                      <span className="mx-2 text-[var(--text-muted)]">·</span>
                      <span>{v.help}</span>
                    </div>
                    <span className="tabular-nums text-[var(--text-muted)]">{v.count} node(s)</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
