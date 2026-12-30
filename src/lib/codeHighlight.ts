export type SyntaxTokenType = 'tag' | 'attr' | 'string' | 'expr' | 'punct' | 'comment' | 'plain';

export interface SyntaxToken {
  type: SyntaxTokenType;
  text: string;
}

export const SYNTAX_CLASS_MAP: Record<SyntaxTokenType, string> = {
  tag: 'text-[var(--code-tag)] font-medium',
  attr: 'text-[var(--code-attr)]',
  string: 'text-[var(--code-string)]',
  expr: 'text-[var(--code-expr)]',
  punct: 'text-[var(--code-punct)]',
  comment: 'text-[var(--code-comment)] italic',
  plain: 'text-[var(--text-primary)]',
};

function splitIntoTokenLines(rawTokens: SyntaxToken[]): SyntaxToken[][] {
  const lines: SyntaxToken[][] = [[]];
  for (const tok of rawTokens) {
    if (!tok.text) continue;
    const parts = tok.text.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) lines.push([]);
      const segment = parts[i];
      if (!segment) continue;
      const curLine = lines[lines.length - 1];
      const prev = curLine[curLine.length - 1];
      if (prev && prev.type === tok.type) {
        prev.text += segment;
      } else {
        curLine.push({ type: tok.type, text: segment });
      }
    }
  }
  return lines;
}

function readQuoted(code: string, start: number): number {
  const quote = code[start];
  let i = start + 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return code.length;
}

