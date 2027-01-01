import type { ThemeManifest } from '../shared/types';

export type { ThemeManifest };

export const THEME_ID_PATTERN = /^[a-z0-9-]+$/;
export const CSS_VAR_NAME_PATTERN = /^--dy-skin-[a-z0-9-]+$/;
export const SEMVER_PATTERN = /^\d+\.\d+\.\d+(-[\w.-]+)?$/;
export const MAX_CSS_BYTES = 512 * 1024;
export const MAX_VAR_VALUE_LENGTH = 200;
export const MAX_THEME_ID_LENGTH = 64;
export const ALLOWED_ASSET_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'] as const;
export const INTERNAL_BG_DATA_URL_PLACEHOLDER = '__DY_SKIN_BG_DATA_URL__';

export interface ValidationResult<T> {
  ok: boolean;
  valid: boolean;
  value?: T;
  errors: string[];
  warnings: string[];
}

export interface CssFilterResult {
  ok: boolean;
  valid: boolean;
  css: string;
  sanitizedCss?: string;
  blockedRules: string[];
  errors: string[];
  warnings: string[];
}

export interface CssValidationOptions {
  /** Absolute path to the theme directory for verifying relative `./assets/` image files. */
  themeDir?: string;
  /**
   * Allows the main process's `--dy-skin-bg-image: url("__DY_SKIN_BG_DATA_URL__")`
   * template placeholder. Theme directory scans explicitly disable this.
   */
  allowInternalBgPlaceholder?: boolean;
}

export interface ThemeDirectoryValidationResult {
  ok: boolean;
  valid: boolean;
  themeId: string;
  manifest?: ThemeManifest;
  sanitizedCss?: string;
  errors: string[];
  warnings: string[];
}
