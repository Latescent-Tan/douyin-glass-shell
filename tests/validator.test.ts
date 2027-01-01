import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppearanceStore } from '../src/main/appearance-store';
import { ThemeManager } from '../src/main/theme-manager';
import {
  INTERNAL_BG_DATA_URL_PLACEHOLDER,
  validateAndFilterCss,
  validateThemeDirectory,
  validateThemeManifest,
} from '../src/validator';

const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function createValidManifest(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sample-glass',
    name: 'Sample Glass',
    version: '1.0.0',
    author: 'tester',
    description: 'Clean test theme.',
    entryCss: 'style.css',
    variables: {
      '--dy-skin-bg-opacity': '0.65',
      '--dy-skin-blur': '16px',
      '--dy-skin-accent': '#fe2c55',
    },
    permissions: [],
    ...overrides,
  };
}

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-skin-validator-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('validateThemeManifest', () => {
  it('accepts a valid manifest and clean variables', () => {
    const result = validateThemeManifest(createValidManifest(), 'sample-glass');
    expect(result.valid).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.value?.permissions).toEqual([]);
  });

  it('rejects missing required fields', () => {
    for (const field of ['id', 'name', 'version', 'author', 'entryCss', 'permissions']) {
      const raw = createValidManifest();
      delete (raw as Record<string, unknown>)[field];
      const result = validateThemeManifest(raw);
      expect(result.valid, `expected missing "${field}" to fail`).toBe(false);
    }
  });

  it('blocks path traversal and invalid characters in theme id', () => {
    for (const badId of ['../evil', 'a/b', 'a\\b', 'UpperCase', 'bad_underscore', 'foo.bar']) {
      const result = validateThemeManifest(createValidManifest({ id: badId }));
      expect(result.valid, `expected id "${badId}" to fail`).toBe(false);
    }
  });

  it('requires id to match expected directory name when provided', () => {
    const result = validateThemeManifest(createValidManifest({ id: 'theme-a' }), 'theme-b');
    expect(result.valid).toBe(false);
  });

  it('blocks path traversal and non-css paths in entryCss', () => {
    for (const badPath of ['../style.css', '/abs/style.css', 'C:\\style.css', 'evil.js', 'assets/../a.css']) {
      const result = validateThemeManifest(createValidManifest({ entryCss: badPath }));
      expect(result.valid, `expected entryCss "${badPath}" to fail`).toBe(false);
    }
  });

  it('rejects non-empty or non-array permissions', () => {
    for (const perms of [['fs'], ['network'], 'none', null, {}]) {
      const result = validateThemeManifest(createValidManifest({ permissions: perms }));
      expect(result.valid).toBe(false);
    }
  });

  it('rejects non-namespaced variable keys and CSS injection payloads in values', () => {
    const badKeys = validateThemeManifest(createValidManifest({ variables: { '--other': '1px' } }));
    expect(badKeys.valid).toBe(false);

    const payloads = [
      '0.5; body { display: none }',
      'red } body { color: blue',
      'url(https://evil.com/a.png)',
      'expression(alert(1))',
      'exp/**/ression(alert(1))',
    ];
    for (const payload of payloads) {
      const result = validateThemeManifest(
        createValidManifest({ variables: { '--dy-skin-accent': payload } }),
      );
      expect(result.valid, `expected variable payload "${payload}" to fail`).toBe(false);
    }
  });
});

