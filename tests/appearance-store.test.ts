import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { AppearanceStore, MAX_CUSTOM_BG_BYTES } from '../src/main/appearance-store';
import { images, paddedPng, temporaryDirectory } from './fixtures';

it('persists bounded panel values and validates a stored background filename', () => {
  const dir = temporaryDirectory();
  const store = new AppearanceStore(dir);
  store.updateAppearance({ backgroundOpacity: -1, blurPx: 99, borderRadiusPx: 70, accentColor: '#C080A0' });
  expect(new AppearanceStore(dir).getAppearance()).toMatchObject({
    backgroundOpacity: 0, blurPx: 40, borderRadiusPx: 24, accentColor: '#c080a0',
  });
  fs.writeFileSync(path.join(dir, 'sample.png'), Buffer.from(images.png, 'base64'));
  fs.writeFileSync(store.getConfigFilePath(), JSON.stringify({ customBackgroundPath: '../sample.png' }));
  expect(new AppearanceStore(dir).getSnapshot()).toMatchObject({
    customBackgroundPath: null, hasBackgroundImage: false, backgroundPreviewDataUrl: null,
  });
});

it('keeps the 15 MiB user photo budget separate and preserves the last photo on rejected imports', () => {
  const dir = temporaryDirectory();
  const store = new AppearanceStore(dir);
  const file = path.join(dir, 'photo.png');
  expect(MAX_CUSTOM_BG_BYTES).toBe(15 * 1024 * 1024);
  fs.writeFileSync(file, paddedPng(MAX_CUSTOM_BG_BYTES));
  const imported = store.importBackgroundImage(file);
  expect(imported.ok).toBe(true);
  const name = store.getAppearance().customBackgroundPath!;
  expect(path.basename(name)).toBe(name);
  expect(fs.statSync(path.join(store.getBackgroundsDir(), name)).size).toBe(MAX_CUSTOM_BG_BYTES);

  fs.appendFileSync(file, 'x');
  expect(store.importBackgroundImage(file).ok).toBe(false);
  fs.writeFileSync(file, 'not an image');
  expect(store.importBackgroundImage(file).ok).toBe(false);
  const svg = path.join(dir, 'photo.svg');
  fs.writeFileSync(svg, '<svg/>');
  expect(store.importBackgroundImage(svg).ok).toBe(false);
  expect(new AppearanceStore(dir).getAppearance().customBackgroundPath).toBe(name);
  expect(fs.readdirSync(store.getBackgroundsDir())).toEqual([name]);
});
