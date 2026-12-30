import fs from 'node:fs';
import path from 'node:path';
import type { WebContents } from 'electron';
import {
  THEME_ID_PATTERN,
  type ThemeManifest,
  validateAndFilterCss,
  validateThemeManifest,
} from '../validator';
import type { AppearanceStore, BackgroundSizeMode, UserAppearance } from './appearance-store';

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

export interface ActiveCssKeys {
  themeCssKey: string | null;
  backgroundCssKey: string | null;
  appearanceCssKey: string | null;
}

interface BuildCssResult {
  ok: boolean;
  css: string;
  warnings: string[];
  blockedRules: string[];
  error?: string;
}

function mapBackgroundSize(mode: BackgroundSizeMode): string {
  switch (mode) {
    case 'contain':
      return 'contain';
    case 'center':
      return 'auto';
    case 'cover':
    default:
      return 'cover';
  }
}

export class ThemeManager {
  private readonly themesRootDir: string;
  private readonly appearanceStore: AppearanceStore | null;
  private currentThemeId = 'default';
  private themeCssKey: string | null = null;
  private backgroundCssKey: string | null = null;
  private appearanceCssKey: string | null = null;
  private cssOpQueue: Promise<void> = Promise.resolve();
  private readonly changeListeners = new Set<(themeId: string) => void>();

  constructor(themesRootDir: string, appearanceStore?: AppearanceStore) {
    this.themesRootDir = path.resolve(themesRootDir);
    this.appearanceStore = appearanceStore ?? null;
  }

  public getCurrentThemeId(): string {
    return this.currentThemeId;
  }

  public getCurrentCssKey(): string | null {
    return this.themeCssKey ?? this.appearanceCssKey ?? this.backgroundCssKey;
  }

