import fs from 'node:fs';
import path from 'node:path';
import { THEME_ID_PATTERN } from '../validator';

export type BackgroundSizeMode = 'cover' | 'contain' | 'center';
export type WindowMaterial = 'mica' | 'acrylic' | 'none';

export interface UserAppearance {
  activeThemeId: string;
  backgroundImagePath: string | null;
  backgroundImageName: string | null;
  backgroundSize: BackgroundSizeMode;
  bgOpacity: number;
  blurPx: number;
  radiusPx: number;
  accentColor: string;
  windowMaterial: WindowMaterial;
  appearanceEnabled: boolean;
}

export type UserAppearancePatch = Partial<
  Pick<
    UserAppearance,
    | 'activeThemeId'
    | 'backgroundSize'
    | 'bgOpacity'
    | 'blurPx'
    | 'radiusPx'
    | 'accentColor'
    | 'windowMaterial'
    | 'appearanceEnabled'
  >
>;

export interface AppearanceSnapshot extends UserAppearance {
  hasBackgroundImage: boolean;
  backgroundPreviewDataUrl: string | null;
}

export type ImportImageResult =
  | { ok: true; appearance: UserAppearance }
  | { ok: false; error: string };

export const MAX_CUSTOM_BG_BYTES = 15 * 1024 * 1024;
export const ALLOWED_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'] as const;

export const DEFAULT_USER_APPEARANCE: Readonly<UserAppearance> = Object.freeze({
  activeThemeId: 'win11-mica',
  backgroundImagePath: null,
  backgroundImageName: null,
  backgroundSize: 'cover',
  bgOpacity: 0.65,
  blurPx: 16,
  radiusPx: 12,
  accentColor: '#fe2c55',
  windowMaterial: 'mica',
  appearanceEnabled: true,
});

