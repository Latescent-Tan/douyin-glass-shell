import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  DouyinShellApi,
  IpcChannels,
  ThemeApplyResult,
  ThemeSummary,
  WindowControlAction,
  WindowMaterial,
} from '../shared/types';

// Keep literals inline (type-checked against IpcChannels) so sandboxed preload
// emits ZERO runtime require('../shared/types') calls.
const IPC: Pick<
  typeof IpcChannels,
  | 'THEMES_LIST'
  | 'THEMES_APPLY'
  | 'THEMES_RESET'
  | 'THEMES_CHANGED'
  | 'WINDOW_SET_MATERIAL'
  | 'WINDOW_CONTROL'
  | 'PANEL_TOGGLE'
> = {
  THEMES_LIST: 'themes:list',
  THEMES_APPLY: 'themes:apply',
  THEMES_RESET: 'themes:reset',
  THEMES_CHANGED: 'themes:changed',
  WINDOW_SET_MATERIAL: 'window:setMaterial',
  WINDOW_CONTROL: 'window:control',
  PANEL_TOGGLE: 'panel:toggle',
} as const;

const controlWindow = (action: WindowControlAction): Promise<boolean> =>
  ipcRenderer.invoke(IPC.WINDOW_CONTROL, action);

const windowControls = Object.freeze({
  minimize: (): Promise<boolean> => controlWindow('minimize'),
  toggleMaximize: (): Promise<boolean> => controlWindow('maximize'),
  close: (): Promise<boolean> => controlWindow('close'),
  setMaterial: (material: WindowMaterial): Promise<boolean> =>
    ipcRenderer.invoke(IPC.WINDOW_SET_MATERIAL, material),
  control: controlWindow,
});

const api: DouyinShellApi = Object.freeze({
  listThemes: (): Promise<ThemeSummary[]> => ipcRenderer.invoke(IPC.THEMES_LIST),
  applyTheme: (themeId: string): Promise<ThemeApplyResult> =>
    ipcRenderer.invoke(IPC.THEMES_APPLY, themeId),
  resetTheme: (): Promise<ThemeApplyResult> => ipcRenderer.invoke(IPC.THEMES_RESET),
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
