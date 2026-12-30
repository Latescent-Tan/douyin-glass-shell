/**
 * Theme manifest and CSS security validator.
 *
 * Intentionally has ZERO Electron dependencies so it can be unit-tested
 * directly under Node.js by Codex or CI.
 */

export interface ThemeManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  entryCss: string;
  variables: Record<string, string>;
  permissions: [];
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors: string[];
  warnings: string[];
}

export interface CssFilterResult {
  ok: boolean;
  css: string;
  blockedRules: string[];
  errors: string[];
  warnings: string[];
}

export const THEME_ID_PATTERN = /^[a-z0-9][a-z0-9-_]{0,63}$/;
export const CSS_VAR_NAME_PATTERN = /^--dy-skin-[a-z0-9-]+$/;
export const SEMVER_PATTERN = /^\d+\.\d+\.\d+(-[\w.-]+)?$/;
export const MAX_CSS_BYTES = 512 * 1024;
export const MAX_VAR_VALUE_LENGTH = 200;

const REQUIRED_STRING_FIELDS: Array<keyof Pick<ThemeManifest, 'id' | 'name' | 'version' | 'author' | 'description' | 'entryCss'>> = [
  'id',
  'name',
  'version',
  'author',
  'description',
  'entryCss',
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeEntryCssPath(entryCss: string): boolean {
  if (!entryCss.toLowerCase().endsWith('.css')) {
    return false;
  }
  if (entryCss.includes('..') || entryCss.includes('/') || entryCss.includes('\\') || entryCss.includes(':')) {
    return false;
  }
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.css$/.test(entryCss);
}

export function validateThemeManifest(
  raw: unknown,
  expectedDirName?: string,
): ValidationResult<ThemeManifest> {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isPlainObject(raw)) {
    return {
      ok: false,
      errors: ['theme.json must be a JSON object.'],
      warnings,
    };
  }

  for (const field of REQUIRED_STRING_FIELDS) {
    const val = raw[field];
    if (typeof val !== 'string' || val.trim().length === 0) {
      errors.push(`Field "${field}" must be a non-empty string.`);
    }
  }

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (id && !THEME_ID_PATTERN.test(id)) {
    errors.push(`Field "id" ("${id}") must match ${THEME_ID_PATTERN.source}.`);
  }
  if (expectedDirName !== undefined && id && id !== expectedDirName) {
    errors.push(`Field "id" ("${id}") must match theme directory name ("${expectedDirName}").`);
  }

  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  if (version && !SEMVER_PATTERN.test(version)) {
    errors.push(`Field "version" ("${version}") must be a valid semver string (e.g. 1.0.0).`);
  }

  const entryCss = typeof raw.entryCss === 'string' ? raw.entryCss.trim() : '';
  if (entryCss && !isSafeEntryCssPath(entryCss)) {
    errors.push(`Field "entryCss" ("${entryCss}") must be a safe top-level .css filename (no path traversal or slashes).`);
  }

  if (!Array.isArray(raw.permissions)) {
    errors.push('Field "permissions" is required and must be an empty array [].');
  } else if (raw.permissions.length > 0) {
    errors.push(`Field "permissions" must be empty for CSS-only themes; received: ${JSON.stringify(raw.permissions)}.`);
  }

  const validatedVariables: Record<string, string> = {};
  if (!isPlainObject(raw.variables)) {
    errors.push('Field "variables" is required and must be a JSON object.');
  } else {
    for (const [key, value] of Object.entries(raw.variables)) {
      if (!CSS_VAR_NAME_PATTERN.test(key)) {
        errors.push(`Variable key "${key}" must use the "--dy-skin-" prefix and lowercase alphanumeric/hyphen characters.`);
        continue;
      }
      if (typeof value !== 'string') {
        errors.push(`Variable "${key}" value must be a string.`);
        continue;
      }
      const trimmed = value.trim();
      if (trimmed.length === 0 || trimmed.length > MAX_VAR_VALUE_LENGTH) {
        errors.push(`Variable "${key}" value must be 1..${MAX_VAR_VALUE_LENGTH} characters.`);
        continue;
      }
      if (/[{};<>]/.test(trimmed) || /@import|url\s*\(/i.test(trimmed)) {
        errors.push(`Variable "${key}" value contains disallowed characters or CSS directives.`);
        continue;
      }
      validatedVariables[key] = trimmed;
    }
  }

  // TODO(Codex): Reject unexpected top-level keys or warn for forward-compatible metadata fields (e.g. license, preview).

  if (errors.length > 0) {
    return { ok: false, errors, warnings };
  }

  return {
    ok: true,
    value: {
      id,
      name: (raw.name as string).trim(),
      version,
      author: (raw.author as string).trim(),
      description: (raw.description as string).trim(),
      entryCss,
      variables: validatedVariables,
      permissions: [],
    },
    errors,
    warnings,
  };
}

/**
 * Validates and sanitizes raw theme CSS before calling webContents.insertCSS().
 *
 * Baseline regex guardrails only — see TODO(Codex) items below for AST hardening.
 */
export function validateAndFilterCss(rawCss: string): CssFilterResult {
  const blockedRules: string[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  if (typeof rawCss !== 'string') {
    return {
      ok: false,
      css: '',
      blockedRules,
      errors: ['CSS content must be a string.'],
      warnings,
    };
  }

  let css = rawCss.replace(/^\uFEFF/, '');
  const byteLength = Buffer.byteLength(css, 'utf8');
  if (byteLength > MAX_CSS_BYTES) {
    return {
      ok: false,
      css: '',
      blockedRules,
      errors: [`CSS file exceeds maximum allowed size (${MAX_CSS_BYTES} bytes).`],
      warnings,
    };
  }

  if (/<\s*script\b|<\s*\/\s*style\b/i.test(css)) {
    return {
      ok: false,
      css: '',
      blockedRules,
      errors: ['CSS contains disallowed HTML tag sequence (<script or </style).'],
      warnings,
    };
  }

  // Block all @import directives (local or remote).
  css = css.replace(/@import\b[^;]*(;|$)/gi, (match) => {
    blockedRules.push(`Blocked @import: ${match.trim().slice(0, 120)}`);
    return '/* [blocked @import] */';
  });

  // Block remote/dangerous url(...) references.
  css = css.replace(/url\(\s*(['"]?)([\s\S]*?)\1\s*\)/gi, (match, _quote, rawTarget: string) => {
    const target = rawTarget.trim().toLowerCase();
    const isRemoteOrDangerous =
      target.startsWith('http:') ||
      target.startsWith('https:') ||
      target.startsWith('//') ||
      target.startsWith('ftp:') ||
      target.startsWith('javascript:') ||
      target.startsWith('vbscript:') ||
      target.startsWith('data:text/html') ||
      target.startsWith('data:application/');

    if (isRemoteOrDangerous) {
      blockedRules.push(`Blocked url(): ${match.trim().slice(0, 120)}`);
      return 'none /* [blocked url] */';
    }
    return match;
  });

  // Block legacy script-execution vectors in CSS.
  css = css.replace(/expression\s*\([^)]*\)/gi, (match) => {
    blockedRules.push(`Blocked expression(): ${match.trim().slice(0, 120)}`);
    return 'none /* [blocked expression] */';
  });
  css = css.replace(/-moz-binding\s*:[^;}]*/gi, (match) => {
    blockedRules.push(`Blocked -moz-binding: ${match.trim().slice(0, 120)}`);
    return '/* [blocked -moz-binding] */';
  });
  css = css.replace(/\bbehavior\s*:[^;}]*/gi, (match) => {
    blockedRules.push(`Blocked behavior: ${match.trim().slice(0, 120)}`);
    return '/* [blocked behavior] */';
  });

  if (blockedRules.length > 0) {
    warnings.push(`Filtered ${blockedRules.length} disallowed CSS rule(s).`);
  }

  // TODO(Codex): Replace regex filtering with a proper CSS AST parser (e.g. postcss or css-tree)
  // to prevent escape/comment-splitting bypasses such as `\69mport`, `u/**/rl(...)`, or nested quotes.
  // TODO(Codex): Resolve and validate relative `assets/...` url() references against the theme's
  // `assets/` directory with MIME allowlist (png/jpg/webp/svg/gif) and per-file size caps.
  // TODO(Codex): Add a selector linter that warns when themes rely on volatile bundler hash class names.
  // TODO(Codex): Add comprehensive unit tests covering bypass payloads, malformed JSON, and path traversal.

  return {
    ok: true,
    css,
    blockedRules,
    errors,
    warnings,
  };
}
