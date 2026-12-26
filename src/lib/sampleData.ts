export interface RawSourceFile {
  path: string;
  language: string;
  size: number;
  lineCount: number;
  content: string;
}

function makeFile(path: string, language: string, content: string): RawSourceFile {
  return {
    path,
    language,
    size: new TextEncoder().encode(content).length,
    lineCount: content.split(/\r?\n/).length,
    content,
  };
}

/**
 * Real miniature React/CSS/HTML application source bundle that users can
 * explicitly load to test the deterministic analysis engine on real code.
 */
export const SAMPLE_PROJECT_FILES: RawSourceFile[] = [
  makeFile(
    'index.html',
    'html',
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>LedgerFlow Billing Console</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`,
  ),
  makeFile(
    'src/styles.css',
    'css',
    `:root {
  --bg-canvas: #f7f8fa;
  --bg-panel: #ffffff;
  --brand-accent: #1d4ed8;
  --brand-primary-copy: #1d4ed8;
  --unused-legacy-tint: #93c5fd;
  --unused-old-surface: #fafafa;
  --unused-banner-tone: #eef2ff;
  --unused-chip-bg: #e2e8f0;
}

body {
  background: #f7f8fa;
  color: #111827;
  font-family: 'Inter', sans-serif;
  margin: 0;
}

.heading-display {
  font-family: 'Poppins', sans-serif;
  padding: 13px 19px;
}

.card-caption {
  font-family: 'Lato', sans-serif;
  color: #9ca3af;
  background: #ffffff;
  padding: 10px 14px;
  border-radius: 7px;
}

.metric-value {
  font-family: 'JetBrains Mono', monospace;
  font-family: 'Source Code Pro', monospace;
  color: #64748b;
  background: #e2e8f0;
  border-radius: 13px;
}

.promo-tag {
  background: #fef3c7;
  color: #fbbf24;
  border-radius: 18px;
  margin-top: 7px;
}

.toolbar-btn {
  border-radius: 5px;
  padding: 6px 11px;
  color: #121212;
}

.legacy-chip {
  background: #ff00aa;
  color: #00ccff;
  border-radius: 22px;
}

.extra-palette {
  border-color: #112233;
  outline-color: #223344;
  fill: #334455;
  stroke: #445566;
  accent-color: #556677;
  caret-color: #667788;
  text-decoration-color: #778899;
  box-shadow: 0 2px 4px #8899aa;
}`,
  ),
  makeFile(
    'src/App.tsx',
    'tsx',
    `import React, { useEffect, useState } from 'react';

export function App() {
  const [invoices, setInvoices] = useState<Array<{ id: string; customer: string; total: number }>>([]);

  useEffect(() => {
    fetch('/api/invoices')
      .then((res) => res.json())
      .then((data) => setInvoices(data));
  }, []);

  return (
    <div>
      <div>
        <div>
          <div>
            <div>
              <div>
                <div>
                  <header>
                    <img src="/logo.png" width={32} height={32} />
                    <button className="h-6 w-6 p-1">
                      <svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 6h16" /></svg>
                    </button>
                    <input type="text" placeholder="Search invoices" />
                  </header>
                  <div onClick={() => console.log('Open invoice')}>
                    {invoices.map((inv) => (
                      <div key={inv.id} className="rounded-xl">
                        <span>{inv.customer}</span>
                        <span>{inv.total}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}`,
  ),
];

export const SAMPLE_DESIGN_BIBLE = `# Interface Engineering Standards

## Accessibility
- All normal text color pairs must maintain a minimum WCAG AA contrast ratio of 4.5:1 against their background.
- Every image element must provide meaningful alternative text or an explicit empty alt attribute when decorative.
- Interactive buttons and form inputs must declare an accessible name via visible text, associated label, or aria-label.
- Interactive touch targets should measure at least 40px by 40px on desktop and 44px on mobile.
- Non-semantic elements such as div or span must never replace native button controls for clickable actions.

## Typography & Hierarchy
- Limit interface typography to a maximum of 3 font families: one display face, one body face, and one monospace face.
- Numeric tables and metrics should apply tabular numerals for vertical column alignment.
- Avoid excessive container nesting or wrapping cards inside cards across dashboard screens.

## Spacing & Tokens
- Spacing declarations must follow a 4px grid rhythm across margins, padding, and flex gaps.
- Repeated colors should be defined as centralized CSS custom properties rather than scattered raw hex literals.
- Consider optional high-density table views for power users working with large invoice lists.
- Keep corner radii consistent across components using a restrained 3 to 4 value scale.

## Responsive & States
- Application layouts must define responsive breakpoints for mobile, tablet, and desktop viewports.
- Asynchronous data views should explicitly implement loading, empty, and error states.
`;
