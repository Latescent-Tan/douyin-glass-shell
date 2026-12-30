import fs from 'node:fs';
import path from 'node:path';
import type { WebContents } from 'electron';
import {
  THEME_ID_PATTERN,
  type ThemeManifest,
  validateAndFilterCss,
  validateThemeManifest,
} from '../validator';

export interface ThemeSummary {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  isValid: boolean;
  isActive: boolean;
  validationErrors: string[];
}

export interface ThemeApplyResult {
  ok: boolean;
  activeThemeId: string;
  warnings: string[];
  blockedRules: string[];
  error?: string;
}

interface BuildCssResult {
  ok: boolean;
  css: string;
  warnings: string[];
  blockedRules: string[];
  error?: string;
}

export class ThemeManager {
  private readonly themesRootDir: string;
  private currentThemeId = 'default';
  private currentCssKey: string | null = null;
  private readonly changeListeners = new Set<(themeId: string) => void>();

  constructor(themesRootDir: string) {
    this.themesRootDir = path.resolve(themesRootDir);
  }

  public getCurrentThemeId(): string {
    return this.currentThemeId;
  }

  public getCurrentCssKey(): string | null {
    return this.currentCssKey;
  }

  public onChange(listener: (themeId: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  private emitChange(): void {
    for (const listener of this.changeListeners) {
      listener(this.currentThemeId);
    }
  }

  private isInsideRoot(targetPath: string, rootPath: string): boolean {
    const resolvedRoot = path.resolve(rootPath);
    const resolvedTarget = path.resolve(targetPath);
    const relative = path.relative(resolvedRoot, resolvedTarget);
    return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
  }

  private readManifestFile(themeDir: string, dirName: string): {
    ok: boolean;
    manifest?: ThemeManifest;
    errors: string[];
  } {
    const manifestPath = path.join(themeDir, 'theme.json');
    if (!fs.existsSync(manifestPath)) {
      return { ok: false, errors: ['Missing theme.json'] };
    }

    let parsed: unknown;
    try {
      const raw = fs.readFileSync(manifestPath, 'utf8');
      parsed = JSON.parse(raw);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, errors: [`Invalid theme.json syntax: ${message}`] };
    }

    const validation = validateThemeManifest(parsed, dirName);
    if (!validation.ok || !validation.value) {
      return { ok: false, errors: validation.errors };
    }

    return { ok: true, manifest: validation.value, errors: [] };
  }

  public listThemes(): ThemeSummary[] {
    if (!fs.existsSync(this.themesRootDir)) {
      return [];
    }

    const entries = fs.readdirSync(this.themesRootDir, { withFileTypes: true });
    const summaries: ThemeSummary[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }

      const dirName = entry.name;
      const themeDir = path.join(this.themesRootDir, dirName);
      if (!this.isInsideRoot(themeDir, this.themesRootDir)) {
        continue;
      }

      const result = this.readManifestFile(themeDir, dirName);
      if (!result.ok || !result.manifest) {
        summaries.push({
          id: dirName,
          name: dirName,
          version: '0.0.0',
          author: 'unknown',
          description: 'Invalid theme manifest.',
          isValid: false,
          isActive: dirName === this.currentThemeId,
          validationErrors: result.errors,
        });
        continue;
      }

      const manifest = result.manifest;
      summaries.push({
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        author: manifest.author,
        description: manifest.description,
        isValid: true,
        isActive: manifest.id === this.currentThemeId,
        validationErrors: [],
      });
    }

    summaries.sort((a, b) => {
      if (a.id === 'default' && b.id !== 'default') return -1;
      if (b.id === 'default' && a.id !== 'default') return 1;
      return a.id.localeCompare(b.id);
    });

    return summaries;
  }

