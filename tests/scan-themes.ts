import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_CSS_BYTES, MAX_MANIFEST_BYTES, validateAndFilterCss, validateThemeManifest,
} from '../src/validator';
import { checkedDirectory, checkSegment, readThemeFile } from '../src/validator/files';
import { ImageBudget } from '../src/validator/images';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function checkAssets(root: string, relative: string, images: ImageBudget): void {
  const dir = checkedDirectory(path.join(root, relative));
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = `${relative}/${entry.name}`;
    try {
      if (entry.name === '.gitkeep') {
        readThemeFile(root, file, 0);
      } else if (entry.isDirectory()) {
        checkSegment(entry.name);
        if (file.split('/').length > 17) throw new Error('Too many nested asset directories.');
        checkAssets(root, file, images);
      } else {
        images.inline(file); // Also inspect unused files that would be packaged.
      }
    } catch (error) {
      throw new Error(`${file}: ${(error as Error).message}`);
    }
  }
}

export function scanThemes(root: string) {
  const ids: string[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const required = ['default', 'win11-mica'];
  for (const entry of fs.readdirSync(checkedDirectory(root), { withFileTypes: true })) {
    const id = entry.name;
    let file = id;
    try {
      if (id === '.gitkeep') {
        readThemeFile(root, id, 0);
        continue;
      }
      if (!entry.isDirectory()) throw new Error('Expected a theme directory.');
      ids.push(id);
      checkSegment(id);
      const dir = checkedDirectory(path.join(root, id));
      for (const child of fs.readdirSync(dir)) {
        file = `${id}/${child}`;
        if (!['theme.json', 'style.css', 'assets'].includes(child)) throw new Error('Unexpected theme entry.');
        if (child === 'assets') checkAssets(dir, child, new ImageBudget(dir));
      }

      file = `${id}/theme.json`;
      const json = utf8.decode(readThemeFile(dir, 'theme.json', MAX_MANIFEST_BYTES));
      const result = validateThemeManifest(JSON.parse(json), id);
      if (!result.ok || !result.value) throw new Error(result.errors.join('; '));

      file = `${id}/style.css`;
      const css = utf8.decode(readThemeFile(dir, 'style.css', MAX_CSS_BYTES));
      // Keep the exact whitespace and ordering from ThemeManager.buildThemeCss.
      const vars = Object.entries(result.value.variables);
      const prefix = vars.length ? `:root {\n${vars.map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}\n\n` : '';
      const checked = validateAndFilterCss(prefix + css, { themeDir: dir });
      warnings.push(...checked.warnings.map(warning => `${file}: ${warning}`));
      if (!checked.ok) throw new Error(checked.errors.join('; '));
    } catch (error) {
      errors.push(`${file}: ${(error as Error).message}`);
    }
  }
  if (!ids.length) errors.push('No themes found.');
  for (const id of required) if (!ids.includes(id)) errors.push(`Missing required theme: ${id}.`);
  return { ids, errors, warnings };
}
