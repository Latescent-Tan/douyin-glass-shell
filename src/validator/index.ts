/**
 * Theme manifest and CSS security validator.
 *
 * Intentionally has ZERO Electron dependencies so it can be unit-tested
 * directly under Node.js / Vitest and reused across CI pipelines.
 */

import fs from 'node:fs';
import path from 'node:path';
import { validateAndFilterCss } from './css-sanitizer';
import { validateThemeManifest } from './manifest';
import type { ThemeDirectoryValidationResult } from './types';

export * from './types';
export { validateThemeManifest } from './manifest';
export { decodeCssEscapes, stripCssComments, validateAndFilterCss } from './css-sanitizer';

function isInsideDir(targetPath: string, rootDir: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const relative = path.relative(resolvedRoot, resolvedTarget);
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Validates a theme directory end-to-end: `theme.json`, entry stylesheet containment,
 * CSS security sanitization, and local `./assets/` image references.
 */
export function validateThemeDirectory(themeDir: string): ThemeDirectoryValidationResult {
  const resolvedDir = path.resolve(themeDir);
  const dirName = path.basename(resolvedDir);
  const manifestPath = path.join(resolvedDir, 'theme.json');

  if (!fs.existsSync(manifestPath)) {
    return {
      ok: false,
      valid: false,
      themeId: dirName,
      errors: [`Missing theme.json in "${dirName}".`],
      warnings: [],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      valid: false,
      themeId: dirName,
      errors: [`Invalid theme.json syntax in "${dirName}": ${message}`],
      warnings: [],
    };
  }

  const manifestResult = validateThemeManifest(parsed, dirName);
  if (!manifestResult.ok || !manifestResult.value) {
    return {
      ok: false,
      valid: false,
      themeId: dirName,
      errors: manifestResult.errors,
      warnings: manifestResult.warnings,
    };
  }

  const manifest = manifestResult.value;
  const entryPath = path.resolve(resolvedDir, manifest.entryCss);
  if (!isInsideDir(entryPath, resolvedDir) || !fs.existsSync(entryPath)) {
    return {
      ok: false,
      valid: false,
      themeId: manifest.id,
      manifest,
      errors: [`Entry stylesheet "${manifest.entryCss}" not found or escapes theme directory.`],
      warnings: manifestResult.warnings,
    };
  }

  const rawCss = fs.readFileSync(entryPath, 'utf8');
  const cssResult = validateAndFilterCss(rawCss, {
    themeDir: resolvedDir,
    allowInternalBgPlaceholder: false,
  });

  return {
    ok: cssResult.ok,
    valid: cssResult.valid,
    themeId: manifest.id,
    manifest,
    sanitizedCss: cssResult.sanitizedCss,
    errors: cssResult.errors,
    warnings: [...manifestResult.warnings, ...cssResult.warnings],
  };
}
