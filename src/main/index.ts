import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  globalShortcut,
  type Input,
  Menu,
  nativeImage,
  session,
  shell,
  Tray,
  type WebContents,
  WebContentsView,
} from 'electron';
import type { WindowMaterial } from '../shared/types';
import { AppearanceStore } from './appearance-store';
import { registerIpcHandlers } from './ipc';
import { ThemeManager } from './theme-manager';

const DOUYIN_URL = 'https://www.douyin.com';
const FALLBACK_THEME_ID = 'default';
const RESET_ACCELERATOR = 'CommandOrControl+Shift+R';
const IS_SMOKE_TEST = process.argv.includes('--smoke-test');
const TOPBAR_HEIGHT = 38;
const ALLOWED_PERMISSIONS = new Set<string>([
  'fullscreen',
  'media',
  'mediaKeySystem',
  'clipboard-sanitized-write',
]);
const CLEAN_CHROME_USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

// Prevent Chromium Cast/mDNS discovery from binding local UDP ports and triggering Firewall popups.
app.commandLine.appendSwitch('disable-features', 'MediaRouter');
app.userAgentFallback = CLEAN_CHROME_USER_AGENT;

function optimizeBackgroundImageForCss(
  buffer: Buffer,
  _mime: string,
): { buffer: Buffer; mime: string } | null {
  let img = nativeImage.createFromBuffer(buffer);
  if (img.isEmpty()) {
    return null;
  }
  const size = img.getSize();
  if (size.width > 2560) {
    img = img.resize({ width: 2560, quality: 'good' });
  }
  const jpeg = img.toJPEG(90);
  if (jpeg.length === 0) {
    return null;
  }
  return { buffer: jpeg, mime: 'image/jpeg' };
}

const themesRootDir = app.isPackaged
  ? path.join(process.resourcesPath, 'themes')
  : path.resolve(app.getAppPath(), 'themes');

const smokeTempDir = IS_SMOKE_TEST
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'douyin-glass-shell-smoke-'))
  : null;

const userDataDir = smokeTempDir ?? app.getPath('userData');
const isFirstLaunch =
  !IS_SMOKE_TEST && !fs.existsSync(path.join(userDataDir, 'user-appearance.json'));
const appearanceStore = new AppearanceStore(userDataDir, optimizeBackgroundImageForCss);
const themeManager = new ThemeManager(themesRootDir, appearanceStore);

let mainWindow: BrowserWindow | null = null;
let douyinView: WebContentsView | null = null;
let panelWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let cleanupIpc: (() => void) | null = null;
let hasAppliedInitialTheme = false;
let isResetShortcutRegistered = false;
let isDouyinFullscreen = false;

/**
 * Generates an original 16x16 translucent glass-square icon in memory
 * so the repo ships zero external copyrighted brand assets.
 */
function createGlassTrayIcon(): Electron.NativeImage {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const inOuter = x >= 2 && x <= 13 && y >= 2 && y <= 13;
      const isBorder = inOuter && (x === 2 || x === 13 || y === 2 || y === 13);
      const isHighlight = x >= 4 && x <= 11 && y >= 4 && y <= 6;

      if (isBorder) {
        buf[idx] = 0x55;
        buf[idx + 1] = 0x2c;
        buf[idx + 2] = 0xfe;
        buf[idx + 3] = 0xff;
      } else if (isHighlight) {
        buf[idx] = 0xff;
        buf[idx + 1] = 0xff;
        buf[idx + 2] = 0xff;
        buf[idx + 3] = 0xcc;
      } else if (inOuter) {
        buf[idx] = 0x45;
        buf[idx + 1] = 0x35;
        buf[idx + 2] = 0x30;
        buf[idx + 3] = 0xb8;
      }
    }
  }

  return nativeImage.createFromBuffer(buf, { width: size, height: size });
}

function getStrictWebPreferences(preloadFile: 'douyin.js' | 'panel.js'): Electron.WebPreferences {
  return {
    preload: path.join(__dirname, `../preload/${preloadFile}`),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
  };
}

/**
 * Safely creates a BrowserWindow with Windows 11 `backgroundMaterial`,
 * falling back cleanly without throwing on Windows 10 or unsupported builds.
 */
