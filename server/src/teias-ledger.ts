/**
 * TEİAŞ Detaylı Direk Tertibatı, Kilitli Aşama Motoru ve
 * Değiştirilemez Günlük Hakediş Defteri (Append-Only Ledger)
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { normalizeExpectedFunction, normalizeExpectedStructure } from './pole-verifier';
import {
  calculateTeiasTowerWeightKg,
  findTeiasTowerByCode,
} from './teias-catalog';

export const ORDERED_STAGES = [
  'excavation',
  'foundation',
  'erection',
  'fittings',
  'stringing',
  'completed',
] as const;

export type LedgerStage = (typeof ORDERED_STAGES)[number];

export const STAGE_LABELS_TR: Record<LedgerStage, string> = {
  excavation: 'Kazı',
  foundation: 'Temel Betonu',
  erection: 'Direk Montajı',
  fittings: 'İzolatör / Hırdavat',
  stringing: 'Tel Çekimi',
  completed: 'Tamamlandı / Kabul',
};

export interface ErectionSubStageDef {
  key: 'erection_delivery' | 'erection_legs' | 'erection_body' | 'erection_arms' | 'erection_torque';
  label: string;
  weight_pct: number;
  desc: string;
}

export const ERECTION_SUB_STAGES: readonly ErectionSubStageDef[] = [
  {
    key: 'erection_delivery',
    label: 'Sevkiyat & Tasnif',
    weight_pct: 10,
    desc: 'Direk profilleri ve cıvata sandıkları direk dibine indirildi, eksik/hasar kontrolü yapıldı.',
  },
  {
    key: 'erection_legs',
    label: 'Ayak & Alt Gövde',
    weight_pct: 25,
    desc: 'Stub bağlantısı, 4 ayak (A/B/C/D) ve alt kafes panelleri kuruldu.',
  },
  {
    key: 'erection_body',
    label: 'Orta & Üst Gövde',
    weight_pct: 30,
    desc: 'Ana gövde ve gövde uzatmaları (+0..+27 m) dikildi.',
  },
  {
    key: 'erection_arms',
    label: 'Konsol & Tepe',
    weight_pct: 20,
    desc: 'Faz konsolları, çevirme/transpozisyon konsolları ve koruma teli tepesi takıldı.',
  },
  {
    key: 'erection_torque',
    label: 'Torklama & Son Kontrol',
    weight_pct: 15,
    desc: 'Cıvata torklama, somun zımbalama, şakül kontrolü, numara/tehlike levhaları tamamlandı.',
  },
] as const;

export type ErectionSubStageKey = ErectionSubStageDef['key'];

export function getStageLabelTr(stage: string): string {
  if (stage in STAGE_LABELS_TR) return STAGE_LABELS_TR[stage as LedgerStage];
  const sub = ERECTION_SUB_STAGES.find((s) => s.key === stage);
  return sub ? `Montaj · ${sub.label} (%${sub.weight_pct})` : stage;
}

/** Direğin 5 aşamalı montaj alt ilerlemesini ve sıradaki alt aşamayı hesaplar. */
export function evaluateErectionSubProgress(activeLocks: Set<string>): {
  completed_keys: ErectionSubStageKey[];
  progress_pct: number;
  next_sub: ErectionSubStageDef | null;
  is_complete: boolean;
} {
  // Eski/tamamlanmış kayıtlarda ana 'erection' kilitliyse tüm 5 alt aşama tamam sayılır
  if (activeLocks.has('erection')) {
    return {
      completed_keys: ERECTION_SUB_STAGES.map((s) => s.key),
      progress_pct: 100,
      next_sub: null,
      is_complete: true,
    };
  }
  const completed: ErectionSubStageKey[] = [];
  let pct = 0;
  let nextSub: ErectionSubStageDef | null = null;
  for (const sub of ERECTION_SUB_STAGES) {
    if (activeLocks.has(sub.key)) {
      completed.push(sub.key);
      pct += sub.weight_pct;
    } else if (!nextSub) {
      nextSub = sub;
    }
  }
  return {
    completed_keys: completed,
    progress_pct: Math.min(100, pct),
    next_sub: nextSub,
    is_complete: completed.length === ERECTION_SUB_STAGES.length,
  };
}

