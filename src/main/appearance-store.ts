import fs from 'node:fs';
import path from 'node:path';
import type {
  BackgroundFit,
  BackgroundSizeMode,
  UserAppearanceConfig,
  UserAppearancePatch,
  UserAppearanceSnapshot,
  WindowMaterial,
} from '../shared/types';
import { THEME_ID_PATTERN } from '../validator';

export type {
  BackgroundFit,
  BackgroundSizeMode,
  UserAppearanceConfig,
  UserAppearancePatch,
  UserAppearanceSnapshot,
  WindowMaterial,
};

/** Stored appearance shape persisted in `user-appearance.json`. */
export interface UserAppearance extends UserAppearanceConfig {
  backgroundImageName: string | null;
  appearanceEnabled: boolean;
}

/** Legacy alias for `UserAppearanceSnapshot`. */
export type AppearanceSnapshot = UserAppearanceSnapshot;

export type ImportImageResult =
  | { ok: true; appearance: UserAppearance }
  | { ok: false; error: string };

export type ImageCssOptimizer = (
  buffer: Buffer,
  mime: string,
) => { buffer: Buffer; mime: string } | null;

const OPTIMIZE_THRESHOLD_BYTES = 900 * 1024;

export const MAX_CUSTOM_BG_BYTES = 15 * 1024 * 1024;
export const ALLOWED_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'] as const;

export const DEFAULT_USER_APPEARANCE: Readonly<UserAppearance> = Object.freeze({
  activeThemeId: 'win11-mica',
  material: 'mica',
  customBackgroundPath: null,
  backgroundFit: 'cover',
  backgroundOpacity: 0.65,
  blurPx: 16,
  borderRadiusPx: 12,
  accentColor: '#fe2c55',
  backgroundImageName: null,
  appearanceEnabled: true,
});

const ALLOWED_FIT_MODES = new Set<BackgroundFit>(['cover', 'contain', 'center']);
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

function isSafeFilename(fileName: string): boolean {
  if (!fileName || fileName === '.' || fileName === '..') {
    return false;
  }
  if (fileName.includes('/') || fileName.includes('\\') || fileName.includes(':') || fileName.includes('..')) {
    return false;
  }
  return path.basename(fileName) === fileName;
}

export class AppearanceStore {
  private readonly userDataDir: string;
  private readonly backgroundsDir: string;
  private readonly configFilePath: string;
  private readonly imageOptimizer: ImageCssOptimizer | null;
  private state: UserAppearance;
  private cachedDataUrlPath: string | null = null;
  private cachedDataUrl: string | null = null;
  private importSeq = 0;

  constructor(userDataDir: string, imageOptimizer?: ImageCssOptimizer) {
    this.userDataDir = path.resolve(userDataDir);
    this.backgroundsDir = path.join(this.userDataDir, 'custom-backgrounds');
    this.configFilePath = path.join(this.userDataDir, 'user-appearance.json');
    this.imageOptimizer = imageOptimizer ?? null;
    this.state = this.loadFromDisk();
  }

  private encodeImageForCss(buffer: Buffer, mime: string): string {
    if (this.imageOptimizer && mime !== 'image/gif' && buffer.length > OPTIMIZE_THRESHOLD_BYTES) {
      try {
        const optimized = this.imageOptimizer(buffer, mime);
        if (optimized && optimized.buffer.length > 0 && optimized.mime) {
          return `data:${optimized.mime};base64,${optimized.buffer.toString('base64')}`;
        }
      } catch {
        // Fallback safely to original image bytes.
      }
    }
    return `data:${mime};base64,${buffer.toString('base64')}`;
  }

  public getConfigFilePath(): string {
    return this.configFilePath;
  }

  public getBackgroundsDir(): string {
    return this.backgroundsDir;
  }