const ALLOWED_SIZE_MODES = new Set<BackgroundSizeMode>(['cover', 'contain', 'center']);
const ALLOWED_MATERIALS = new Set<WindowMaterial>(['mica', 'acrylic', 'none']);
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function clampNumber(value: unknown, min: number, max: number, fallback: number, decimals = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const clamped = Math.min(max, Math.max(min, value));
  if (decimals <= 0) {
    return Math.round(clamped);
  }
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) {
    return null;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF87a / GIF89a
  const header6 = buffer.subarray(0, 6).toString('ascii');
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return 'image/gif';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function isInsideDir(targetPath: string, rootDir: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const relative = path.relative(resolvedRoot, resolvedTarget);
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
}

export class AppearanceStore {
  private readonly userDataDir: string;
  private readonly backgroundsDir: string;
  private readonly configFilePath: string;
  private state: UserAppearance;
  private cachedDataUrlPath: string | null = null;
  private cachedDataUrl: string | null = null;

  constructor(userDataDir: string) {
    this.userDataDir = path.resolve(userDataDir);
    this.backgroundsDir = path.join(this.userDataDir, 'custom-backgrounds');
    this.configFilePath = path.join(this.userDataDir, 'user-appearance.json');
    this.state = this.loadFromDisk();
  }

  public getConfigFilePath(): string {
    return this.configFilePath;
  }

  public getBackgroundsDir(): string {
    return this.backgroundsDir;
  }

  private sanitizeAppearance(raw: unknown): UserAppearance {
    const obj =
      typeof raw === 'object' && raw !== null && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};

    const activeThemeId =
      typeof obj.activeThemeId === 'string' && THEME_ID_PATTERN.test(obj.activeThemeId.trim())
        ? obj.activeThemeId.trim()
        : DEFAULT_USER_APPEARANCE.activeThemeId;

    const backgroundSize =
      typeof obj.backgroundSize === 'string' &&
      ALLOWED_SIZE_MODES.has(obj.backgroundSize as BackgroundSizeMode)
        ? (obj.backgroundSize as BackgroundSizeMode)
        : DEFAULT_USER_APPEARANCE.backgroundSize;

    const windowMaterial =
      typeof obj.windowMaterial === 'string' &&
      ALLOWED_MATERIALS.has(obj.windowMaterial as WindowMaterial)
        ? (obj.windowMaterial as WindowMaterial)
        : DEFAULT_USER_APPEARANCE.windowMaterial;

    const accentColor =
      typeof obj.accentColor === 'string' && HEX_COLOR_PATTERN.test(obj.accentColor.trim())
        ? obj.accentColor.trim().toLowerCase()
        : DEFAULT_USER_APPEARANCE.accentColor;

    let backgroundImagePath: string | null = null;
    let backgroundImageName: string | null = null;

    if (typeof obj.backgroundImagePath === 'string' && obj.backgroundImagePath.trim().length > 0) {
      const candidate = path.resolve(obj.backgroundImagePath.trim());
      const ext = path.extname(candidate).toLowerCase();
      if (
        isInsideDir(candidate, this.backgroundsDir) &&
        EXT_TO_MIME[ext] &&
        fs.existsSync(candidate)
      ) {
        backgroundImagePath = candidate;
        backgroundImageName =
          typeof obj.backgroundImageName === 'string' && obj.backgroundImageName.trim().length > 0
            ? path.basename(obj.backgroundImageName.trim()).slice(0, 120)
            : path.basename(candidate);
      }
    }

    return {
      activeThemeId,
      backgroundImagePath,
      backgroundImageName,
      backgroundSize,
      bgOpacity: clampNumber(obj.bgOpacity, 0.05, 0.98, DEFAULT_USER_APPEARANCE.bgOpacity, 2),
      blurPx: clampNumber(obj.blurPx, 0, 40, DEFAULT_USER_APPEARANCE.blurPx, 0),
      radiusPx: clampNumber(obj.radiusPx, 0, 24, DEFAULT_USER_APPEARANCE.radiusPx, 0),
      accentColor,
      windowMaterial,
      appearanceEnabled:
        typeof obj.appearanceEnabled === 'boolean'
          ? obj.appearanceEnabled
          : DEFAULT_USER_APPEARANCE.appearanceEnabled,
    };
  }

  private loadFromDisk(): UserAppearance {
    if (!fs.existsSync(this.configFilePath)) {
      return { ...DEFAULT_USER_APPEARANCE };
    }
    try {
      const raw = fs.readFileSync(this.configFilePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      return this.sanitizeAppearance(parsed);
    } catch {
      return { ...DEFAULT_USER_APPEARANCE };
    }
  }

  private saveToDisk(): void {
    fs.mkdirSync(this.userDataDir, { recursive: true });
    const tmpPath = `${this.configFilePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.configFilePath);
  }

  private invalidateCache(): void {
    this.cachedDataUrlPath = null;
    this.cachedDataUrl = null;
  }

  private removeManagedFile(filePath: string | null): void {
    if (!filePath) {
      return;
    }
    const resolved = path.resolve(filePath);
    if (!isInsideDir(resolved, this.backgroundsDir)) {
      return;
    }
    try {
      if (fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    } catch {
      // Best-effort cleanup.
    }
  }

  public getAppearance(): UserAppearance {
    return { ...this.state };
  }

  public getBackgroundDataUrl(): string | null {
    const filePath = this.state.backgroundImagePath;
    if (!filePath) {
      this.invalidateCache();
      return null;
    }

    if (this.cachedDataUrlPath === filePath && this.cachedDataUrl) {
      return this.cachedDataUrl;
    }

    if (!isInsideDir(filePath, this.backgroundsDir) || !fs.existsSync(filePath)) {
      this.state.backgroundImagePath = null;
      this.state.backgroundImageName = null;
      this.invalidateCache();
      this.saveToDisk();
      return null;
    }

    try {
      const stat = fs.statSync(filePath);
      if (stat.size <= 0 || stat.size > MAX_CUSTOM_BG_BYTES) {
        return null;
      }
      const buffer = fs.readFileSync(filePath);
      const mime = detectImageMime(buffer);
      if (!mime) {
        return null;
      }
      const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
      this.cachedDataUrlPath = filePath;
      this.cachedDataUrl = dataUrl;
      return dataUrl;
    } catch {
      return null;
    }
  }

  public getSnapshot(): AppearanceSnapshot {
    const dataUrl = this.getBackgroundDataUrl();
    return {
      ...this.state,
      hasBackgroundImage: dataUrl !== null,
      backgroundPreviewDataUrl: dataUrl,
    };
  }

  public updateAppearance(patch: UserAppearancePatch): UserAppearance {
    const merged: Record<string, unknown> = { ...this.state };

    if (patch.activeThemeId !== undefined) {
      merged.activeThemeId = patch.activeThemeId;
    }
    if (patch.backgroundSize !== undefined) {
      merged.backgroundSize = patch.backgroundSize;
    }
    if (patch.bgOpacity !== undefined) {
      merged.bgOpacity = patch.bgOpacity;
    }
    if (patch.blurPx !== undefined) {
      merged.blurPx = patch.blurPx;
    }
    if (patch.radiusPx !== undefined) {
      merged.radiusPx = patch.radiusPx;
    }
    if (patch.accentColor !== undefined) {
      merged.accentColor = patch.accentColor;
    }
    if (patch.windowMaterial !== undefined) {
      merged.windowMaterial = patch.windowMaterial;
    }
    if (patch.appearanceEnabled !== undefined) {
      merged.appearanceEnabled = patch.appearanceEnabled;
    }

    this.state = this.sanitizeAppearance(merged);
    this.saveToDisk();
    return this.getAppearance();
  }

  public importBackgroundImage(sourceFilePath: string): ImportImageResult {
    if (typeof sourceFilePath !== 'string' || sourceFilePath.trim().length === 0) {
      return { ok: false, error: '无效的图片文件路径。' };
    }

    const resolvedSource = path.resolve(sourceFilePath);
    const ext = path.extname(resolvedSource).toLowerCase();
    const expectedMime = EXT_TO_MIME[ext];
    if (!expectedMime) {
      return {
        ok: false,
        error: `不支持的图片格式（仅支持 ${ALLOWED_IMAGE_EXTENSIONS.join(', ')}）。`,
      };
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolvedSource);
    } catch {
      return { ok: false, error: '无法读取所选图片文件。' };
    }

    if (!stat.isFile() || stat.size <= 0) {
      return { ok: false, error: '所选文件不是有效的图片。' };
    }

    if (stat.size > MAX_CUSTOM_BG_BYTES) {
      return { ok: false, error: '图片体积不能超过 15 MB。' };
    }

    let buffer: Buffer;
    try {
      buffer = fs.readFileSync(resolvedSource);
    } catch {
      return { ok: false, error: '读取图片文件内容失败。' };
    }

    const detectedMime = detectImageMime(buffer);
    if (!detectedMime) {
      return { ok: false, error: '图片文件头校验失败，请确认文件为真实图片。' };
    }

    fs.mkdirSync(this.backgroundsDir, { recursive: true });
    const previousPath = this.state.backgroundImagePath;
    const normalizedExt = detectedMime === 'image/jpeg' ? '.jpg' : ext;
    const targetName = `bg-${Date.now()}${normalizedExt}`;
    const targetPath = path.join(this.backgroundsDir, targetName);

    fs.writeFileSync(targetPath, buffer);

    this.state = {
      ...this.state,
      backgroundImagePath: targetPath,
      backgroundImageName: path.basename(resolvedSource).slice(0, 120),
      appearanceEnabled: true,
    };

    this.cachedDataUrlPath = targetPath;
    this.cachedDataUrl = `data:${detectedMime};base64,${buffer.toString('base64')}`;

    this.saveToDisk();

    if (previousPath && path.resolve(previousPath) !== path.resolve(targetPath)) {
      this.removeManagedFile(previousPath);
    }

    return { ok: true, appearance: this.getAppearance() };
  }

  public clearBackgroundImage(): UserAppearance {
    const previousPath = this.state.backgroundImagePath;
    this.state = {
      ...this.state,
      backgroundImagePath: null,
      backgroundImageName: null,
    };
    this.invalidateCache();
    this.saveToDisk();
    this.removeManagedFile(previousPath);
    return this.getAppearance();
  }

  public resetAppearance(): UserAppearance {
    const previousPath = this.state.backgroundImagePath;
    this.state = {
      ...DEFAULT_USER_APPEARANCE,
      activeThemeId: this.state.activeThemeId,
      backgroundImagePath: null,
      backgroundImageName: null,
      appearanceEnabled: true,
    };
    this.invalidateCache();
    this.saveToDisk();
    this.removeManagedFile(previousPath);
    return this.getAppearance();
  }

  public markRolledBackToDefault(): UserAppearance {
    this.state = {
      ...this.state,
      activeThemeId: 'default',
      appearanceEnabled: false,
    };
    this.saveToDisk();
    return this.getAppearance();
  }
}
