import type { SourceFileInput } from './types.ts';

export interface GitignoreRule {
  baseDir: string;
  regex: RegExp;
  negated: boolean;
  dirOnly: boolean;
}

export interface SkippedFileInfo {
  path: string;
  reason: string;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.output',
  'coverage',
  '.turbo',
  '.vercel',
  '.cache',
  '__pycache__',
  'pods',
  '.gradle',
  'deriveddata',
  'vendor',
  'third_party',
  'third-party',
  'bower_components',
]);

const LOCKFILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'composer.lock',
  'cargo.lock',
  'podfile.lock',
]);

const NATIVE_UI_EXTENSIONS = new Set([
  '.kt',
  '.java',
  '.swift',
  '.xib',
  '.storyboard',
]);

const THIRD_PARTY_CSS_PATTERN =
  /(?:^|\/)(?:normalize|reset|bootstrap|tailwind|fontawesome|font-awesome|animate|bulma|foundation|materialize|semantic|swiper|slick|leaflet|prism|highlight|katex|quill|flatpickr|select2|datatables|jquery|primeng|vuetify|antd|mui|ionicons|remixicon)(?:[.\-_][^/]*)?\.css$/i;

const THIRD_PARTY_BANNER_PATTERN =
  /^\/\*!\s*(?:normalize\.css|tailwindcss|bootstrap|font awesome|animate\.css|bulma|foundation|materialize|reset\.css|modern-normalize|sanitize\.css|pure\.css|skeleton|swiper|slick|leaflet|prism|katex)/i;

const MINIFIED_FILE_PATTERN = /\.(?:min|bundle|chunk)\.(?:js|mjs|cjs|css|scss)$/i;
const HASHED_BUNDLE_PATTERN = /(?:^|\/)(?:assets|static\/css|static\/js|_next\/static)\/[^/]+-[a-zA-Z0-9_-]{6,}\.(?:css|js|mjs)$/i;
const GENERATED_SUFFIX_PATTERN = /(?:\.map|\.d\.ts|\.d\.mts|\.d\.cts)$/i;

function normalizePath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

function getExtension(filePath: string): string {
  const lower = filePath.toLowerCase();
  const idx = lower.lastIndexOf('.');
  return idx === -1 ? '' : lower.slice(idx);
}

function globToRegex(pattern: string): RegExp {
  let out = '';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 3;
        } else {
          out += '.*';
          i += 2;
        }
      } else {
        out += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      out += '[^/]';
      i += 1;
    } else if ('\\.+^${}()|[]'.includes(ch)) {
      out += `\\${ch}`;
      i += 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  return new RegExp(`^${out}(?:/.*)?$`);
}

export function parseGitignore(content: string, baseDir = ''): GitignoreRule[] {
  const rules: GitignoreRule[] = [];
  const normalizedBase = normalizePath(baseDir).replace(/\/+$/, '');
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    let negated = false;
    let body = trimmed;
    if (body.startsWith('!')) {
      negated = true;
      body = body.slice(1);
    }

    const dirOnly = body.endsWith('/');
    if (dirOnly) body = body.slice(0, -1);
    if (!body) continue;

    const anchored = body.startsWith('/');
    if (anchored) body = body.slice(1);

    const hasSlash = body.includes('/');
    const pattern = anchored || hasSlash ? body : `**/${body}`;

    rules.push({
      baseDir: normalizedBase,
      regex: globToRegex(pattern),
      negated,
      dirOnly,
    });
  }

  return rules;
}

export function isIgnoredByGitignore(filePath: string, rules: GitignoreRule[]): boolean {
  const clean = normalizePath(filePath);
  let ignored = false;

  for (const rule of rules) {
    let relPath = clean;
    if (rule.baseDir) {
      const prefix = `${rule.baseDir}/`;
      if (!clean.startsWith(prefix)) continue;
      relPath = clean.slice(prefix.length);
    }
    if (rule.dirOnly) {
      const slashIdx = relPath.lastIndexOf('/');
      if (slashIdx === -1) continue;
      const dirPart = relPath.slice(0, slashIdx);
      if (rule.regex.test(dirPart) || rule.regex.test(relPath)) {
        ignored = !rule.negated;
      }
    } else if (rule.regex.test(relPath)) {
      ignored = !rule.negated;
    }
  }

  return ignored;
}

export function isNativePlatformPath(filePath: string): 'android' | 'ios' | null {
  const clean = normalizePath(filePath).toLowerCase();
  const segments = clean.split('/');
  if (segments.includes('android')) return 'android';
  if (segments.includes('ios')) return 'ios';
  return null;
}

