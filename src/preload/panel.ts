import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  AppearanceActionResult,
  DySkinApi,
  IpcChannels,
  ThemeApplyResult,
  ThemeSummary,
  UserAppearancePatch,
  UserAppearanceSnapshot,
  WindowControlAction,
  WindowMaterial,
} from '../shared/types';

// Keep literals inline (type-checked against IpcChannels) so sandboxed preload
// emits ZERO runtime require('../shared/types') calls.
const IPC: typeof IpcChannels = {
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

const controlWindow = (action: WindowControlAction): Promise<boolean> =>
  ipcRenderer.invoke(IPC.WINDOW_CONTROL, action);

const setWindowMaterial = (material: WindowMaterial): Promise<boolean> =>
  ipcRenderer.invoke(IPC.WINDOW_SET_MATERIAL, material);

const getAppearance = (): Promise<UserAppearanceSnapshot | null> =>
  ipcRenderer.invoke(IPC.APPEARANCE_GET);

const updateAppearance = (patch: UserAppearancePatch): Promise<AppearanceActionResult> =>
  ipcRenderer.invoke(IPC.APPEARANCE_UPDATE, patch);

const pickBackgroundImage = (): Promise<AppearanceActionResult> =>
  ipcRenderer.invoke(IPC.APPEARANCE_PICK_IMAGE);

const clearBackgroundImage = (): Promise<AppearanceActionResult> =>
  ipcRenderer.invoke(IPC.APPEARANCE_CLEAR_IMAGE);

const resetAppearance = (): Promise<AppearanceActionResult> =>
  ipcRenderer.invoke(IPC.APPEARANCE_RESET);

const onAppearanceChanged = (
  callback: (snapshot: UserAppearanceSnapshot) => void,
): (() => void) => {
  const listener = (_event: IpcRendererEvent, snapshot: UserAppearanceSnapshot): void => {
    callback(snapshot);
  };
  ipcRenderer.on(IPC.APPEARANCE_CHANGED, listener);
  return () => {
    ipcRenderer.removeListener(IPC.APPEARANCE_CHANGED, listener);
  };
};

const windowControls = Object.freeze({
  minimize: (): Promise<boolean> => controlWindow('minimize'),
  toggleMaximize: (): Promise<boolean> => controlWindow('maximize'),
  close: (): Promise<boolean> => controlWindow('close'),
  setMaterial: setWindowMaterial,
  control: controlWindow,
});

const appearance = Object.freeze({
  get: getAppearance,
  update: updateAppearance,
  pickImage: pickBackgroundImage,
  clearImage: clearBackgroundImage,
  reset: resetAppearance,
  onChanged: onAppearanceChanged,
});

const api: DySkinApi = Object.freeze({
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
  getAppearance,
  updateAppearance,
  pickBackgroundImage,
  clearBackgroundImage,
  resetAppearance,
  onAppearanceChanged,
  setWindowMaterial,
  controlWindow,
  windowControls,
  appearance,
});

contextBridge.exposeInMainWorld('dySkinApi', api);
contextBridge.exposeInMainWorld('douyinGlassShell', api);