  private resolveBackgroundFilePath(fileName: string | null): string | null {
    if (!fileName || !isSafeFilename(fileName)) {
      return null;
    }
    const ext = path.extname(fileName).toLowerCase();
    if (!EXT_TO_MIME[ext]) {
      return null;
    }
    const resolved = path.resolve(this.backgroundsDir, fileName);
    if (!isInsideDir(resolved, this.backgroundsDir)) {
      return null;
    }
    return resolved;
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

    const rawMaterial = obj.material ?? obj.windowMaterial;
    const material =
      typeof rawMaterial === 'string' && ALLOWED_MATERIALS.has(rawMaterial as WindowMaterial)
        ? (rawMaterial as WindowMaterial)
        : DEFAULT_USER_APPEARANCE.material;

    const rawFit = obj.backgroundFit ?? obj.backgroundSize;
    const backgroundFit =
      typeof rawFit === 'string' && ALLOWED_FIT_MODES.has(rawFit as BackgroundFit)
        ? (rawFit as BackgroundFit)
        : DEFAULT_USER_APPEARANCE.backgroundFit;

    const rawOpacity = obj.backgroundOpacity ?? obj.bgOpacity;
    const rawRadius = obj.borderRadiusPx ?? obj.radiusPx;

    const accentColor =
      typeof obj.accentColor === 'string' && HEX_COLOR_PATTERN.test(obj.accentColor.trim())
        ? obj.accentColor.trim().toLowerCase()
        : DEFAULT_USER_APPEARANCE.accentColor;

    let customBackgroundPath: string | null = null;
    let backgroundImageName: string | null = null;

    if (typeof obj.customBackgroundPath === 'string' && obj.customBackgroundPath.trim().length > 0) {
      const candidateName = obj.customBackgroundPath.trim();
      const resolved = this.resolveBackgroundFilePath(candidateName);
      if (resolved && fs.existsSync(resolved)) {
        customBackgroundPath = candidateName;
      }
    } else if (typeof obj.backgroundImagePath === 'string' && obj.backgroundImagePath.trim().length > 0) {
      // Graceful migration from legacy full-path schema.
      const legacyPath = path.resolve(obj.backgroundImagePath.trim());
      const legacyName = path.basename(legacyPath);
      const ext = path.extname(legacyName).toLowerCase();
      if (
        isInsideDir(legacyPath, this.backgroundsDir) &&
        isSafeFilename(legacyName) &&
        EXT_TO_MIME[ext] &&
        fs.existsSync(legacyPath)
      ) {
        customBackgroundPath = legacyName;
      }
    }

    if (customBackgroundPath) {
      backgroundImageName =
        typeof obj.backgroundImageName === 'string' && obj.backgroundImageName.trim().length > 0
          ? path.basename(obj.backgroundImageName.trim()).slice(0, 120)
          : customBackgroundPath;
    }

    return {
      activeThemeId,
      material,
      customBackgroundPath,
      backgroundFit,
      backgroundOpacity: clampNumber(rawOpacity, 0, 1, DEFAULT_USER_APPEARANCE.backgroundOpacity, 2),
      blurPx: clampNumber(obj.blurPx, 0, 40, DEFAULT_USER_APPEARANCE.blurPx, 0),
      borderRadiusPx: clampNumber(rawRadius, 0, 24, DEFAULT_USER_APPEARANCE.borderRadiusPx, 0),
      accentColor,
      backgroundImageName,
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
      const raw = fs.readFileSync(this.configFilePath, 'utf8').replace(/^\uFEFF/, '');
      const parsed: unknown = JSON.parse(raw);
      return this.sanitizeAppearance(parsed);
    } catch {
      return { ...DEFAULT_USER_APPEARANCE };
    }
  }

