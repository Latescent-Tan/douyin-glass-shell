// Loaded by the locked Electron binary. Exercise the actual CommonJS validator
// inside app.asar, including Windows path/handle stats from Electron's libuv.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, nativeImage } = require('electron');

app.whenReady().then(() => {
  const { validateAndFilterCss } = require(path.join(__dirname, '..', 'release', 'win-unpacked',
    'resources', 'app.asar', 'dist', 'validator'));
  const themeDir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'dy-assets-'));
  try {
    fs.mkdirSync(path.join(themeDir, 'assets'));
    const png = nativeImage.createFromBitmap(Buffer.from([1, 2, 3, 255]), { width: 1, height: 1 }).toPNG();
    fs.writeFileSync(path.join(themeDir, 'assets', '点.png'), png);
    const css = 'html{background:url("assets/点.png")}';
    const result = validateAndFilterCss(css, { themeDir });
    assert(result.ok, result.errors.join('; '));
    assert.equal(result.css, `html{background:url("data:image/png;base64,${png.toString('base64')}")}`);
    assert.equal(validateAndFilterCss(css).ok, false);
    console.log('[assets] PASS');
  } finally {
    fs.rmSync(themeDir, { recursive: true, force: true });
  }
}).then(() => app.exit(0)).catch(error => {
  console.error(error);
  app.exit(1);
});
