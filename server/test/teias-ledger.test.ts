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
