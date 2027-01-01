import fs from 'node:fs';
import path from 'node:path';
import {
  ALLOWED_ASSET_EXTENSIONS,
  INTERNAL_BG_DATA_URL_PLACEHOLDER,
  MAX_CSS_BYTES,
  type CssFilterResult,
  type CssValidationOptions,
} from './types';

const ALLOWED_EXT_SET = new Set<string>(ALLOWED_ASSET_EXTENSIONS);
const SAFE_DATA_IMAGE_REGEX = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i;
const VOLATILE_HASH_CLASS_REGEX = /\.(?:(?:css|sc|jsx)-[a-zA-Z0-9_-]{5,}|[a-zA-Z0-9_-]+__[a-zA-Z0-9]{5,})/g;

/** Decodes CSS hex escapes (`\69mport`) and backslash-escaped characters (`\u`). */
export function decodeCssEscapes(input: string): string {
  return input
    .replace(/\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?/g, (_match, hex: string) => {
      const codePoint = Number.parseInt(hex, 16);
      if (!Number.isFinite(codePoint) || codePoint === 0 || codePoint > 0x10ffff) {
        return '\uFFFD';
      }
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
        return '\uFFFD';
      }
      return String.fromCodePoint(codePoint);
    })
    .replace(/\\([^\r\n\f0-9a-fA-F])/g, '$1');
}

/** Strips CSS block comments while respecting quoted strings and detecting unclosed comments. */
export function stripCssComments(input: string): { text: string; hasUnclosedComment: boolean } {
  let out = '';
  let i = 0;
  let quote: '"' | "'" | null = null;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < input.length) {
        out += input[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      const closeIndex = input.indexOf('*/', i + 2);
      if (closeIndex === -1) {
        return { text: out, hasUnclosedComment: true };
      }
      i = closeIndex + 2;
      continue;
    }

    out += ch;
    i++;
  }

  return { text: out, hasUnclosedComment: false };
}

function checkBalancedBraces(cssWithoutComments: string): boolean {
  let depth = 0;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < cssWithoutComments.length; i++) {
    const ch = cssWithoutComments[i];
    if (quote) {
      if (ch === '\\' && i + 1 < cssWithoutComments.length) {
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth < 0) {
        return false;
      }
    }
  }

  return quote === null && depth === 0;
}

