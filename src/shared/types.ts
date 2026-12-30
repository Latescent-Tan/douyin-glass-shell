/**
 * Global cross-module TypeScript contracts for douyin-glass-shell.
 *
 * Intentionally has ZERO Electron or Node.js runtime dependencies so it can be
 * shared safely across main, preload (type-only), renderer, validator, and tests.
 */

export type WindowMaterial = 'mica' | 'acrylic' | 'none';

export type BackgroundFit = 'cover' | 'contain' | 'center';

/** Backward-compatible alias for earlier scaffold code. */
export type BackgroundSizeMode = BackgroundFit;

export type WindowControlAction = 'minimize' | 'maximize' | 'close';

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

export interface UserAppearanceConfig {
  activeThemeId: string;
  material: WindowMaterial;
  /** Safe single-segment filename stored under `userData/custom-backgrounds/`. */
  customBackgroundPath: string | null;
  backgroundFit: BackgroundFit;
  /** 0 ~ 1, default 0.65 */
  backgroundOpacity: number;
  /** 0 ~ 40, default 16 */
  blurPx: number;
  /** 0 ~ 24, default 12 */
  borderRadiusPx: number;
  /** Hex color `#rrggbb`, default `#fe2c55` */
  accentColor: string;
}

export interface UserAppearancePatch extends Partial<UserAppearanceConfig> {
  /** Legacy compatibility fields accepted from older renderer callers. */
  windowMaterial?: WindowMaterial;
  backgroundSize?: BackgroundFit;
  bgOpacity?: number;
  radiusPx?: number;
  appearanceEnabled?: boolean;
}

export interface UserAppearanceSnapshot extends UserAppearanceConfig {
  hasBackgroundImage: boolean;
  backgroundPreviewDataUrl: string | null;
  backgroundImageName: string | null;
  appearanceEnabled: boolean;
  /** Legacy compatibility aliases for unmodified renderer callers. */
  windowMaterial: WindowMaterial;
  backgroundImagePath: string | null;
  backgroundSize: BackgroundFit;
  bgOpacity: number;
  radiusPx: number;
}

export interface AppearanceActionResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  config?: UserAppearanceSnapshot;
  snapshot?: UserAppearanceSnapshot;
}

export interface ActiveCssKeys {
  currentThemeCssKey: string | null;
  currentAppearanceCssKey: string | null;
  /** Legacy aliases kept for compatibility with existing callers. */
  themeCssKey: string | null;
  appearanceCssKey: string | null;
}

export const IpcChannels = {
  THEMES_LIST: 'themes:list',
  THEMES_APPLY: 'themes:apply',
  THEMES_RESET: 'themes:reset',
  THEMES_CHANGED: 'themes:changed',
  APPEARANCE_GET: 'appearance:get',
  APPEARANCE_UPDATE: 'appearance:update',
  APPEARANCE_PICK_IMAGE: 'appearance:pickImage',
  APPEARANCE_CLEAR_IMAGE: 'appearance:clearImage',
  APPEARANCE_RESET: 'appearance:reset',
  APPEARANCE_CHANGED: 'appearance:changed',
  WINDOW_SET_MATERIAL: 'window:setMaterial',
  WINDOW_CONTROL: 'window:control',
  PANEL_TOGGLE: 'panel:toggle',
} as const;

export type IpcChannelName = (typeof IpcChannels)[keyof typeof IpcChannels];

export interface WindowControlsApi {
  minimize: () => Promise<boolean>;
  toggleMaximize: () => Promise<boolean>;
  close: () => Promise<boolean>;
  setMaterial: (material: WindowMaterial) => Promise<boolean>;
  control: (action: WindowControlAction) => Promise<boolean>;
}

/** Minimal least-privilege API exposed inside the remote douyin.com window. */
export interface DouyinShellApi {
  listThemes: () => Promise<ThemeSummary[]>;
  applyTheme: (themeId: string) => Promise<ThemeApplyResult>;
  resetTheme: () => Promise<ThemeApplyResult>;
  onThemeChanged: (callback: (activeThemeId: string) => void) => () => void;
  toggleThemePanel: () => Promise<boolean>;
  windowControls: WindowControlsApi;
}

/** Control panel API exposed as `window.dySkinApi` (and aliased to `window.douyinGlassShell`). */
export interface DySkinApi extends DouyinShellApi {
  getAppearance: () => Promise<UserAppearanceSnapshot | null>;
  updateAppearance: (patch: UserAppearancePatch) => Promise<AppearanceActionResult>;
  pickBackgroundImage: () => Promise<AppearanceActionResult>;
  clearBackgroundImage: () => Promise<AppearanceActionResult>;
  resetAppearance: () => Promise<AppearanceActionResult>;
  onAppearanceChanged: (callback: (snapshot: UserAppearanceSnapshot) => void) => () => void;
  setWindowMaterial: (material: WindowMaterial) => Promise<boolean>;
  controlWindow: (action: WindowControlAction) => Promise<boolean>;
  appearance: {
    get: () => Promise<UserAppearanceSnapshot | null>;
    update: (patch: UserAppearancePatch) => Promise<AppearanceActionResult>;
    pickImage: () => Promise<AppearanceActionResult>;
    clearImage: () => Promise<AppearanceActionResult>;
    reset: () => Promise<AppearanceActionResult>;
    onChanged: (callback: (snapshot: UserAppearanceSnapshot) => void) => () => void;
  };
}