function createBrowserWindowWithMaterial(
  options: BrowserWindowConstructorOptions,
  material: WindowMaterial,
): BrowserWindow {
  if (process.platform === 'win32') {
    try {
      return new BrowserWindow({
        ...options,
        backgroundMaterial: material,
      });
    } catch {
      // Fallback cleanly on Windows 10 or unsupported compositor builds.
    }
  }
  return new BrowserWindow(options);
}

function isAllowedDouyinUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    return parsed.hostname === 'douyin.com' || parsed.hostname.endsWith('.douyin.com');
  } catch {
    return false;
  }
}

function isStoreRedirectUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol === 'ms-windows-store:') {
      return true;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'apps.microsoft.com') {
      return true;
    }
    if (
      (host === 'microsoft.com' || host === 'www.microsoft.com') &&
      parsed.pathname.toLowerCase().includes('/store/')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isAllowedWebNavigationUrl(urlString: string, allowBlob: boolean): boolean {
  if (isStoreRedirectUrl(urlString)) {
    return false;
  }
  try {
    const parsed = new URL(urlString);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'https:' || protocol === 'http:' || protocol === 'about:' || protocol === 'data:') {
      return true;
    }
    if (allowBlob && protocol === 'blob:') {
      return true;
    }
    // Block all OS/custom app protocols (douyin://, bytedance://, snssdk*, aweme:, ms-windows-store:, etc.).
    return false;
  } catch {
    return false;
  }
}

function getDouyinWebContents(): WebContents | null {
  if (!douyinView || douyinView.webContents.isDestroyed()) {
    return null;
  }
  return douyinView.webContents;
}

function installSessionSecurityGuards(): void {
  const defaultSession = session.defaultSession;
  defaultSession.setUserAgent(CLEAN_CHROME_USER_AGENT);
  defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return ALLOWED_PERMISSIONS.has(permission);
  });
}

function attachNavigationGuards(target: WebContents): void {
  target.on('will-navigate', (event, url) => {
    if (!isAllowedWebNavigationUrl(url, false)) {
      event.preventDefault();
    }
  });

  // Also block hidden iframe/subframe protocol launches (e.g. douyin://, bytedance://, ms-windows-store://).
  target.on('will-frame-navigate', (details) => {
    if (!isAllowedWebNavigationUrl(details.url, true)) {
      details.preventDefault();
    }
  });

  target.on('will-redirect', (details) => {
    if (!isAllowedWebNavigationUrl(details.url, false)) {
      details.preventDefault();
    }
  });
}

function syncDouyinViewBounds(): void {
  if (!mainWindow || mainWindow.isDestroyed() || !douyinView) {
    return;
  }
  const { width, height } = mainWindow.getContentBounds();
  if (isDouyinFullscreen) {
    douyinView.setBounds({ x: 0, y: 0, width, height });
    return;
  }
  douyinView.setBounds({
    x: 0,
    y: TOPBAR_HEIGHT,
    width,
    height: Math.max(0, height - TOPBAR_HEIGHT),
  });
}

function attachShortcuts(target: WebContents): void {
  target.on('before-input-event', (event, input: Input) => {
    if (input.type !== 'keyDown') {
      return;
    }

    const key = input.key.toLowerCase();
    const hasPrimaryModifier = input.control || input.meta;

    if (hasPrimaryModifier && input.shift && key === 'r') {
      event.preventDefault();
      const douyinWc = getDouyinWebContents();
      if (douyinWc) {
        void themeManager.resetAll(douyinWc);
      }
      return;
    }

    if (hasPrimaryModifier && input.shift && key === 't') {
      event.preventDefault();
      togglePanelWindow();
    }
  });
}

function registerFocusedResetShortcut(): void {
  if (isResetShortcutRegistered) {
    return;
  }
  isResetShortcutRegistered = globalShortcut.register(RESET_ACCELERATOR, () => {
    const douyinWc = getDouyinWebContents();
    if (douyinWc) {
      void themeManager.resetAll(douyinWc);
    }
  });
}

function unregisterFocusedResetShortcut(): void {
  if (!isResetShortcutRegistered) {
    return;
  }
  globalShortcut.unregister(RESET_ACCELERATOR);
  isResetShortcutRegistered = false;
}

