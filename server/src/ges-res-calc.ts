/**
 * GES / RES EPC Bağımsız Modül Hesaplama Motoru, Aşama Durum Makinesi ve Varsayılan Şablonlar.
 * ENH `poles` yapısından tamamen bağımsız olarak gerçek güneş (blok/invertör/panel) ve
 * rüzgar (türbin/WTG) teknik metrajlarıyla çalışır.
 */
import { ErectionSubStageKey, LedgerStage, ORDERED_STAGES, UnitPriceRow } from './teias-ledger';
import { getSectorTemplate } from './sector-templates';

export type RenewableSector = 'ges' | 'res';
export type RenewableUnitKind = 'ges_block' | 'res_turbine';

export interface GesUnitSpecs {
  grading_m3: number;
  pile_count: number;
  table_count: number;
  panel_count: number;
  panel_wp: number;
  structure_ton: number;
  inverter_count: number;
  inverter_kw: number;
  dc_cable_m: number;
  ac_cable_m: number;
}

export interface ResUnitSpecs {
  excavation_m3: number;
  concrete_m3: number;
  rebar_ton: number;
  turbine_model: string;
  hub_height_m: number;
  rotor_diameter_m: number;
  steel_ton: number;
  mv_switchgear_count: number;
  ring_cable_m: number;
}

export type RenewableUnitSpecs = GesUnitSpecs | ResUnitSpecs;

export interface RenewableLedgerLine {
  poz_code: string;
  item_name: string;
  unit: string;
  qty: number;
  unit_price: number;
  total_amount: number;
}

export interface DefaultCheckDef {
  check_code: string;
  title: string;
  category: 'test' | 'commissioning' | 'acceptance';
}

export const DEFAULT_GES_SPECS: GesUnitSpecs = {
  grading_m3: 80,
  pile_count: 40,
  table_count: 20,
  panel_count: 480,
  panel_wp: 550,
  structure_ton: 12,
  inverter_count: 2,
  inverter_kw: 125,
  dc_cable_m: 450,
  ac_cable_m: 150,
};

export const DEFAULT_RES_SPECS: ResUnitSpecs = {
  excavation_m3: 650,
  concrete_m3: 420,
  rebar_ton: 48,
  turbine_model: 'WTG 4.2 MW',
  hub_height_m: 110,
  rotor_diameter_m: 136,
  steel_ton: 260,
  mv_switchgear_count: 1,
  ring_cable_m: 450,
};

export const RENEWABLE_MAIN_STAGES: readonly LedgerStage[] = ORDERED_STAGES;

export const ERECTION_SUB_STAGE_KEYS: readonly ErectionSubStageKey[] = [
  'erection_delivery',
  'erection_legs',
  'erection_body',
  'erection_arms',
  'erection_torque',
];

const ERECTION_SUB_SET = new Set<string>(ERECTION_SUB_STAGE_KEYS);

function posNum(val: unknown, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n;
}