function isInsideDirectory(targetPath: string, rootDir: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const relative = path.relative(resolvedRoot, resolvedTarget);
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function isSafeAssetUrl(rawTarget: string, themeDir?: string): { ok: boolean; error?: string } {
  let unquoted = rawTarget.trim();
  if (
    (unquoted.startsWith('"') && unquoted.endsWith('"') && unquoted.length >= 2) ||
    (unquoted.startsWith("'") && unquoted.endsWith("'") && unquoted.length >= 2)
  ) {
    unquoted = unquoted.slice(1, -1).trim();
  }

  const decoded = decodeCssEscapes(unquoted).trim();
  if (decoded.length === 0) {
    return { ok: false, error: 'Empty url() reference is not allowed.' };
  }

  if (/[\u0000-\u001f\u007f]/.test(decoded)) {
    return { ok: false, error: 'Control characters are not allowed in url().' };
  }

  const lower = decoded.toLowerCase();

  // Strictly block remote and dangerous schemes.
  if (
    lower.startsWith('http:') ||
    lower.startsWith('https:') ||
    lower.startsWith('//') ||
    lower.startsWith('ftp:') ||
    lower.startsWith('ws:') ||
    lower.startsWith('wss:') ||
    lower.startsWith('file:') ||
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('about:')
  ) {
    return { ok: false, error: `Disallowed remote or unsafe url() scheme: "${decoded.slice(0, 80)}".` };
  }

  if (lower.startsWith('data:')) {
    const match = SAFE_DATA_IMAGE_REGEX.exec(decoded);
    if (!match || match[2].length % 4 !== 0 || match[2].length === 0) {
      return {
        ok: false,
        error: 'Only base64 data:image/(png|jpeg|webp|gif) URLs are allowed (SVG/HTML data URLs are blocked).',
      };
    }
    return { ok: true };
  }

  if (decoded.includes('?') || decoded.includes('#') || decoded.includes('\\') || decoded.includes(':')) {
    return { ok: false, error: `Disallowed characters in local asset url(): "${decoded.slice(0, 80)}".` };
  }

  if (decoded.startsWith('/') || decoded.includes('..')) {
    return { ok: false, error: `Path traversal or absolute path is not allowed in url(): "${decoded.slice(0, 80)}".` };
  }

  const normalized = path.posix.normalize(decoded.startsWith('./') ? decoded.slice(2) : decoded);
  if (!normalized.startsWith('assets/') || normalized.startsWith('assets/../') || normalized.includes('/../')) {
    return { ok: false, error: `Local url() must reference a file under "./assets/": "${decoded.slice(0, 80)}".` };
  }

  const ext = path.posix.extname(normalized).toLowerCase();
  if (!ALLOWED_EXT_SET.has(ext)) {
    return {
      ok: false,
      error: `Unsupported asset extension "${ext || '(none)'}" (allowed: ${ALLOWED_ASSET_EXTENSIONS.join(', ')}). SVG is disallowed.`,
    };
  }

  if (themeDir) {
    const assetsRoot = path.resolve(themeDir, 'assets');
    const resolvedFile = path.resolve(themeDir, normalized);
    if (!isInsideDirectory(resolvedFile, assetsRoot)) {
      return { ok: false, error: `Asset path escapes theme assets directory: "${decoded.slice(0, 80)}".` };
    }
    if (!fs.existsSync(resolvedFile)) {
      return { ok: false, error: `Referenced asset file does not exist: "${normalized}".` };
    }
    const stat = fs.statSync(resolvedFile);
    if (!stat.isFile()) {
      return { ok: false, error: `Referenced asset path is not a regular file: "${normalized}".` };
    }
  }

  return { ok: true };
}

function getPrecedingPropertyName(source: string, matchIndex: number): string | null {
  const before = source.slice(Math.max(0, matchIndex - 120), matchIndex);
  const colonIdx = before.lastIndexOf(':');
  if (colonIdx === -1) {
    return null;
  }
  const propSlice = before.slice(0, colonIdx);
  const match = /([a-zA-Z0-9_-]+)\s*$/.exec(propSlice);
  return match ? decodeCssEscapes(match[1]).toLowerCase() : null;
}

function extractUrlCalls(css: string): Array<{ raw: string; target: string; index: number }> {
  const results: Array<{ raw: string; target: string; index: number }> = [];
  const pattern = /url\s*\(/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(css)) !== null) {
    const start = match.index;
    let i = pattern.lastIndex;
    let quote: '"' | "'" | null = null;
    let depth = 1;

    while (i < css.length && depth > 0) {
      const ch = css[i];
      if (quote) {
        if (ch === '\\' && i + 1 < css.length) {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
        continue;
      }
      if (ch === '(') {
        depth++;
      } else if (ch === ')') {
        depth--;
        if (depth === 0) {
          const target = css.slice(pattern.lastIndex, i);
          results.push({ raw: css.slice(start, i + 1), target, index: start });
          pattern.lastIndex = i + 1;
          break;
        }
      }
      i++;
    }

    if (depth > 0) {
      results.push({ raw: css.slice(start), target: css.slice(pattern.lastIndex), index: start });
      break;
    }
  }

  return results;
}

function fail(errors: string[], warnings: string[], blockedRules: string[] = errors): CssFilterResult {
  return {
    ok: false,
    valid: false,
    css: '',
    sanitizedCss: undefined,
    blockedRules,
    errors,
    warnings,
  };
}

/**
 * Validates and sanitizes raw CSS before calling `webContents.insertCSS()`.
 * Fail-closed: any disallowed directive, escape bypass, remote URL, or injection
 * construct rejects the stylesheet with `valid: false` / `ok: false`.
 */
export function validateAndFilterCss(
  rawCss: string,
  options?: CssValidationOptions,
): CssFilterResult {
  const errors: string[] = [];
  const blockedRules: string[] = [];
  const warnings: string[] = [];

  if (typeof rawCss !== 'string') {
    return fail(['CSS content must be a string.'], warnings);
  }

  const withoutBom = rawCss.replace(/^\uFEFF/, '');
  if (withoutBom.includes('\u0000')) {
    return fail(['CSS contains disallowed null byte.'], warnings);
  }

  if (Buffer.byteLength(withoutBom, 'utf8') > MAX_CSS_BYTES) {
    return fail([`CSS file exceeds maximum allowed size (${MAX_CSS_BYTES} bytes).`], warnings);
  }

  const stripped = stripCssComments(withoutBom);
  if (stripped.hasUnclosedComment) {
    return fail(['CSS contains an unclosed comment block.'], warnings);
  }

  if (!checkBalancedBraces(stripped.text)) {
    return fail(['CSS contains unbalanced braces or unclosed string literal.'], warnings);
  }

  // Decode CSS escapes on the comment-stripped text so obfuscated directives
  // like `@\69mport`, `@im/**/port`, `u/**/rl(...)`, `\65xpression(...)` are caught.
  const normalized = decodeCssEscapes(stripped.text);

  if (/<\s*script\b|<\s*\/\s*style\b/i.test(withoutBom) || /<\s*script\b|<\s*\/\s*style\b/i.test(normalized)) {
    errors.push('CSS contains disallowed HTML tag sequence (<script or </style).');
    blockedRules.push('Blocked HTML tag sequence');
  }

  if (/@import\b/i.test(normalized)) {
    errors.push('CSS @import rules are strictly disallowed (including escaped or obfuscated variants).');
    blockedRules.push('Blocked @import rule');
  }

  if (/\bexpression\s*\(/i.test(normalized)) {
    errors.push('CSS expression() is strictly disallowed.');
    blockedRules.push('Blocked expression()');
  }

  if (/(?:^|[;{\s])(?:-ms-)?behavior\s*:/i.test(normalized)) {
    errors.push('CSS behavior property is strictly disallowed.');
    blockedRules.push('Blocked behavior:');
  }

  if (/(?:^|[;{\s])-moz-binding\s*:/i.test(normalized)) {
    errors.push('CSS -moz-binding property is strictly disallowed.');
    blockedRules.push('Blocked -moz-binding:');
  }

  const allowPlaceholder = options?.allowInternalBgPlaceholder !== false;
  const urlCalls = extractUrlCalls(normalized);
  for (const call of urlCalls) {
    const cleanTarget = call.target.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    const precedingProp = getPrecedingPropertyName(normalized, call.index);
    if (
      allowPlaceholder &&
      cleanTarget === INTERNAL_BG_DATA_URL_PLACEHOLDER &&
      (precedingProp === '--dy-skin-bg-image' || precedingProp === 'background-image')
    ) {
      continue;
    }

    const check = isSafeAssetUrl(call.target, options?.themeDir);
    if (!check.ok) {
      const message = check.error ?? `Blocked url(): ${call.raw.slice(0, 80)}`;
      errors.push(message);
      blockedRules.push(`Blocked url(): ${call.raw.slice(0, 120)}`);
    }
  }

  if (errors.length > 0) {
    return fail(errors, warnings, blockedRules);
  }

  // Non-blocking lint warning for volatile bundler hash class names.
  let hashMatch: RegExpExecArray | null;
  VOLATILE_HASH_CLASS_REGEX.lastIndex = 0;
  while ((hashMatch = VOLATILE_HASH_CLASS_REGEX.exec(stripped.text)) !== null) {
    if (warnings.length >= 20) break;
    warnings.push(`Volatile class selector "${hashMatch[0]}" detected; prefer semantic selectors.`);
  }

  return {
    ok: true,
    valid: true,
    css: withoutBom,
    sanitizedCss: withoutBom,
    blockedRules: [],
    errors: [],
    warnings,
  };
}