export interface PoleSpec {
  pole_idx: number;
  voltage_kv: string;
  circuit_type: 'tek_devre' | 'cift_devre';
  structure_type: string;
  tower_type: string;
  pole_function: string;
  body_ext_m: number;
  leg_ext: string;
  soil_class: string;
  foundation_type: 'pabuclu' | 'blok_beton' | 'kazikli' | 'ankrajli' | 'radye';
  excavation_m3: number;
  concrete_m3: number;
  rebar_kg: number;
  steel_kg: number;
  insulator_type: string;
  insulator_arrangement: 'tek_aski' | 'cift_aski' | 'tek_gergi' | 'cift_gergi';
  insulator_count: number;
  hardware_set: string;
  has_jumper: boolean;
  conductor_type: string;
  bundle_count: number;
  opgw_type: string;
  span_m: number;
  grounding_type: string;
  accessories: string;
}

export interface UnitPriceRow {
  poz_code: string;
  stage: LedgerStage;
  item_name: string;
  unit: string;
  unit_price: number;
  notes?: string;
}

export const DEFAULT_TEIAS_UNIT_PRICES: UnitPriceRow[] = [
  { poz_code: 'TEIAS-KAZI-TOP', stage: 'excavation', item_name: 'Direk Temel Kazısı (Normal Zemin / Toprak)', unit: 'm³', unit_price: 680, notes: 'TEİAŞ Normal Zemin temel kazısı' },
  { poz_code: 'TEIAS-KAZI-KUS', stage: 'excavation', item_name: 'Direk Temel Kazısı (İyi Zemin / Küskü)', unit: 'm³', unit_price: 940, notes: 'TEİAŞ İyi Zemin / yarı kaya temel kazısı' },
  { poz_code: 'TEIAS-KAZI-KAY', stage: 'excavation', item_name: 'Direk Temel Kazısı (Kaya Zemin — Kırıcılı)', unit: 'm³', unit_price: 1480, notes: 'TEİAŞ Kaya Zemin kırıcılı temel kazısı' },
  { poz_code: 'TEIAS-KAZI-BAT', stage: 'excavation', item_name: 'Direk Temel Kazısı (Zayıf Zemin / İksalı)', unit: 'm³', unit_price: 1850, notes: 'TEİAŞ Zayıf Zemin iksalı/su tahliyeli kazı' },
  { poz_code: 'TEIAS-TEMEL-MIKRO', stage: 'foundation', item_name: 'Mikro Kazık Temel Sondaj, Enjeksiyon ve Donatı', unit: 'direk', unit_price: 295000, notes: 'TEİAŞ Mikro Kazık temel uygulaması (4 ayak)' },
  { poz_code: 'TEIAS-TEMEL-BET', stage: 'foundation', item_name: 'C25/30 Sülfata Dayanıklı Temel Betonu (Kalıp Dahil)', unit: 'm³', unit_price: 5400, notes: 'Mikser + vibrasyon + kür' },
  { poz_code: 'TEIAS-TEMEL-DEM', stage: 'foundation', item_name: 'S420 Nervürlü Temel Demiri ve Ankraj Montajı', unit: 'ton', unit_price: 36500, notes: 'Kesim, büküm ve bağlama dahil' },
  { poz_code: 'TEIAS-DIREK-154', stage: 'erection', item_name: '154 kV Galvanizli Kafes Çelik Direk Temini ve Montajı', unit: 'ton', unit_price: 84500, notes: 'Sıcak daldırma galvaniz + cıvata torklu montaj' },
  { poz_code: 'TEIAS-DIREK-380', stage: 'erection', item_name: '380 kV Galvanizli Kafes Çelik Direk Temini ve Montajı', unit: 'ton', unit_price: 92000, notes: '380 kV ağır seri direk montajı' },
  { poz_code: 'TEIAS-DIREK-BET', stage: 'erection', item_name: 'Beton / Poligonal Çelik Direk Dikimi ve Montajı', unit: 'adet', unit_price: 78000, notes: 'Vinçli dikim + travers montajı' },
  { poz_code: 'TEIAS-IZOL-ASKI', stage: 'fittings', item_name: 'Askı İzolatör Zinciri ve Hırdavat Takımı Montajı', unit: 'takım', unit_price: 14200, notes: 'Cam/kompozit askı + damper' },
  { poz_code: 'TEIAS-IZOL-GERGI', stage: 'fittings', item_name: 'Gergi İzolatör Zinciri, Hırdavat ve Jumper Montajı', unit: 'takım', unit_price: 22800, notes: 'Çift gergi + ark boynuzu + atlama teli' },
  { poz_code: 'TEIAS-TOPRAK', stage: 'fittings', item_name: 'Direk Topraklama ve İkaz Aksesuarları Tertibatı', unit: 'adet', unit_price: 9500, notes: 'Kazık/şerit topraklama + levha/kuşkonmaz' },
  { poz_code: 'TEIAS-TEL-ILETKEN', stage: 'stringing', item_name: 'Faz İletkeni Çekimi, Sehim Ayarı ve Klemensleme', unit: 'km', unit_price: 245000, notes: 'Tek faz 1 km iletken çekimi (faz × demet çarpılır)' },
  { poz_code: 'TEIAS-TEL-OPGW', stage: 'stringing', item_name: 'OPGW / Koruma Teli Çekimi ve Ek Kutusu Montajı', unit: 'km', unit_price: 165000, notes: 'Fiber optik koruma teli çekimi' },
  { poz_code: 'TEIAS-TEST-KABUL', stage: 'completed', item_name: 'Direk Son Kontrol, Topraklama Ölçümü ve Geçici Kabul Hazırlığı', unit: 'direk', unit_price: 12000, notes: 'Tork + topraklama direnci + son tutanak' },
];

