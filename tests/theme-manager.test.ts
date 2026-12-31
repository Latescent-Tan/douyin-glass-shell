import fs from 'node:fs';
import path from 'node:path';
import type { WebContents } from 'electron';
import { beforeEach, expect, it, vi } from 'vitest';
import { AppearanceStore } from '../src/main/appearance-store';
import { ThemeManager } from '../src/main/theme-manager';
import { images, temporaryDirectory, writeTheme } from './fixtures';

const themes = path.resolve('themes');
const png = Buffer.from(images.png, 'base64');

function recordingWindow() {
  const active = new Map<string, string>();
  const operations: string[] = [];
  let sequence = 0;
  const contents = {
    isDestroyed: () => false,
    reload: vi.fn(),
    insertCSS: vi.fn(async (css: string) => {
      const key = `css-${++sequence}`;
      active.set(key, css);
      operations.push(`insert ${key}`);
      return key;
    }),
    removeInsertedCSS: vi.fn(async (key: string) => {
      active.delete(key);
      operations.push(`remove ${key}`);
    }),
  };
  return { active, operations, contents, web: contents as unknown as WebContents };
}

let dir: string;
beforeEach(() => { dir = temporaryDirectory(); });

it('replaces only the appearance layer with the imported PNG and slider values, then resets without reloading', async () => {
  const store = new AppearanceStore(dir);
  const manager = new ThemeManager(themes, store);
  const { active, contents, operations, web } = recordingWindow();
  expect(await manager.applyTheme(web, 'win11-mica')).toMatchObject({ ok: true, activeThemeId: 'win11-mica' });
  const { currentThemeCssKey: theme, currentAppearanceCssKey: old } = manager.getActiveCssKeys();
  expect(theme).toBeTruthy();
  expect(old).toBeTruthy();
  expect(active.size).toBe(2);

  const source = path.join(dir, 'sample.png');
  fs.writeFileSync(source, png);
  expect(store.importBackgroundImage(source).ok).toBe(true);
  store.updateAppearance({
    backgroundOpacity: 0.42, blurPx: 23, borderRadiusPx: 17, accentColor: '#42befa', backgroundFit: 'contain',
  });
  operations.length = 0;
  await manager.applyAppearance(web);
  const { currentThemeCssKey, currentAppearanceCssKey: next } = manager.getActiveCssKeys();
  const css = active.get(next!) ?? '';
  const url = `data:image/png;base64,${png.toString('base64')}`;
  // Soft assertions keep reset/restore coverage even when the old layer silently survives.
  expect.soft(currentThemeCssKey).toBe(theme);
  expect.soft(next).toBeTruthy();
  expect.soft(next).not.toBe(old);
  expect.soft(operations).toEqual([`insert ${next}`, `remove ${old}`]);
  expect.soft(active.has(old!)).toBe(false);
  expect.soft([...active.keys()]).toEqual([theme, next]);
  expect.soft(css.includes(`--dy-skin-bg-image: url("${url}")`), 'exact imported PNG in the applied CSS').toBe(true);
  expect.soft(css.includes('background-image: var(--dy-skin-bg-image)')).toBe(true);
  expect.soft(css).not.toContain('__DY_SKIN_BG_DATA_URL__');
  const settings = ['bg-opacity: 0.42', 'blur: 23px', 'radius: 17px', 'accent: #42befa', 'bg-size: contain'];
  expect.soft(settings.filter(value => !css.includes(`--dy-skin-${value};`)), 'missing updated values').toEqual([]);

  expect(await manager.resetAll(web)).toMatchObject({ ok: true, activeThemeId: 'default' });
  expect(manager.getActiveCssKeys()).toMatchObject({ currentThemeCssKey: null, currentAppearanceCssKey: null });
  expect(manager.getCurrentThemeId()).toBe('default');
  expect(active.size).toBe(0);
  const restored = new AppearanceStore(dir);
  expect(restored.getAppearance()).toMatchObject({ activeThemeId: 'default', appearanceEnabled: false });
  await new ThemeManager(themes, restored).reapplyCurrentTheme(web);
  expect(active.size).toBe(0);
  expect(contents.reload).not.toHaveBeenCalled();
});

it('preserves both layers and the saved theme when a requested theme fails validation', async () => {
  const root = path.join(dir, 'themes');
  const store = new AppearanceStore(dir);
  const manager = new ThemeManager(root, store);
  const { active, operations, contents, web } = recordingWindow();
  writeTheme(root, 'safe', 'body{opacity:var(--dy-skin-a)}', { '--dy-skin-a': '0.75' });
  writeTheme(root, 'blocked', 'a{background:url("https://example.invalid/a")}');
  writeTheme(root, 'invalid', 'a{color:red}', { '--bad': '1' });
  expect((await manager.applyTheme(web, 'safe')).ok).toBe(true);
  const keys = manager.getActiveCssKeys();
  const original = [...active];
  expect(original).toHaveLength(2);
  expect(active.get(keys.currentThemeCssKey!)).toBe(':root {\n  --dy-skin-a: 0.75;\n}\n\nbody{opacity:var(--dy-skin-a)}');
  operations.length = 0;
  for (const id of ['../safe', 'missing', 'invalid', 'blocked']) {
    const result = await manager.applyTheme(web, id);
    expect(result).toMatchObject({ ok: false, activeThemeId: 'safe' });
    if (id === 'blocked') expect(result.blockedRules).not.toHaveLength(0);
    expect(manager.getActiveCssKeys()).toEqual(keys);
    expect([...active]).toEqual(original);
    expect(new AppearanceStore(dir).getAppearance().activeThemeId).toBe('safe');
  }
  expect(operations).toEqual([]);
  expect(contents.reload).not.toHaveBeenCalled();
});

it('retains the old theme when insertCSS rejects, and can switch and reset again', async () => {
  const manager = new ThemeManager(themes, new AppearanceStore(dir));
  const { web, contents, operations, active } = recordingWindow();
  expect((await manager.applyTheme(web, 'win11-mica')).ok).toBe(true);
  const keys = manager.getActiveCssKeys();
  operations.length = 0;
  contents.insertCSS.mockRejectedValueOnce(new Error('simulated insert failure'));
  await expect(manager.applyTheme(web, 'default')).rejects.toThrow('simulated insert failure');
  expect(manager.getActiveCssKeys()).toEqual(keys);
  expect(manager.getCurrentThemeId()).toBe('win11-mica');
  expect(operations).toEqual([]);
  expect((await manager.applyTheme(web, 'default')).ok).toBe(true);
  const next = manager.getActiveCssKeys();
  expect(operations).toEqual([
    `insert ${next.currentThemeCssKey}`, `remove ${keys.currentThemeCssKey}`,
    `insert ${next.currentAppearanceCssKey}`, `remove ${keys.currentAppearanceCssKey}`,
  ]);
  expect(active.size).toBe(2);
  await manager.resetAll(web);
  expect(active.size).toBe(0);
  expect(contents.reload).not.toHaveBeenCalled();
});