describe('validateAndFilterCss', () => {
  it('accepts clean semantic CSS with --dy-skin- variables', () => {
    const css = `
      html { color-scheme: dark; }
      body { background: rgba(14, 15, 20, var(--dy-skin-bg-opacity)); }
      header { backdrop-filter: blur(var(--dy-skin-blur)); }
    `;
    const result = validateAndFilterCss(css);
    expect(result.valid).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.sanitizedCss).toContain('var(--dy-skin-blur)');
    expect(result.errors).toEqual([]);
  });

  it.each([
    '@import url("https://evil.com/x.css");',
    '@IMPORT "local.css";',
    '@\\69mport "https://evil.com/x.css";',
    '@im/**/port url("https://evil.com/x.css");',
    'body { background: url(https://evil.com/a.png); }',
    'body { background: url(http://evil.com/a.png); }',
    'body { background: url(//evil.com/a.png); }',
    'body { background: url(ftp://evil.com/a.png); }',
    'body { background: url(ws://evil.com/socket); }',
    'body { background: url(javascript:alert(1)); }',
    'body { background: u/**/rl(https://evil.com/a.png); }',
    'body { background: \\75rl("https://evil.com/a.png"); }',
    'body { background: url(data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=); }',
    'body { background: url(data:text/html;base64,PHNjcmlwdD4=); }',
    'body { background: url(./assets/icon.svg); }',
    'body { background: url(../secret.png); }',
    'body { background: url(./assets/../../secret.png); }',
    'body { width: expression(alert(1)); }',
    'body { width: exp/**/ression(alert(1)); }',
    'body { behavior: url(xss.htc); }',
    'body { -moz-binding: url(xss.xml#x); }',
    'body::after { content: "</style><script>alert(1)</script>"; }',
    'body { background: red; /* unclosed comment',
    'body { color: red;',
  ])('blocks malicious or malformed CSS: %s', (payload) => {
    const result = validateAndFilterCss(payload);
    expect(result.valid).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.sanitizedCss).toBeUndefined();
  });

  it('allows safe local ./assets/ raster images and base64 raster data URLs', () => {
    const themeDir = makeTempDir();
    fs.mkdirSync(path.join(themeDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(themeDir, 'assets', 'bg.png'), Buffer.from(VALID_PNG_BASE64, 'base64'));

    const localRes = validateAndFilterCss('body { background-image: url("./assets/bg.png"); }', {
      themeDir,
      allowInternalBgPlaceholder: false,
    });
    expect(localRes.valid).toBe(true);

    const dataRes = validateAndFilterCss(
      `body { background-image: url("data:image/png;base64,${VALID_PNG_BASE64}"); }`,
      { allowInternalBgPlaceholder: false },
    );
    expect(dataRes.valid).toBe(true);
  });

  it('allows the internal --dy-skin-bg-image placeholder only when enabled', () => {
    const css = `:root { --dy-skin-bg-image: url("${INTERNAL_BG_DATA_URL_PLACEHOLDER}"); }`;
    expect(validateAndFilterCss(css).valid).toBe(true);
    expect(validateAndFilterCss(css, { allowInternalBgPlaceholder: false }).valid).toBe(false);
    expect(
      validateAndFilterCss(`body { background: url("${INTERNAL_BG_DATA_URL_PLACEHOLDER}"); }`).valid,
    ).toBe(false);
  });

  it('warns on volatile bundler hash class names without blocking', () => {
    const result = validateAndFilterCss('.css-1ab23cd { color: white; }');
    expect(result.valid).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

describe('packaged themes/ directory audit', () => {
  it('validates every theme directory under themes/', () => {
    const themesRoot = path.resolve(__dirname, '../themes');
    const dirs = fs
      .readdirSync(themesRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect(dirs.length).toBeGreaterThan(0);

    for (const dirName of dirs) {
      const result = validateThemeDirectory(path.join(themesRoot, dirName));
      expect(result.errors, `theme "${dirName}" failed validation`).toEqual([]);
      expect(result.valid, `theme "${dirName}" should be valid`).toBe(true);
    }
  });
});

describe('ThemeManager compatibility', () => {
  it('applies theme, custom PNG appearance layer, and resets cleanly', async () => {
    const tempDir = makeTempDir();
    const store = new AppearanceStore(tempDir);
    const manager = new ThemeManager(path.resolve(__dirname, '../themes'), store);

    const active = new Map<string, string>();
    let seq = 0;
    const mockWeb = {
      isDestroyed: () => false,
      reload: vi.fn(),
      insertCSS: vi.fn(async (css: string) => {
        const key = `k-${++seq}`;
        active.set(key, css);
        return key;
      }),
      removeInsertedCSS: vi.fn(async (key: string) => {
        active.delete(key);
      }),
    } as unknown as WebContents;

    const applyRes = await manager.applyTheme(mockWeb, 'win11-mica');
    expect(applyRes.ok).toBe(true);

    const pngPath = path.join(tempDir, 'bg.png');
    fs.writeFileSync(pngPath, Buffer.from(VALID_PNG_BASE64, 'base64'));
    expect(store.importBackgroundImage(pngPath).ok).toBe(true);
    store.updateAppearance({
      backgroundOpacity: 0.42,
      blurPx: 22,
      borderRadiusPx: 14,
      accentColor: '#00f0ff',
      backgroundFit: 'contain',
    });

    await manager.applyAppearance(mockWeb);
    const { currentAppearanceCssKey } = manager.getActiveCssKeys();
    const injected = currentAppearanceCssKey ? active.get(currentAppearanceCssKey) ?? '' : '';
    expect(injected).toContain(`data:image/png;base64,${VALID_PNG_BASE64}`);
    expect(injected).toContain('--dy-skin-bg-opacity: 0.42;');
    expect(injected).toContain('--dy-skin-blur: 22px;');
    expect(injected).not.toContain(INTERNAL_BG_DATA_URL_PLACEHOLDER);

    const resetRes = await manager.resetAll(mockWeb);
    expect(resetRes.ok).toBe(true);
    expect(active.size).toBe(0);
    expect(manager.getCurrentThemeId()).toBe('default');
  });
});
