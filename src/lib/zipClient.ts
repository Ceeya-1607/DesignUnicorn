import { unzip } from 'fflate';
import { redactSecrets } from '../../shared/secretRedaction';
import {
  inspectZipCentralDirectory,
  isUnsafeArchivePath,
  MAX_ENTRY_UNPACKED_BYTES,
  MAX_FILE_CHARS,
  MAX_SOURCE_FILES,
  MAX_TOTAL_CHARS,
  MAX_UNPACKED_BYTES,
  MAX_ZIP_BYTES,
  ZipSecurityError,
} from '../../shared/zipSafety';

export interface ExtractedSourceFile {
  path: string;
  language: string;
  size: number;
  lineCount: number;
  content: string;
}

export interface ZipExtractionResult {
  files: ExtractedSourceFile[];
  skippedCount: number;
  totalBytes: number;
  warnings: string[];
  archiveDateMs?: number;
}

const ALLOWED_EXTENSIONS = new Set([
  '.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs',
  '.css', '.scss', '.sass', '.less',
  '.html', '.htm', '.json', '.md', '.txt', '.svg',
  '.kt', '.java', '.swift', '.xml',
]);

const IGNORED_SEGMENTS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.output',
  'coverage', '.turbo', '.vercel', '.cache', '__pycache__',
  'pods', '.gradle', 'deriveddata', 'vendor', 'third_party', 'third-party', 'bower_components',
]);

const NATIVE_UI_EXTENSIONS = new Set(['.kt', '.java', '.swift', '.xib', '.storyboard']);
const MINIFIED_FILE_PATTERN = /\.(?:min|bundle|chunk)\.(?:js|mjs|cjs|css|scss)$/i;
const HASHED_BUNDLE_PATTERN = /(?:^|\/)(?:assets|static\/css|static\/js|_next\/static)\/[^/]+-[a-zA-Z0-9_-]{6,}\.(?:css|js|mjs)$/i;
const THIRD_PARTY_CSS_PATTERN =
  /(?:^|\/)(?:normalize|reset|bootstrap|tailwind|fontawesome|font-awesome|animate|bulma|foundation|materialize|semantic|swiper|slick|leaflet|prism|highlight|katex|quill|flatpickr|select2|datatables|jquery|primeng|vuetify|antd|mui|ionicons|remixicon)(?:[.\-_][^/]*)?\.css$/i;

const MAX_CLIENT_ZIP_BYTES = MAX_ZIP_BYTES;
const MAX_SERVER_RAW_BYTES = MAX_ZIP_BYTES;
const MAX_FILES = MAX_SOURCE_FILES;

function detectLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.scss') || lower.endsWith('.sass') || lower.endsWith('.less')) return 'scss';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.svg')) return 'svg';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.kt')) return 'kotlin';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.swift')) return 'swift';
  if (lower.endsWith('.xml')) return 'xml';
  return 'text';
}

function getExtension(filePath: string): string {
  const idx = filePath.lastIndexOf('.');
  if (idx === -1) return '';
  return filePath.slice(idx).toLowerCase();
}

function sanitizeArchivePath(rawPath: string): string | null {
  if (!rawPath || isUnsafeArchivePath(rawPath)) return null;
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (seg === '..' || seg === '.') return null;
    if (IGNORED_SEGMENTS.has(seg.toLowerCase())) return null;
  }
  const clean = segments.join('/');
  if (clean.length > 280) return null;
  return clean;
}

