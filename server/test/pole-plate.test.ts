import { describe, expect, it } from 'vitest';
import { applyPlateCheck, evaluatePlate, plateNumberCandidates, type PlateRead } from '../src/pole-plate';

const poles = [
  { idx: 0, name: 'Portal-Başlangıç' },
  { idx: 1, name: 'D-41' },
  { idx: 2, name: 'D-42' },
  { idx: 3, name: 'D-43' },
];
const read = (p: Partial<PlateRead>): PlateRead => ({ plate_found: true, texts: [], pole_number: '', confidence: 85, ...p });
const now = new Date('2026-12-03T10:00:00Z');

describe('plateNumberCandidates', () => {
  it('gerilim, yıl ve birimleri direk numarası saymaz', () => {
    const c = plateNumberCandidates(read({ texts: ['154 kV ÇAN-BİGA ENH', 'DİREK NO: 42', '2024', 'h=12 m'] }));
    expect(c.primary).toEqual([42]);
    expect(c.loose).toEqual([]);
  });

  it('VLM numarası önce gelir, kelime içindeki harfler önek sayılmaz', () => {
    const c = plateNumberCandidates(read({ pole_number: 'T-17', texts: ['Hat 9', 'D17'] }));
    expect(c.primary).toEqual([17]);
    expect(c.loose).toEqual([9]);
  });

  it('34,5 kV gibi ondalıklı gerilimi atar', () => {
    expect(plateNumberCandidates(read({ texts: ['34,5 kV', '7'] }))).toEqual({ primary: [], loose: [7] });
  });
});

describe('evaluatePlate', () => {
  it('beklenen numara okunursa eşleşir', () => {
    const r = evaluatePlate({ read: read({ pole_number: '42' }), poleName: 'D-42', poles, now });
    expect(r.status).toBe('match');
    expect(r.read_number).toBe(42);
  });

  it('başka bir direğin numarası okunursa o direği gösterir', () => {
    const r = evaluatePlate({ read: read({ texts: ['DİREK NO 43'] }), poleName: 'D-42', poles, now });
    expect(r).toMatchObject({ status: 'mismatch', read_number: 43, expected_number: 42, matched_pole_idx: 3, matched_pole_name: 'D-43' });
  });

  it('düşük güvenli uyuşmazlık belirsiz sayılır', () => {
    const r = evaluatePlate({ read: read({ pole_number: '43', confidence: 30 }), poleName: 'D-42', poles, now });
    expect(r.status).toBe('uncertain');
  });

  it('yalnızca işaretsiz başka sayılar belirsizdir', () => {
    expect(evaluatePlate({ read: read({ texts: ['8'] }), poleName: 'D-42', poles, now }).status).toBe('uncertain');
  });

  it('levha yoksa okunamadı, portal için uygulanmaz', () => {
    expect(evaluatePlate({ read: null, poleName: 'D-42', poles, now }).status).toBe('unreadable');
    expect(evaluatePlate({ read: read({ plate_found: false, confidence: 0 }), poleName: 'D-42', poles, now }).status).toBe('unreadable');
    expect(evaluatePlate({ read: read({ pole_number: '1' }), poleName: 'Portal-Başlangıç', poles, now }).status).toBe('not_applicable');
  });
});

describe('applyPlateCheck', () => {
  const mismatch = evaluatePlate({ read: read({ pole_number: '43' }), poleName: 'D-42', poles, now });
  const match = evaluatePlate({ read: read({ pole_number: '42' }), poleName: 'D-42', poles, now });

  it('uyuşmazlık puanı düşürür ve otomatik onayı incelemeye çeker', () => {
    const r = applyPlateCheck({ check: mismatch, currentScore: 90, currentStatus: 'auto_approved', currentScorecard: { flags: ['GPS: x'] } });
    expect(r.newScore).toBe(65);
    expect(r.newStatus).toBe('needs_review');
    expect(r.escalated).toBe(true);
    expect(r.newScorecard.flags).toHaveLength(2);
    expect(r.newScorecard.flags[1]).toContain('"D-43"');
    expect(r.newScorecard.plate.delta).toBe(-25);
  });

  it('yeniden analiz önceki etkiyi geri alır, puanı katlamaz', () => {
    const first = applyPlateCheck({ check: mismatch, currentScore: 90, currentStatus: 'auto_approved', currentScorecard: {} });
    const again = applyPlateCheck({ check: match, currentScore: first.newScore, currentStatus: 'needs_review', currentScorecard: first.newScorecard });
    expect(again.newScore).toBe(95);
    expect(again.newScorecard.flags).toEqual([]);
    expect(again.newScorecard.reasons[0]).toMatch(/^Levha doğrulandı/);
    // eşleşme 100'ü aşmaz ve tekrarında aynı kalır
    const third = applyPlateCheck({ check: match, currentScore: 98, currentStatus: 'auto_approved', currentScorecard: {} });
    expect(third.newScore).toBe(100);
    expect(applyPlateCheck({ check: match, currentScore: 100, currentStatus: 'auto_approved', currentScorecard: third.newScorecard }).newScore).toBe(100);
  });

  it('manuel kararları ezmez', () => {
    const r = applyPlateCheck({ check: mismatch, currentScore: 90, currentStatus: 'manual_approved', currentScorecard: {} });
    expect(r.newStatus).toBe('manual_approved');
    expect(r.escalated).toBe(false);
  });
});
