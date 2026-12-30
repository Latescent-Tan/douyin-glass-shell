import { type BrowserWindow, dialog, ipcMain } from 'electron';
import {
  ALLOWED_IMAGE_EXTENSIONS,
  type AppearanceStore,
  DEFAULT_USER_APPEARANCE,
  type UserAppearancePatch,
  type WindowMaterial,
} from './appearance-store';
import type { ThemeManager } from './theme-manager';

export const IPC_CHANNELS = {
  THEMES_LIST: 'themes:list',
  THEMES_APPLY: 'themes:apply',
  THEMES_RESET: 'themes:reset',
  THEMES_CHANGED: 'themes:changed',
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'window:toggle-maximize',
  WINDOW_CLOSE: 'window:close',
  WINDOW_SET_MATERIAL: 'window:set-material',
  PANEL_TOGGLE: 'panel:toggle',
  APPEARANCE_GET: 'appearance:get',
  APPEARANCE_UPDATE: 'appearance:update',
  APPEARANCE_PICK_IMAGE: 'appearance:pickImage',
  APPEARANCE_CLEAR_IMAGE: 'appearance:clearImage',
  APPEARANCE_RESET: 'appearance:reset',
  APPEARANCE_CHANGED: 'appearance:changed',
} as const;

export type { WindowMaterial };

const ALLOWED_MATERIALS = new Set<WindowMaterial>(['mica', 'acrylic', 'none']);

export interface RegisterIpcOptions {
  getMainWindow: () => BrowserWindow | null;
  getPanelWindow: () => BrowserWindow | null;
  togglePanel: () => void;
  themeManager: ThemeManager;
  appearanceStore: AppearanceStore;
}

function applyNativeMaterial(mainWin: BrowserWindow | null, material: WindowMaterial): boolean {
  if (!mainWin || mainWin.isDestroyed() || process.platform !== 'win32') {
    return false;
  }
  try {
    mainWin.setBackgroundMaterial(material);
    return true;
  } catch {
    return false;
  }
}