  public getActiveCssKeys(): ActiveCssKeys {
    return {
      themeCssKey: this.themeCssKey,
      backgroundCssKey: this.backgroundCssKey,
      appearanceCssKey: this.appearanceCssKey,
    };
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

  private enqueueCssOp<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.cssOpQueue.then(operation, operation);
    this.cssOpQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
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

  private buildBackgroundCss(appearance: UserAppearance, dataUrl: string): string {
    const cssSize = mapBackgroundSize(appearance.backgroundSize);
    return [
      'html {',
      `  background-image: url("${dataUrl}") !important;`,
      '  background-position: center center !important;',
      '  background-repeat: no-repeat !important;',
      '  background-attachment: fixed !important;',
      `  background-size: ${cssSize} !important;`,
      '  background-color: #0e0f14 !important;',
      '}',
    ].join('\n');
  }

  private buildAppearanceCss(appearance: UserAppearance, hasBackgroundImage: boolean): string {
    const cssSize = mapBackgroundSize(appearance.backgroundSize);
    const lines: string[] = [
      ':root {',
      `  --dy-skin-bg-opacity: ${appearance.bgOpacity};`,
      `  --dy-skin-blur: ${appearance.blurPx}px;`,
      `  --dy-skin-radius: ${appearance.radiusPx}px;`,
      `  --dy-skin-accent: ${appearance.accentColor};`,
      `  --dy-skin-bg-size: ${cssSize};`,
      '}',
      '',
      'body {',
      '  background-color: rgba(14, 15, 20, var(--dy-skin-bg-opacity)) !important;',
      '  min-height: 100vh !important;',
      '}',
      '',
      '#root,',
      '#douyin-right-container,',
      'main {',
      '  background-color: transparent !important;',
      '}',
      '',
      'header,',
      '[role="banner"] {',
      '  background-color: rgba(18, 20, 26, var(--dy-skin-bg-opacity)) !important;',
      '  backdrop-filter: blur(var(--dy-skin-blur)) saturate(140%) !important;',
      '  -webkit-backdrop-filter: blur(var(--dy-skin-blur)) saturate(140%) !important;',
      '}',
      '',
      'nav,',
      'aside,',
      '[role="navigation"] {',
      '  background-color: rgba(16, 18, 24, var(--dy-skin-bg-opacity)) !important;',
      '  backdrop-filter: blur(var(--dy-skin-blur)) !important;',
      '  -webkit-backdrop-filter: blur(var(--dy-skin-blur)) !important;',
      '}',
      '',
      '[role="dialog"],',
      '[role="menu"],',
      '[role="listbox"] {',
      '  background-color: rgba(20, 22, 30, calc(var(--dy-skin-bg-opacity) + 0.1)) !important;',
      '  backdrop-filter: blur(var(--dy-skin-blur)) saturate(150%) !important;',
      '  -webkit-backdrop-filter: blur(var(--dy-skin-blur)) saturate(150%) !important;',
      '  border-radius: var(--dy-skin-radius) !important;',
      '}',
      '',
      'video,',
      'input[type="text"],',
      'input[type="search"],',
      'textarea,',
      '[role="search"] {',
      '  border-radius: var(--dy-skin-radius) !important;',
      '}',
      '',
      'input[type="text"]:focus,',
      'input[type="search"]:focus,',
      'textarea:focus {',
      '  outline-color: var(--dy-skin-accent) !important;',
      '  border-color: var(--dy-skin-accent) !important;',
      '}',
      '',
      '::selection {',
      '  background-color: var(--dy-skin-accent);',
      '  color: #ffffff;',
      '}',
      '',
      ':focus-visible {',
      '  outline-color: var(--dy-skin-accent);',
      '}',
      '',
      '::-webkit-scrollbar-thumb:hover {',
      '  background: var(--dy-skin-accent);',
      '}',
    ];

    if (hasBackgroundImage) {
      lines.push(
        '',
        'body > div,',
        '#douyin-header,',
        '[data-e2e="feed-active-video"] {',
        '  background-color: transparent !important;',
        '}',
      );
    }

    return lines.join('\n');
  }

  private async removeKey(webContents: WebContents, key: string | null): Promise<void> {
    if (!key || webContents.isDestroyed()) {
      return;
    }
    try {
      await webContents.removeInsertedCSS(key);
    } catch {
      // Stale key after navigation or reload can be safely ignored.
    }
  }

  private async applyBackgroundLayerUnsafe(
    webContents: WebContents,
    appearance: UserAppearance,
    dataUrl: string | null,
  ): Promise<void> {
    const oldKey = this.backgroundCssKey;
    this.backgroundCssKey = null;

    if (!appearance.appearanceEnabled || !dataUrl) {
      await this.removeKey(webContents, oldKey);
      return;
    }

    const css = this.buildBackgroundCss(appearance, dataUrl);
    const nextKey = await webContents.insertCSS(css);
    this.backgroundCssKey = nextKey;
    await this.removeKey(webContents, oldKey);
  }

  private async applyAppearanceLayerUnsafe(
    webContents: WebContents,
    appearance: UserAppearance,
    hasBackgroundImage: boolean,
  ): Promise<void> {
    const oldKey = this.appearanceCssKey;
    this.appearanceCssKey = null;

    if (!appearance.appearanceEnabled) {
      await this.removeKey(webContents, oldKey);
      return;
    }

    const css = this.buildAppearanceCss(appearance, hasBackgroundImage);
    const nextKey = await webContents.insertCSS(css);
    this.appearanceCssKey = nextKey;
    await this.removeKey(webContents, oldKey);
  }

  public async applyAppearance(
    webContents: WebContents,
    options?: { backgroundChanged?: boolean },
  ): Promise<void> {
    if (!this.appearanceStore || webContents.isDestroyed()) {
      return;
    }

    await this.enqueueCssOp(async () => {
      if (webContents.isDestroyed() || !this.appearanceStore) {
        return;
      }

      const appearance = this.appearanceStore.getAppearance();
      const dataUrl = this.appearanceStore.getBackgroundDataUrl();

      if (!appearance.appearanceEnabled) {
        await this.removeKey(webContents, this.backgroundCssKey);
        this.backgroundCssKey = null;
        await this.removeKey(webContents, this.appearanceCssKey);
        this.appearanceCssKey = null;
        return;
      }

      const shouldRefreshBg =
        Boolean(options?.backgroundChanged) ||
        (dataUrl !== null && this.backgroundCssKey === null) ||
        (dataUrl === null && this.backgroundCssKey !== null);

      if (shouldRefreshBg) {
        await this.applyBackgroundLayerUnsafe(webContents, appearance, dataUrl);
      }

      await this.applyAppearanceLayerUnsafe(webContents, appearance, dataUrl !== null);
    });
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

    await this.enqueueCssOp(async () => {
      if (webContents.isDestroyed()) {
        return;
      }

      const oldThemeKey = this.themeCssKey;
      this.themeCssKey = null;

      if (built.css.length > 0) {
        this.themeCssKey = await webContents.insertCSS(built.css);
      }
      await this.removeKey(webContents, oldThemeKey);

      this.currentThemeId = themeId;

      if (this.appearanceStore) {
        const appearance = this.appearanceStore.updateAppearance({
          activeThemeId: themeId,
          appearanceEnabled: true,
        });
        const dataUrl = this.appearanceStore.getBackgroundDataUrl();

        // Keep background and appearance overrides layered AFTER the base theme CSS.
        if (dataUrl !== null) {
          await this.applyBackgroundLayerUnsafe(webContents, appearance, dataUrl);
        } else {
          await this.removeKey(webContents, this.backgroundCssKey);
          this.backgroundCssKey = null;
        }
        await this.applyAppearanceLayerUnsafe(webContents, appearance, dataUrl !== null);
      }
    });

    this.emitChange();

    return {
      ok: true,
      activeThemeId: this.currentThemeId,
      warnings: built.warnings,
      blockedRules: built.blockedRules,
    };
  }

  public async resetTheme(webContents: WebContents): Promise<ThemeApplyResult> {
    await this.enqueueCssOp(async () => {
      const oldTheme = this.themeCssKey;
      const oldBg = this.backgroundCssKey;
      const oldAppearance = this.appearanceCssKey;
      this.themeCssKey = null;
      this.backgroundCssKey = null;
      this.appearanceCssKey = null;

      await this.removeKey(webContents, oldAppearance);
      await this.removeKey(webContents, oldBg);
      await this.removeKey(webContents, oldTheme);

      this.currentThemeId = 'default';
      if (this.appearanceStore) {
        this.appearanceStore.markRolledBackToDefault();
      }
    });

    this.emitChange();

    return {
      ok: true,
      activeThemeId: 'default',
      warnings: [],
      blockedRules: [],
    };
  }

  public async reapplyCurrentTheme(webContents: WebContents): Promise<void> {
    this.themeCssKey = null;
    this.backgroundCssKey = null;
    this.appearanceCssKey = null;

    if (webContents.isDestroyed()) {
      return;
    }

    if (this.appearanceStore) {
      const appearance = this.appearanceStore.getAppearance();
      if (!appearance.appearanceEnabled) {
        return;
      }
      if (this.currentThemeId !== 'default') {
        await this.applyTheme(webContents, this.currentThemeId);
      } else {
        await this.applyAppearance(webContents, { backgroundChanged: true });
      }
      return;
    }

    if (this.currentThemeId !== 'default') {
      await this.applyTheme(webContents, this.currentThemeId);
    }
  }
}