function isTensionFunction(fn: string): boolean {
  return fn === 'durdurucu' || fn === 'kose_durdurucu' || fn === 'nihayet';
}

/** DTL ve direk kaydından resmi TEİAŞ kataloğuna göre tertibat varsayılanları üretir. */
export function buildDefaultPoleSpec(
  pole: { idx: number; name: string; meta?: any; tower_type?: string },
  dtlRow?: any | null,
  projectCapacity = ''
): PoleSpec {
  const towerType = String(dtlRow?.tower_type || pole.tower_type || pole.meta?.tower_type || 'PA1+3').trim();
  const rawFunc = String(dtlRow?.function || pole.meta?.pole_function || pole.meta?.function || '').trim();
  const catRow = findTeiasTowerByCode(towerType);

  const fn = catRow
    ? catRow.usage.pole_function
    : normalizeExpectedFunction(rawFunc, towerType, pole.name);
  const struct = catRow ? 'lattice_steel' : normalizeExpectedStructure(towerType, pole.name);
  const is380 = catRow ? /380|400/.test(catRow.voltage_kv) : /380|400/.test(projectCapacity) || /^3[A-Z]/i.test(towerType);
  const isDoubleCircuit = catRow
    ? catRow.circuit_type === 'cift_devre'
    : /çift|cift|2f|2a|2b|2c|cp/i.test(`${projectCapacity} ${towerType}`);
  const isTension = isTensionFunction(fn);

  const extMatch = towerType.match(/([+-]\d+(?:\.\d+)?)/);
  const bodyExt = Number(dtlRow?.body_ext_m ?? pole.meta?.body_ext_m ?? (extMatch ? extMatch[1] : 0)) || 0;
  const spanM = Number(dtlRow?.span_m ?? pole.meta?.span_m ?? 320) || 320;
  const soilClass = catRow?.series === 'CPA' ? 'radye' : 'normal_zemin';

  const dtlWeight = Number(dtlRow?.total_weight_kg ?? dtlRow?.weight_kg ?? pole.meta?.weight_kg ?? 0) || 0;
  const officialCalc = calculateTeiasTowerWeightKg({
    towerType,
    bodyExtM: bodyExt,
    legExt: 'A:0 / B:0 / C:0 / D:0',
    soilClass,
  });
  const baseSteel = is380
    ? isTension ? 21500 : 14800
    : isTension ? 14200 : 9800;
  const steelKg = dtlWeight > 100 ? dtlWeight : officialCalc ? officialCalc.total_kg : Math.round(baseSteel + bodyExt * 420);

  const dtlConcrete = Number(dtlRow?.concrete_m3 ?? pole.meta?.concrete_m3 ?? 0) || 0;
  const concreteM3 = dtlConcrete > 0 ? dtlConcrete : isTension ? (is380 ? 58 : 42) : (is380 ? 36 : 26);
  const excavationM3 = Math.round(concreteM3 * 3.4 * 10) / 10;
  const rebarKg = Math.round(concreteM3 * 105);

  const phaseCount = isDoubleCircuit ? 6 : 3;
  const insulatorCount = isTension ? phaseCount * 2 : phaseCount;

  return {
    pole_idx: pole.idx,
    voltage_kv: catRow ? catRow.voltage_kv : is380 ? '380 kV' : '154 kV',
    circuit_type: isDoubleCircuit ? 'cift_devre' : 'tek_devre',
    structure_type: struct === 'unknown' ? 'lattice_steel' : struct,
    tower_type: catRow ? catRow.code : towerType,
    pole_function: fn === 'unknown' ? 'tasiyici' : fn,
    body_ext_m: officialCalc ? officialCalc.matched_body_ext : bodyExt,
    leg_ext: 'A:0 / B:0 / C:0 / D:0',
    soil_class: soilClass,
    foundation_type: catRow?.series === 'CPA' ? 'radye' : isTension ? 'blok_beton' : 'pabuclu',
    excavation_m3: excavationM3,
    concrete_m3: concreteM3,
    rebar_kg: rebarKg,
    steel_kg: steelKg,
    insulator_type: is380 ? 'cam_u210' : 'cam_u160',
    insulator_arrangement: isTension ? 'cift_gergi' : 'tek_aski',
    insulator_count: insulatorCount,
    hardware_set: isTension
      ? `${is380 ? '400 kV' : '154 kV'} Çift Gergi + Damper + Ark Boynuzu`
      : `${is380 ? '400 kV' : '154 kV'} Askı Takımı + Damper`,
    has_jumper: isTension,
    conductor_type: catRow ? catRow.conductor_type : is380 ? '3B 1272 MCM Pheasant (3x Demet)' : '1272 MCM Pheasant',
    bundle_count: catRow ? catRow.bundle_count : is380 ? 3 : 1,
    opgw_type: '24 Core OPGW',
    span_m: spanM,
    grounding_type: 'kazikli',
    accessories: 'Numara Levhası, Tehlike Levhası, Kuşkonmaz, Tırmanma Engelleyici',
  };
}

