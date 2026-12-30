import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

const IPC = {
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

type WindowMaterial = 'mica' | 'acrylic' | 'none';

const windowControls = Object.freeze({
  minimize: (): Promise<boolean> => ipcRenderer.invoke(IPC.WINDOW_MINIMIZE),
  toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke(IPC.WINDOW_TOGGLE_MAXIMIZE),
  close: (): Promise<boolean> => ipcRenderer.invoke(IPC.WINDOW_CLOSE),
  setMaterial: (material: WindowMaterial): Promise<boolean> =>
    ipcRenderer.invoke(IPC.WINDOW_SET_MATERIAL, material),
});

const api = Object.freeze({
  listThemes: (): Promise<unknown[]> => ipcRenderer.invoke(IPC.THEMES_LIST),
  applyTheme: (themeId: string): Promise<unknown> => ipcRenderer.invoke(IPC.THEMES_APPLY, themeId),
  resetTheme: (): Promise<unknown> => ipcRenderer.invoke(IPC.THEMES_RESET),
  onThemeChanged: (callback: (activeThemeId: string) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, activeThemeId: string): void => {
      if (typeof activeThemeId === 'string') {
        callback(activeThemeId);
      }
    };
    ipcRenderer.on(IPC.THEMES_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(IPC.THEMES_CHANGED, listener);
    };
  },
  toggleThemePanel: (): Promise<boolean> => ipcRenderer.invoke(IPC.PANEL_TOGGLE),
  windowControls,
});

contextBridge.exposeInMainWorld('douyinGlassShell', api);
