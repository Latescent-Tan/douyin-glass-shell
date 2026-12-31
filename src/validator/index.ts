// Synchronous, Electron-free entry points shared by the main process and tests.
import type { ThemeManifest } from '../shared/types';
import { checkVariable } from './css';
import { checkSegment } from './files';
import { CSS_VAR_NAME_PATTERN, MAX_VAR_VALUE_LENGTH, SEMVER_PATTERN, THEME_ID_PATTERN, type ValidationResult } from './policy';
import { checkHtml } from './syntax';

export type { ThemeManifest } from '../shared/types';
export { validateAndFilterCss } from './css';
export * from './policy';

const textLimits = { id: 64, name: 100, version: 64, author: 100, description: 500, entryCss: 9 };
const fields = new Set([...Object.keys(textLimits), 'variables', 'permissions']);

function plainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function validateThemeManifest(raw: unknown, expectedDirName?: string): ValidationResult<ThemeManifest> {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!plainObject(raw)) return { ok: false, errors: ['theme.json must be a JSON object.'], warnings };

  for (const key of Object.keys(raw)) {
    if (!fields.has(key)) {
      errors.push(`Unexpected manifest field "${key.slice(0, 80)}".`);
      break;
    }
  }
  const text = {} as Record<keyof typeof textLimits, string>;
  for (const key of Object.keys(textLimits) as Array<keyof typeof textLimits>) {
    const value = raw[key];
    if (!Object.hasOwn(raw, key) || typeof value !== 'string' || !value.trim() || value.length > textLimits[key]) {
      errors.push(`Field "${key}" must be a non-empty string of at most ${textLimits[key]} characters.`);
      continue;
    }
    if (/[\u0000-\u001f\u007f\ufffd]/.test(value)) errors.push(`Invalid character in "${key}".`);
    try {
      checkHtml(value);
    } catch {
      errors.push(`HTML is not allowed in field "${key}".`);
    }
    text[key] = value;
  }

  if (text.id) {
    if (!THEME_ID_PATTERN.test(text.id)) errors.push('Invalid theme id.');
    else {
      try {
        checkSegment(text.id);
      } catch {
        errors.push('Reserved theme directory name.');
      }
    }
    if (expectedDirName !== undefined && text.id !== expectedDirName) errors.push('Theme id must match its directory.');
  }
  if (text.version && !SEMVER_PATTERN.test(text.version)) errors.push('Invalid semantic version.');
  if (text.entryCss !== 'style.css') errors.push('entryCss must be exactly "style.css".');
  if (!Object.hasOwn(raw, 'permissions') || !Array.isArray(raw.permissions) || raw.permissions.length !== 0) {
    errors.push('permissions must be an empty array [].');
  }

  const variables: Record<string, string> = {};
  if (!Object.hasOwn(raw, 'variables') || !plainObject(raw.variables)) {
    errors.push('variables must be a JSON object.');
  } else if (Object.keys(raw.variables).length > 256) {
    errors.push('At most 256 theme variables are allowed.');
  } else {
    for (const [key, value] of Object.entries(raw.variables)) {
      if (key.length > 100 || !CSS_VAR_NAME_PATTERN.test(key)) {
        errors.push(`Invalid --dy-skin- variable name "${key.slice(0, 100)}".`);
      } else if (typeof value !== 'string' || !value.trim() || value.length > MAX_VAR_VALUE_LENGTH) {
        errors.push(`Variable "${key}" must be a string of 1..${MAX_VAR_VALUE_LENGTH} characters.`);
      } else {
        try {
          checkVariable(value.trim());
          variables[key] = value.trim();
        } catch (error) {
          errors.push(`Variable "${key}": ${(error as Error).message}`);
        }
      }
    }
  }
  if (errors.length) return { ok: false, errors, warnings };
  return {
    ok: true,
    value: {
      ...text, name: text.name.trim(), author: text.author.trim(), description: text.description.trim(),
      variables, permissions: [],
    },
    errors,
    warnings,
  };
}
