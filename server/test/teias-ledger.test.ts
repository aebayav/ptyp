import { describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import {
  buildDefaultPoleSpec,
  buildLedgerEntryHash,
  computeTeiasStageEntries,
  DEFAULT_TEIAS_UNIT_PRICES,
  evaluatePoleNextStage,
  verifyMasterKey,
} from '../src/teias-ledger';
import {
  calculateTeiasTowerWeightKg,
  TEIAS_SERIES,
  TEIAS_TOWER_CATALOG,
} from '../src/teias-catalog';

describe('evaluatePoleNextStage (kilitli aşama & kanton bağımlılığı)', () => {
  const poles = [
    { idx: 1, name: 'D-1', pole_function: 'nihayet' },
    { idx: 2, name: 'D-2', pole_function: 'tasiyici' },
    { idx: 3, name: 'D-3', pole_function: 'kose_durdurucu' },
  ];

  it('allows excavation first and blocks when parcel is unpermitted', () => {
    const locks = new Map<number, Set<string>>();
    const ok = evaluatePoleNextStage({ poleIdx: 1, allPoles: poles, activeLocksByPole: locks });
    expect(ok.allowed).toBe(true);
    expect(ok.nextStage).toBe('excavation');

    const blocked = evaluatePoleNextStage({
      poleIdx: 1,
      allPoles: poles,
      activeLocksByPole: locks,
      blockedByParcel: true,
      parcelNote: 'Ada 104/12',
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockReason).toContain('Kamulaştırma/parsel izni');
  });

  it('blocks erection on D-2 if previous pole D-1 has not locked foundation', () => {
    const locks = new Map<number, Set<string>>([
      [1, new Set(['excavation'])],
      [2, new Set(['excavation', 'foundation'])],
    ]);
    const res = evaluatePoleNextStage({ poleIdx: 2, allPoles: poles, activeLocksByPole: locks });
    expect(res.nextStage).toBe('erection');
    expect(res.allowed).toBe(false);
    expect(res.blockReason).toContain('D-1');
  });

  it('blocks stringing until all poles in the tension canton complete fittings', () => {
    const locks = new Map<number, Set<string>>([
      [1, new Set(['excavation', 'foundation', 'erection', 'fittings'])],
      [2, new Set(['excavation', 'foundation', 'erection', 'fittings'])],
      [3, new Set(['excavation', 'foundation', 'erection'])], // fittings eksik!
    ]);
    const blocked = evaluatePoleNextStage({ poleIdx: 2, allPoles: poles, activeLocksByPole: locks });
    expect(blocked.nextStage).toBe('stringing');
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockReason).toContain('D-3');

    locks.get(3)!.add('fittings');
    const allowed = evaluatePoleNextStage({ poleIdx: 2, allPoles: poles, activeLocksByPole: locks });
    expect(allowed.allowed).toBe(true);
    expect(allowed.nextStage).toBe('stringing');
  });
});

describe('computeTeiasStageEntries (TEİAŞ tertibat fiyatlama)', () => {
  it('picks rock excavation poz for kaya soil and tension insulator poz for KD pole', () => {
    const spec = buildDefaultPoleSpec({ idx: 4, name: 'D-4', tower_type: 'KD+6' }, { function: 'Köşe Durdurucu', span_m: 360 });
    spec.soil_class = 'kaya';

    const exc = computeTeiasStageEntries(spec, 'excavation', DEFAULT_TEIAS_UNIT_PRICES);
    expect(exc).toHaveLength(1);
    expect(exc[0].poz_code).toBe('TEIAS-KAZI-KAY');
    expect(exc[0].total_amount).toBeGreaterThan(0);

    const fit = computeTeiasStageEntries(spec, 'fittings', DEFAULT_TEIAS_UNIT_PRICES);
    expect(fit.some((l) => l.poz_code === 'TEIAS-IZOL-GERGI')).toBe(true);
    expect(fit.some((l) => l.poz_code === 'TEIAS-TOPRAK')).toBe(true);

    const str = computeTeiasStageEntries(spec, 'stringing', DEFAULT_TEIAS_UNIT_PRICES);
    expect(str.some((l) => l.poz_code === 'TEIAS-TEL-ILETKEN')).toBe(true);
    expect(str.some((l) => l.poz_code === 'TEIAS-TEL-OPGW')).toBe(true);
  });
});

describe('verifyMasterKey & buildLedgerEntryHash', () => {
  it('verifies bcrypt master key hash and produces deterministic entry hash', async () => {
    const hash = bcrypt.hashSync('SuperGizliMaster2026!', 8);
    expect(await verifyMasterKey('SuperGizliMaster2026!', hash)).toBe(true);
    expect(await verifyMasterKey('yanlis', hash)).toBe(false);

    const h1 = buildLedgerEntryHash({
      project_id: 1,
      work_date: '2026-11-30',
      pole_idx: 4,
      stage: 'erection',
      poz_code: 'TEIAS-DIREK-154',
      qty: 14.2,
      unit_price: 84500,
      total_amount: 1199900,
      entry_type: 'normal',
      locked_by: 1,
    });
    expect(h1).toHaveLength(24);
  });
});

describe('TEİAŞ resmi 5 seri direk kataloğu & ağırlık hesabı', () => {
  it('contains all 5 official series and 25 tower types from teias.gov.tr', () => {
    expect(TEIAS_SERIES.map((s) => s.id)).toEqual(['PA1', '2FA1', 'CPA', '3PA1', '2PA1']);
    expect(TEIAS_TOWER_CATALOG.length).toBe(25);
  });

  it('calculates exact official TEİAŞ weight for PE1 +6 with legs A:2 B:3 C:2 D:4 and Normal Zemin', () => {
    // PA1 Serisi Onaylı Ağırlıklar PDF: PE1 +6 gövde = 10849 kg
    // Ayaklar (standard): 2m=228, 3m=278, 2m=228, 4m=401 -> toplam ayak = 1135 kg
    // Stub (Normal Zemin): 188 * 4 = 752 kg -> Toplam = 12736 kg
    const w = calculateTeiasTowerWeightKg({
      towerType: 'PE1+6',
      bodyExtM: 6,
      legExt: 'A:2 / B:3 / C:2 / D:4',
      soilClass: 'normal_zemin',
    });
    expect(w).not.toBeNull();
    expect(w!.body_kg).toBe(10849);
    expect(w!.legs_kg).toBe(1135);
    expect(w!.stubs_kg).toBe(752);
    expect(w!.total_kg).toBe(12736);
  });

  it('flags weak soil warning for 2PD1/2PE1/2PF1 per TEİAŞ 2PA1 approved note', () => {
    const w = calculateTeiasTowerWeightKg({
      towerType: '2PE1',
      bodyExtM: 12,
      legExt: 'A:0 / B:0 / C:0 / D:0',
      soilClass: 'zayif_zemin',
    });
    expect(w).not.toBeNull();
    expect(w!.body_kg).toBe(89621);
    expect(w!.weak_soil_warning).toContain('zayıf zemin');
  });
});
