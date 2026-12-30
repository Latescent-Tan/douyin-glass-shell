import { type BrowserWindow, ipcMain } from 'electron';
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
} as const;

export type WindowMaterial = 'mica' | 'acrylic' | 'none';

const ALLOWED_MATERIALS = new Set<WindowMaterial>(['mica', 'acrylic', 'none']);

export interface RegisterIpcOptions {
  getMainWindow: () => BrowserWindow | null;
  getPanelWindow: () => BrowserWindow | null;
  togglePanel: () => void;
  themeManager: ThemeManager;
}

export function registerIpcHandlers(options: RegisterIpcOptions): () => void {
  const { getMainWindow, getPanelWindow, togglePanel, themeManager } = options;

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
    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) return false;
    if (process.platform === 'win32') {
      try {
        mainWin.setBackgroundMaterial(material as WindowMaterial);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  });

  ipcMain.handle(IPC_CHANNELS.PANEL_TOGGLE, (event) => {
    if (!isTrustedSender(event.sender.id)) return false;
    togglePanel();
    return true;
  });

  const unsubscribeThemeChange = themeManager.onChange((activeThemeId) => {
    const panelWin = getPanelWindow();
    if (panelWin && !panelWin.isDestroyed()) {
      panelWin.webContents.send(IPC_CHANNELS.THEMES_CHANGED, activeThemeId);
    }
    const mainWin = getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send(IPC_CHANNELS.THEMES_CHANGED, activeThemeId);
    }
  });

  return () => {
    unsubscribeThemeChange();
    for (const channel of Object.values(IPC_CHANNELS)) {
      if (channel !== IPC_CHANNELS.THEMES_CHANGED) {
        ipcMain.removeHandler(channel);
      }
    }
  };
}