function isCandidateSourcePath(rawPath: string): string | null {
  if (rawPath.endsWith('/')) return null;
  const safePath = sanitizeArchivePath(rawPath);
  if (!safePath) return null;
  const lower = safePath.toLowerCase();
  const baseName = lower.split('/').pop() || '';
  if (baseName === '.gitignore') return safePath;
  const segments = lower.split('/');
  if (segments.includes('android') || segments.includes('ios')) {
    if (segments.includes('assets') || segments.includes('public') || segments.includes('www')) return null;
    const ext = getExtension(lower);
    const isLayoutXml = ext === '.xml' && (lower.includes('/res/layout') || lower.includes('/res/drawable'));
    if (!NATIVE_UI_EXTENSIONS.has(ext) && !isLayoutXml) return null;
    return safePath;
  }
  const ext = getExtension(lower);
  if (!ALLOWED_EXTENSIONS.has(ext)) return null;
  if (MINIFIED_FILE_PATTERN.test(safePath) || HASHED_BUNDLE_PATTERN.test(safePath) || THIRD_PARTY_CSS_PATTERN.test(safePath)) {
    return null;
  }
  if (
    lower.endsWith('package-lock.json') ||
    lower.endsWith('yarn.lock') ||
    lower.endsWith('pnpm-lock.yaml') ||
    lower.endsWith('podfile.lock')
  ) {
    return null;
  }
  return safePath;
}

function makeAbortError(): Error {
  return new DOMException('Upload cancelled.', 'AbortError');
}

function extractViaServerRaw(
  file: File,
  onProgress?: (pct: number, stage: string) => void,
  signal?: AbortSignal,
): Promise<ZipExtractionResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }
    if (file.size > MAX_SERVER_RAW_BYTES) {
      reject(new Error(`Server fallback limit is ${MAX_SERVER_RAW_BYTES / (1024 * 1024)} MB.`));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/zip/extract-raw');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const cleanup = () => signal?.removeEventListener('abort', onAbort);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        const pct = Math.round((ev.loaded / ev.total) * 45);
        onProgress(pct, 'Uploading ZIP');
      }
    };
    xhr.onload = () => {
      cleanup();
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          const out = data as ZipExtractionResult;
          resolve({
            ...out,
            archiveDateMs: out.archiveDateMs || (file.lastModified > 0 ? file.lastModified : undefined),
          });
        } else {
          reject(new Error(data.error || 'ZIP extraction failed.'));
        }
      } catch {
        reject(new Error('Invalid response from ZIP extractor.'));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error('Network error while uploading ZIP.'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(makeAbortError());
    };
    xhr.send(file);
  });
}

