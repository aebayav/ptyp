import { describe, it, expect } from 'vitest';
import {
  detectImageType,
  contentMatchesExtension,
  assertContentMatches,
  extensionFilter,
  UploadRejectedError,
} from '../src/upload-guard';

const b = (...bytes: number[]) => Buffer.from(bytes);
const JPEG = b(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46);
const PNG = b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0);
const WEBP = Buffer.concat([Buffer.from('RIFF'), b(0, 0, 0, 0), Buffer.from('WEBPVP8 ')]);
const HEIC = Buffer.concat([b(0, 0, 0, 0x18), Buffer.from('ftypheic'), b(0, 0, 0, 0)]);
const ZIP = b(0x50, 0x4b, 0x03, 0x04, 0x14, 0);
const OLE = b(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
const HTML = Buffer.from('<html><script>alert(1)</script></html>');

describe('detectImageType', () => {
  it('JPEG, PNG, WebP ve HEIC tanınır', () => {
    expect(detectImageType(JPEG)).toBe('jpg');
    expect(detectImageType(PNG)).toBe('png');
    expect(detectImageType(WEBP)).toBe('webp');
    expect(detectImageType(HEIC)).toBe('heic');
  });
  it('görsel kılığındaki HTML reddedilir', () => {
    expect(detectImageType(HTML)).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('contentMatchesExtension', () => {
  it('doğru içerikler kabul edilir', () => {
    expect(contentMatchesExtension(Buffer.from('%PDF-1.7\n'), '.pdf')).toBe(true);
    expect(contentMatchesExtension(ZIP, '.xlsx')).toBe(true);
    expect(contentMatchesExtension(ZIP, '.kmz')).toBe(true);
    expect(contentMatchesExtension(OLE, '.xls')).toBe(true);
    expect(contentMatchesExtension(b(0x49, 0x49, 0x2a, 0), '.tif')).toBe(true);
    expect(contentMatchesExtension(Buffer.from('<kml></kml>'), '.kml')).toBe(true);
  });
  it('uzantısı sahte dosyalar reddedilir', () => {
    expect(contentMatchesExtension(HTML, '.pdf')).toBe(false);
    expect(contentMatchesExtension(HTML, '.xlsx')).toBe(false);
    expect(contentMatchesExtension(PNG, '.kmz')).toBe(false);
    expect(contentMatchesExtension(b(0x41, 0, 0x42), '.csv')).toBe(false);
  });
  it('içerik denetimi tanımsız uzantılar geçer (yalnızca izin listesiyle sınırlı)', () => {
    expect(contentMatchesExtension(b(1, 2, 3), '.dwg')).toBe(true);
  });
  it('assertContentMatches 400 durumlu hata fırlatır', () => {
    try {
      assertContentMatches(HTML, 'teklif.pdf');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(UploadRejectedError);
      expect((e as UploadRejectedError).status).toBe(400);
    }
  });
});

describe('extensionFilter', () => {
  const filter = extensionFilter(['.kmz', '.kml'], 'yalnız kmz');
  const run = (name: string) =>
    new Promise<{ err: unknown; ok?: boolean }>((resolve) =>
      filter({} as any, { originalname: name } as any, ((err: unknown, ok?: boolean) => resolve({ err, ok })) as any)
    );
  it('izinli uzantı büyük/küçük harf duyarsız kabul edilir', async () => {
    expect(await run('Hat.KMZ')).toEqual({ err: null, ok: true });
  });
  it('izinsiz uzantı UploadRejectedError ile reddedilir', async () => {
    const r = await run('hat.kmz.html');
    expect(r.err).toBeInstanceOf(UploadRejectedError);
  });
});