function refreshTrayMenu(): void {
  if (!tray) {
    return;
  }

  const themes = themeManager.listThemes();
  const activeId = themeManager.getCurrentThemeId();

  const themeItems: Electron.MenuItemConstructorOptions[] = themes.map((theme) => ({
    label: theme.isValid ? theme.name : `${theme.name} (校验失败)`,
    type: 'radio',
    checked: theme.id === activeId,
    enabled: theme.isValid,
    click: () => {
      const douyinWc = getDouyinWebContents();
      if (douyinWc) {
        void themeManager.applyTheme(douyinWc, theme.id);
      }
    },
  }));

  const contextMenu = Menu.buildFromTemplate([
    { label: 'douyin-glass-shell', enabled: false },
    { type: 'separator' },
    ...(themeItems.length > 0 ? themeItems : [{ label: '未发现可用皮肤', enabled: false }]),
    { type: 'separator' },
    {
      label: '打开/隐藏皮肤面板 (Ctrl+Shift+T)',
      click: () => togglePanelWindow(),
    },
    {
      label: '一键还原默认 (Ctrl+Shift+R)',
      click: () => {
        const douyinWc = getDouyinWebContents();
        if (douyinWc) {
          void themeManager.resetAll(douyinWc);
        }
      },
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => app.quit(),
    },
  ]);

  tray.setContextMenu(contextMenu);
}

function createTray(): void {
  if (tray || IS_SMOKE_TEST) {
    return;
  }

  tray = new Tray(createGlassTrayIcon());
  tray.setToolTip('douyin-glass-shell');
  tray.on('click', () => {
    togglePanelWindow();
  });
  refreshTrayMenu();
}

function togglePanelWindow(): void {
  if (panelWindow && !panelWindow.isDestroyed()) {
    if (panelWindow.isVisible()) {
      panelWindow.hide();
    } else {
      panelWindow.show();
      panelWindow.focus();
    }
    return;
  }

  const savedMaterial = appearanceStore.getAppearance().material;
  const panelOptions: BrowserWindowConstructorOptions = {
    width: 390,
    height: 660,
    minWidth: 360,
    minHeight: 540,
    resizable: true,
    minimizable: false,
    maximizable: false,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#e5e7eb',
      height: TOPBAR_HEIGHT,
    },
    backgroundColor: '#00000000',
    transparent: false,
    alwaysOnTop: false,
    parent: mainWindow ?? undefined,
    webPreferences: getStrictWebPreferences('panel.js'),
  };

  const panelMaterial: WindowMaterial = savedMaterial === 'none' ? 'mica' : savedMaterial;
  panelWindow = createBrowserWindowWithMaterial(panelOptions, panelMaterial);
  attachShortcuts(panelWindow.webContents);
  panelWindow.on('closed', () => {
    panelWindow = null;
  });

  void panelWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
}

function createMainWindow(): { win: BrowserWindow; view: WebContentsView } {
  const savedMaterial = appearanceStore.getAppearance().material;
  const windowOptions: BrowserWindowConstructorOptions = {
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#e5e7eb',
      height: TOPBAR_HEIGHT,
    },
    backgroundColor: '#00000000',
    // IMPORTANT: Keep transparent: false when using Windows 11 backgroundMaterial: 'mica'.
    // Omit frame: false so Windows renders exactly ONE native caption-button group via titleBarOverlay.
    transparent: false,
    show: !IS_SMOKE_TEST,
    webPreferences: getStrictWebPreferences('douyin.js'),
  };

  const win = createBrowserWindowWithMaterial(windowOptions, savedMaterial);
  const view = new WebContentsView({
    webPreferences: getStrictWebPreferences('douyin.js'),
  });
  view.webContents.setUserAgent(CLEAN_CHROME_USER_AGENT);
  view.setBackgroundColor('#00000000');
  win.contentView.addChildView(view);

  douyinView = view;
  mainWindow = win;
  syncDouyinViewBounds();

  attachShortcuts(win.webContents);
  attachShortcuts(view.webContents);
  attachNavigationGuards(view.webContents);

  win.on('resize', syncDouyinViewBounds);
  win.on('maximize', syncDouyinViewBounds);
  win.on('unmaximize', syncDouyinViewBounds);
  win.on('enter-full-screen', syncDouyinViewBounds);
  win.on('leave-full-screen', syncDouyinViewBounds);

  view.webContents.on('enter-html-full-screen', () => {
    isDouyinFullscreen = true;
    syncDouyinViewBounds();
  });
  view.webContents.on('leave-html-full-screen', () => {
    isDouyinFullscreen = false;
    syncDouyinViewBounds();
  });

  view.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedDouyinUrl(url)) {
      void view.webContents.loadURL(url);
      return { action: 'deny' };
    }
    if (isAllowedWebNavigationUrl(url, false)) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          void shell.openExternal(url);
        }
      } catch {
        // Ignore malformed URLs.
      }
    }
    return { action: 'deny' };
  });

  win.on('closed', () => {
    douyinView = null;
    mainWindow = null;
  });

  if (!IS_SMOKE_TEST) {
    view.webContents.on('dom-ready', () => {
      if (!hasAppliedInitialTheme) {
        hasAppliedInitialTheme = true;
        const saved = appearanceStore.getAppearance();
        if (!saved.appearanceEnabled) {
          return;
        }
        const themes = themeManager.listThemes();
        const canUseSaved = themes.some((t) => t.id === saved.activeThemeId && t.isValid);
        const initialId = canUseSaved ? saved.activeThemeId : FALLBACK_THEME_ID;
        void themeManager.applyTheme(view.webContents, initialId);
        return;
      }
      void themeManager.reapplyCurrentTheme(view.webContents);
    });
  }

  return { win, view };
}

