import AdmZip from 'adm-zip';
import type { SourceFileInput } from './types.ts';
import {
  getSkipReasonForPath,
  parseGitignore,
  type GitignoreRule,
} from './sourceFilter.ts';

const ALLOWED_EXTENSIONS = new Set([
  '.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs',
  '.css', '.scss', '.sass', '.less',
  '.html', '.htm', '.json', '.md', '.txt', '.svg',
  '.kt', '.java', '.swift', '.xml',
]);

const IGNORED_SEGMENTS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit',
  'coverage', '.turbo', '.vercel', '.cache', '__pycache__',
  'pods', '.gradle', 'deriveddata', 'vendor', 'third_party', 'third-party',
]);

const MAX_ZIP_BYTES = 15 * 1024 * 1024;
const MAX_FILES = 120;
const MAX_FILE_CHARS = 110_000;
const MAX_TOTAL_CHARS = 2_500_000;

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

export function sanitizeArchivePath(rawPath: string): string | null {
  if (!rawPath || rawPath.includes('\0')) return null;
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalized.startsWith('../') || normalized.includes('/../') || normalized === '..') return null;
  if (/^[a-zA-Z]:/.test(normalized)) return null;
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

export function extractZipRawBuffer(buffer: Buffer): {
  files: SourceFileInput[];
  skippedCount: number;
  totalBytes: number;
  warnings: string[];
} {
  if (buffer.length === 0) {
    throw new Error('Uploaded ZIP file is empty.');
  }
  if (buffer.length > MAX_ZIP_BYTES) {
    throw new Error(`ZIP archive exceeds the ${MAX_ZIP_BYTES / (1024 * 1024)} MB safety limit.`);
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw new Error('Invalid or corrupted ZIP archive.');
  }

  const entries = zip.getEntries();
  const gitignoreRules: GitignoreRule[] = [];

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const safePath = sanitizeArchivePath(entry.entryName);
    if (!safePath) continue;
    if (safePath === '.gitignore' || safePath.endsWith('/.gitignore')) {
      try {
        const baseDir = safePath === '.gitignore' ? '' : safePath.slice(0, -'/.gitignore'.length);
        gitignoreRules.push(...parseGitignore(entry.getData().toString('utf8'), baseDir));
      } catch {
        // Ignore unreadable .gitignore entries.
      }
    }
  }

  const files: SourceFileInput[] = [];
  const warnings: string[] = [];
  let skippedCount = 0;
  let totalChars = 0;
  let totalBytes = 0;

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const safePath = sanitizeArchivePath(entry.entryName);
    if (!safePath) {
      skippedCount += 1;
      continue;
    }
    const baseName = safePath.split('/').pop() || '';
    if (baseName === '.gitignore') continue;

    const ext = getExtension(safePath);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      skippedCount += 1;
      continue;
    }
    if (getSkipReasonForPath(safePath, gitignoreRules)) {
      skippedCount += 1;
      continue;
    }
    if (files.length >= MAX_FILES) {
      warnings.push(`Reached the ${MAX_FILES}-file analysis limit; remaining files were skipped.`);
      break;
    }

    const rawBuf = entry.getData();
    if (rawBuf.includes(0)) {
      skippedCount += 1;
      continue;
    }
    let content = rawBuf.toString('utf8');
    if (getSkipReasonForPath(safePath, gitignoreRules, content)) {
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
    totalBytes += rawBuf.length;
    files.push({
      path: safePath,
      language: detectLanguage(safePath),
      size: rawBuf.length,
      lineCount: content.split(/\r?\n/).length,
      content,
    });
  }

  if (files.length === 0) {
    throw new Error('No supported source files were found in the archive.');
  }

  return { files, skippedCount, totalBytes, warnings };
}

export function extractZipBuffer(base64Data: string): {
  files: SourceFileInput[];
  skippedCount: number;
  totalBytes: number;
  warnings: string[];
} {
  const cleanedBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
  return extractZipRawBuffer(Buffer.from(cleanedBase64, 'base64'));
}

export function parseGitHubRepoUrl(input: string): { owner: string; repo: string; branch?: string } {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error('Provide a valid https://github.com/owner/repo URL.');
  }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com') {
    throw new Error('Only https://github.com repositories are supported.');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error('GitHub URL must include both owner and repository name.');
  }
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/, '');
  const validName = /^[a-zA-Z0-9._-]+$/;
  if (!validName.test(owner) || !validName.test(repo)) {
    throw new Error('Invalid GitHub owner or repository name.');
  }
  const branch = parts[2] === 'tree' && parts[3] && validName.test(parts[3]) ? parts[3] : undefined;
  return { owner, repo, branch };
}