export interface StageTransitionCheck {
  allowed: boolean;
  nextStage: LedgerStage | null;
  blockReason?: string;
}

/**
 * Bir direğin bir sonraki kademeye geçip geçemeyeceğini doğrular:
 *  1) Dikey kademe sırası zorunludur (Kazı -> Temel -> Montaj -> Hırdavat -> Tel Çekimi -> Tamamlandı).
 *  2) İzinsiz parsel varsa Kazı kilitlidir.
 *  3) Önceki direk bağımlılığı:
 *     - Temel / Montaj için önceki direk en azından bir önceki kademede olmalı (veya tamamlanmış).
 *     - Tel Çekimi için aynı gergi kantonundaki (Durdurucu/Köşe/Nihayet arası) TÜM direklerin
 *       Montaj + Hırdavat aşamaları kilitlenmiş olmalıdır.
 */
export function evaluatePoleNextStage(params: {
  poleIdx: number;
  allPoles: { idx: number; name: string; pole_function?: string }[];
  activeLocksByPole: Map<number, Set<string>>;
  blockedByParcel?: boolean;
  parcelNote?: string;
  enforcePrevAssetOrder?: boolean;
  enforceCantonStringing?: boolean;
}): StageTransitionCheck {
  const {
    poleIdx,
    allPoles,
    activeLocksByPole,
    blockedByParcel = false,
    parcelNote = '',
    enforcePrevAssetOrder = true,
    enforceCantonStringing = true,
  } = params;
  const myLocks = activeLocksByPole.get(poleIdx) || new Set<string>();

  // Sıradaki henüz kilitlenmemiş ilk aşamayı bul
  let nextStage: LedgerStage | null = null;
  for (const st of ORDERED_STAGES) {
    if (!myLocks.has(st)) {
      nextStage = st;
      break;
    }
  }
  if (!nextStage) {
    return { allowed: false, nextStage: null, blockReason: 'Tüm aşamalar tamamlandı ve kilitlendi.' };
  }

  // 1. Dikey kademe kontrolü (tüm önceki aşamalar kilitli olmalı)
  const nextIdx = ORDERED_STAGES.indexOf(nextStage);
  for (let i = 0; i < nextIdx; i++) {
    const prevSt = ORDERED_STAGES[i];
    if (!myLocks.has(prevSt)) {
      return {
        allowed: false,
        nextStage,
        blockReason: `Önce "${STAGE_LABELS_TR[prevSt]}" aşaması kilitlenmelidir.`,
      };
    }
  }

  // 2. İzinsiz parsel engeli (Kazı aşamasında)
  if (nextStage === 'excavation' && blockedByParcel) {
    return {
      allowed: false,
      nextStage,
      blockReason: `Kamulaştırma/parsel izni olmadan kazı açılamaz${parcelNote ? ` (${parcelNote})` : ''}.`,
    };
  }

  const sortedPoles = [...allPoles].sort((a, b) => a.idx - b.idx);
  const pos = sortedPoles.findIndex((p) => p.idx === poleIdx);

  // 3. Önceki direk gidişatı kuralı (Temel ve Montajda önceki direk en az Kazı/Temel aşamasını geçmiş olmalı)
  if (enforcePrevAssetOrder && pos > 0 && (nextStage === 'erection' || nextStage === 'fittings')) {
    const prevPole = sortedPoles[pos - 1];
    const prevLocks = activeLocksByPole.get(prevPole.idx) || new Set<string>();
    const reqPrevStage: LedgerStage = nextStage === 'erection' ? 'foundation' : 'erection';
    if (!prevLocks.has(reqPrevStage)) {
      return {
        allowed: false,
        nextStage,
        blockReason: `Önceki direk (${prevPole.name}) henüz "${STAGE_LABELS_TR[reqPrevStage]}" aşamasını tamamlamadı.`,
      };
    }
  }

  // 4. Tel Çekimi için Kanton Kilidi: bu direğin içinde olduğu gergi kantonundaki
  //    (Durdurucu / Köşe Durdurucu / Nihayet arası) TÜM direklerin Hırdavat aşaması kilitli olmalı.
  if (enforceCantonStringing && nextStage === 'stringing' && pos >= 0) {
    let startPos = pos;
    while (startPos > 0) {
      const fn = sortedPoles[startPos].pole_function || 'tasiyici';
      if (startPos !== pos && isTensionFunction(fn)) break;
      startPos--;
    }
    let endPos = pos;
    while (endPos < sortedPoles.length - 1) {
      const fn = sortedPoles[endPos].pole_function || 'tasiyici';
      if (endPos !== pos && isTensionFunction(fn)) break;
      endPos++;
    }
    const missing: string[] = [];
    for (let i = startPos; i <= endPos; i++) {
      const p = sortedPoles[i];
      const pLocks = activeLocksByPole.get(p.idx) || new Set<string>();
      if (!pLocks.has('fittings')) missing.push(p.name);
    }
    if (missing.length > 0) {
      const sample = missing.slice(0, 4).join(', ') + (missing.length > 4 ? ` (+${missing.length - 4})` : '');
      return {
        allowed: false,
        nextStage,
        blockReason: `Tel çekimi için kantondaki tüm direklerin İzolatör/Hırdavat aşaması tamamlanmalı (eksik: ${sample}).`,
      };
    }
  }

  return { allowed: true, nextStage };
}

