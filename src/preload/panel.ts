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
  APPEARANCE_GET: 'appearance:get',
  APPEARANCE_UPDATE: 'appearance:update',
  APPEARANCE_PICK_IMAGE: 'appearance:pickImage',
  APPEARANCE_CLEAR_IMAGE: 'appearance:clearImage',
  APPEARANCE_RESET: 'appearance:reset',
  APPEARANCE_CHANGED: 'appearance:changed',
} as const;

type WindowMaterial = 'mica' | 'acrylic' | 'none';
type BackgroundSizeMode = 'cover' | 'contain' | 'center';

interface AppearancePatch {
  backgroundSize?: BackgroundSizeMode;
  bgOpacity?: number;
  blurPx?: number;
  radiusPx?: number;
  accentColor?: string;
  windowMaterial?: WindowMaterial;
}

const windowControls = Object.freeze({
  minimize: (): Promise<boolean> => ipcRenderer.invoke(IPC.WINDOW_MINIMIZE),
  toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke(IPC.WINDOW_TOGGLE_MAXIMIZE),
  close: (): Promise<boolean> => ipcRenderer.invoke(IPC.WINDOW_CLOSE),
  setMaterial: (material: WindowMaterial): Promise<boolean> =>
    ipcRenderer.invoke(IPC.WINDOW_SET_MATERIAL, material),
});

const appearance = Object.freeze({
  get: (): Promise<unknown> => ipcRenderer.invoke(IPC.APPEARANCE_GET),
  update: (patch: AppearancePatch): Promise<unknown> =>
    ipcRenderer.invoke(IPC.APPEARANCE_UPDATE, patch),
  pickImage: (): Promise<unknown> => ipcRenderer.invoke(IPC.APPEARANCE_PICK_IMAGE),
  clearImage: (): Promise<unknown> => ipcRenderer.invoke(IPC.APPEARANCE_CLEAR_IMAGE),
  reset: (): Promise<unknown> => ipcRenderer.invoke(IPC.APPEARANCE_RESET),
  onChanged: (callback: (snapshot: unknown) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: unknown): void => {
      callback(snapshot);
    };
    ipcRenderer.on(IPC.APPEARANCE_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(IPC.APPEARANCE_CHANGED, listener);
    };
  },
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
  appearance,
});

contextBridge.exposeInMainWorld('douyinGlassShell', api);