function encodeRepoPath(repoPath: string): string {
  return repoPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

export async function fetchGitHubSourceFiles(
  repoUrl: string,
  accessToken?: string,
): Promise<{
  files: SourceFileInput[];
  repoCanonical: string;
  skippedCount: number;
  totalBytes: number;
  warnings: string[];
  authenticated: boolean;
}> {
  const { owner, repo, branch } = parseGitHubRepoUrl(repoUrl);
  const warnings: string[] = [];
  const authenticated = Boolean(accessToken);
  const apiHeaders: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'DesignUnicorn-QA',
  };
  if (accessToken) {
    apiHeaders['Authorization'] = `Bearer ${accessToken}`;
  }

  let targetBranch = branch;
  if (!targetBranch) {
    const metaResp = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers: apiHeaders });
    if (!metaResp.ok) {
      if (metaResp.status === 404 && !authenticated) {
        throw new Error('Repository not found or is private. Use the Private GitHub Repo section and complete step 1 (Connect GitHub) first.');
      }
      if (metaResp.status === 401 || metaResp.status === 403) {
        throw new Error(
          authenticated
            ? `GitHub access denied (HTTP ${metaResp.status}). Check that your GitHub connection has repo read access.`
            : `GitHub API rate limit or access denied (HTTP ${metaResp.status}). Use the Private GitHub Repo section to connect GitHub for private repositories and higher limits.`,
        );
      }
      throw new Error(`Unable to read GitHub repository metadata (HTTP ${metaResp.status}).`);
    }
    const meta = (await metaResp.json()) as { default_branch?: string };
    targetBranch = meta.default_branch || 'main';
  }

  const treeResp = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(targetBranch)}?recursive=1`,
    { headers: apiHeaders },
  );
  if (!treeResp.ok) {
    if (treeResp.status === 404 && !authenticated) {
      throw new Error('Repository branch not found or repository is private. Use the Private GitHub Repo section and complete step 1 (Connect GitHub) first.');
    }
    throw new Error(`Unable to fetch repository file tree (HTTP ${treeResp.status}).`);
  }
  const treeData = (await treeResp.json()) as {
    tree?: Array<{ path?: string; type?: string; size?: number }>;
  };
  const blobs = (treeData.tree || []).filter((item) => item.type === 'blob' && typeof item.path === 'string');

  // Attempt read-only fetch of root .gitignore if present in the repo tree
  const gitignoreRules: GitignoreRule[] = [];
  const rootGitignore = blobs.find((b) => (b.path || '').replace(/^\/+/, '') === '.gitignore');
  if (rootGitignore) {
    try {
      const giUrl = accessToken
        ? `https://api.github.com/repos/${owner}/${repo}/contents/.gitignore?ref=${encodeURIComponent(targetBranch)}`
        : `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(targetBranch)}/.gitignore`;
      const giHeaders: Record<string, string> = accessToken
        ? {
            Accept: 'application/vnd.github.raw+json',
            Authorization: `Bearer ${accessToken}`,
            'User-Agent': 'DesignUnicorn-QA',
          }
        : { 'User-Agent': 'DesignUnicorn-QA' };
      const giResp = await fetch(giUrl, { headers: giHeaders });
      if (giResp.ok) {
        gitignoreRules.push(...parseGitignore(await giResp.text(), ''));
      }
    } catch {
      // Non-fatal: continue with built-in source-only filters.
    }
  }

  const candidates = blobs
    .map((b) => ({ safePath: sanitizeArchivePath(b.path || ''), size: b.size || 0 }))
    .filter((b): b is { safePath: string; size: number } => {
      if (!b.safePath) return false;
      const baseName = b.safePath.split('/').pop() || '';
      if (baseName === '.gitignore') return false;
      const ext = getExtension(b.safePath);
      if (!ALLOWED_EXTENSIONS.has(ext)) return false;
      if (getSkipReasonForPath(b.safePath, gitignoreRules)) return false;
      return b.size <= MAX_FILE_CHARS;
    })
    .slice(0, MAX_FILES);

  let skippedCount = blobs.length - candidates.length;
  const files: SourceFileInput[] = [];
  let totalBytes = 0;
  let totalChars = 0;

  const fetchBatchSize = 8;
  for (let i = 0; i < candidates.length; i += fetchBatchSize) {
    if (totalChars >= MAX_TOTAL_CHARS) {
      warnings.push('Source text limit reached; remaining files skipped.');
      break;
    }
    const batch = candidates.slice(i, i + fetchBatchSize);
    const results = await Promise.all(
      batch.map(async (cand) => {
        try {
          const encodedPath = encodeRepoPath(cand.safePath);
          const url = accessToken
            ? `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(targetBranch)}`
            : `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(targetBranch)}/${encodedPath}`;
          const headers: Record<string, string> = accessToken
            ? {
                Accept: 'application/vnd.github.raw+json',
                Authorization: `Bearer ${accessToken}`,
                'User-Agent': 'DesignUnicorn-QA',
              }
            : { 'User-Agent': 'DesignUnicorn-QA' };
          const resp = await fetch(url, { headers });
          if (!resp.ok) return null;
          const text = await resp.text();
          if (text.includes('\0')) return null;
          if (getSkipReasonForPath(cand.safePath, gitignoreRules, text)) return null;
          return { path: cand.safePath, content: text.slice(0, MAX_FILE_CHARS) };
        } catch {
          return null;
        }
      }),
    );

    for (const item of results) {
      if (!item) {
        skippedCount += 1;
        continue;
      }
      if (totalChars + item.content.length > MAX_TOTAL_CHARS) {
        warnings.push('Source text limit reached; remaining files skipped.');
        break;
      }
      const bytes = Buffer.byteLength(item.content, 'utf8');
      totalBytes += bytes;
      totalChars += item.content.length;
      files.push({
        path: item.path,
        language: detectLanguage(item.path),
        size: bytes,
        lineCount: item.content.split(/\r?\n/).length,
        content: item.content,
      });
    }
  }

  if (files.length === 0) {
    throw new Error('No supported source files could be fetched from this GitHub repository.');
  }

  return {
    files,
    repoCanonical: `https://github.com/${owner}/${repo}`,
    skippedCount,
    totalBytes,
    warnings,
    authenticated,
  };
}
