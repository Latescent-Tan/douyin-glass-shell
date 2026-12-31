import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { MAX_CSS_BYTES, MAX_IMAGE_BYTES, MAX_TOTAL_IMAGE_BYTES, validateAndFilterCss as check } from '../src/validator';
import { images, paddedPng, temporaryDirectory } from './fixtures';

function background(url: string) {
  return `a{background-image:url("${url}")}`;
}

function setup() {
  const parent = temporaryDirectory();
  const themeDir = path.join(parent, 'test');
  const assets = path.join(themeDir, 'assets');
  fs.mkdirSync(assets, { recursive: true });
  const png = Buffer.from(images.png, 'base64');
  fs.writeFileSync(path.join(assets, 'dot.png'), png);
  fs.writeFileSync(path.join(parent, 'other.png'), png);
  return { parent, themeDir, assets, png };
}

it.each(['png', 'gif', 'jpeg', 'webp'] as const)('checks the signature, MIME and extension for %s', format => {
  const data = `data:image/${format};base64,${images[format]}`;
  const raw = background(data);
  expect(check(raw)).toEqual({ ok: true, css: raw, warnings: [], errors: [], blockedRules: [] });
  const { assets, themeDir } = setup();
  const ext = format === 'jpeg' ? 'JPG' : format;
  const file = `image.${ext}`;
  fs.writeFileSync(path.join(assets, file), Buffer.from(images[format], 'base64'));
  expect(check(background(`assets/${file}`), { themeDir }).css).toBe(raw);
  const mismatch = format === 'png' ? 'gif' : 'png';
  expect(check(background(`data:image/${mismatch};base64,${images[format]}`)).ok).toBe(false);
  fs.writeFileSync(path.join(assets, file), Buffer.from(images[mismatch], 'base64'));
  expect(check(background(`assets/${file}`), { themeDir }).ok).toBe(false);
});

it.each([
  'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/bmp;base64,AA==', 'data:text/html;base64,QQ==',
  'data:image/jpeg;base64,////', 'data:image/png,raw', 'data:image/png;base64,', 'data:image/gif;base64,R0lGODlh',
  'data:image/webp;base64,UklGRgAAAABXRUJQ', 'data:image/png;base64,iVBORw0KGgo=', 'data:image/png;base64,PHN2Zy8+',
  `data:image/png;base64,${images.png.slice(0, -1)}`, `data:image/png;base64,${images.png.slice(0, -2)}Z=`,
  `data:image/png;base64,${images.png}=`, `data:image/png;base64,${images.png}#fragment`,
  `data:image/png;name=example;base64,${images.png}`, `data:image/png;base64, ${images.png}`,
])('rejects invalid data image %#', url => {
  const result = check(background(url));
  expect(result).toMatchObject({ ok: false, css: '' });
  expect(result.errors[0]).toMatch(/^1:\d+:/);
});

it('keeps the input and expanded CSS within their own UTF-8 budget', () => {
  const { assets, themeDir } = setup();
  const ref = background('assets/dot.png');
  const expanded = background(`data:image/png;base64,${images.png}`);
  const pad = ' '.repeat(MAX_CSS_BYTES - Buffer.byteLength(expanded));
  expect(check(pad + ref, { themeDir }).css.length).toBe(MAX_CSS_BYTES);
  expect(check(' ' + pad + ref, { themeDir })).toMatchObject({ ok: false, css: '' });

  for (const size of [MAX_IMAGE_BYTES, MAX_IMAGE_BYTES + 1]) {
    const bytes = paddedPng(size);
    fs.writeFileSync(path.join(assets, 'dot.png'), bytes);
    expect(check(ref, { themeDir }).ok).toBe(size === MAX_IMAGE_BYTES);
    expect(check(background(`data:image/png;base64,${bytes.toString('base64')}`)).ok).toBe(size === MAX_IMAGE_BYTES);
  }
});

