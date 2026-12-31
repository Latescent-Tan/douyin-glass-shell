import fs from 'node:fs';
import path from 'node:path';

// A theme path must be supplied by the caller. Never resolve a CSS URL against cwd.
export function checkedDirectory(dir: string): string {
  if (!path.isAbsolute(dir) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(dir))) {
    throw new Error('Expected an absolute local theme directory.');
  }
  const root = path.resolve(dir);
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(root, fs.realpathSync.native(root)) !== '') {
    throw new Error('Expected a regular directory without symlinks or junctions.');
  }
  return root;
}

const device = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?: *\.|$)/i;

export function checkSegment(name: string): void {
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,254}$/u.test(name) || /[. ]$|\.asar$/i.test(name) || device.test(name)) {
    throw new Error('Unsafe path component.');
  }
}

// Verify every directory before following the next component. Open once and
// validate the handle as well, so a replaced file cannot bypass the size check.
export function readThemeFile(root: string, relative: string, limit: number): Buffer {
  const parts = relative.split('/');
  const file = parts.pop()!;
  let dir = checkedDirectory(root);
  for (const part of parts) {
    checkSegment(part);
    dir = checkedDirectory(path.join(dir, part));
  }
  if (file !== '.gitkeep') checkSegment(file);
  const target = path.join(dir, file);
  const stat = fs.lstatSync(target, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || path.relative(target, fs.realpathSync.native(target)) !== '') {
    throw new Error('Expected a regular file without links.');
  }
  if (stat.size > limit) throw new Error(`File exceeds ${limit} bytes.`);

  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
  const fd = fs.openSync(target, flags);
  try {
    const open = fs.fstatSync(fd, { bigint: true });
    // Windows libuv in Electron 35 can report dev=0 for path-based stats
    // even when fstat returns the volume serial. Compare the canonical path,
    // file ID and timestamps in both cases, and the volume when available.
    const volumeKnown = process.platform !== 'win32' || stat.dev !== 0n;
    if (!open.isFile() || open.nlink !== 1n || (volumeKnown && open.dev !== stat.dev)
      || open.ino !== stat.ino || open.size !== stat.size || open.birthtimeNs !== stat.birthtimeNs
      || open.mtimeNs !== stat.mtimeNs || path.relative(target, fs.realpathSync.native(target)) !== '') {
      throw new Error('File changed during validation.');
    }
    const buffer = Buffer.alloc(Number(open.size));
    let offset = 0;
    while (offset < buffer.length) {
      const n = fs.readSync(fd, buffer, offset, buffer.length - offset, offset);
      if (!n) throw new Error('Unexpected end of file.');
      offset += n;
    }
    const end = fs.fstatSync(fd, { bigint: true });
    if (end.size !== open.size || end.mtimeNs !== open.mtimeNs || end.nlink !== 1n) {
      throw new Error('File changed while reading.');
    }
    return buffer;
  } finally {
    fs.closeSync(fd);
  }
}
