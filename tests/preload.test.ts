import { contextBridge, ipcRenderer } from 'electron';
import { beforeEach, expect, it, vi } from 'vitest';
import { IpcChannels as IPC, type DouyinShellApi, type DySkinApi } from '../src/shared/types';

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    contextBridge: { exposeInMainWorld: vi.fn() },
    ipcRenderer: Object.assign(new EventEmitter(), { invoke: vi.fn() }),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  ipcRenderer.removeAllListeners();
});

async function checkShell(api: DouyinShellApi) {
  await api.listThemes();
  await api.applyTheme('win11-mica');
  await api.resetTheme();
  await api.toggleThemePanel();
  await api.windowControls.minimize();
  await api.windowControls.toggleMaximize();
  await api.windowControls.close();
  await api.windowControls.setMaterial('mica');
  await api.windowControls.control('maximize');
  expect(vi.mocked(ipcRenderer.invoke).mock.calls).toEqual([
    [IPC.THEMES_LIST], [IPC.THEMES_APPLY, 'win11-mica'], [IPC.THEMES_RESET], [IPC.PANEL_TOGGLE],
    ['window:control', 'minimize'], ['window:control', 'maximize'], ['window:control', 'close'],
    ['window:setMaterial', 'mica'], ['window:control', 'maximize'],
  ]);

  const changed = vi.fn();
  const unsubscribe = api.onThemeChanged(changed);
  const event = { sender: ipcRenderer };
  ipcRenderer.emit(IPC.THEMES_CHANGED, event, 42);
  ipcRenderer.emit(IPC.THEMES_CHANGED, event, 'win11-mica');
  unsubscribe();
  ipcRenderer.emit(IPC.THEMES_CHANGED, event, 'default');
  expect(changed.mock.calls).toEqual([['win11-mica']]);
  expect(ipcRenderer.listenerCount(IPC.THEMES_CHANGED)).toBe(0);
}

it('exposes only the shell allowlist in the remote preload', async () => {
  await import('../src/preload/douyin');
  const calls = vi.mocked(contextBridge.exposeInMainWorld).mock.calls;
  expect(calls.map(([name]) => name)).toEqual(['douyinGlassShell']);
  const api: DouyinShellApi = calls[0][1];
  expect(Object.keys(api).sort()).toEqual([
    'applyTheme', 'listThemes', 'onThemeChanged', 'resetTheme', 'toggleThemePanel', 'windowControls',
  ]);
  expect(Object.keys(api.windowControls).sort()).toEqual([
    'close', 'control', 'minimize', 'setMaterial', 'toggleMaximize',
  ]);
  await checkShell(api);
});

it('exposes appearance methods only on the panel bridge and never forwards Electron events', async () => {
  await import('../src/preload/panel');
  const calls = vi.mocked(contextBridge.exposeInMainWorld).mock.calls;
  expect(calls.map(([name]) => name).sort()).toEqual(['douyinGlassShell', 'dySkinApi']);
  const api: DySkinApi = calls[0][1];
  expect(calls[1][1]).toBe(api);
  await checkShell(api);
  vi.mocked(ipcRenderer.invoke).mockClear();
  await api.appearance.get();
  await api.updateAppearance({ blurPx: 20 });
  await api.pickBackgroundImage();
  await api.appearance.clearImage();
  await api.appearance.reset();
  expect(vi.mocked(ipcRenderer.invoke).mock.calls).toEqual([
    [IPC.APPEARANCE_GET], [IPC.APPEARANCE_UPDATE, { blurPx: 20 }], [IPC.APPEARANCE_PICK_IMAGE],
    [IPC.APPEARANCE_CLEAR_IMAGE], [IPC.APPEARANCE_RESET],
  ]);

  const changed = vi.fn();
  const unsubscribe = api.onAppearanceChanged(changed);
  const snapshot = { blurPx: 20 };
  ipcRenderer.emit(IPC.APPEARANCE_CHANGED, { sender: ipcRenderer }, snapshot);
  unsubscribe();
  expect(changed.mock.calls).toEqual([[snapshot]]);
  expect(ipcRenderer.listenerCount(IPC.APPEARANCE_CHANGED)).toBe(0);
});