export function registerIpcHandlers(options: RegisterIpcOptions): () => void {
  const { getMainWindow, getPanelWindow, togglePanel, themeManager, appearanceStore } = options;

  const isTrustedSender = (senderId: number): boolean => {
    const mainWin = getMainWindow();
    const panelWin = getPanelWindow();
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents.id === senderId) {
      return true;
    }
    if (panelWin && !panelWin.isDestroyed() && panelWin.webContents.id === senderId) {
      return true;
    }
    return false;
  };

  const isPanelSender = (senderId: number): boolean => {
    const panelWin = getPanelWindow();
    return Boolean(panelWin && !panelWin.isDestroyed() && panelWin.webContents.id === senderId);
  };

  const broadcastAppearance = (): void => {
    const panelWin = getPanelWindow();
    if (panelWin && !panelWin.isDestroyed()) {
      panelWin.webContents.send(IPC_CHANNELS.APPEARANCE_CHANGED, appearanceStore.getSnapshot());
    }
  };

  ipcMain.handle(IPC_CHANNELS.THEMES_LIST, (event) => {
    if (!isTrustedSender(event.sender.id)) {
      return [];
    }
    return themeManager.listThemes();
  });

  ipcMain.handle(IPC_CHANNELS.THEMES_APPLY, async (event, themeId: unknown) => {
    if (!isTrustedSender(event.sender.id)) {
      return {
        ok: false,
        activeThemeId: themeManager.getCurrentThemeId(),
        warnings: [],
        blockedRules: [],
        error: 'Untrusted IPC sender.',
      };
    }

    if (typeof themeId !== 'string') {
      return {
        ok: false,
        activeThemeId: themeManager.getCurrentThemeId(),
        warnings: [],
        blockedRules: [],
        error: 'themeId must be a string.',
      };
    }

    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) {
      return {
        ok: false,
        activeThemeId: themeManager.getCurrentThemeId(),
        warnings: [],
        blockedRules: [],
        error: 'Main window is not available.',
      };
    }

    return themeManager.applyTheme(mainWin.webContents, themeId);
  });

  ipcMain.handle(IPC_CHANNELS.THEMES_RESET, async (event) => {
    if (!isTrustedSender(event.sender.id)) {
      return {
        ok: false,
        activeThemeId: themeManager.getCurrentThemeId(),
        warnings: [],
        blockedRules: [],
        error: 'Untrusted IPC sender.',
      };
    }

    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) {
      return {
        ok: false,
        activeThemeId: themeManager.getCurrentThemeId(),
        warnings: [],
        blockedRules: [],
        error: 'Main window is not available.',
      };
    }

    return themeManager.resetTheme(mainWin.webContents);
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, (event) => {
    if (!isTrustedSender(event.sender.id)) return false;
    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) return false;
    mainWin.minimize();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE, (event) => {
    if (!isTrustedSender(event.sender.id)) return false;
    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) return false;
    if (mainWin.isMaximized()) {
      mainWin.unmaximize();
    } else {
      mainWin.maximize();
    }
    return mainWin.isMaximized();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, (event) => {
    if (!isTrustedSender(event.sender.id)) return false;
    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) return false;
    mainWin.close();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_MATERIAL, (event, material: unknown) => {
    if (!isTrustedSender(event.sender.id)) return false;
    if (typeof material !== 'string' || !ALLOWED_MATERIALS.has(material as WindowMaterial)) {
      return false;
    }
    const mat = material as WindowMaterial;
    const ok = applyNativeMaterial(getMainWindow(), mat);
    if (ok) {
      appearanceStore.updateAppearance({ windowMaterial: mat });
      broadcastAppearance();
    }
    return ok;
  });

  ipcMain.handle(IPC_CHANNELS.PANEL_TOGGLE, (event) => {
    if (!isTrustedSender(event.sender.id)) return false;
    togglePanel();
    return true;
  });

  // Appearance IPC channels are strictly scoped to the local theme control panel window
  // so remote page scripts on douyin.com can never trigger file dialogs or access userData.
  ipcMain.handle(IPC_CHANNELS.APPEARANCE_GET, (event) => {
    if (!isPanelSender(event.sender.id)) {
      return null;
    }
    return appearanceStore.getSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.APPEARANCE_UPDATE, async (event, rawPatch: unknown) => {
    if (!isPanelSender(event.sender.id)) {
      return { ok: false, error: 'Untrusted IPC sender.' };
    }

    const patchObj =
      typeof rawPatch === 'object' && rawPatch !== null && !Array.isArray(rawPatch)
        ? (rawPatch as Record<string, unknown>)
        : {};

    const previous = appearanceStore.getAppearance();
    const patch: UserAppearancePatch = { appearanceEnabled: true };

    if (typeof patchObj.backgroundSize === 'string') {
      patch.backgroundSize = patchObj.backgroundSize as UserAppearancePatch['backgroundSize'];
    }
    if (typeof patchObj.bgOpacity === 'number') {
      patch.bgOpacity = patchObj.bgOpacity;
    }
    if (typeof patchObj.blurPx === 'number') {
      patch.blurPx = patchObj.blurPx;
    }
    if (typeof patchObj.radiusPx === 'number') {
      patch.radiusPx = patchObj.radiusPx;
    }
    if (typeof patchObj.accentColor === 'string') {
      patch.accentColor = patchObj.accentColor;
    }
    if (typeof patchObj.windowMaterial === 'string') {
      patch.windowMaterial = patchObj.windowMaterial as WindowMaterial;
    }

    const updated = appearanceStore.updateAppearance(patch);

    if (patch.windowMaterial !== undefined && updated.windowMaterial !== previous.windowMaterial) {
      applyNativeMaterial(getMainWindow(), updated.windowMaterial);
    }

    const mainWin = getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      await themeManager.applyAppearance(mainWin.webContents, {
        backgroundChanged: updated.backgroundSize !== previous.backgroundSize,
      });
    }

    const snapshot = appearanceStore.getSnapshot();
    broadcastAppearance();
    return { ok: true, snapshot };
  });

  ipcMain.handle(IPC_CHANNELS.APPEARANCE_PICK_IMAGE, async (event) => {
    if (!isPanelSender(event.sender.id)) {
      return { ok: false, error: 'Untrusted IPC sender.' };
    }

    const ownerWindow = getPanelWindow() ?? getMainWindow();
    const dialogOptions: Electron.OpenDialogOptions = {
      title: '选择自定义背景图片',
      properties: ['openFile'],
      filters: [
        {
          name: '图片文件',
          extensions: ALLOWED_IMAGE_EXTENSIONS.map((ext) => ext.replace(/^\./, '')),
        },
      ],
    };

    const result = ownerWindow
      ? await dialog.showOpenDialog(ownerWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, cancelled: true, snapshot: appearanceStore.getSnapshot() };
    }

    const imported = appearanceStore.importBackgroundImage(result.filePaths[0]);
    if (!imported.ok) {
      return { ok: false, error: imported.error, snapshot: appearanceStore.getSnapshot() };
    }

    const mainWin = getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      await themeManager.applyAppearance(mainWin.webContents, { backgroundChanged: true });
    }

    const snapshot = appearanceStore.getSnapshot();
    broadcastAppearance();
    return { ok: true, snapshot };
  });

  ipcMain.handle(IPC_CHANNELS.APPEARANCE_CLEAR_IMAGE, async (event) => {
    if (!isPanelSender(event.sender.id)) {
      return { ok: false, error: 'Untrusted IPC sender.' };
    }

    appearanceStore.clearBackgroundImage();
    const mainWin = getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      await themeManager.applyAppearance(mainWin.webContents, { backgroundChanged: true });
    }

    const snapshot = appearanceStore.getSnapshot();
    broadcastAppearance();
    return { ok: true, snapshot };
  });

  ipcMain.handle(IPC_CHANNELS.APPEARANCE_RESET, async (event) => {
    if (!isPanelSender(event.sender.id)) {
      return { ok: false, error: 'Untrusted IPC sender.' };
    }

    const reset = appearanceStore.resetAppearance();
    applyNativeMaterial(getMainWindow(), DEFAULT_USER_APPEARANCE.windowMaterial);

    const mainWin = getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      await themeManager.applyAppearance(mainWin.webContents, { backgroundChanged: true });
    }

    const snapshot = appearanceStore.getSnapshot();
    broadcastAppearance();
    return { ok: true, snapshot, appearance: reset };
  });

  const unsubscribeThemeChange = themeManager.onChange((activeThemeId) => {
    const panelWin = getPanelWindow();
    if (panelWin && !panelWin.isDestroyed()) {
      panelWin.webContents.send(IPC_CHANNELS.THEMES_CHANGED, activeThemeId);
      panelWin.webContents.send(IPC_CHANNELS.APPEARANCE_CHANGED, appearanceStore.getSnapshot());
    }
    const mainWin = getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send(IPC_CHANNELS.THEMES_CHANGED, activeThemeId);
    }
  });

  return () => {
    unsubscribeThemeChange();
    for (const channel of Object.values(IPC_CHANNELS)) {
      if (channel !== IPC_CHANNELS.THEMES_CHANGED && channel !== IPC_CHANNELS.APPEARANCE_CHANGED) {
        ipcMain.removeHandler(channel);
      }
    }
  };
}
