import path from 'node:path';
import { readThemeFile } from './files';
import { MAX_IMAGE_BYTES, MAX_TOTAL_IMAGE_BYTES } from './policy';

const extensions = new Map([
  ['.png', 'png'], ['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.gif', 'gif'], ['.webp', 'webp'],
]);
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

// Inspect binary headers, not a text prefix or a caller's MIME alone. No image
// decoding or native codecs run in the validator.
function matchesHeader(data: Buffer, format: string): boolean {
  if (data.length < 14) return false;
  switch (format) {
    case 'png':
      return data.length >= 33 && data.subarray(0, 8).equals(pngSignature)
        && data.readUInt32BE(8) === 13 && data.toString('latin1', 12, 16) === 'IHDR'
        && data.readUInt32BE(16) > 0 && data.readUInt32BE(20) > 0;
    case 'jpeg':
      return data.readUIntBE(0, 3) === 0xffd8ff && data[3] >= 0xc0 && data[3] < 0xff
        && data.readUInt16BE(4) >= 2 && data.readUInt16BE(4) <= data.length - 4
        && data.readUInt16BE(data.length - 2) === 0xffd9;
    case 'gif':
      return ['GIF87a', 'GIF89a'].includes(data.toString('latin1', 0, 6))
        && data.readUInt16LE(6) > 0 && data.readUInt16LE(8) > 0;
    case 'webp':
      return data.length >= 26 && data.toString('latin1', 0, 4) === 'RIFF'
        && data.readUInt32LE(4) === data.length - 8 && data.toString('latin1', 8, 12) === 'WEBP'
        && ['VP8 ', 'VP8L', 'VP8X'].includes(data.toString('latin1', 12, 16))
        && data.readUInt32LE(16) >= 5 && data.readUInt32LE(16) <= data.length - 20;
    default:
      return false;
  }
}

function decodeDataImage(url: string) {
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(url);
  if (!match || match[2].length % 4 !== 0) throw new Error('Invalid image MIME or Base64.');
  const bytes = Buffer.from(match[2], 'base64');
  // Buffer.from alone also accepts non-canonical padding and ignored bits.
  if (bytes.toString('base64') !== match[2]) throw new Error('Non-canonical image Base64.');
  return { bytes, format: match[1].toLowerCase() };
}

function readAsset(url: string, themeDir?: string) {
  if (!themeDir) throw new Error('Only image data URLs are allowed without a trusted theme directory.');
  const name = url.startsWith('./') ? url.slice(2) : url;
  if (!name.startsWith('assets/') || name.length > 1024 || name.split('/').length > 18) {
    throw new Error('Only relative files under assets/ are allowed.');
  }
  const format = extensions.get(path.posix.extname(name).toLowerCase());
  if (!format) throw new Error('Unsupported image extension.');
  try {
    return { bytes: readThemeFile(themeDir, name, MAX_IMAGE_BYTES), format };
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code ?? (error as Error).message;
    throw new Error(`Invalid asset "${name}": ${reason}`);
  }
}

/** A new budget per stylesheet. Repeated references count toward the expanded size. */
export class ImageBudget {
  private total = 0;
  private readonly cache = new Map<string, { data: string; size: number }>();

  constructor(private readonly themeDir?: string) {}

  inline(url: string): string {
    let image = this.cache.get(url);
    if (!image) {
      const { bytes, format } = /^data:/i.test(url) ? decodeDataImage(url) : readAsset(url, this.themeDir);
      if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`Image exceeds ${MAX_IMAGE_BYTES} bytes.`);
      if (!matchesHeader(bytes, format)) throw new Error(`Invalid or mismatched ${format} image header.`);
      image = { data: `data:image/${format};base64,${bytes.toString('base64')}`, size: bytes.length };
      this.cache.set(url, image);
    }
    this.total += image.size;
    if (this.total > MAX_TOTAL_IMAGE_BYTES) throw new Error(`Images exceed ${MAX_TOTAL_IMAGE_BYTES} bytes in total.`);
    return image.data;
  }
}
