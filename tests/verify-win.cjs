const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, version } = require('../package.json');

const root = path.resolve(__dirname, '..');
const release = path.join(root, build.directories.output);
const unpacked = path.join(release, 'win-unpacked');
const resources = path.join(unpacked, 'resources');

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// NSIS stubs can be 32-bit even when the Electron payload is x64.
function peMachine(file) {
  assert(fs.lstatSync(file).isFile(), `Expected a regular executable at ${file}`);
  const fd = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(64);
    assert.equal(fs.readSync(fd, header, 0, 64, 0), 64, file);
    assert.equal(header.readUInt16LE(0), 0x5a4d, `Missing MZ header in ${file}`);
    const offset = header.readUInt32LE(60);
    assert.equal(fs.readSync(fd, header, 0, 6, offset), 6, file);
    assert.equal(header.readUInt32LE(0), 0x4550, `Missing PE signature in ${file}`);
    return header.readUInt16LE(4);
  } finally {
    fs.closeSync(fd);
  }
}

function* files(dir) {
  assert(fs.lstatSync(dir).isDirectory(), `Expected a directory at ${dir}`);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(file);
    else {
      assert(entry.isFile(), `Unexpected link or special file at ${file}`);
      yield file;
    }
  }
}

async function themeHashes(dir) {
  const hashes = new Map();
  for (const file of files(dir)) {
    if (path.basename(file) === '.gitkeep' && fs.statSync(file).size === 0) continue;
    hashes.set(path.relative(dir, file), await sha256(file));
  }
  return hashes;
}

function smoke(exe, arg, marker) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-unpacked-'));
  try {
    const run = spawnSync(exe, [arg, `--user-data-dir=${profile}`], {
      cwd: unpacked, encoding: 'utf8', timeout: 90_000, windowsHide: true,
      env: { ...process.env, TMP: profile, TEMP: profile },
    });
    const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
    console.log(`${exe} ${arg} (exit ${run.status})\n${output.trim()}`);
    if (run.error) throw run.error;
    assert.equal(run.status, 0, `Electron check failed for ${arg}`);
    assert(output.split(/\r?\n/).includes(marker), `Missing ${marker}`);
    assert.doesNotMatch(output, /\[smoke\] FAIL/);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 8 });
  }
}

async function verify() {
  assert.equal(process.platform, 'win32', 'Windows is required to run the packaged application');
  const exe = path.join(unpacked, `${build.productName}.exe`);
  assert.equal(peMachine(exe), 0x8664, `Expected x64 at ${exe}`);
  const asar = fs.lstatSync(path.join(resources, 'app.asar'));
  assert(asar.isFile() && asar.size > 0, 'Missing application archive');
  for (const input of [require.resolve('../package.json'), require.resolve('../package-lock.json'), ...files(path.join(root, 'src'))]) {
    assert(asar.mtimeMs >= fs.statSync(input).mtimeMs, `Rebuild after changing ${input}`);
  }

  const themes = await themeHashes(path.join(resources, 'themes'));
  assert.deepEqual(themes, await themeHashes(path.join(root, 'themes')), 'Packaged themes differ from sources');
  for (const id of ['default', 'win11-mica']) {
    for (const name of ['theme.json', 'style.css']) assert(themes.has(path.join(id, name)), `Missing ${id}/${name}`);
  }
  console.log('Verified theme files:', [...themes.keys()]);

  const sums = new Map();
  for (const target of ['Setup', 'Portable']) {
    const name = `Douyin-Glass-Shell-${version}-x64-${target}.exe`;
    const file = path.join(release, name);
    peMachine(file);
    const stat = fs.statSync(file);
    assert(stat.mtimeMs >= asar.mtimeMs, `Stale artifact at ${file}`);
    const digest = await sha256(file);
    console.log(`${file} (${stat.size} bytes) SHA-256 ${digest}`);
    sums.set(name, digest);
  }
  assert.equal(new Set(sums.values()).size, 2, 'Setup and portable executables are identical');
  smoke(exe, '--smoke-test', '[smoke] PASS');
  smoke(require('electron'), path.join(__dirname, 'electron-assets.cjs'), '[assets] PASS');
  const manifest = [...sums].map(([name, digest]) => `${digest}  ${name}\n`).join('');
  fs.writeFileSync(path.join(release, 'SHA256SUMS.txt'), manifest);
}

verify().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
