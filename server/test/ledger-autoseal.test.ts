import { describe, it, expect } from 'vitest';
import { sealCutoff, istanbulParts } from '../src/ledger-autoseal';

describe('sealCutoff', () => {
  it('gece yarısı (0) eşiğinde her an düne kadar olan günler mühürlenir', () => {
    // 3 Aralık 00:05 İstanbul = 2 Aralık 21:05 UTC
    expect(sealCutoff(new Date('2026-12-02T21:05:00Z'), 0)).toBe('2026-12-02');
    expect(sealCutoff(new Date('2026-12-03T20:59:00Z'), 0)).toBe('2026-12-02');
  });

  it('öğlen (12) eşiğinde dünün defteri ertesi gün 12:00\'ye kadar açık kalır', () => {
    expect(sealCutoff(new Date('2026-12-03T08:00:00Z'), 12)).toBe('2026-12-01'); // 11:00 İstanbul
    expect(sealCutoff(new Date('2026-12-03T09:00:00Z'), 12)).toBe('2026-12-02'); // 12:00 İstanbul
  });

  it('ay ve yıl geçişleri', () => {
    expect(sealCutoff(new Date('2027-01-01T06:00:00Z'), 0)).toBe('2026-12-31');
    expect(sealCutoff(new Date('2026-03-01T06:00:00Z'), 12)).toBe('2026-02-27');
  });

  it('istanbulParts UTC+3 uygular', () => {
    expect(istanbulParts(new Date('2026-12-02T21:30:00Z'))).toEqual({ date: '2026-12-03', hour: 0 });
  });
});