function cleanupSmokeTempDir(): void {
  if (!smokeTempDir) {
    return;
  }
  try {
    fs.rmSync(smokeTempDir, { recursive: true, force: true });
  } catch {
    // Ignore temp cleanup failures.
  }
}

async function runSmokeTest(win: BrowserWindow, targetWc: WebContents): Promise<void> {
  await win.loadFile(path.join(__dirname, '../renderer/topbar.html'));
  const html = '<html><head><title>Smoke</title></head><body><main>Smoke Test</main></body></html>';
  await targetWc.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  const themes = themeManager.listThemes();
  if (!themes.some((t) => t.id === 'default' && t.isValid)) {
    throw new Error('Missing valid "default" theme.');
  }
  if (!themes.some((t) => t.id === 'win11-mica' && t.isValid)) {
    throw new Error('Missing valid "win11-mica" theme.');
  }

  const applyResult = await themeManager.applyTheme(targetWc, 'win11-mica');
  if (!applyResult.ok || themeManager.getActiveCssKeys().currentThemeCssKey === null) {
    throw new Error(`Failed to apply win11-mica theme: ${applyResult.error ?? 'currentThemeCssKey is null'}`);
  }

  // Import two valid 1x1 PNGs in sequence and verify filename-only storage + stale file cleanup.
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const firstSamplePath = path.join(userDataDir, 'sample-bg-1.png');
  const secondSamplePath = path.join(userDataDir, 'sample-bg-2.png');
  fs.writeFileSync(firstSamplePath, onePixelPng);
  fs.writeFileSync(secondSamplePath, onePixelPng);

  const imported1 = appearanceStore.importBackgroundImage(firstSamplePath);
  if (!imported1.ok || !imported1.appearance.customBackgroundPath) {
    throw new Error(`Failed to import first sample PNG: ${imported1.ok ? 'missing filename' : imported1.error}`);
  }
  const firstStoredName = imported1.appearance.customBackgroundPath;

  const imported2 = appearanceStore.importBackgroundImage(secondSamplePath);
  if (!imported2.ok || !imported2.appearance.customBackgroundPath) {
    throw new Error(`Failed to import second sample PNG: ${imported2.ok ? 'missing filename' : imported2.error}`);
  }
  const secondStoredName = imported2.appearance.customBackgroundPath;
  if (path.basename(secondStoredName) !== secondStoredName) {
    throw new Error(`Expected filename-only customBackgroundPath, got: ${secondStoredName}`);
  }
  const storedFiles = fs.readdirSync(appearanceStore.getBackgroundsDir());
  if (storedFiles.length !== 1 || storedFiles[0] !== secondStoredName || firstStoredName === secondStoredName) {
    throw new Error(`Expected unused background cleanup, files=${JSON.stringify(storedFiles)}`);
  }

  const snapshot = appearanceStore.getSnapshot();
  if (!snapshot.backgroundPreviewDataUrl?.startsWith('data:image/png;base64,')) {
    throw new Error('Expected base64 PNG data URL in appearance snapshot.');
  }

  // Update appearance with canonical UserAppearanceConfig fields.
  appearanceStore.updateAppearance({
    backgroundOpacity: 0.45,
    blurPx: 24,
    borderRadiusPx: 16,
    accentColor: '#00d2ff',
    backgroundFit: 'contain',
  });

  await themeManager.applyAppearance(targetWc);
  const keys = themeManager.getActiveCssKeys();
  if (!keys.currentAppearanceCssKey || !keys.currentThemeCssKey) {
    throw new Error(`Expected dual-layer CSS keys to be active: ${JSON.stringify(keys)}`);
  }

  // Verify user-appearance.json persistence round-trip.
  const reloadedStore = new AppearanceStore(userDataDir);
  const reloaded = reloadedStore.getAppearance();
  if (
    reloaded.backgroundOpacity !== 0.45 ||
    reloaded.blurPx !== 24 ||
    reloaded.borderRadiusPx !== 16 ||
    reloaded.accentColor !== '#00d2ff' ||
    reloaded.backgroundFit !== 'contain' ||
    reloaded.customBackgroundPath !== secondStoredName
  ) {
    throw new Error(`Appearance persistence mismatch: ${JSON.stringify(reloaded)}`);
  }

  // Verify corrupt JSON fallback does not throw.
  const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'douyin-glass-shell-corrupt-'));
  try {
    fs.writeFileSync(path.join(corruptDir, 'user-appearance.json'), '{not-valid-json', 'utf8');
    const corruptStore = new AppearanceStore(corruptDir);
    const fallback = corruptStore.getAppearance();
    if (fallback.backgroundOpacity !== 0.65 || fallback.blurPx !== 16 || fallback.borderRadiusPx !== 12) {
      throw new Error(`Corrupt JSON fallback mismatch: ${JSON.stringify(fallback)}`);
    }
  } finally {
    fs.rmSync(corruptDir, { recursive: true, force: true });
  }

  // Verify protocol blocker rejects store/app schemes while keeping https allowed.
  if (
    isAllowedWebNavigationUrl('douyin://home', false) ||
    isAllowedWebNavigationUrl('bytedance://dispatch', true) ||
    isAllowedWebNavigationUrl('ms-windows-store://pdp/?productid=123', true) ||
    isAllowedWebNavigationUrl('https://apps.microsoft.com/detail/9n123456', false) ||
    !isAllowedWebNavigationUrl('https://www.douyin.com', false)
  ) {
    throw new Error('Protocol/store navigation guard check failed.');
  }

  // Verify Ctrl+Shift+R resetAll() clears both CSS layers.
  const resetResult = await themeManager.resetAll(targetWc);
  const keysAfterReset = themeManager.getActiveCssKeys();
  if (
    !resetResult.ok ||
    keysAfterReset.currentThemeCssKey !== null ||
    keysAfterReset.currentAppearanceCssKey !== null ||
    themeManager.getCurrentThemeId() !== 'default'
  ) {
    throw new Error(`Failed to fully reset dual-layer CSS keys: ${JSON.stringify(keysAfterReset)}`);
  }

  cleanupSmokeTempDir();
  console.log('[smoke] PASS');
  app.exit(0);
}