it('counts repeated assets and data images together, including var() fallbacks', () => {
  const { themeDir, assets } = setup();
  const size = MAX_TOTAL_IMAGE_BYTES / 4;
  const data = paddedPng(size).toString('base64');
  fs.writeFileSync(path.join(assets, 'dot.png'), paddedPng(size));
  const css = `:root{--dy-skin-a:url(assets/dot.png)}
    a{background:var(--dy-skin-a,url(./assets/dot.png)),url('assets/dot.png'),url(data:image/png;base64,${data})}`;
  const result = check(css, { themeDir });
  expect(result.ok).toBe(true);
  expect(result.css.match(/data:image\/png;base64,/g)).toHaveLength(4);
  expect(check(css + background('assets/dot.png'), { themeDir }).errors[0]).toContain('total');
});

it('inlines only trusted local files without modifying unrelated strings or comments', () => {
  const { themeDir, assets, png } = setup();
  fs.mkdirSync(path.join(assets, '图 标'));
  fs.writeFileSync(path.join(assets, '图 标', 'dot.PNG'), png);
  const css = `/* url(foo) */ a::before{content:"url(foo)";background:url('assets/图 标/dot.PNG')}`;
  const result = check(css, { themeDir });
  expect(result.css).toBe(css.replace("'assets/图 标/dot.PNG'", `"data:image/png;base64,${images.png}"`));
  expect(check(css)).toMatchObject({ ok: false, css: '' });
  expect(check(css, { themeDir: '.' }).ok).toBe(false);
  expect(check(css, { themeDir: path.join(themeDir, 'missing') }).errors.join()).not.toContain(themeDir);
});

it.each([
  'dot.png', 'assets/', 'assets/missing.png', '../other.png', 'assets/../../other.png', 'assets//dot.png',
  '/assets/dot.png', '/etc/dot.png', 'C:/dot.png', '//server/share/dot.png', 'assets/./dot.png', 'assets/../assets/dot.png',
  'assets/%2e%2e/dot.png', 'assets\\dot.png', 'assets/dot.png?x', 'assets/dot.png#x', 'assets/dot.png:other.png',
  'assets/con.png', 'assets/NUL.png', 'assets/icon.svg', 'assets/dir.png', 'assets/file.bmp', 'assets/dot.png.',
  '__DY_SKIN_BG_DATA_URL__', 'https://example.invalid/image.png',
])('rejects unsafe or unavailable file %s', url => {
  const { themeDir, assets } = setup();
  fs.mkdirSync(path.join(assets, 'dir.png'));
  expect(check(background(url), { themeDir })).toMatchObject({ ok: false, css: '' });
});

it('refuses hard links, directory junctions and a linked theme root', () => {
  const { parent, themeDir, assets } = setup();
  fs.linkSync(path.join(parent, 'other.png'), path.join(assets, 'hard.png'));
  fs.symlinkSync(parent, path.join(assets, 'link'), 'junction');
  const alias = path.join(parent, 'alias');
  fs.symlinkSync(themeDir, alias, 'junction');
  expect(check(background('assets/hard.png'), { themeDir }).ok).toBe(false);
  expect(check(background('assets/link/other.png'), { themeDir }).ok).toBe(false);
  expect(check(background('assets/dot.png'), { themeDir: alias }).ok).toBe(false);
});

it('reads a repeated local image only once per validation, then rechecks it on the next call', () => {
  const { themeDir, assets } = setup();
  const css = background('assets/dot.png').repeat(12);
  const read = vi.spyOn(fs, 'openSync');
  const first = check(css, { themeDir });
  expect(first.ok).toBe(true);
  expect(first.css.match(/data:image\/png;base64,/g)).toHaveLength(12);
  expect(read.mock.calls.filter(([file]) => file === path.join(assets, 'dot.png'))).toHaveLength(1);
  fs.writeFileSync(path.join(assets, 'dot.png'), 'changed');
  expect(check(css, { themeDir }).ok).toBe(false);
});
