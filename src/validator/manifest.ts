import path from 'node:path';
import { decodeCssEscapes, stripCssComments } from './css-sanitizer';
import {
  CSS_VAR_NAME_PATTERN,
  MAX_THEME_ID_LENGTH,
  MAX_VAR_VALUE_LENGTH,
  SEMVER_PATTERN,
  THEME_ID_PATTERN,
  type ThemeManifest,
  type ValidationResult,
} from './types';

const REQUIRED_FIELDS = ['id', 'name', 'version', 'author', 'entryCss'] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isSafeRelativeCssPath(entryCss: string): boolean {
  if (entryCss.includes('\u0000') || entryCss.includes('\\') || entryCss.includes(':')) {
    return false;
  }
  if (entryCss.startsWith('/') || entryCss.includes('..')) {
    return false;
  }
  const withoutDotSlash = entryCss.startsWith('./') ? entryCss.slice(2) : entryCss;
  if (withoutDotSlash.length === 0 || !withoutDotSlash.toLowerCase().endsWith('.css')) {
    return false;
  }
  const normalized = path.posix.normalize(withoutDotSlash);
  if (normalized.startsWith('/') || normalized.startsWith('..') || !normalized.toLowerCase().endsWith('.css')) {
    return false;
  }
  return normalized.split('/').every((segment) => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(segment));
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
      valid: false,
      errors: ['theme.json must be a JSON object.'],
      warnings,
    };
  }

  for (const field of REQUIRED_FIELDS) {
    const val = raw[field];
    if (typeof val !== 'string' || val.trim().length === 0) {
      errors.push(`Field "${field}" must be a non-empty string.`);
    }
  }

  let description = '';
  if (raw.description !== undefined) {
    if (typeof raw.description !== 'string') {
      errors.push('Field "description" must be a string.');
    } else {
      description = raw.description.trim();
    }
  }

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (id) {
    if (id.length > MAX_THEME_ID_LENGTH || !THEME_ID_PATTERN.test(id)) {
      errors.push(`Field "id" ("${id}") must match ${THEME_ID_PATTERN.source} (max ${MAX_THEME_ID_LENGTH} chars).`);
    }
    if (expectedDirName !== undefined && id !== expectedDirName) {
      errors.push(`Field "id" ("${id}") must match theme directory name ("${expectedDirName}").`);
    }
  }

  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  if (version && !SEMVER_PATTERN.test(version)) {
    errors.push(`Field "version" ("${version}") must be a valid semver string (e.g. 1.0.0).`);
  }

  const entryCss = typeof raw.entryCss === 'string' ? raw.entryCss.trim() : '';
  if (entryCss && !isSafeRelativeCssPath(entryCss)) {
    errors.push(`Field "entryCss" ("${entryCss}") must be a safe relative .css path inside the theme directory.`);
  }

  if (!Object.hasOwn(raw, 'permissions') || !Array.isArray(raw.permissions)) {
    errors.push('Field "permissions" is required and must be an empty array [].');
  } else if (raw.permissions.length > 0) {
    errors.push(`Field "permissions" must be empty for CSS-only themes; received: ${JSON.stringify(raw.permissions)}.`);
  }

  const validatedVariables: Record<string, string> = {};
  if (raw.variables !== undefined) {
    if (!isPlainObject(raw.variables)) {
      errors.push('Field "variables" must be a JSON object.');
    } else {
      for (const [key, value] of Object.entries(raw.variables)) {
        if (!CSS_VAR_NAME_PATTERN.test(key)) {
          errors.push(`Variable key "${key}" must start with "--dy-skin-" and contain only lowercase letters, digits, or hyphens.`);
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
        const normalizedValue = decodeCssEscapes(stripCssComments(trimmed).text);
        if (
          /[{};<>]/.test(trimmed) ||
          /[{};<>]/.test(normalizedValue) ||
          /@import|url\s*\(|expression\s*\(/i.test(normalizedValue)
        ) {
          errors.push(`Variable "${key}" value contains disallowed characters or CSS injection constructs.`);
          continue;
        }
        validatedVariables[key] = trimmed;
      }
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      valid: false,
      errors,
      warnings,
    };
  }

  return {
    ok: true,
    valid: true,
    value: {
      id,
      name: (raw.name as string).trim(),
      version,
      author: (raw.author as string).trim(),
      description,
      entryCss: entryCss.startsWith('./') ? entryCss.slice(2) : entryCss,
      variables: validatedVariables,
      permissions: [],
    },
    errors,
    warnings,
  };
}
