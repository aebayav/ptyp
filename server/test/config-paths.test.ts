import path from 'path';
import { describe, expect, it } from 'vitest';
import { resolveDocsUploadDir } from '../src/config';

const base = path.join('/app', 'server', 'dist');

describe('resolveDocsUploadDir', () => {
  it('PTYP_UPLOAD_DIR verilirse onun altındaki docs', () => {
    expect(resolveDocsUploadDir({ PTYP_UPLOAD_DIR: '/data/up' }, base, () => false)).toBe(path.join('/data/up', 'docs'));
  });

  it('varsayılan: fotoğraflarla aynı uploads klasörü (Docker biriminin içi)', () => {
    expect(resolveDocsUploadDir({}, base, () => false)).toBe(path.join('/app', 'server', 'uploads', 'docs'));
  });

  it('eski kurulumda depo kökündeki uploads/docs varsa onu kullanmaya devam eder', () => {
    const legacy = path.join('/app', 'uploads', 'docs');
    expect(resolveDocsUploadDir({}, base, (p) => p === legacy)).toBe(legacy);
    // yeni klasör de varsa yenisi kazanır
    expect(resolveDocsUploadDir({}, base, () => true)).toBe(path.join('/app', 'server', 'uploads', 'docs'));
  });
});
