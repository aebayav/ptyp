import { describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import {
  buildDefaultPoleSpec,
  buildLedgerEntryHash,
  computeErectionSubStageEntries,
  computeTeiasStageEntries,
  DEFAULT_TEIAS_UNIT_PRICES,
  ERECTION_SUB_STAGES,
  evaluateErectionSubProgress,
  evaluatePoleNextStage,
  LEDGER_GENESIS_HASH,
  verifyLedgerChain,
  verifyMasterKey,
} from '../src/teias-ledger';
import {
  calculateTeiasTowerWeightKg,
  TEIAS_SERIES,
  TEIAS_TOWER_CATALOG,
} from '../src/teias-catalog';
import {
  computeSectorErectionSubStageEntries,
  computeSectorStageEntries,
  getEnabledSectors,
  getSectorStageLabel,
  getSectorTemplate,
  instanceLabel,
  SECTOR_TEMPLATES,
} from '../src/sector-templates';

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

  it('verifies a valid prev_hash chain and detects mid-chain tampering', () => {
    const base1 = {
      prev_hash: LEDGER_GENESIS_HASH,
      project_id: 1,
      work_date: '2026-11-30',
      pole_idx: 1,
      stage: 'excavation',
      poz_code: 'TEIAS-KAZI-TOP',
      qty: 40,
      unit_price: 580,
      total_amount: 23200,
      entry_type: 'normal',
      locked_by: 1,
    };
    const h1 = buildLedgerEntryHash(base1);

    const base2 = {
      prev_hash: h1,
      project_id: 1,
      work_date: '2026-12-01',
      pole_idx: 1,
      stage: 'foundation',
      poz_code: 'TEIAS-BETON-C30',
      qty: 28,
      unit_price: 4950,
      total_amount: 138600,
      entry_type: 'normal',
      locked_by: 1,
    };
    const h2 = buildLedgerEntryHash(base2);

    const ok = verifyLedgerChain([
      { id: 1, ...base1, entry_hash: h1 },
      { id: 2, ...base2, entry_hash: h2 },
    ]);
    expect(ok.valid).toBe(true);
    expect(ok.checked_count).toBe(2);
    expect(ok.head_hash).toBe(h2);

    // Tamper with row 1 amount without recomputing chain -> caught on row 1
    const tamperedContent = verifyLedgerChain([
      { id: 1, ...base1, total_amount: 999999, entry_hash: h1 },
      { id: 2, ...base2, entry_hash: h2 },
    ]);
    expect(tamperedContent.valid).toBe(false);
    expect(tamperedContent.broken_id).toBe(1);

    // Tamper with row 1 AND recompute row 1 hash -> caught on row 2 via prev_hash mismatch!
    const forgedH1 = buildLedgerEntryHash({ ...base1, total_amount: 999999 });
    const tamperedLink = verifyLedgerChain([
      { id: 1, ...base1, total_amount: 999999, entry_hash: forgedH1 },
      { id: 2, ...base2, entry_hash: h2 },
    ]);
    expect(tamperedLink.valid).toBe(false);
    expect(tamperedLink.broken_id).toBe(2);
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

describe('5 alt aşamalı direk montajı ve oransal hakediş', () => {
  it('sums all 5 erection sub-stage weights to 100% and proportional tonnage matches full erection', () => {
    const totalPct = ERECTION_SUB_STAGES.reduce((s, x) => s + x.weight_pct, 0);
    expect(totalPct).toBe(100);

    const spec = buildDefaultPoleSpec({ idx: 2, name: 'D-2', tower_type: 'PE1+6' });
    const full = computeTeiasStageEntries(spec, 'erection', DEFAULT_TEIAS_UNIT_PRICES)[0];
    let sumQty = 0;
    let sumAmt = 0;
    for (const sub of ERECTION_SUB_STAGES) {
      const lines = computeErectionSubStageEntries(spec, sub.key, DEFAULT_TEIAS_UNIT_PRICES);
      expect(lines).toHaveLength(1);
      expect(lines[0].item_name).toContain(sub.label);
      sumQty += lines[0].qty;
      sumAmt += lines[0].total_amount;
    }
    expect(Math.abs(sumQty - full.qty)).toBeLessThan(0.01);
    expect(Math.abs(sumAmt - full.total_amount)).toBeLessThan(200);
  });

  it('tracks ordered progress 0 -> 10 -> 35 -> 65 -> 85 -> 100%', () => {
    const locks = new Set<string>();
    expect(evaluateErectionSubProgress(locks).progress_pct).toBe(0);
    expect(evaluateErectionSubProgress(locks).next_sub?.key).toBe('erection_delivery');

    locks.add('erection_delivery');
    expect(evaluateErectionSubProgress(locks).progress_pct).toBe(10);
    expect(evaluateErectionSubProgress(locks).next_sub?.key).toBe('erection_legs');

    locks.add('erection_legs');
    expect(evaluateErectionSubProgress(locks).progress_pct).toBe(35);

    locks.add('erection_body');
    locks.add('erection_arms');
    locks.add('erection_torque');
    const fin = evaluateErectionSubProgress(locks);
    expect(fin.progress_pct).toBe(100);
    expect(fin.is_complete).toBe(true);
    expect(fin.next_sub).toBeNull();
  });
});

describe('Çoklu Sektör Şablon Motoru (EDAŞ / GES / RES)', () => {
  it('defines 5 sector templates whose erection sub-stage weights each sum to 100%', () => {
    expect(Object.keys(SECTOR_TEMPLATES).sort()).toEqual(['edas', 'enh', 'ges', 'res', 'tm']);
    for (const tpl of Object.values(SECTOR_TEMPLATES)) {
      const total = tpl.erection_sub_stages.reduce((s, x) => s + x.weight_pct, 0);
      expect(total).toBe(100);
    }
    expect(getSectorTemplate('edas').enforce_canton_stringing).toBe(true);
    expect(getSectorTemplate('ges').enforce_canton_stringing).toBe(false);
    expect(getSectorTemplate('res').enforce_canton_stringing).toBe(false);

    // ENABLED_SECTORS env filter
    expect(getEnabledSectors(undefined)).toEqual(['enh', 'edas', 'ges', 'res', 'tm']);
    expect(getEnabledSectors('ges, res')).toEqual(['ges', 'res']);
    expect(getEnabledSectors('enh,edas,invalid')).toEqual(['enh', 'edas']);

    // Arayüz kurulum etiketi
    expect(instanceLabel('')).toBe('ENH ve trafo');
    expect(instanceLabel('ges,res')).toBe('GES ve RES');
    expect(instanceLabel('res')).toBe('RES');
    expect(instanceLabel('enh,edas,tm')).toBe('ENH, EDAŞ ve TM');
  });

  it('prices EDAŞ concrete pole, rock excavation, and OG stringing with TEDAS poz codes', () => {
    const tpl = getSectorTemplate('edas');
    const spec = buildDefaultPoleSpec({ idx: 1, name: 'OG-1', tower_type: '12/600 Beton' });
    spec.soil_class = 'kaya';
    spec.span_m = 150;

    const exc = computeSectorStageEntries('edas', spec, 'excavation', tpl.default_unit_prices);
    expect(exc[0].poz_code).toBe('TEDAS-KAZI-KAY');

    const erec = computeSectorStageEntries('edas', spec, 'erection', tpl.default_unit_prices);
    expect(erec[0].poz_code).toBe('TEDAS-DIREK-BET');
    expect(erec[0].qty).toBe(1);

    const sub = computeSectorErectionSubStageEntries('edas', spec, 'erection_legs', tpl.default_unit_prices);
    expect(sub[0].item_name).toContain('Direk Dikimi');
    expect(sub[0].qty).toBe(0.3);

    const str = computeSectorStageEntries('edas', spec, 'stringing', tpl.default_unit_prices);
    expect(str[0].poz_code).toBe('TEDAS-TEL-OG');
  });

  it('prices GES and RES stages and disables canton lock for GES/RES in evaluatePoleNextStage', () => {
    const gesTpl = getSectorTemplate('ges');
    const gesSpec = buildDefaultPoleSpec({ idx: 1, name: 'BLK-1', tower_type: 'Tracker-2MW' });
    expect(computeSectorStageEntries('ges', gesSpec, 'foundation', gesTpl.default_unit_prices)[0].poz_code).toBe('GES-KAZIK-TEMEL');
    expect(computeSectorStageEntries('ges', gesSpec, 'fittings', gesTpl.default_unit_prices)[0].poz_code).toBe('GES-INVERTOR-PANO');

    const resTpl = getSectorTemplate('res');
    const resSpec = buildDefaultPoleSpec({ idx: 1, name: 'WTG-01', tower_type: 'V150-4.2MW' });
    const resFnd = computeSectorStageEntries('res', resSpec, 'foundation', resTpl.default_unit_prices);
    expect(resFnd.map((x) => x.poz_code)).toEqual(['RES-TEMEL-BETON', 'RES-TEMEL-DEMIR']);
    expect(computeSectorStageEntries('res', resSpec, 'stringing', resTpl.default_unit_prices)[0].poz_code).toBe('RES-RING-KABLO');

    // GES/RES does not block stringing on another block/turbine's fittings
    const poles = [
      { idx: 1, name: 'BLK-1', pole_function: 'nihayet' },
      { idx: 2, name: 'BLK-2', pole_function: 'tasiyici' },
    ];
    const locks = new Map<number, Set<string>>([
      [1, new Set(['excavation', 'foundation', 'erection', 'fittings'])],
      [2, new Set(['excavation'])],
    ]);
    const res = evaluatePoleNextStage({
      poleIdx: 1,
      allPoles: poles,
      activeLocksByPole: locks,
      enforcePrevAssetOrder: false,
      enforceCantonStringing: false,
    });
    expect(res.allowed).toBe(true);
    expect(res.nextStage).toBe('stringing');
  });
});

describe('Çoklu sektör şablonları (EDAŞ, GES, RES)', () => {
  it('defines all 5 sectors with 5-step erection sub-stages summing to 100%', () => {
    const keys = Object.keys(SECTOR_TEMPLATES);
    expect(keys).toEqual(['enh', 'tm', 'edas', 'ges', 'res']);
    for (const tpl of Object.values(SECTOR_TEMPLATES)) {
      const sum = tpl.erection_sub_stages.reduce((s, x) => s + x.weight_pct, 0);
      expect(sum).toBe(100);
      expect(tpl.default_unit_prices.length).toBeGreaterThanOrEqual(6);
    }
  });

  it('computes EDAŞ, GES and RES stage & proportional sub-stage entries', () => {
    const spec = buildDefaultPoleSpec({ idx: 1, name: 'B-1', tower_type: '12/600' });

    const edasErec = computeSectorStageEntries('edas', spec, 'erection', SECTOR_TEMPLATES.edas.default_unit_prices);
    expect(edasErec).toHaveLength(1);
    expect(edasErec[0].poz_code).toBe('TEDAS-DIREK-BET');

    const gesFull = computeSectorStageEntries('ges', spec, 'erection', SECTOR_TEMPLATES.ges.default_unit_prices)[0];
    expect(gesFull.poz_code).toBe('GES-KONSTRUKSIYON');
    let gesSubSum = 0;
    for (const sub of SECTOR_TEMPLATES.ges.erection_sub_stages) {
      const lines = computeSectorErectionSubStageEntries('ges', spec, sub.key, SECTOR_TEMPLATES.ges.default_unit_prices);
      expect(lines).toHaveLength(1);
      gesSubSum += lines[0].total_amount;
    }
    expect(Math.abs(gesSubSum - gesFull.total_amount)).toBeLessThan(100);

    const resFound = computeSectorStageEntries('res', spec, 'foundation', SECTOR_TEMPLATES.res.default_unit_prices);
    expect(resFound.map((x) => x.poz_code)).toEqual(['RES-TEMEL-BETON', 'RES-TEMEL-DEMIR']);

    expect(getSectorStageLabel('ges', 'stringing')).toBe('DC / AC Kablolama');
    expect(getSectorStageLabel('res', 'erection_arms')).toContain('Kanat Montajı');
    expect(getSectorTemplate('unknown').id).toBe('enh');
  });

  it('allows independent stringing/cabling in GES/RES when canton & prev-asset locks are disabled', () => {
    const poles = [
      { idx: 1, name: 'WTG-1', pole_function: 'nihayet' },
      { idx: 2, name: 'WTG-2', pole_function: 'tasiyici' },
    ];
    const locks = new Map<number, Set<string>>([
      [2, new Set(['excavation', 'foundation', 'erection', 'fittings'])],
    ]);
    // ENH'de kanton/önceki direk kilitli olduğu için WTG-2 stringing engellenir
    const enhCheck = evaluatePoleNextStage({
      poleIdx: 2,
      allPoles: poles,
      activeLocksByPole: locks,
      enforcePrevAssetOrder: true,
      enforceCantonStringing: true,
    });
    expect(enhCheck.allowed).toBe(false);

    // GES/RES şablonunda her blok/türbin bağımsız kablolanabilir
    const resCheck = evaluatePoleNextStage({
      poleIdx: 2,
      allPoles: poles,
      activeLocksByPole: locks,
      enforcePrevAssetOrder: SECTOR_TEMPLATES.res.enforce_prev_asset_order,
      enforceCantonStringing: SECTOR_TEMPLATES.res.enforce_canton_stringing,
    });
    expect(resCheck.allowed).toBe(true);
    expect(resCheck.nextStage).toBe('stringing');
  });
});
