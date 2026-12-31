import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { MAX_CSS_BYTES, MAX_MANIFEST_BYTES } from '../src/validator';
import { images, temporaryDirectory, writeTheme } from './fixtures';
import { scanThemes } from './scan-themes';

it('validates every packaged theme including manifest variables, entry CSS and assets', () => {
  const { ids, errors, warnings } = scanThemes(path.resolve('themes'));
  console.log(`[themes] ${ids.length} scanned (${ids.join(', ')}), ${errors.length} errors, ${warnings.length} warnings`);
  for (const warning of warnings) console.warn(warning);
  expect(errors, errors.join('\n')).toEqual([]);
});

function sample() {
  const root = temporaryDirectory();
  writeTheme(root, 'default');
  const dir = writeTheme(root, 'win11-mica');
  return { root, dir };
}

it('requires a non-empty scan and both built-ins, independently of listThemes()', () => {
  const root = temporaryDirectory();
  expect(scanThemes(root).errors).toHaveLength(3);
  writeTheme(root, 'default');
  expect(scanThemes(root).errors).toEqual(['Missing required theme: win11-mica.']);
  writeTheme(root, 'win11-mica');
  expect(scanThemes(root).errors).toEqual([]);
  fs.renameSync(path.join(root, 'default'), path.join(root, 'other'));
  expect(scanThemes(root).errors.join()).toContain('Missing required theme: default.');
});

it('reports failures across multiple directories with the affected file and reason', () => {
  const { root } = sample();
  fs.unlinkSync(path.join(writeTheme(root, 'missing'), 'style.css'));
  const folder = path.join(writeTheme(root, 'folder'), 'style.css');
  fs.unlinkSync(folder);
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(writeTheme(root, 'invalid'), 'theme.json'), '{bad JSON');
  fs.writeFileSync(path.join(writeTheme(root, 'encoding'), 'style.css'), Buffer.from([0xff, 0xfe]));
  fs.writeFileSync(path.join(writeTheme(root, 'oversize'), 'theme.json'), Buffer.alloc(MAX_MANIFEST_BYTES + 1));
  const extra = writeTheme(root, 'extra');
  fs.mkdirSync(path.join(extra, 'assets'));
  fs.writeFileSync(path.join(extra, 'unexpected.js'), '// not a theme file');
  writeTheme(root, 'remote', '@import "https://example.invalid";');
  const { ids, errors } = scanThemes(root);
  expect(ids).toHaveLength(9);
  expect(errors).toHaveLength(7);
  const messages = errors.join('\n');
  for (const file of ['missing/style.css', 'folder/style.css', 'invalid/theme.json', 'encoding/style.css',
    'oversize/theme.json', 'extra/unexpected.js: Unexpected theme entry.', 'remote/style.css']) {
    expect(messages).toContain(file);
  }
});

it('uses the exact UTF-8 byte length of the generated :root plus raw CSS', () => {
  const { root } = sample();
  const prefix = ':root {\n  --dy-skin-a: 1px;\n}\n\n';
  const comment = '/* 毛玻璃 */';
  const css = comment + ' '.repeat(MAX_CSS_BYTES - Buffer.byteLength(prefix + comment));
  const dir = writeTheme(root, 'boundary', css, { '--dy-skin-a': '1px' });
  expect(scanThemes(root).errors).toEqual([]);
  fs.appendFileSync(path.join(dir, 'style.css'), ' ');
  expect(scanThemes(root).errors[0]).toContain('boundary/style.css: CSS exceeds');
});

it('checks even unused assets and permits an empty .gitkeep', () => {
  const { root, dir } = sample();
  const assets = path.join(dir, 'assets');
  fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, '.gitkeep'), '');
  fs.writeFileSync(path.join(assets, 'dot.png'), Buffer.from(images.png, 'base64'));
  fs.writeFileSync(path.join(dir, 'style.css'), 'html{background:url(assets/dot.png)}');
  expect(scanThemes(root).errors).toEqual([]);
  fs.writeFileSync(path.join(assets, 'extra.png'), 'invalid');
  expect(scanThemes(root).errors[0]).toContain('extra.png');
  fs.unlinkSync(path.join(assets, 'extra.png'));
  fs.writeFileSync(path.join(assets, '.gitkeep'), 'not empty');
  expect(scanThemes(root).errors[0]).toContain('.gitkeep');
});

it('rejects a linked theme, asset directory, entry and manifest', () => {
  const { root, dir } = sample();
  const other = temporaryDirectory();
  fs.symlinkSync(dir, path.join(root, 'alias'), 'junction');
  fs.symlinkSync(other, path.join(dir, 'assets'), 'junction');
  for (const file of ['style.css', 'theme.json']) {
    const source = path.join(writeTheme(root, file === 'style.css' ? 'csslink' : 'jsonlink'), file);
    fs.linkSync(source, path.join(other, file));
  }
  const errors = scanThemes(root).errors;
  expect(errors).toHaveLength(4);
  expect(errors.join()).toContain('csslink/style.css');
  expect(errors.join()).toContain('jsonlink/theme.json');
});
