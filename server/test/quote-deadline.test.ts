import { describe, it, expect } from 'vitest';
import { parseDeadline } from '../src/quote-deadline';

describe('parseDeadline', () => {
  it('boş değerler null', () => {
    expect(parseDeadline('')).toBeNull();
    expect(parseDeadline(null)).toBeNull();
    expect(parseDeadline(undefined)).toBeNull();
  });
  it('yalnızca tarih 23:59 olur', () => {
    expect(parseDeadline('2026-12-10')).toBe('2026-12-10 23:59');
  });
  it('saatli biçimler', () => {
    expect(parseDeadline('2026-12-10T14:30')).toBe('2026-12-10 14:30');
    expect(parseDeadline('2026-12-10 14:30')).toBe('2026-12-10 14:30');
  });
  it('geçersiz biçim ve takvim tarihi hata verir', () => {
    expect(() => parseDeadline('2026-02-30')).toThrow('Son teklif tarihi geçersiz.');
    expect(() => parseDeadline('10.12.2026')).toThrow('Son teklif tarihi geçersiz.');
    expect(() => parseDeadline('2026-12-10T25:00')).toThrow('Son teklif tarihi geçersiz.');
  });
});
