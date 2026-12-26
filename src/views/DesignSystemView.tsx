import { useMemo, useState } from 'react';
import { BUNDLED_ICON_NAMES, Icon } from '../components/Icon';
import { Button, Input, Select, StatusText, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui';

const COLOR_TOKENS = [
  { name: '--canvas', role: 'App Canvas (60%)' },
  { name: '--surface', role: 'Primary Surface (30%)' },
  { name: '--surface-subtle', role: 'Subtle Control Fill' },
  { name: '--surface-active', role: 'Active Segment' },
  { name: '--accent', role: 'Action Accent (10%)' },
  { name: '--status-pass', role: 'Passed / Approved' },
  { name: '--status-fail', role: 'Failed / Critical' },
  { name: '--status-warn', role: 'Needs Review / High' },
];

const SPACING_TOKENS = [4, 8, 12, 16, 20, 24, 32, 40, 48];
const RADIUS_TOKENS = [
  { name: '--radius-sm', px: '4px' },
  { name: '--radius-md', px: '6px' },
  { name: '--radius-lg', px: '8px' },
  { name: '--radius-xl', px: '10px' },
];

export function DesignSystemView() {
  const [iconQuery, setIconQuery] = useState('');
  const [previewFont, setPreviewFont] = useState('var(--font-display)');
  const [previewWeight, setPreviewWeight] = useState('600');
  const [previewSize, setPreviewSize] = useState('28');
  const [previewLineHeight, setPreviewLineHeight] = useState('1.25');
  const [sampleSwitch, setSampleSwitch] = useState(true);

  const filteredIcons = useMemo(() => {
    const q = iconQuery.trim().toLowerCase();
    if (!q) return BUNDLED_ICON_NAMES;
    return BUNDLED_ICON_NAMES.filter((name) => name.toLowerCase().includes(q));
  }, [iconQuery]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-display text-[26px] font-semibold tracking-tight">Design System</h1>

      <Tabs defaultValue="tokens">
        <TabsList>
          <TabsTrigger value="tokens">Tokens</TabsTrigger>
          <TabsTrigger value="typography">Typography</TabsTrigger>
          <TabsTrigger value="icons">Icons ({BUNDLED_ICON_NAMES.length})</TabsTrigger>
          <TabsTrigger value="components">Components</TabsTrigger>
        </TabsList>

        <TabsContent value="tokens" className="mt-5 flex flex-col gap-6">
          <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {COLOR_TOKENS.map((t) => (
              <div key={t.name} className="rounded-[var(--radius-lg)] bg-[var(--surface)] overflow-hidden">
                <div className="h-16 w-full" style={{ backgroundColor: `var(${t.name})` }} />
                <div className="p-3">
                  <div className="font-mono-code text-[12px] text-[var(--text-primary)]">{t.name}</div>
                  <div className="text-[12px] text-[var(--text-muted)]">{t.role}</div>
                </div>
              </div>
            ))}
          </section>

          <section className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-col gap-3">
            <h2 className="font-display text-[16px] font-semibold">Spacing Scale (4px Base Grid)</h2>
            <div className="flex flex-col gap-2">
              {SPACING_TOKENS.map((px) => (
                <div key={px} className="flex items-center gap-4 text-[12px] font-mono-code">
                  <span className="w-12 text-right text-[var(--text-muted)]">{px}px</span>
                  <div className="h-3 rounded-[2px] bg-[var(--accent)]" style={{ width: `${px * 4}px` }} />
                </div>
              ))}
            </div>
          </section>

          <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {RADIUS_TOKENS.map((r) => (
              <div key={r.name} className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-4 flex flex-col items-start gap-3">
                <div
                  className="h-12 w-full bg-[var(--surface-subtle)]"
                  style={{ borderRadius: `var(${r.name})` }}
                />
                <div className="font-mono-code text-[12px]">{r.name} · {r.px}</div>
              </div>
            ))}
          </section>
        </TabsContent>

        <TabsContent value="typography" className="mt-5 flex flex-col gap-5">
          <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] text-[var(--text-muted)]">Family</span>
              <Select
                ariaLabel="Preview font family"
                value={previewFont}
                onValueChange={setPreviewFont}
                options={[
                  { value: 'var(--font-display)', label: 'Manrope (Display)' },
                  { value: 'var(--font-body)', label: 'DM Sans (Body)' },
                  { value: 'var(--font-mono)', label: 'IBM Plex Mono' },
                ]}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] text-[var(--text-muted)]">Weight</span>
              <Select
                ariaLabel="Preview font weight"
                value={previewWeight}
                onValueChange={setPreviewWeight}
                options={[
                  { value: '400', label: '400 Regular' },
                  { value: '500', label: '500 Medium' },
                  { value: '600', label: '600 SemiBold' },
                  { value: '700', label: '700 Bold' },
                ]}
              />
            </div>
            <div className="flex flex-col gap-1.5 w-28">
              <span className="text-[12px] text-[var(--text-muted)]">Size (px)</span>
              <Input
                type="number"
                min={12}
                max={64}
                value={previewSize}
                onChange={(e) => setPreviewSize(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5 w-28">
              <span className="text-[12px] text-[var(--text-muted)]">Line height</span>
              <Input
                type="number"
                step={0.05}
                min={1}
                max={2.2}
                value={previewLineHeight}
                onChange={(e) => setPreviewLineHeight(e.target.value)}
              />
            </div>
          </div>

          <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-6">
            <p
              style={{
                fontFamily: previewFont,
                fontWeight: Number(previewWeight),
                fontSize: `${previewSize}px`,
                lineHeight: Number(previewLineHeight),
              }}
              className="text-[var(--text-primary)]"
            >
              Design quality verified with deterministic evidence. 0123456789
            </p>
          </div>
        </TabsContent>

        <TabsContent value="icons" className="mt-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Icon name="search" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <Input
                aria-label="Search bundled icons"
                placeholder="Search Tabler icons"
                value={iconQuery}
                onChange={(e) => setIconQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            <span className="text-[12px] text-[var(--text-muted)]">
              Locally bundled @iconify-json/tabler (MIT License)
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-6">
            {filteredIcons.map((name) => (
              <div
                key={name}
                className="flex flex-col items-center gap-2 rounded-[var(--radius-md)] bg-[var(--surface)] px-3 py-4 text-center"
              >
                <Icon name={name} size={20} className="text-[var(--text-primary)]" />
                <span className="font-mono-code text-[12px] text-[var(--text-muted)] truncate w-full">{name}</span>
              </div>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="components" className="mt-5 flex flex-col gap-4">
          <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-col gap-4">
            <h2 className="font-display text-[16px] font-semibold">Buttons &amp; States</h2>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary">Primary</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="subtle">Subtle</Button>
              <Button variant="danger">Danger</Button>
              <Button variant="primary" disabled>Disabled</Button>
              <Button variant="secondary" loading>Loading</Button>
            </div>
          </div>
          <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-3">
              <Switch checked={sampleSwitch} onCheckedChange={setSampleSwitch} label="Example switch" />
              <span className="text-[13px]">{sampleSwitch ? 'On' : 'Off'}</span>
            </div>
            <StatusText status="Passed" />
            <StatusText status="Failed" />
            <StatusText status="Needs review" />
            <StatusText status="Unable to verify" />
            <StatusText status="Intentionally overridden" />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