function pushExprTokens(exprText: string, out: SyntaxToken[]): void {
  let i = 0;
  while (i < exprText.length) {
    const ch = exprText[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = readQuoted(exprText, i);
      out.push({ type: 'string', text: exprText.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === '/' && exprText[i + 1] === '*') {
      const close = exprText.indexOf('*/', i + 2);
      const end = close === -1 ? exprText.length : close + 2;
      out.push({ type: 'comment', text: exprText.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === '/' && exprText[i + 1] === '/') {
      const nl = exprText.indexOf('\n', i + 2);
      const end = nl === -1 ? exprText.length : nl;
      out.push({ type: 'comment', text: exprText.slice(i, end) });
      i = end;
      continue;
    }
    let j = i + 1;
    while (
      j < exprText.length &&
      exprText[j] !== '"' &&
      exprText[j] !== "'" &&
      exprText[j] !== '`' &&
      !(exprText[j] === '/' && (exprText[j + 1] === '*' || exprText[j + 1] === '/'))
    ) {
      j += 1;
    }
    out.push({ type: 'expr', text: exprText.slice(i, j) });
    i = j;
  }
}

function readBalancedBracesEnd(code: string, openIdx: number): number {
  let depth = 1;
  let i = openIdx + 1;
  while (i < code.length && depth > 0) {
    const ch = code[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = readQuoted(code, i);
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      i = close === -1 ? code.length : close + 2;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      i = nl === -1 ? code.length : nl;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    i += 1;
  }
  return i;
}

function tokenizeJsxMarkup(code: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;

  while (i < code.length) {
    const ch = code[i];

    // Comments outside tags
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      const end = close === -1 ? code.length : close + 2;
      tokens.push({ type: 'comment', text: code.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      const end = nl === -1 ? code.length : nl;
      tokens.push({ type: 'comment', text: code.slice(i, end) });
      i = end;
      continue;
    }

    // JSX comment {/* ... */} or expression { ... }
    if (ch === '{') {
      const end = readBalancedBracesEnd(code, i);
      const inner = code.slice(i + 1, end - 1);
      if (inner.trimStart().startsWith('/*')) {
        tokens.push({ type: 'punct', text: '{' });
        tokens.push({ type: 'comment', text: inner });
        if (end <= code.length && code[end - 1] === '}') tokens.push({ type: 'punct', text: '}' });
      } else {
        tokens.push({ type: 'punct', text: '{' });
        pushExprTokens(inner, tokens);
        if (end <= code.length && code[end - 1] === '}') tokens.push({ type: 'punct', text: '}' });
      }
      i = end;
      continue;
    }

    // Opening or closing tag: <tag ...> or </tag>
    if (ch === '<' && (code[i + 1] === '/' || /[A-Za-z_>]/.test(code[i + 1] || ''))) {
      const isClose = code[i + 1] === '/';
      tokens.push({ type: 'punct', text: isClose ? '</' : '<' });
      i += isClose ? 2 : 1;

      const nameMatch = code.slice(i).match(/^[A-Za-z0-9_.$:-]+/);
      if (nameMatch) {
        tokens.push({ type: 'tag', text: nameMatch[0] });
        i += nameMatch[0].length;
      }

      // Attributes inside opening tag until > or />
      while (i < code.length) {
        const cur = code[i];
        if (/\s/.test(cur)) {
          let ws = i + 1;
          while (ws < code.length && /\s/.test(code[ws])) ws += 1;
          tokens.push({ type: 'plain', text: code.slice(i, ws) });
          i = ws;
          continue;
        }
        if (cur === '/' && code[i + 1] === '>') {
          tokens.push({ type: 'punct', text: '/>' });
          i += 2;
          break;
        }
        if (cur === '>') {
          tokens.push({ type: 'punct', text: '>' });
          i += 1;
          break;
        }
        if (cur === '{') {
          const end = readBalancedBracesEnd(code, i);
          const inner = code.slice(i + 1, end - 1);
          tokens.push({ type: 'punct', text: '{' });
          pushExprTokens(inner, tokens);
          if (code[end - 1] === '}') tokens.push({ type: 'punct', text: '}' });
          i = end;
          continue;
        }
        if (cur === '"' || cur === "'" || cur === '`') {
          const end = readQuoted(code, i);
          tokens.push({ type: 'string', text: code.slice(i, end) });
          i = end;
          continue;
        }
        if (cur === '=') {
          tokens.push({ type: 'punct', text: '=' });
          i += 1;
          continue;
        }
        const attrMatch = code.slice(i).match(/^[A-Za-z0-9_:.-]+/);
        if (attrMatch) {
          tokens.push({ type: 'attr', text: attrMatch[0] });
          i += attrMatch[0].length;
          continue;
        }
        tokens.push({ type: 'punct', text: cur });
        i += 1;
      }
      continue;
    }

    // String literal outside tag
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = readQuoted(code, i);
      tokens.push({ type: 'string', text: code.slice(i, end) });
      i = end;
      continue;
    }

    let j = i + 1;
    while (
      j < code.length &&
      code[j] !== '<' &&
      code[j] !== '{' &&
      code[j] !== '"' &&
      code[j] !== "'" &&
      code[j] !== '`' &&
      !(code[j] === '/' && (code[j + 1] === '*' || code[j + 1] === '/'))
    ) {
      j += 1;
    }
    tokens.push({ type: 'plain', text: code.slice(i, j) });
    i = j;
  }

  return tokens;
}

function tokenizeCss(code: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;
  let blockDepth = 0;
  let expectingValue = false;

  while (i < code.length) {
    const ch = code[i];

    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      const end = close === -1 ? code.length : close + 2;
      tokens.push({ type: 'comment', text: code.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const end = readQuoted(code, i);
      tokens.push({ type: 'string', text: code.slice(i, end) });
      i = end;
      continue;
    }

    if (/\s/.test(ch)) {
      let ws = i + 1;
      while (ws < code.length && /\s/.test(code[ws])) ws += 1;
      tokens.push({ type: 'plain', text: code.slice(i, ws) });
      i = ws;
      continue;
    }

    if (ch === '{') {
      blockDepth += 1;
      expectingValue = false;
      tokens.push({ type: 'punct', text: '{' });
      i += 1;
      continue;
    }

    if (ch === '}') {
      blockDepth = Math.max(0, blockDepth - 1);
      expectingValue = false;
      tokens.push({ type: 'punct', text: '}' });
      i += 1;
      continue;
    }

    if (blockDepth === 0) {
      let j = i;
      while (
        j < code.length &&
        code[j] !== '{' &&
        code[j] !== '"' &&
        code[j] !== "'" &&
        !(code[j] === '/' && code[j + 1] === '*')
      ) {
        j += 1;
      }
      tokens.push({ type: 'tag', text: code.slice(i, j) });
      i = j;
      continue;
    }

    // Inside CSS block
    if (ch === ':') {
      tokens.push({ type: 'punct', text: ':' });
      expectingValue = true;
      i += 1;
      continue;
    }

    if (ch === ';') {
      tokens.push({ type: 'punct', text: ';' });
      expectingValue = false;
      i += 1;
      continue;
    }

    if (ch === ',' || ch === '(' || ch === ')') {
      tokens.push({ type: 'punct', text: ch });
      i += 1;
      continue;
    }

    if (!expectingValue) {
      const propMatch = code.slice(i).match(/^[A-Za-z0-9_-]+/);
      if (propMatch) {
        tokens.push({ type: 'attr', text: propMatch[0] });
        i += propMatch[0].length;
        continue;
      }
    } else {
      let j = i;
      while (
        j < code.length &&
        code[j] !== ';' &&
        code[j] !== '}' &&
        code[j] !== '"' &&
        code[j] !== "'" &&
        !(code[j] === '/' && code[j + 1] === '*')
      ) {
        j += 1;
      }
      if (j > i) {
        tokens.push({ type: 'expr', text: code.slice(i, j) });
        i = j;
        continue;
      }
    }

    tokens.push({ type: 'plain', text: ch });
    i += 1;
  }

  return tokens;
}

export function tokenizeCodeLines(code: string, language?: string): SyntaxToken[][] {
  if (!code) return [];
  const lower = (language || '').toLowerCase();
  const looksCss =
    lower === 'css' ||
    lower === 'scss' ||
    (!['tsx', 'jsx', 'html'].includes(lower) &&
      !code.trimStart().startsWith('<') &&
      /^[^{<\n]*\{[^}]*:[^}]*\}/m.test(code));
  const rawTokens = looksCss ? tokenizeCss(code) : tokenizeJsxMarkup(code);
  return splitIntoTokenLines(rawTokens);
}