  private buildThemeCss(themeId: string): BuildCssResult {
    if (!THEME_ID_PATTERN.test(themeId)) {
      return {
        ok: false,
        css: '',
        warnings: [],
        blockedRules: [],
        error: `Invalid theme id "${themeId}".`,
      };
    }

    const themeDir = path.resolve(this.themesRootDir, themeId);
    if (!this.isInsideRoot(themeDir, this.themesRootDir) || !fs.existsSync(themeDir)) {
      return {
        ok: false,
        css: '',
        warnings: [],
        blockedRules: [],
        error: `Theme "${themeId}" does not exist.`,
      };
    }

    const manifestResult = this.readManifestFile(themeDir, themeId);
    if (!manifestResult.ok || !manifestResult.manifest) {
      return {
        ok: false,
        css: '',
        warnings: [],
        blockedRules: [],
        error: `Theme "${themeId}" failed manifest validation: ${manifestResult.errors.join('; ')}`,
      };
    }

    const manifest = manifestResult.manifest;
    const cssPath = path.resolve(themeDir, manifest.entryCss);
    if (!this.isInsideRoot(cssPath, themeDir) || !fs.existsSync(cssPath)) {
      return {
        ok: false,
        css: '',
        warnings: [],
        blockedRules: [],
        error: `Entry stylesheet "${manifest.entryCss}" not found in theme "${themeId}".`,
      };
    }

    const rawCss = fs.readFileSync(cssPath, 'utf8');
    const filtered = validateAndFilterCss(rawCss);
    if (!filtered.ok) {
      return {
        ok: false,
        css: '',
        warnings: filtered.warnings,
        blockedRules: filtered.blockedRules,
        error: `CSS validation failed: ${filtered.errors.join('; ')}`,
      };
    }

    const varEntries = Object.entries(manifest.variables);
    const rootBlock =
      varEntries.length > 0
        ? `:root {\n${varEntries.map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}\n\n`
        : '';

    const combinedCss = `${rootBlock}${filtered.css}`.trim();
    return {
      ok: true,
      css: combinedCss,
      warnings: filtered.warnings,
      blockedRules: filtered.blockedRules,
    };
  }

  private async removeActiveCss(webContents: WebContents): Promise<void> {
    if (!this.currentCssKey) {
      return;
    }

    const keyToRemove = this.currentCssKey;
    this.currentCssKey = null;

    if (webContents.isDestroyed()) {
      return;
    }

    try {
      await webContents.removeInsertedCSS(keyToRemove);
    } catch {
      // Stale key after navigation or reload can be safely ignored.
    }
  }

  public async applyTheme(webContents: WebContents, themeId: string): Promise<ThemeApplyResult> {
    if (webContents.isDestroyed()) {
      return {
        ok: false,
        activeThemeId: this.currentThemeId,
        warnings: [],
        blockedRules: [],
        error: 'Target WebContents has been destroyed.',
      };
    }

    const built = this.buildThemeCss(themeId);
    if (!built.ok) {
      return {
        ok: false,
        activeThemeId: this.currentThemeId,
        warnings: built.warnings,
        blockedRules: built.blockedRules,
        error: built.error,
      };
    }

    await this.removeActiveCss(webContents);

    if (built.css.length > 0) {
      const insertedKey = await webContents.insertCSS(built.css);
      this.currentCssKey = insertedKey;
    }

    this.currentThemeId = themeId;
    this.emitChange();

    return {
      ok: true,
      activeThemeId: this.currentThemeId,
      warnings: built.warnings,
      blockedRules: built.blockedRules,
    };
  }

  public async resetTheme(webContents: WebContents): Promise<ThemeApplyResult> {
    await this.removeActiveCss(webContents);
    this.currentThemeId = 'default';
    this.emitChange();

    return {
      ok: true,
      activeThemeId: 'default',
      warnings: [],
      blockedRules: [],
    };
  }

  public async reapplyCurrentTheme(webContents: WebContents): Promise<void> {
    this.currentCssKey = null;
    if (this.currentThemeId === 'default' || webContents.isDestroyed()) {
      return;
    }
    await this.applyTheme(webContents, this.currentThemeId);
  }
}