  private saveToDisk(): void {
    const serialized = JSON.stringify(this.state, null, 2);
    try {
      fs.mkdirSync(this.userDataDir, { recursive: true });
      const tmpPath = `${this.configFilePath}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf8');
      try {
        fs.renameSync(tmpPath, this.configFilePath);
      } catch {
        // Fallback for transient Windows file-lock errors during atomic rename.
        fs.writeFileSync(this.configFilePath, serialized, 'utf8');
        try {
          if (fs.existsSync(tmpPath)) {
            fs.unlinkSync(tmpPath);
          }
        } catch {
          // Best-effort cleanup of temp file.
        }
      }
    } catch {
      // Never crash the app on transient disk write failures.
    }
  }

  private invalidateCache(): void {
    this.cachedDataUrlPath = null;
    this.cachedDataUrl = null;
  }

  /** Removes every file in `custom-backgrounds/` except the active background filename. */
  public cleanupUnusedBackgrounds(): void {
    if (!fs.existsSync(this.backgroundsDir)) {
      return;
    }
    const activeName = this.state.customBackgroundPath;
    try {
      const entries = fs.readdirSync(this.backgroundsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) {
          continue;
        }
        if (activeName && entry.name === activeName) {
          continue;
        }
        const candidate = path.resolve(this.backgroundsDir, entry.name);
        if (!isInsideDir(candidate, this.backgroundsDir)) {
          continue;
        }
        try {
          fs.unlinkSync(candidate);
        } catch {
          // Best-effort cleanup.
        }
      }
    } catch {
      // Best-effort cleanup.
    }
  }

  public getAppearance(): UserAppearance {
    return { ...this.state };
  }

  public getBackgroundDataUrl(): string | null {
    const filePath = this.resolveBackgroundFilePath(this.state.customBackgroundPath);
    if (!filePath) {
      if (this.state.customBackgroundPath !== null) {
        this.state.customBackgroundPath = null;
        this.state.backgroundImageName = null;
        this.invalidateCache();
        this.saveToDisk();
      } else {
        this.invalidateCache();
      }
      return null;
    }

    if (this.cachedDataUrlPath === filePath && this.cachedDataUrl) {
      return this.cachedDataUrl;
    }

    if (!fs.existsSync(filePath)) {
      this.state.customBackgroundPath = null;
      this.state.backgroundImageName = null;
      this.invalidateCache();
      this.saveToDisk();
      return null;
    }

    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_CUSTOM_BG_BYTES) {
        return null;
      }
      const buffer = fs.readFileSync(filePath);
      const mime = detectImageMime(buffer);
      if (!mime) {
        return null;
      }
      const dataUrl = this.encodeImageForCss(buffer, mime);
      this.cachedDataUrlPath = filePath;
      this.cachedDataUrl = dataUrl;
      return dataUrl;
    } catch {
      return null;
    }
  }

  public getSnapshot(): UserAppearanceSnapshot {
    const dataUrl = this.getBackgroundDataUrl();
    const resolvedFullPath = this.resolveBackgroundFilePath(this.state.customBackgroundPath);
    return {
      activeThemeId: this.state.activeThemeId,
      material: this.state.material,
      customBackgroundPath: this.state.customBackgroundPath,
      backgroundFit: this.state.backgroundFit,
      backgroundOpacity: this.state.backgroundOpacity,
      blurPx: this.state.blurPx,
      borderRadiusPx: this.state.borderRadiusPx,
      accentColor: this.state.accentColor,
      backgroundImageName: this.state.backgroundImageName,
      appearanceEnabled: this.state.appearanceEnabled,
      hasBackgroundImage: dataUrl !== null,
      backgroundPreviewDataUrl: dataUrl,
      // Legacy compatibility aliases for unmodified renderer callers.
      windowMaterial: this.state.material,
      backgroundImagePath: dataUrl !== null ? resolvedFullPath : null,
      backgroundSize: this.state.backgroundFit,
      bgOpacity: this.state.backgroundOpacity,
      radiusPx: this.state.borderRadiusPx,
    };
  }

  public updateAppearance(patch: UserAppearancePatch): UserAppearance {
    const merged: Record<string, unknown> = { ...this.state };

    if (patch.activeThemeId !== undefined) {
      merged.activeThemeId = patch.activeThemeId;
    }
    const nextMaterial = patch.material ?? patch.windowMaterial;
    if (nextMaterial !== undefined) {
      merged.material = nextMaterial;
    }
    const nextFit = patch.backgroundFit ?? patch.backgroundSize;
    if (nextFit !== undefined) {
      merged.backgroundFit = nextFit;
    }
    const nextOpacity = patch.backgroundOpacity ?? patch.bgOpacity;
    if (nextOpacity !== undefined) {
      merged.backgroundOpacity = nextOpacity;
    }
    if (patch.blurPx !== undefined) {
      merged.blurPx = patch.blurPx;
    }
    const nextRadius = patch.borderRadiusPx ?? patch.radiusPx;
    if (nextRadius !== undefined) {
      merged.borderRadiusPx = nextRadius;
    }
    if (patch.accentColor !== undefined) {
      merged.accentColor = patch.accentColor;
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
      return { ok: false, error: '图片体积不能超过 15 MB，请选择更小的图片。' };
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

    try {
      fs.mkdirSync(this.backgroundsDir, { recursive: true });
    } catch {
      return { ok: false, error: '无法创建自定义背景目录。' };
    }

    const normalizedExt = detectedMime === 'image/jpeg' ? '.jpg' : ext;
    const timestamp = Date.now();
    let targetName = `bg-${timestamp}${normalizedExt}`;
    let targetPath = path.join(this.backgroundsDir, targetName);
    while (fs.existsSync(targetPath)) {
      this.importSeq += 1;
      targetName = `bg-${timestamp}-${this.importSeq}${normalizedExt}`;
      targetPath = path.join(this.backgroundsDir, targetName);
    }

    try {
      fs.writeFileSync(targetPath, buffer);
    } catch {
      return { ok: false, error: '保存背景图片失败，请检查磁盘空间或权限。' };
    }

    this.state = {
      ...this.state,
      customBackgroundPath: targetName,
      backgroundImageName: path.basename(resolvedSource).slice(0, 120),
      appearanceEnabled: true,
    };

    this.cachedDataUrlPath = targetPath;
    this.cachedDataUrl = this.encodeImageForCss(buffer, detectedMime);

    this.saveToDisk();
    this.cleanupUnusedBackgrounds();

    return { ok: true, appearance: this.getAppearance() };
  }

  public clearBackgroundImage(): UserAppearance {
    this.state = {
      ...this.state,
      customBackgroundPath: null,
      backgroundImageName: null,
    };
    this.invalidateCache();
    this.saveToDisk();
    this.cleanupUnusedBackgrounds();
    return this.getAppearance();
  }

  public resetAppearance(): UserAppearance {
    this.state = {
      ...DEFAULT_USER_APPEARANCE,
      activeThemeId: this.state.activeThemeId,
      customBackgroundPath: null,
      backgroundImageName: null,
      appearanceEnabled: true,
    };
    this.invalidateCache();
    this.saveToDisk();
    this.cleanupUnusedBackgrounds();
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
