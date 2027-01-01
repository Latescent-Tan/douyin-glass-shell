const fs = require('node:fs');
const path = require('node:path');

const srcDir = path.resolve(__dirname, '../src/renderer');
const outDir = path.resolve(__dirname, '../dist/renderer');
const staticFiles = ['index.html', 'panel.css', 'topbar.html', 'topbar.css'];

fs.mkdirSync(outDir, { recursive: true });

for (const file of staticFiles) {
  fs.copyFileSync(path.join(srcDir, file), path.join(outDir, file));
}
