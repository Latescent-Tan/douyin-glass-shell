import { type BrowserWindow, type WebContents, dialog, ipcMain } from 'electron';
import {
  IpcChannels,
  type BackgroundFit,
  type UserAppearancePatch,
  type WindowControlAction,
  type WindowMaterial,
} from '../shared/types';
import {
  ALLOWED_IMAGE_EXTENSIONS,
  type AppearanceStore,
  DEFAULT_USER_APPEARANCE,
} from './appearance-store';
import type { ThemeManager } from './theme-manager';

export { IpcChannels };
export const IPC_CHANNELS = IpcChannels;
export type { WindowControlAction, WindowMaterial };

const ALLOWED_MATERIALS = new Set<WindowMaterial>(['mica', 'acrylic', 'none']);
const ALLOWED_CONTROL_ACTIONS = new Set<WindowControlAction>(['minimize', 'maximize', 'close']);

export interface RegisterIpcOptions {
  getMainWindow: () => BrowserWindow | null;
  getDouyinWebContents?: () => WebContents | null;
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
    // Graceful no-op on Windows 10 builds without Mica/Acrylic support.
    return false;
  }
}

export function registerIpcHandlers(options: RegisterIpcOptions): () => void {
  const {
    getMainWindow,
    getDouyinWebContents,
    getPanelWindow,
    togglePanel,
    themeManager,
    appearanceStore,
  } = options;

  const getTargetWebContents = (): WebContents | null => {
    if (getDouyinWebContents) {
      const target = getDouyinWebContents();
      return target && !target.isDestroyed() ? target : null;
    }
    const mainWin = getMainWindow();
    return mainWin && !mainWin.isDestroyed() ? mainWin.webContents : null;
  };

  const isTrustedSender = (senderId: number): boolean => {
    const mainWin = getMainWindow();
    const targetWc = getTargetWebContents();
    const panelWin = getPanelWindow();
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents.id === senderId) {
      return true;
    }
    if (targetWc && !targetWc.isDestroyed() && targetWc.id === senderId) {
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
      panelWin.webContents.send(IpcChannels.APPEARANCE_CHANGED, appearanceStore.getSnapshot());
    }
  };

  ipcMain.handle(IpcChannels.THEMES_LIST, (event) => {
    if (!isTrustedSender(event.sender.id)) {
      return [];
    }
    return themeManager.listThemes();
  });

  ipcMain.handle(IpcChannels.THEMES_APPLY, async (event, themeId: unknown) => {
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

    const targetWc = getTargetWebContents();
    if (!targetWc) {
      return {
        ok: false,
        activeThemeId: themeManager.getCurrentThemeId(),
        warnings: [],
        blockedRules: [],
        error: 'Main window is not available.',
      };
    }

    return themeManager.applyTheme(targetWc, themeId);
  });

  ipcMain.handle(IpcChannels.THEMES_RESET, async (event) => {
    if (!isTrustedSender(event.sender.id)) {
      return {
        ok: false,
        activeThemeId: themeManager.getCurrentThemeId(),
        warnings: [],
        blockedRules: [],
        error: 'Untrusted IPC sender.',
      };
    }

    const targetWc = getTargetWebContents();
    if (!targetWc) {
      return {
        ok: false,
        activeThemeId: themeManager.getCurrentThemeId(),
        warnings: [],
        blockedRules: [],
        error: 'Main window is not available.',
      };
    }

    return themeManager.resetAll(targetWc);
  });

  ipcMain.handle(IpcChannels.WINDOW_SET_MATERIAL, (event, material: unknown) => {
    if (!isTrustedSender(event.sender.id)) {
      return false;
    }
    if (typeof material !== 'string' || !ALLOWED_MATERIALS.has(material as WindowMaterial)) {
      return false;
    }
    const mat = material as WindowMaterial;
    const ok = applyNativeMaterial(getMainWindow(), mat);
    if (ok) {
      appearanceStore.updateAppearance({ material: mat });
      broadcastAppearance();
    }
    return ok;
  });

  ipcMain.handle(IpcChannels.WINDOW_CONTROL, (event, action: unknown) => {
    if (!isTrustedSender(event.sender.id)) {
      return false;
    }
    if (typeof action !== 'string' || !ALLOWED_CONTROL_ACTIONS.has(action as WindowControlAction)) {
      return false;
    }
    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) {
      return false;
    }

    switch (action as WindowControlAction) {
      case 'minimize':
        mainWin.minimize();
        return true;
      case 'maximize':
        if (mainWin.isMaximized()) {
          mainWin.unmaximize();
        } else {
          mainWin.maximize();
        }
        return mainWin.isMaximized();
      case 'close':
        mainWin.close();
        return true;
    }
  });

  ipcMain.handle(IpcChannels.PANEL_TOGGLE, (event) => {
    if (!isTrustedSender(event.sender.id)) {
      return false;
    }
    togglePanel();
    return true;
  });

  // Appearance IPC channels are strictly scoped to the local theme control panel window
  // so remote page scripts on douyin.com can never trigger file dialogs or access userData.
  ipcMain.handle(IpcChannels.APPEARANCE_GET, (event) => {
    if (!isPanelSender(event.sender.id)) {
      return null;
    }
    return appearanceStore.getSnapshot();
  });

  ipcMain.handle(IpcChannels.APPEARANCE_UPDATE, async (event, rawPatch: unknown) => {
    if (!isPanelSender(event.sender.id)) {
      return { ok: false, error: 'Untrusted IPC sender.' };
    }

    const patchObj =
      typeof rawPatch === 'object' && rawPatch !== null && !Array.isArray(rawPatch)
        ? (rawPatch as Record<string, unknown>)
        : {};

    const previous = appearanceStore.getAppearance();
    const patch: UserAppearancePatch = { appearanceEnabled: true };

    if (typeof patchObj.activeThemeId === 'string') {
      patch.activeThemeId = patchObj.activeThemeId;
    }
    const nextMaterial = patchObj.material ?? patchObj.windowMaterial;
    if (typeof nextMaterial === 'string') {
      patch.material = nextMaterial as WindowMaterial;
    }
    const nextFit = patchObj.backgroundFit ?? patchObj.backgroundSize;
    if (typeof nextFit === 'string') {
      patch.backgroundFit = nextFit as BackgroundFit;
    }
    const nextOpacity = patchObj.backgroundOpacity ?? patchObj.bgOpacity;
    if (typeof nextOpacity === 'number') {
      patch.backgroundOpacity = nextOpacity;
    }
    if (typeof patchObj.blurPx === 'number') {
      patch.blurPx = patchObj.blurPx;
    }
    const nextRadius = patchObj.borderRadiusPx ?? patchObj.radiusPx;
    if (typeof nextRadius === 'number') {
      patch.borderRadiusPx = nextRadius;
    }
    if (typeof patchObj.accentColor === 'string') {
      patch.accentColor = patchObj.accentColor;
    }
    if (typeof patchObj.appearanceEnabled === 'boolean') {
      patch.appearanceEnabled = patchObj.appearanceEnabled;
    }

    const updated = appearanceStore.updateAppearance(patch);

    if (patch.material !== undefined && updated.material !== previous.material) {
      applyNativeMaterial(getMainWindow(), updated.material);
    }

    const targetWc = getTargetWebContents();
    if (targetWc) {
      await themeManager.applyAppearance(targetWc);
    }

    const snapshot = appearanceStore.getSnapshot();
    broadcastAppearance();
    return { ok: true, config: snapshot, snapshot };
  });

  ipcMain.handle(IpcChannels.APPEARANCE_PICK_IMAGE, async (event) => {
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
      const snapshot = appearanceStore.getSnapshot();
      return { ok: false, cancelled: true, config: snapshot, snapshot };
    }

    const imported = appearanceStore.importBackgroundImage(result.filePaths[0]);
    if (!imported.ok) {
      const snapshot = appearanceStore.getSnapshot();
      return { ok: false, error: imported.error, config: snapshot, snapshot };
    }

    const targetWc = getTargetWebContents();
    if (targetWc) {
      await themeManager.applyAppearance(targetWc);
    }

    const snapshot = appearanceStore.getSnapshot();
    broadcastAppearance();
    return { ok: true, config: snapshot, snapshot };
  });

  ipcMain.handle(IpcChannels.APPEARANCE_CLEAR_IMAGE, async (event) => {
    if (!isPanelSender(event.sender.id)) {
      return { ok: false, error: 'Untrusted IPC sender.' };
    }

    appearanceStore.clearBackgroundImage();
    const targetWc = getTargetWebContents();
    if (targetWc) {
      await themeManager.applyAppearance(targetWc);
    }

    const snapshot = appearanceStore.getSnapshot();
    broadcastAppearance();
    return { ok: true, config: snapshot, snapshot };
  });

  ipcMain.handle(IpcChannels.APPEARANCE_RESET, async (event) => {
    if (!isPanelSender(event.sender.id)) {
      return { ok: false, error: 'Untrusted IPC sender.' };
    }

    appearanceStore.resetAppearance();
    applyNativeMaterial(getMainWindow(), DEFAULT_USER_APPEARANCE.material);

    const targetWc = getTargetWebContents();
    if (targetWc) {
      await themeManager.applyAppearance(targetWc);
    }

    const snapshot = appearanceStore.getSnapshot();
    broadcastAppearance();
    return { ok: true, config: snapshot, snapshot };
  });

  const unsubscribeThemeChange = themeManager.onChange((activeThemeId) => {
    const notified = new Set<number>();
    const sendThemeChanged = (wc: WebContents | null | undefined): void => {
      if (!wc || wc.isDestroyed() || notified.has(wc.id)) {
        return;
      }
      notified.add(wc.id);
      wc.send(IpcChannels.THEMES_CHANGED, activeThemeId);
    };

    const panelWin = getPanelWindow();
    if (panelWin && !panelWin.isDestroyed()) {
      sendThemeChanged(panelWin.webContents);
      panelWin.webContents.send(IpcChannels.APPEARANCE_CHANGED, appearanceStore.getSnapshot());
    }
    const mainWin = getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      sendThemeChanged(mainWin.webContents);
    }
    sendThemeChanged(getTargetWebContents());
  });

  return () => {
    unsubscribeThemeChange();
    for (const channel of Object.values(IpcChannels)) {
      if (channel !== IpcChannels.THEMES_CHANGED && channel !== IpcChannels.APPEARANCE_CHANGED) {
        ipcMain.removeHandler(channel);
      }
    }
  };
}