export function isHandWrittenNativeUiFile(filePath: string): boolean {
  const clean = normalizePath(filePath).toLowerCase();
  const segments = clean.split('/');
  for (const seg of segments) {
    if (IGNORED_DIRS.has(seg) || seg === 'assets' || seg === 'public' || seg === 'www') {
      return false;
    }
  }
  const ext = getExtension(clean);
  if (NATIVE_UI_EXTENSIONS.has(ext)) return true;
  if (ext === '.xml' && (clean.includes('/res/layout') || clean.includes('/res/drawable'))) {
    return true;
  }
  return false;
}

export function isThirdPartyCssFile(filePath: string, content = ''): boolean {
  const clean = normalizePath(filePath);
  if (THIRD_PARTY_CSS_PATTERN.test(clean)) return true;
  const trimmed = content.trimStart();
  if (THIRD_PARTY_BANNER_PATTERN.test(trimmed)) return true;
  return false;
}

export function isMinifiedOrBuiltBundle(filePath: string, content = ''): string | null {
  const clean = normalizePath(filePath);
  if (MINIFIED_FILE_PATTERN.test(clean)) return 'minified file';
  if (HASHED_BUNDLE_PATTERN.test(clean)) return 'built bundle asset';
  if (GENERATED_SUFFIX_PATTERN.test(clean)) return 'generated map/declaration file';

  const ext = getExtension(clean);
  if (!['.css', '.scss', '.js', '.mjs', '.cjs'].includes(ext)) return null;

  const trimmed = content.trim();
  if (trimmed.length === 0) return null;

  if (ext === '.css') {
    if (/^\/\*!\s*tailwindcss v[\d.]+/i.test(trimmed)) return 'built Tailwind CSS bundle';
    if (trimmed.includes('--tw-border-spacing-x:') && trimmed.includes('--tw-translate-x:') && trimmed.length > 1500) {
      return 'built Tailwind CSS bundle';
    }
  }

  // High-density single/few-line minified bundle heuristic
  if (trimmed.length >= 400) {
    const lineCount = trimmed.split(/\r?\n/).length;
    const avgLineLength = trimmed.length / lineCount;
    const maxLineLength = trimmed.split(/\r?\n/).reduce((max, l) => Math.max(max, l.length), 0);
    if (avgLineLength > 260 && maxLineLength > 360) {
      return 'minified source content';
    }
    if (ext === '.css' && lineCount <= 3 && trimmed.includes('}{') && trimmed.length >= 300) {
      return 'minified CSS bundle';
    }
  }

  return null;
}

export function getSkipReasonForPath(
  rawPath: string,
  gitignoreRules: GitignoreRule[] = [],
  content = '',
): string | null {
  const clean = normalizePath(rawPath);
  if (!clean) return 'empty path';

  const baseName = clean.split('/').pop() || '';
  if (baseName === '.gitignore') return 'gitignore metadata';
  if (LOCKFILES.has(baseName.toLowerCase())) return 'lockfile';

  const segments = clean.split('/').map((s) => s.toLowerCase());
  for (const seg of segments) {
    if (IGNORED_DIRS.has(seg)) {
      return `ignored directory (${seg})`;
    }
  }

  if (gitignoreRules.length > 0 && isIgnoredByGitignore(clean, gitignoreRules)) {
    return 'matched .gitignore';
  }

  const nativePlatform = isNativePlatformPath(clean);
  if (nativePlatform) {
    if (!isHandWrittenNativeUiFile(clean)) {
      return `non-UI or bundled asset inside ${nativePlatform}/`;
    }
    return null;
  }

  const bundleReason = isMinifiedOrBuiltBundle(clean, content);
  if (bundleReason) return bundleReason;

  if (['.css', '.scss', '.sass', '.less'].includes(getExtension(clean)) && isThirdPartyCssFile(clean, content)) {
    return 'third-party stylesheet';
  }

  return null;
}

export function filterSourceFiles(files: SourceFileInput[]): {
  scannableFiles: SourceFileInput[];
  skippedFiles: SkippedFileInfo[];
} {
  const gitignoreRules: GitignoreRule[] = [];
  for (const file of files) {
    const clean = normalizePath(file.path);
    if (clean === '.gitignore' || clean.endsWith('/.gitignore')) {
      const baseDir = clean === '.gitignore' ? '' : clean.slice(0, -'/.gitignore'.length);
      gitignoreRules.push(...parseGitignore(file.content, baseDir));
    }
  }

  const scannableFiles: SourceFileInput[] = [];
  const skippedFiles: SkippedFileInfo[] = [];

  for (const file of files) {
    const reason = getSkipReasonForPath(file.path, gitignoreRules, file.content);
    if (reason) {
      skippedFiles.push({ path: file.path, reason });
    } else {
      scannableFiles.push(file);
    }
  }

  return { scannableFiles, skippedFiles };
}
