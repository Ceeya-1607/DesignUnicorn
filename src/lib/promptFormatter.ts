import { redactSecrets } from '../../shared/secretRedaction';
import {
  sanitizeInlineUntrustedText,
  UNTRUSTED_PROMPT_NOTICE,
  wrapUntrustedCodeFence,
} from '../../shared/untrustedPrompt';
import { buildBeforeAfterFix } from './codeFixEngine';
import {
  getFindingFixText,
  getFindingKeepWorkingNote,
  getFindingProblemSentence,
  getFindingTitle,
} from './findingDisplay';
import { groupFindings, type CompiledFindingGroup } from './findingGroups';
import type { FindingRecord, ProjectFileRecord } from './types';

function formatLineRangeLabel(startLine: number, endLine: number): string {
  return startLine === endLine ? `Line ${startLine}` : `Lines ${startLine}-${endLine}`;
}

export function buildFindingPromptItem(
  f: FindingRecord,
  index: number,
  files: ProjectFileRecord[],
  customPlaceholders?: Record<string, { label?: string; color?: string }>,
): string {
  const title = sanitizeInlineUntrustedText(getFindingTitle(f));
  const problem = sanitizeInlineUntrustedText(getFindingProblemSentence(f));
  const fixText = sanitizeInlineUntrustedText(getFindingFixText(f));
  const keepWorking = sanitizeInlineUntrustedText(
    getFindingKeepWorkingNote(f) ||
      'Preserve existing functionality, event handlers, routing, and layout structure outside this change.',
  );
  const fixResult = buildBeforeAfterFix(f, files, customPlaceholders?.[f.id]);
  const langTag = fixResult.before.language || '';
  const lineRangeLabel = formatLineRangeLabel(fixResult.before.startLine, fixResult.before.endLine);
  const safeFile = sanitizeInlineUntrustedText(f.evidenceFile || 'Global');
  const safeCode = sanitizeInlineUntrustedText(f.findingCode);

  if (fixResult.snippetInvalidReason) {
    return [
      `### ${index + 1}. [${safeCode}] ${title} (${f.severity.toUpperCase()} · ${f.classification})`,
      `- Location: \`${safeFile}${f.evidenceFile ? `:${f.evidenceLine || 0}` : ''}\``,
      `- Problem: ${problem}`,
      `- Fix: ${fixText}`,
      `- Keep working: ${keepWorking}`,
      `- Code snippet withheld: ${sanitizeInlineUntrustedText(fixResult.snippetInvalidReason)}`,
      '',
    ].join('\n');
  }

  const contrastLine =
    fixResult.contrastInfo && fixResult.contrastInfo.beforeRatio != null
      ? fixResult.contrastInfo.afterRatio != null && fixResult.contrastInfo.afterFg
        ? `- Contrast: ${fixResult.contrastInfo.beforeRatio.toFixed(2)}:1 fails -> ${fixResult.contrastInfo.afterRatio.toFixed(2)}:1 passes (${fixResult.contrastInfo.afterFg} on ${fixResult.contrastInfo.beforeBg})`
        : `- Contrast: ${fixResult.contrastInfo.beforeRatio.toFixed(2)}:1 fails${fixResult.validationMessage ? ` (no After generated: ${sanitizeInlineUntrustedText(fixResult.validationMessage)})` : ''}`
      : '';

  return [
    `### ${index + 1}. [${safeCode}] ${title} (${f.severity.toUpperCase()} · ${f.classification})`,
    `- Location: \`${safeFile}${f.evidenceFile ? `:${f.evidenceLine || 0}` : ''}\` (${lineRangeLabel})`,
    `- Problem: ${problem}`,
    `- Fix: ${fixText}`,
    `- Keep working: ${keepWorking}`,
    contrastLine,
    fixResult.before.rawCode
      ? `- Before:\n${wrapUntrustedCodeFence('before', redactSecrets(fixResult.before.rawCode), langTag)}`
      : '',
    fixResult.after
      ? `- After:\n${wrapUntrustedCodeFence('after', redactSecrets(fixResult.after.code), langTag)}`
      : '',
    '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildGroupedFindingPromptItem(
  group: CompiledFindingGroup,
  index: number,
  files: ProjectFileRecord[],
  customPlaceholders?: Record<string, { label?: string; color?: string }>,
): string {
  if (group.items.length === 1) {
    return buildFindingPromptItem(group.items[0], index, files, customPlaceholders);
  }

  const title = sanitizeInlineUntrustedText(group.title);
  const problem = sanitizeInlineUntrustedText(group.problemText);
  const fixText = sanitizeInlineUntrustedText(group.fixText);
  const keepWorking = sanitizeInlineUntrustedText(
    group.keepWorking ||
      'Preserve existing functionality, event handlers, routing, and layout structure outside this change.',
  );
  const codes = group.items.map((f) => sanitizeInlineUntrustedText(f.findingCode)).join(', ');
  const summaryLabel =
    group.fileCount > 1
      ? `${group.occurrenceCount} places in ${group.fileCount} files`
      : group.fileCount === 1
        ? `${group.occurrenceCount} places in 1 file`
        : `${group.occurrenceCount} places`;

  const resolved = group.items.map((f) => ({
    finding: f,
    fixResult: buildBeforeAfterFix(f, files, customPlaceholders?.[f.id]),
  }));

  const locationLines = resolved.map(({ finding, fixResult }) => {
    const safeFile = sanitizeInlineUntrustedText(finding.evidenceFile || 'Global');
    const safeCode = sanitizeInlineUntrustedText(finding.findingCode);
    const lineRangeLabel = formatLineRangeLabel(fixResult.before.startLine, fixResult.before.endLine);
    return finding.evidenceFile
      ? `  - \`${safeFile}:${finding.evidenceLine || 0}\` (${lineRangeLabel}) [${safeCode}]`
      : `  - \`Global\` [${safeCode}]`;
  });

  const occurrenceBlocks: string[] = [];
  for (const { finding, fixResult } of resolved) {
    const safeFile = sanitizeInlineUntrustedText(finding.evidenceFile || 'Global');
    const loc = finding.evidenceFile ? `${safeFile}:${finding.evidenceLine || 0}` : 'Global';
    if (fixResult.snippetInvalidReason) {
      occurrenceBlocks.push(
        `- \`${loc}\` (code snippet withheld: ${sanitizeInlineUntrustedText(fixResult.snippetInvalidReason)})`,
      );
      continue;
    }
    const langTag = fixResult.before.language || '';
    if (!fixResult.before.rawCode && !fixResult.after) continue;
    const parts = [`- \`${loc}\`:`];
    if (
      fixResult.contrastInfo &&
      fixResult.contrastInfo.beforeRatio != null &&
      fixResult.contrastInfo.afterRatio != null &&
      fixResult.contrastInfo.afterFg
    ) {
      parts.push(
        `  Contrast: ${fixResult.contrastInfo.beforeRatio.toFixed(2)}:1 fails -> ${fixResult.contrastInfo.afterRatio.toFixed(2)}:1 passes (${fixResult.contrastInfo.afterFg} on ${fixResult.contrastInfo.beforeBg})`,
      );
    }
    if (fixResult.before.rawCode) {
      parts.push(`  Before:\n${wrapUntrustedCodeFence('before', redactSecrets(fixResult.before.rawCode), langTag)}`);
    }
    if (fixResult.after) {
      parts.push(`  After:\n${wrapUntrustedCodeFence('after', redactSecrets(fixResult.after.code), langTag)}`);
    }
    occurrenceBlocks.push(parts.join('\n'));
  }

  return [
    `### ${index + 1}. [${codes}] ${title} (${group.severity.toUpperCase()} · ${group.classification})`,
    `- Locations (${summaryLabel}):`,
    ...locationLines,
    `- Problem: ${problem}`,
    `- Fix: ${fixText}`,
    `- Keep working: ${keepWorking}`,
    ...(occurrenceBlocks.length > 0 ? ['', ...occurrenceBlocks] : []),
    '',
  ].join('\n');
}

export function buildFindingInstructions(
  projectName: string,
  intendedDirection: string | undefined,
  subset: FindingRecord[],
  files: ProjectFileRecord[],
  scopeLabel?: string,
  customPlaceholders?: Record<string, { label?: string; color?: string }>,
): string {
  const fixGroups = groupFindings(subset.filter((f) => f.verificationStatus === 'Failed'));
  const suggestionGroups = groupFindings(subset.filter((f) => f.verificationStatus === 'Needs review'));
  const otherGroups = groupFindings(
    subset.filter((f) => f.verificationStatus !== 'Failed' && f.verificationStatus !== 'Needs review'),
  );
  const safeProjectName = sanitizeInlineUntrustedText(projectName);
  const safeScope = sanitizeInlineUntrustedText(scopeLabel || 'Fix Instructions');
  const safeDirection = intendedDirection ? sanitizeInlineUntrustedText(intendedDirection) : '';

  const sections: string[] = [
    `# DesignUnicorn ${safeScope}: ${safeProjectName}`,
    safeDirection ? `Goal: ${safeDirection}` : '',
    '',
    UNTRUSTED_PROMPT_NOTICE,
    '',
    'Apply only the minimal changes needed for the items below:',
    '',
  ];
  if (fixGroups.length > 0 && suggestionGroups.length > 0) {
    sections.push('## Required fixes');
    sections.push(...fixGroups.map((g, i) => buildGroupedFindingPromptItem(g, i, files, customPlaceholders)));
    sections.push('## Optional suggestions');
    sections.push(...suggestionGroups.map((g, i) => buildGroupedFindingPromptItem(g, i, files, customPlaceholders)));
    if (otherGroups.length > 0) {
      sections.push('## Other items');
      sections.push(...otherGroups.map((g, i) => buildGroupedFindingPromptItem(g, i, files, customPlaceholders)));
    }
  } else {
    const allGroups = groupFindings(subset);
    sections.push(...allGroups.map((g, i) => buildGroupedFindingPromptItem(g, i, files, customPlaceholders)));
  }
  return redactSecrets(sections.join('\n'));
}