export interface ComputedLedgerLine {
  poz_code: string;
  item_name: string;
  unit: string;
  qty: number;
  unit_price: number;
  total_amount: number;
}

/**
 * Bir direğin TEİAŞ tertibatına ve proje birim fiyat cetveline göre
 * ilgili aşamanın günlük hakediş kalemlerini hesaplar.
 */
export function computeTeiasStageEntries(
  spec: PoleSpec,
  stage: LedgerStage,
  unitPrices: UnitPriceRow[]
): ComputedLedgerLine[] {
  const byPoz = new Map<string, UnitPriceRow>();
  for (const p of DEFAULT_TEIAS_UNIT_PRICES) byPoz.set(p.poz_code, p);
  for (const p of unitPrices) byPoz.set(p.poz_code, p);

  const line = (pozCode: string, qty: number): ComputedLedgerLine | null => {
    const cleanQty = Math.round(qty * 1000) / 1000;
    if (cleanQty <= 0) return null;
    const row = byPoz.get(pozCode);
    if (!row) return null;
    const up = Number(row.unit_price || 0);
    return {
      poz_code: row.poz_code,
      item_name: row.item_name,
      unit: row.unit,
      qty: cleanQty,
      unit_price: up,
      total_amount: Math.round(cleanQty * up * 100) / 100,
    };
  };

  const out: ComputedLedgerLine[] = [];
  const push = (l: ComputedLedgerLine | null) => {
    if (l) out.push(l);
  };

  if (stage === 'excavation') {
    const sc = String(spec.soil_class || 'normal_zemin').toLowerCase();
    const soilPoz =
      sc === 'kaya' || sc === 'kaya_zemin'
        ? 'TEIAS-KAZI-KAY'
        : sc === 'kusku' || sc === 'iyi_zemin'
          ? 'TEIAS-KAZI-KUS'
          : sc === 'bataklik' || sc === 'zayif_zemin'
            ? 'TEIAS-KAZI-BAT'
            : 'TEIAS-KAZI-TOP';
    push(line(soilPoz, Number(spec.excavation_m3 || 0)));
  } else if (stage === 'foundation') {
    if (String(spec.soil_class || '').toLowerCase() === 'mikro_kazik' || spec.foundation_type === 'kazikli') {
      push(line('TEIAS-TEMEL-MIKRO', 1));
    }
    push(line('TEIAS-TEMEL-BET', Number(spec.concrete_m3 || 0)));
    push(line('TEIAS-TEMEL-DEM', Number(spec.rebar_kg || 0) / 1000));
  } else if (stage === 'erection') {
    if (spec.structure_type === 'concrete' || spec.structure_type === 'monopole') {
      push(line('TEIAS-DIREK-BET', 1));
    } else {
      const poz = /380/.test(spec.voltage_kv) ? 'TEIAS-DIREK-380' : 'TEIAS-DIREK-154';
      push(line(poz, Number(spec.steel_kg || 0) / 1000));
    }
  } else if (stage === 'fittings') {
    const isTension = spec.insulator_arrangement.includes('gergi') || isTensionFunction(spec.pole_function);
    const poz = isTension ? 'TEIAS-IZOL-GERGI' : 'TEIAS-IZOL-ASKI';
    push(line(poz, Math.max(1, Number(spec.insulator_count || 3))));
    push(line('TEIAS-TOPRAK', 1));
  } else if (stage === 'stringing') {
    const spanKm = Math.max(0, Number(spec.span_m || 0)) / 1000;
    const phases = spec.circuit_type === 'cift_devre' ? 6 : 3;
    const bundle = Math.max(1, Number(spec.bundle_count || 1));
    push(line('TEIAS-TEL-ILETKEN', spanKm * phases * bundle));
    if (spec.opgw_type && spec.opgw_type.toLowerCase() !== 'yok') {
      push(line('TEIAS-TEL-OPGW', spanKm));
    }
  } else if (stage === 'completed') {
    push(line('TEIAS-TEST-KABUL', 1));
  }

  return out;
}