function nonNegNum(val: unknown, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

export function normalizeUnitSpecs(
  sector: 'ges',
  raw?: Record<string, unknown> | null
): GesUnitSpecs;
export function normalizeUnitSpecs(
  sector: 'res',
  raw?: Record<string, unknown> | null
): ResUnitSpecs;
export function normalizeUnitSpecs(
  sector: RenewableSector,
  raw?: Record<string, unknown> | null
): RenewableUnitSpecs;
export function normalizeUnitSpecs(
  sector: RenewableSector,
  raw?: Record<string, unknown> | null
): RenewableUnitSpecs {
  const src = raw && typeof raw === 'object' ? raw : {};
  if (sector === 'ges') {
    return {
      grading_m3: posNum(src.grading_m3, DEFAULT_GES_SPECS.grading_m3),
      pile_count: posNum(src.pile_count, DEFAULT_GES_SPECS.pile_count),
      table_count: posNum(src.table_count, DEFAULT_GES_SPECS.table_count),
      panel_count: posNum(src.panel_count, DEFAULT_GES_SPECS.panel_count),
      panel_wp: posNum(src.panel_wp, DEFAULT_GES_SPECS.panel_wp),
      structure_ton: posNum(src.structure_ton, DEFAULT_GES_SPECS.structure_ton),
      inverter_count: posNum(src.inverter_count, DEFAULT_GES_SPECS.inverter_count),
      inverter_kw: posNum(src.inverter_kw, DEFAULT_GES_SPECS.inverter_kw),
      dc_cable_m: nonNegNum(src.dc_cable_m, DEFAULT_GES_SPECS.dc_cable_m),
      ac_cable_m: nonNegNum(src.ac_cable_m, DEFAULT_GES_SPECS.ac_cable_m),
    };
  }
  return {
    excavation_m3: posNum(src.excavation_m3, DEFAULT_RES_SPECS.excavation_m3),
    concrete_m3: posNum(src.concrete_m3, DEFAULT_RES_SPECS.concrete_m3),
    rebar_ton: posNum(src.rebar_ton, DEFAULT_RES_SPECS.rebar_ton),
    turbine_model: String(src.turbine_model || DEFAULT_RES_SPECS.turbine_model).trim() || DEFAULT_RES_SPECS.turbine_model,
    hub_height_m: posNum(src.hub_height_m, DEFAULT_RES_SPECS.hub_height_m),
    rotor_diameter_m: posNum(src.rotor_diameter_m, DEFAULT_RES_SPECS.rotor_diameter_m),
    steel_ton: posNum(src.steel_ton, DEFAULT_RES_SPECS.steel_ton),
    mv_switchgear_count: posNum(src.mv_switchgear_count, DEFAULT_RES_SPECS.mv_switchgear_count),
    ring_cable_m: posNum(src.ring_cable_m, DEFAULT_RES_SPECS.ring_cable_m),
  };
}

export function computeRenewableStageEntries(
  sector: RenewableSector,
  rawSpecs: RenewableUnitSpecs,
  stage: LedgerStage,
  unitPrices: UnitPriceRow[]
): RenewableLedgerLine[] {
  const tpl = getSectorTemplate(sector);
  const byPoz = new Map<string, UnitPriceRow>();
  for (const p of tpl.default_unit_prices) byPoz.set(p.poz_code, p);
  for (const p of unitPrices) byPoz.set(p.poz_code, p);

  const mk = (pozCode: string, qty: number): RenewableLedgerLine | null => {
    const cleanQty = Math.round(qty * 1000) / 1000;
    if (!Number.isFinite(cleanQty) || cleanQty <= 0) return null;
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

  const out: RenewableLedgerLine[] = [];
  const push = (ln: RenewableLedgerLine | null) => {
    if (ln) out.push(ln);
  };

  if (sector === 'ges') {
    const s = normalizeUnitSpecs('ges', rawSpecs as unknown as Record<string, unknown>);
    if (stage === 'excavation') push(mk('GES-TESVIYE', s.grading_m3));
    else if (stage === 'foundation') push(mk('GES-KAZIK-TEMEL', s.pile_count));
    else if (stage === 'erection') push(mk('GES-KONSTRUKSIYON', s.structure_ton));
    else if (stage === 'fittings') push(mk('GES-INVERTOR-PANO', s.inverter_count));
    else if (stage === 'stringing') push(mk('GES-DC-AC-KABLO', Math.max(0.05, (s.dc_cable_m + s.ac_cable_m) / 1000)));
    else if (stage === 'completed') push(mk('GES-TEST-KABUL', 1));
    return out;
  }

  const s = normalizeUnitSpecs('res', rawSpecs as unknown as Record<string, unknown>);
  if (stage === 'excavation') push(mk('RES-KAZI-PLAT', s.excavation_m3));
  else if (stage === 'foundation') {
    push(mk('RES-TEMEL-BETON', s.concrete_m3));
    push(mk('RES-TEMEL-DEMIR', s.rebar_ton));
  } else if (stage === 'erection') push(mk('RES-TURBIN-MONTAJ', s.steel_ton));
  else if (stage === 'fittings') push(mk('RES-OG-HUCRE', s.mv_switchgear_count));
  else if (stage === 'stringing') push(mk('RES-RING-KABLO', Math.max(0.05, s.ring_cable_m / 1000)));
  else if (stage === 'completed') push(mk('RES-TEST-KABUL', 1));
  return out;
}

export function computeRenewableSubStageEntries(
  sector: RenewableSector,
  rawSpecs: RenewableUnitSpecs,
  subKey: ErectionSubStageKey,
  unitPrices: UnitPriceRow[]
): RenewableLedgerLine[] {
  const tpl = getSectorTemplate(sector);
  const sub = tpl.erection_sub_stages.find((x) => x.key === subKey);
  if (!sub) return [];
  const ratio = sub.weight_pct / 100;
  const base = computeRenewableStageEntries(sector, rawSpecs, 'erection', unitPrices);
  return base
    .map((ln) => {
      const qty = Math.round(ln.qty * ratio * 1000) / 1000;
      if (qty <= 0) return null;
      return {
        ...ln,
        item_name: `${ln.item_name} — ${sub.label} (%${sub.weight_pct})`,
        qty,
        total_amount: Math.round(qty * ln.unit_price * 100) / 100,
      };
    })
    .filter((x): x is RenewableLedgerLine => x !== null);
}

export function getRemainingErectionSubStages(activeStages: Iterable<string>): ErectionSubStageKey[] {
  const active = new Set(activeStages);
  if (active.has('erection')) return [];
  return ERECTION_SUB_STAGE_KEYS.filter((k) => !active.has(k));
}

export function isErectionComplete(activeStages: Iterable<string>): boolean {
  const active = new Set(activeStages);
  return active.has('erection') || ERECTION_SUB_STAGE_KEYS.every((k) => active.has(k));
}

export function validateStageLockRequest(
  activeStages: Iterable<string>,
  requestedStage: string
): { ok: true; stagesToLock: string[] } | { ok: false; error: string } {
  const active = new Set(activeStages);

  if (ERECTION_SUB_SET.has(requestedStage)) {
    if (!active.has('foundation')) {
      return { ok: false, error: 'Montaj alt aşamalarını kilitlemek için önce Temel/Kazık aşaması tamamlanmalıdır.' };
    }
    if (active.has('erection') || active.has(requestedStage)) {
      return { ok: false, error: 'Bu montaj alt aşaması zaten kilitli.' };
    }
    return { ok: true, stagesToLock: [requestedStage] };
  }

  if (requestedStage === 'erection') {
    if (!active.has('foundation')) {
      return { ok: false, error: 'Montaj aşamasını kilitlemek için önce Temel/Kazık aşaması tamamlanmalıdır.' };
    }
    const remaining = getRemainingErectionSubStages(active);
    if (remaining.length === 0) {
      return { ok: false, error: 'Montaj aşamasının tüm alt aşamaları zaten kilitli.' };
    }
    return { ok: true, stagesToLock: remaining };
  }

  const idx = RENEWABLE_MAIN_STAGES.indexOf(requestedStage as LedgerStage);
  if (idx === -1) {
    return { ok: false, error: `Geçersiz aşama: ${requestedStage}` };
  }
  if (active.has(requestedStage)) {
    return { ok: false, error: 'Bu aşama zaten kilitli.' };
  }

  if (idx > 0) {
    const prev = RENEWABLE_MAIN_STAGES[idx - 1];
    const prevDone = prev === 'erection' ? isErectionComplete(active) : active.has(prev);
    if (!prevDone) {
      return { ok: false, error: `Önceki aşama (${prev}) tamamlanmadan '${requestedStage}' kilitlenemez.` };
    }
  }

  return { ok: true, stagesToLock: [requestedStage] };
}

export function computeCurrentStageFromLocks(activeStages: Iterable<string>): string {
  const active = new Set(activeStages);
  let current = 'pending';
  for (const stage of RENEWABLE_MAIN_STAGES) {
    const done = stage === 'erection' ? isErectionComplete(active) : active.has(stage);
    if (done) {
      current = stage;
    } else {
      break;
    }
  }
  return current;
}

export function getDefaultPlantChecks(sector: RenewableSector): DefaultCheckDef[] {
  if (sector === 'ges') {
    return [
      { check_code: 'GES-SCADA', title: 'SCADA & Enerji İzleme Haberleşme Testi', category: 'commissioning' },
      { check_code: 'GES-OG-BAGLANTI', title: 'OG Trafo / Hücre & Şebeke Bağlantı Kontrolü', category: 'commissioning' },
      { check_code: 'GES-PR-TEST', title: 'Performans Oranı (PR) Doğrulama Testi', category: 'test' },
      { check_code: 'GES-GECICI-KABUL', title: 'Bakanlık / EDAŞ Geçici Kabul Tutanağı', category: 'acceptance' },
    ];
  }
  return [
    { check_code: 'RES-SCADA', title: 'Santral SCADA & Koruma Rölesi Koordinasyonu', category: 'commissioning' },
    { check_code: 'RES-TM-BAGLANTI', title: '34.5 kV Ring & Trafo Merkezi Enerjilendirme', category: 'commissioning' },
    { check_code: 'RES-MINISTRY', title: 'Bakanlık Geçici Kabul & İşletme İzni', category: 'acceptance' },
  ];
}

export function getDefaultUnitChecks(sector: RenewableSector): DefaultCheckDef[] {
  if (sector === 'ges') {
    return [
      { check_code: 'GES-PULL-OUT', title: 'Kazık Çekme (Pull-Out) & Tork Kontrolü', category: 'test' },
      { check_code: 'GES-IV-CURVE', title: 'String IV-Curve & Açık Devre Voltaj (Voc) Testi', category: 'test' },
      { check_code: 'GES-THERMAL', title: 'Termal Kamera & Hot-Spot Taraması', category: 'test' },
      { check_code: 'GES-INSULATION', title: 'DC/AC İzolasyon (Megger) & Topraklama Ölçümü', category: 'commissioning' },
    ];
  }
  return [
    { check_code: 'RES-CONCRETE-28D', title: 'Temel Betonu 28 Günlük Basınç Dayanım Raporu', category: 'test' },
    { check_code: 'RES-COLD-COMM', title: 'Soğuk Komisyoning & Flanş Tork Doğrulama', category: 'commissioning' },
    { check_code: 'RES-HOT-COMM', title: 'Sıcak Komisyoning & İlk Senkronizasyon', category: 'commissioning' },
    { check_code: 'RES-72H-TRIAL', title: '72 Saat Kesintisiz Deneme Çalışması', category: 'acceptance' },
  ];
}
