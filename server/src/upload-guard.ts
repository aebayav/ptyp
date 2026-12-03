// Dosya yükleme koruması: uzantı izin listesi (multer fileFilter) ve
// içerik (sihirli bayt) doğrulaması. İstemcinin gönderdiği MIME türü ve dosya
// adı sahtelenebilir; bu yüzden kaydedilen/okunan her dosyanın gerçek içeriği
// uzantısıyla eşleşmelidir.
import path from 'path';
import type { Request } from 'express';
import type { FileFilterCallback } from 'multer';

/** 400 olarak istemciye iletilen yükleme hatası. */
export class UploadRejectedError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'UploadRejectedError';
  }
}

export function fileExt(name: string | undefined): string {
  return path.extname(name || '').toLowerCase();
}

/** Yalnızca izin verilen uzantıları kabul eden multer fileFilter'ı. */
export function extensionFilter(allowed: readonly string[], message: string) {
  const set = new Set(allowed.map((e) => e.toLowerCase()));
  return (_req: Request, file: Express.Multer.File, cb: FileFilterCallback): void => {
    if (set.has(fileExt(file.originalname))) cb(null, true);
    else cb(new UploadRejectedError(message));
  };
}

const startsWith = (buf: Buffer, bytes: number[], offset = 0): boolean =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

export type ImageType = 'jpg' | 'png' | 'webp' | 'heic';

/** Görsel türünü içerikten tespit eder; görsel değilse null. */
export function detectImageType(buf: Buffer): ImageType | null {
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
  // ISO BMFF: ....ftyp + heic/heix/mif1/msf1/avif
  if (startsWith(buf, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = buf.subarray(8, 12).toString('latin1');
    if (['heic', 'heix', 'hevc', 'mif1', 'msf1', 'avif'].includes(brand)) return 'heic';
  }
  return null;
}

export const IMAGE_MIME: Record<ImageType, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
};

const isZip = (b: Buffer) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06]);
const isOle = (b: Buffer) => startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const isPdf = (b: Buffer) => b.subarray(0, 1024).includes('%PDF-');
const isTiff = (b: Buffer) => startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a]);
/** Metin dosyası: ilk 8 KB'ta NUL baytı yok. */
const isText = (b: Buffer) => !b.subarray(0, 8192).includes(0);

// Uzantı → içerik denetimi. Listede olmayan uzantılar (ör. .dwg) içerik
// denetiminden muaftır; yalnızca uzantı izin listesiyle sınırlanır.
const CONTENT_CHECKS: Record<string, (b: Buffer) => boolean> = {
  '.pdf': isPdf,
  '.xlsx': isZip,
  '.docx': isZip,
  '.kmz': isZip,
  '.zip': isZip,
  '.xls': (b) => isOle(b) || isZip(b) || isText(b), // eski BIFF, yanlış adlandırılmış xlsx veya HTML/CSV dışa aktarımı
  '.doc': isOle,
  '.tif': isTiff,
  '.tiff': isTiff,
  '.jpg': (b) => detectImageType(b) === 'jpg',
  '.jpeg': (b) => detectImageType(b) === 'jpg',
  '.png': (b) => detectImageType(b) === 'png',
  '.kml': isText,
  '.csv': isText,
  '.txt': isText,
  '.dxf': isText,
};

/** Dosya içeriği uzantısıyla uyumlu mu? (bilinmeyen uzantılar için true) */
export function contentMatchesExtension(buf: Buffer, ext: string): boolean {
  const check = CONTENT_CHECKS[ext.toLowerCase()];
  return check ? check(buf) : true;
}

/** İçerik uzantıyla uyuşmazsa UploadRejectedError fırlatır. */
export function assertContentMatches(buf: Buffer, originalName: string): void {
  if (!contentMatchesExtension(buf, fileExt(originalName))) {
    throw new UploadRejectedError('Dosya içeriği uzantısıyla uyuşmuyor; dosya bozuk veya yanlış türde olabilir.');
  }
}