/**
 * Montaj alt aşaması (Sevkiyat %10, Ayak %25, Gövde %30, Konsol %20, Tork %15)
 * kilitlendiğinde direğin TEİAŞ çelik ağırlığının ilgili yüzdesini günlük hakedişe hesaplar.
 */
export function computeErectionSubStageEntries(
  spec: PoleSpec,
  subKey: ErectionSubStageKey,
  unitPrices: UnitPriceRow[]
): ComputedLedgerLine[] {
  const sub = ERECTION_SUB_STAGES.find((s) => s.key === subKey);
  if (!sub) return [];
  const ratio = sub.weight_pct / 100;
  const fullLines = computeTeiasStageEntries(spec, 'erection', unitPrices);
  return fullLines
    .map((ln) => {
      const qty = Math.round(ln.qty * ratio * 1000) / 1000;
      if (qty <= 0) return null;
      return {
        poz_code: ln.poz_code,
        item_name: `${ln.item_name} — ${sub.label} (%${sub.weight_pct})`,
        unit: ln.unit,
        qty,
        unit_price: ln.unit_price,
        total_amount: Math.round(qty * ln.unit_price * 100) / 100,
      };
    })
    .filter((x): x is ComputedLedgerLine => x !== null);
}

export const LEDGER_GENESIS_HASH = 'GENESIS';