const gotSingleInstanceLock = IS_SMOKE_TEST ? true : app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  app.on('browser-window-focus', () => {
    if (!IS_SMOKE_TEST) {
      registerFocusedResetShortcut();
    }
  });

  app.on('browser-window-blur', () => {
    if (!BrowserWindow.getFocusedWindow()) {
      unregisterFocusedResetShortcut();
    }
  });

  app.on('will-quit', () => {
    unregisterFocusedResetShortcut();
    if (cleanupIpc) {
      cleanupIpc();
      cleanupIpc = null;
    }
    cleanupSmokeTempDir();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  void app.whenReady().then(async () => {
    installSessionSecurityGuards();

    cleanupIpc = registerIpcHandlers({
      getMainWindow: () => mainWindow,
      getDouyinWebContents,
      getPanelWindow: () => panelWindow,
      togglePanel: togglePanelWindow,
      themeManager,
      appearanceStore,
    });

    themeManager.onChange(() => {
      refreshTrayMenu();
    });

    const { win, view } = createMainWindow();
    createTray();

    if (IS_SMOKE_TEST) {
      try {
        await runSmokeTest(win, view.webContents);
      } catch (err) {
        cleanupSmokeTempDir();
        console.error('[smoke] FAIL:', err);
        app.exit(1);
      }
      return;
    }

    await win.loadFile(path.join(__dirname, '../renderer/topbar.html'));
    syncDouyinViewBounds();
    void view.webContents.loadURL(DOUYIN_URL);

    if (isFirstLaunch) {
      togglePanelWindow();
    }
  });
}
