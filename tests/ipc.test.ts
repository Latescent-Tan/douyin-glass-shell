import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AppearanceStore } from '../src/main/appearance-store';
import { registerIpcHandlers } from '../src/main/ipc';
import { ThemeManager } from '../src/main/theme-manager';
import { IpcChannels as IPC, type IpcChannelName } from '../src/shared/types';
import { images, temporaryDirectory } from './fixtures';

type Handler = (event: { sender: { id: number } }, arg?: unknown) => unknown;
const { handlers, showOpenDialog } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, fn: Handler) => handlers.set(name, fn),
    removeHandler: (name: string) => handlers.delete(name),
  },
  dialog: { showOpenDialog },
}));

function fakeWindow(id: number) {
  let maximized = false;
  let seq = 0;
  return {
    isDestroyed: vi.fn(() => false),
    webContents: {
      id, send: vi.fn(), isDestroyed: () => false,
      insertCSS: vi.fn(async () => `key-${++seq}`), removeInsertedCSS: vi.fn(),
    },
    minimize: vi.fn(), close: vi.fn(), setBackgroundMaterial: vi.fn(),
    isMaximized: () => maximized,
    maximize: () => { maximized = true; },
    unmaximize: () => { maximized = false; },
  };
}

function setup() {
  const dir = temporaryDirectory();
  const store = new AppearanceStore(dir);
  const manager = new ThemeManager(path.resolve('themes'), store);
  const main = fakeWindow(1);
  const panel = fakeWindow(2);
  const togglePanel = vi.fn();
  showOpenDialog.mockClear();
  const cleanup = registerIpcHandlers({
    getMainWindow: () => main as unknown as BrowserWindow,
    getPanelWindow: () => panel as unknown as BrowserWindow,
    appearanceStore: store, themeManager: manager, togglePanel,
  });
  onTestFinished(() => {
    cleanup();
    expect(handlers.size).toBe(0);
  });
  const invoke = (id: number, channel: IpcChannelName, arg?: unknown) =>
    handlers.get(channel)!({ sender: { id } }, arg);
  return { dir, store, manager, main, panel, togglePanel, invoke };
}

it.each([
  { source: 'remote main window', id: 1 },
  { source: 'unknown window', id: 99 },
  { source: 'closed panel', id: 2 },
])('rejects all appearance requests from the $source before any side effects', async ({ id }) => {
  const { store, main, panel, invoke } = setup();
  if (id === panel.webContents.id) panel.isDestroyed.mockReturnValue(true);
  const before = store.getAppearance();
  expect(await invoke(id, IPC.APPEARANCE_GET)).toBeNull();
  const actions = [
    IPC.APPEARANCE_UPDATE, IPC.APPEARANCE_PICK_IMAGE, IPC.APPEARANCE_CLEAR_IMAGE, IPC.APPEARANCE_RESET,
  ];
  for (const channel of actions) {
    // A denied response must not carry a snapshot, preview or local path.
    expect(await invoke(id, channel, { blurPx: 32 })).toEqual({ ok: false, error: 'Untrusted IPC sender.' });
  }
  expect(store.getAppearance()).toEqual(before);
  expect(fs.existsSync(store.getConfigFilePath())).toBe(false);
  expect(showOpenDialog).not.toHaveBeenCalled();
  expect(main.webContents.insertCSS).not.toHaveBeenCalled();
  expect(main.webContents.send).not.toHaveBeenCalled();
  expect(panel.webContents.send).not.toHaveBeenCalled();
});

it('keeps the image picker, preview and appearance events on the local panel', async () => {
  const { dir, store, main, panel, invoke } = setup();
  const id = panel.webContents.id;
  const file = path.join(dir, 'test.png');
  const png = images.png;
  fs.writeFileSync(file, Buffer.from(png, 'base64'));
  expect(store.importBackgroundImage(file).ok).toBe(true);
  expect(await invoke(id, IPC.APPEARANCE_PICK_IMAGE)).toMatchObject({ cancelled: true });
  expect(showOpenDialog).toHaveBeenCalledWith(panel, expect.objectContaining({ properties: ['openFile'] }));
  expect(await invoke(id, IPC.APPEARANCE_GET)).toMatchObject({
    backgroundPreviewDataUrl: `data:image/png;base64,${png}`,
  });
  expect(await invoke(id, IPC.APPEARANCE_CLEAR_IMAGE)).toMatchObject({ ok: true, snapshot: { hasBackgroundImage: false } });
  expect(await invoke(id, IPC.APPEARANCE_UPDATE, { blurPx: 25 })).toMatchObject({ ok: true, snapshot: { blurPx: 25 } });
  expect(panel.webContents.send).toHaveBeenCalledWith(IPC.APPEARANCE_CHANGED, expect.objectContaining({ blurPx: 25 }));
  expect(await invoke(id, IPC.APPEARANCE_RESET)).toMatchObject({ ok: true });
  expect(main.webContents.send).not.toHaveBeenCalled();
});

it('switches themes via themes:apply and sends only the theme ID to the main window', async () => {
  const { main, panel, store, manager, invoke } = setup();
  expect(await invoke(99, IPC.THEMES_APPLY, 'win11-mica')).toMatchObject({ ok: false });
  expect(await invoke(1, IPC.THEMES_APPLY, {})).toMatchObject({ ok: false });
  expect(main.webContents.insertCSS).not.toHaveBeenCalled();
  expect(await invoke(2, IPC.THEMES_APPLY, 'win11-mica')).toMatchObject({ ok: true, activeThemeId: 'win11-mica' });
  expect(manager.getCurrentThemeId()).toBe('win11-mica');
  expect(panel.webContents.send).toHaveBeenCalledWith(IPC.THEMES_CHANGED, 'win11-mica');
  expect(await invoke(1, IPC.THEMES_RESET)).toMatchObject({ ok: true, activeThemeId: 'default' });
  expect(store.getAppearance()).toMatchObject({ activeThemeId: 'default', appearanceEnabled: false });
  expect(main.webContents.send.mock.calls).toEqual([[IPC.THEMES_CHANGED, 'win11-mica'], [IPC.THEMES_CHANGED, 'default']]);
});

it('limits window controls and material changes to known actions and senders', async () => {
  const { main, togglePanel, invoke } = setup();
  expect(await invoke(99, IPC.WINDOW_CONTROL, 'close')).toBe(false);
  expect(await invoke(1, IPC.WINDOW_CONTROL, 'reload')).toBe(false);
  expect(await invoke(99, IPC.WINDOW_SET_MATERIAL, 'mica')).toBe(false);
  expect(await invoke(2, IPC.WINDOW_SET_MATERIAL, 'invalid')).toBe(false);
  expect(main.setBackgroundMaterial).not.toHaveBeenCalled();
  expect(main.close).not.toHaveBeenCalled();
  expect(await invoke(2, IPC.WINDOW_SET_MATERIAL, 'acrylic')).toBe(process.platform === 'win32');
  if (process.platform === 'win32') expect(main.setBackgroundMaterial).toHaveBeenCalledWith('acrylic');
  expect(await invoke(1, IPC.WINDOW_CONTROL, 'maximize')).toBe(true);
  expect(await invoke(1, IPC.WINDOW_CONTROL, 'maximize')).toBe(false);
  await invoke(2, IPC.WINDOW_CONTROL, 'minimize');
  await invoke(1, IPC.PANEL_TOGGLE);
  await invoke(2, IPC.WINDOW_CONTROL, 'close');
  expect(main.minimize).toHaveBeenCalledOnce();
  expect(togglePanel).toHaveBeenCalledOnce();
  expect(main.close).toHaveBeenCalledOnce();
});