export async function extractZipFileFast(
  file: File,
  onProgress?: (pct: number, stage: string) => void,
  signal?: AbortSignal,
): Promise<ZipExtractionResult> {
  if (signal?.aborted) throw makeAbortError();
  if (file.size === 0) {
    throw new Error('Selected ZIP file is empty.');
  }
  if (file.size > MAX_CLIENT_ZIP_BYTES) {
    throw new Error(`ZIP archive exceeds the ${MAX_CLIENT_ZIP_BYTES / (1024 * 1024)} MB limit.`);
  }

  onProgress?.(5, 'Reading ZIP');
  const buf = await file.arrayBuffer();
  if (signal?.aborted) throw makeAbortError();
  const bytes = new Uint8Array(buf);
  inspectZipCentralDirectory(bytes);
  onProgress?.(18, 'Scanning files');

  let skippedCount = 0;
  let acceptedCount = 0;
  let filterDeclaredUnpacked = 0;

  try {
    const unzipped = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
      if (signal?.aborted) {
        reject(makeAbortError());
        return;
      }
      const onAbort = () => reject(makeAbortError());
      signal?.addEventListener('abort', onAbort, { once: true });

      const task = unzip(
        bytes,
        {
          filter: (entry) => {
            if (signal?.aborted) return false;
            if (entry.name.endsWith('/')) return false;
            if (typeof entry.originalSize === 'number') {
              if (entry.originalSize > MAX_ENTRY_UNPACKED_BYTES) {
                reject(
                  new ZipSecurityError(
                    `ZIP entry "${entry.name}" exceeds the ${MAX_ENTRY_UNPACKED_BYTES / (1024 * 1024)} MB per-file unpacked limit.`,
                  ),
                );
                return false;
              }
              filterDeclaredUnpacked += entry.originalSize;
              if (filterDeclaredUnpacked > MAX_UNPACKED_BYTES) {
                reject(
                  new ZipSecurityError(
                    `ZIP unpacked size exceeds the ${MAX_UNPACKED_BYTES / (1024 * 1024)} MB safety limit.`,
                  ),
                );
                return false;
              }
            }
            const safe = isCandidateSourcePath(entry.name);
            if (!safe || acceptedCount >= MAX_FILES) {
              skippedCount += 1;
              return false;
            }
            acceptedCount += 1;
            return true;
          },
        },
        (err, data) => {
          signal?.removeEventListener('abort', onAbort);
          if (signal?.aborted) {
            reject(makeAbortError());
          } else if (err) {
            reject(err);
          } else {
            resolve(data);
          }
        },
      );
      if (signal) {
        signal.addEventListener('abort', () => {
          try {
            task();
          } catch {
            // ignore terminate error
          }
        }, { once: true });
      }
    });
    if (signal?.aborted) throw makeAbortError();

    const entries = Object.entries(unzipped);
    let actualTotalUnpacked = 0;
    for (const [entryName, rawBytes] of entries) {
      if (rawBytes.byteLength > MAX_ENTRY_UNPACKED_BYTES) {
        throw new ZipSecurityError(
          `ZIP entry "${entryName}" exceeds the ${MAX_ENTRY_UNPACKED_BYTES / (1024 * 1024)} MB per-file unpacked limit.`,
        );
      }
      actualTotalUnpacked += rawBytes.byteLength;
      if (actualTotalUnpacked > MAX_UNPACKED_BYTES) {
        throw new ZipSecurityError(
          `ZIP unpacked size exceeds the ${MAX_UNPACKED_BYTES / (1024 * 1024)} MB safety limit.`,
        );
      }
    }
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const gitignoreRules: Array<{ baseDir: string; regex: RegExp; negated: boolean; dirOnly: boolean }> = [];

    const compileGlob = (pattern: string): RegExp => {
      let out = '';
      let k = 0;
      while (k < pattern.length) {
        const ch = pattern[k];
        if (ch === '*') {
          if (pattern[k + 1] === '*') {
            if (pattern[k + 2] === '/') {
              out += '(?:.*/)?';
              k += 3;
            } else {
              out += '.*';
              k += 2;
            }
          } else {
            out += '[^/]*';
            k += 1;
          }
        } else if (ch === '?') {
          out += '[^/]';
          k += 1;
        } else if ('\\.+^${}()|[]'.includes(ch)) {
          out += `\\${ch}`;
          k += 1;
        } else {
          out += ch;
          k += 1;
        }
      }
      return new RegExp(`^${out}(?:/.*)?$`);
    };

    for (const [rawName, rawBytes] of entries) {
      const safePath = isCandidateSourcePath(rawName);
      if (!safePath) continue;
      if (safePath === '.gitignore' || safePath.endsWith('/.gitignore')) {
        const baseDir = safePath === '.gitignore' ? '' : safePath.slice(0, -'/.gitignore'.length);
        const text = decoder.decode(rawBytes);
        for (const rawLine of text.split(/\r?\n/)) {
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
          const pattern = anchored || body.includes('/') ? body : `**/${body}`;
          gitignoreRules.push({ baseDir, regex: compileGlob(pattern), negated, dirOnly });
        }
      }
    }

    const matchesGitignore = (filePath: string): boolean => {
      let ignored = false;
      for (const rule of gitignoreRules) {
        let rel = filePath;
        if (rule.baseDir) {
          const prefix = `${rule.baseDir}/`;
          if (!filePath.startsWith(prefix)) continue;
          rel = filePath.slice(prefix.length);
        }
        if (rule.dirOnly) {
          const slashIdx = rel.lastIndexOf('/');
          if (slashIdx === -1) continue;
          const dirPart = rel.slice(0, slashIdx);
          if (rule.regex.test(dirPart) || rule.regex.test(rel)) ignored = !rule.negated;
        } else if (rule.regex.test(rel)) {
          ignored = !rule.negated;
        }
      }
      return ignored;
    };

    const isMinifiedText = (filePath: string, text: string): boolean => {
      const ext = getExtension(filePath);
      if (!['.css', '.scss', '.js', '.mjs', '.cjs'].includes(ext)) return false;
      const trimmed = text.trim();
      if (ext === '.css' && /^\/\*!\s*tailwindcss v[\d.]+/i.test(trimmed)) return true;
      if (trimmed.length >= 400) {
        const lines = trimmed.split(/\r?\n/);
        const avg = trimmed.length / lines.length;
        const max = lines.reduce((m, l) => Math.max(m, l.length), 0);
        if (avg > 260 && max > 360) return true;
        if (ext === '.css' && lines.length <= 3 && trimmed.includes('}{') && trimmed.length >= 300) return true;
      }
      return false;
    };

    const files: ExtractedSourceFile[] = [];
    const warnings: string[] = [];
    let totalChars = 0;
    let totalBytes = 0;

    for (let i = 0; i < entries.length; i++) {
      if (signal?.aborted) throw makeAbortError();
      const [rawName, rawBytes] = entries[i];
      const safePath = isCandidateSourcePath(rawName);
      if (!safePath) {
        skippedCount += 1;
        continue;
      }
      if ((safePath.split('/').pop() || '') === '.gitignore') continue;
      if (gitignoreRules.length > 0 && matchesGitignore(safePath)) {
        skippedCount += 1;
        continue;
      }
      if (files.length >= MAX_FILES) {
        warnings.push(`Reached the ${MAX_FILES}-file analysis limit; remaining files were skipped.`);
        break;
      }
      // Fast binary check on first 8KB
      let isBinary = false;
      const sampleLen = Math.min(rawBytes.length, 8192);
      for (let j = 0; j < sampleLen; j++) {
        if (rawBytes[j] === 0) {
          isBinary = true;
          break;
        }
      }
      if (isBinary) {
        skippedCount += 1;
        continue;
      }

      let content = redactSecrets(decoder.decode(rawBytes));
      if (isMinifiedText(safePath, content)) {
        skippedCount += 1;
        continue;
      }
      if (content.length > MAX_FILE_CHARS) {
        content = content.slice(0, MAX_FILE_CHARS);
        warnings.push(`Truncated ${safePath} to ${MAX_FILE_CHARS} characters for safe static inspection.`);
      }
      if (totalChars + content.length > MAX_TOTAL_CHARS) {
        warnings.push('Total extracted source text cap reached; remaining files skipped.');
        break;
      }

      totalChars += content.length;
      totalBytes += rawBytes.byteLength;
      files.push({
        path: safePath,
        language: detectLanguage(safePath),
        size: rawBytes.byteLength,
        lineCount: content.split(/\r?\n/).length,
        content,
      });

      if (i % 10 === 0 || i === entries.length - 1) {
        const pct = 20 + Math.round(((i + 1) / Math.max(1, entries.length)) * 30);
        onProgress?.(pct, 'Extracting files');
      }
    }

    if (files.length === 0) {
      throw new Error('No supported source files were found in the archive.');
    }

    return {
      files,
      skippedCount,
      totalBytes,
      warnings,
      archiveDateMs: file.lastModified > 0 ? file.lastModified : undefined,
    };
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw makeAbortError();
    }
    if (err instanceof ZipSecurityError) {
      throw err;
    }
    // Only fall back to the server for archive format issues, not empty/no-source errors.
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('No supported') || msg.includes('empty')) {
      throw err;
    }
    return extractViaServerRaw(file, onProgress, signal);
  }
}