export interface LedgerHashPayload {
  prev_hash?: string;
  project_id: number;
  work_date: string;
  pole_idx: number;
  stage: string;
  poz_code: string;
  qty: number;
  unit_price: number;
  total_amount: number;
  entry_type: string;
  locked_by: number | null;
}

/** Günlük defter satırı için önceki kayda zincirli (prev_hash) SHA-256 özeti üretir. */
export function buildLedgerEntryHash(payload: LedgerHashPayload): string {
  const canonical = {
    prev_hash: payload.prev_hash || LEDGER_GENESIS_HASH,
    project_id: Number(payload.project_id),
    work_date: String(payload.work_date).slice(0, 10),
    pole_idx: Number(payload.pole_idx),
    stage: String(payload.stage),
    poz_code: String(payload.poz_code),
    qty: Number(payload.qty),
    unit_price: Number(payload.unit_price),
    total_amount: Number(payload.total_amount),
    entry_type: String(payload.entry_type),
    locked_by: payload.locked_by != null ? Number(payload.locked_by) : null,
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 24);
}

export interface LedgerChainRow extends LedgerHashPayload {
  id: number;
  entry_hash: string;
}

export interface LedgerChainVerification {
  valid: boolean;
  checked_count: number;
  head_hash: string;
  broken_id: number | null;
  reason: string | null;
}

/**
 * Proje günlük hakediş defterindeki hash zincirini baştan sona (id ASC) doğrular.
 * Her satırın hem prev_hash bağlantısını hem kendi SHA-256 özetini kontrol eder.
 */
export function verifyLedgerChain(rows: LedgerChainRow[]): LedgerChainVerification {
  let expectedPrev = LEDGER_GENESIS_HASH;
  for (const row of rows) {
    const actualPrev = row.prev_hash || LEDGER_GENESIS_HASH;
    if (actualPrev !== expectedPrev) {
      return {
        valid: false,
        checked_count: rows.length,
        head_hash: expectedPrev,
        broken_id: Number(row.id),
        reason: `Satır #${row.id} prev_hash uyuşmuyor (beklenen: ${expectedPrev}, kayıtlı: ${actualPrev}).`,
      };
    }
    const recomputed = buildLedgerEntryHash({
      prev_hash: actualPrev,
      project_id: Number(row.project_id),
      work_date: String(row.work_date).slice(0, 10),
      pole_idx: Number(row.pole_idx),
      stage: String(row.stage),
      poz_code: String(row.poz_code),
      qty: Number(row.qty),
      unit_price: Number(row.unit_price),
      total_amount: Number(row.total_amount),
      entry_type: String(row.entry_type),
      locked_by: row.locked_by != null ? Number(row.locked_by) : null,
    });
    if (recomputed !== row.entry_hash) {
      return {
        valid: false,
        checked_count: rows.length,
        head_hash: expectedPrev,
        broken_id: Number(row.id),
        reason: `Satır #${row.id} içerik özeti (entry_hash) bozulmuş — kayıt sonradan değiştirilmiş olabilir.`,
      };
    }
    expectedPrev = row.entry_hash;
  }
  return {
    valid: true,
    checked_count: rows.length,
    head_hash: expectedPrev,
    broken_id: null,
    reason: null,
  };
}

/**
 * Ana kullanıcı (owner) fail-safe Master Key doğrulaması.
 * Kullanıcının DB'deki master_key_hash'ini veya ortam değişkenindeki PTYP_MASTER_KEY'i kontrol eder.
 */
export async function verifyMasterKey(
  candidate: string,
  userMasterKeyHash?: string | null
): Promise<boolean> {
  const clean = String(candidate || '').trim();
  if (!clean) return false;
  if (userMasterKeyHash && userMasterKeyHash.startsWith('$2')) {
    return bcrypt.compare(clean, userMasterKeyHash);
  }
  const envKey = String(process.env.PTYP_MASTER_KEY || '').trim();
  if (envKey) {
    const a = Buffer.from(clean);
    const b = Buffer.from(envKey);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return false;
}
