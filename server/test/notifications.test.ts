import { describe, it, expect } from 'vitest';
import { buildDigestEmail, istanbulDate, istanbulHour, trDate } from '../src/notifications';

describe('İstanbul saat yardımcıları', () => {
  it('UTC 21:30 İstanbul\'da ertesi gün 00:30\'dur', () => {
    const d = new Date('2026-12-02T21:30:00Z');
    expect(istanbulDate(d)).toBe('2026-12-03');
    expect(istanbulHour(d)).toBe(0);
  });
  it('trDate ISO tarihi gg.aa.yyyy yapar', () => {
    expect(trDate('2026-03-02')).toBe('02.03.2026');
    expect(trDate(null)).toBe('');
  });
});

describe('buildDigestEmail', () => {
  const items = [
    { severity: 'info' as const, title: 'Hat A: 2 fotoğraf onay bekliyor', body: 'x', link: '/saha' },
    { severity: 'critical' as const, title: 'Ali <script> sertifika doldu', body: 'Bitiş: 01.12.2026', link: '/isg' },
    { severity: 'warning' as const, title: 'Hat A: 3 gecikmiş görev', body: 'y', link: '/is-takibi' },
  ];

  it('konu toplam ve kritik sayısını içerir, kritikler önce gelir', () => {
    const m = buildDigestEmail(items, '2026-12-03', 'https://ptyp.firma.com');
    expect(m.subject).toBe('PTYP günlük özet 03.12.2026: 3 uyarı (1 kritik)');
    expect(m.text.indexOf('[Kritik]')).toBeLessThan(m.text.indexOf('[Uyarı]'));
    expect(m.text.indexOf('[Uyarı]')).toBeLessThan(m.text.indexOf('[Bilgi]'));
    expect(m.text).toContain('https://ptyp.firma.com/isg');
  });

  it('HTML gövdesinde içerik kaçışlanır', () => {
    const m = buildDigestEmail(items, '2026-12-03', '');
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).not.toContain('href=');
  });
});
