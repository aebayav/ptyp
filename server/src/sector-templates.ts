/**
 * PTYP Çoklu Sektör Şablon Motoru (Tek Çekirdek -> Çoklu Sektör)
 *
 * Desteklenen Sektörler:
 *  - enh  : TEİAŞ 154/380 kV Enerji Nakil Hattı (ENH)
 *  - tm   : Trafo Merkezi (TM)
 *  - edas : EDAŞ / TEDAŞ Dağıtım (OG/AG Direk, Köşk/Trafo, Yeraltı Kablo)
 *  - ges  : GES — Güneş Enerjisi Santrali EPC (Blok / İnvertör / Masa)
 *  - res  : RES — Rüzgar Enerjisi Santrali EPC (Türbin / WTG)
 */
import {
  computeErectionSubStageEntries,
  computeTeiasStageEntries,
  DEFAULT_TEIAS_UNIT_PRICES,
  ERECTION_SUB_STAGES,
  ErectionSubStageDef,
  ErectionSubStageKey,
  getStageLabelTr,
  LedgerStage,
  PoleSpec,
  STAGE_LABELS_TR,
  UnitPriceRow,
} from './teias-ledger';

export type ProjectSectorType = 'enh' | 'tm' | 'edas' | 'ges' | 'res';

export interface SectorTemplate {
  id: ProjectSectorType;
  name: string;
  short_label: string;
  asset_label: string;        // "Direk", "Direk / Köşk", "Blok / İnvertör", "Türbin (WTG)"
  asset_plural: string;       // "direk", "nokta", "blok", "türbin"
  price_table_title: string;
  stage_labels: Record<LedgerStage, string>;
  erection_sub_stages: readonly ErectionSubStageDef[];
  default_unit_prices: UnitPriceRow[];
  /** Tel çekimi / kablo kanton kilidi uygulansın mı? (ENH & EDAŞ için true, GES/RES/TM için false) */
  enforce_canton_stringing: boolean;
  /** Önceki direk/nokta sıralı ilerleme kilidi uygulansın mı? */
  enforce_prev_asset_order: boolean;
}

const EDAS_UNIT_PRICES: UnitPriceRow[] = [
  { poz_code: 'TEDAS-KAZI-OG', stage: 'excavation', item_name: 'OG/AG Direk Çukuru veya Kablo Kanalı Kazısı', unit: 'm³', unit_price: 520, notes: 'TEDAŞ birim fiyat kazı pozu' },
  { poz_code: 'TEDAS-KAZI-KAY', stage: 'excavation', item_name: 'Kaya / Asfalt Kesimli Kazı (Kırıcılı)', unit: 'm³', unit_price: 1290, notes: 'Şehir içi asfalt/kaya kırımı' },
  { poz_code: 'TEDAS-TEMEL-BET', stage: 'foundation', item_name: 'C20/25 Direk Temel Betonu / Kablo Kumlama', unit: 'm³', unit_price: 4650, notes: 'Temel betonu veya kanal kumlama/tuğla' },
  { poz_code: 'TEDAS-DIREK-BET', stage: 'erection', item_name: 'Santrifüj / Vibrasyonlu Beton Direk Dikimi (12/600–14/1200)', unit: 'adet', unit_price: 38500, notes: 'Vinçli dikim + ayar' },
  { poz_code: 'TEDAS-DIREK-GALV', stage: 'erection', item_name: 'Galvanizli Demir / Poligonal OG-AG Direk Montajı', unit: 'ton', unit_price: 76000, notes: 'Galvaniz direk temin ve montajı' },
  { poz_code: 'TEDAS-IZOL-OG', stage: 'fittings', item_name: 'OG/AG Travers, İzolatör, Parafudr ve Hırdavat Takımı', unit: 'takım', unit_price: 11800, notes: 'Silikon/porselen izolatör + travers' },
  { poz_code: 'TEDAS-TOPRAK', stage: 'fittings', item_name: 'İşletme / Koruma Topraklaması ve Direk Aksesuarı', unit: 'adet', unit_price: 6400, notes: 'Bakır kazık + levha' },
  { poz_code: 'TEDAS-TEL-OG', stage: 'stringing', item_name: 'OG/AG İletken (Swallow/Pigeon/Hawk) veya Yeraltı XLPE Kablo Çekimi', unit: 'km', unit_price: 148000, notes: '3 faz çekim, sehim veya kanal içi serim' },
  { poz_code: 'TEDAS-TEST-EDAS', stage: 'completed', item_name: 'EDAŞ Geçici Kabul, Topraklama & İzolasyon Testi', unit: 'nokta', unit_price: 7500, notes: 'Megger + topraklama ölçüm tutanağı' },
];

const GES_UNIT_PRICES: UnitPriceRow[] = [
  { poz_code: 'GES-TESVIYE', stage: 'excavation', item_name: 'GES Saha Tesviye, Yol ve Kablo Kanalı Kazısı', unit: 'm³', unit_price: 420, notes: 'Blok bazlı tesviye ve kanal kazısı' },
  { poz_code: 'GES-KAZIK-TEMEL', stage: 'foundation', item_name: 'Galvaniz Kazık Çakma / Beton Temel Uygulaması', unit: 'adet', unit_price: 2850, notes: 'Çakma makinesi + çekme (pull-out) testi' },
  { poz_code: 'GES-KONSTRUKSIYON', stage: 'erection', item_name: 'Solar Konstrüksiyon & PV Panel Montajı (MW/ton eşdeğeri)', unit: 'ton', unit_price: 62000, notes: 'Masa/tracker kurulum + PV panel montajı' },
  { poz_code: 'GES-INVERTOR-PANO', stage: 'fittings', item_name: 'String İnvertör, AC/DC Toplama Panosu & Topraklama', unit: 'takım', unit_price: 34000, notes: 'İnvertör montajı + eşpotansiyel topraklama' },
  { poz_code: 'GES-DC-AC-KABLO', stage: 'stringing', item_name: 'DC Solar Kablo (6 mm²) ve AC AG/OG Kablo Çekimi', unit: 'km', unit_price: 92000, notes: 'MC4 sonlandırma + etiketleme' },
  { poz_code: 'GES-TEST-KABUL', stage: 'completed', item_name: 'IV-Curve, Termal Kamera, SCADA ve Geçici Kabul', unit: 'blok', unit_price: 18500, notes: 'Devreye alma ve performans testi' },
];

const RES_UNIT_PRICES: UnitPriceRow[] = [
  { poz_code: 'RES-KAZI-PLAT', stage: 'excavation', item_name: 'Türbin (WTG) Temel Çukuru ve Vinç Platformu Kazısı', unit: 'm³', unit_price: 790, notes: 'Büyük çaplı dairesel türbin temel kazısı' },
  { poz_code: 'RES-TEMEL-BETON', stage: 'foundation', item_name: 'C35/45 Türbin Temel Betonu (Sürekli Döküm)', unit: 'm³', unit_price: 6200, notes: 'Ankraj kafesi + kütle betonu' },
  { poz_code: 'RES-TEMEL-DEMIR', stage: 'foundation', item_name: 'S420 Türbin Temel Donatı Demiri İşçilik ve Temini', unit: 'ton', unit_price: 38500, notes: 'Temel demir montajı' },
  { poz_code: 'RES-TURBIN-MONTAJ', stage: 'erection', item_name: 'Rüzgar Türbini Kule, Nacelle ve Kanat Montajı', unit: 'ton', unit_price: 98000, notes: 'Ana vinç + yardımcı vinç dahil montaj' },
  { poz_code: 'RES-OG-HUCRE', stage: 'fittings', item_name: 'Türbin İçi Trafo, OG Hücre ve Topraklama Ağı', unit: 'takım', unit_price: 125000, notes: 'Kule içi OG bağlantıları + ring topraklama' },
  { poz_code: 'RES-RING-KABLO', stage: 'stringing', item_name: '34.5 kV Ring XLPE Kablo ve Fiber Optik Çekimi', unit: 'km', unit_price: 215000, notes: 'Türbinler arası OG + SCADA fiber' },
  { poz_code: 'RES-TEST-KABUL', stage: 'completed', item_name: 'WTG Komisyoning, 72 Saat Deneme ve Bakanlık Kabulü', unit: 'türbin', unit_price: 85000, notes: 'SCADA + koruma rölesi testleri' },
];

export const SECTOR_TEMPLATES: Record<ProjectSectorType, SectorTemplate> = {
  enh: {
    id: 'enh',
    name: 'TEİAŞ ENH (154 / 380 kV)',
    short_label: 'ENH',
    asset_label: 'Direk',
    asset_plural: 'direk',
    price_table_title: 'TEİAŞ Sözleşme Birim Fiyat Cetveli',
    stage_labels: STAGE_LABELS_TR,
    erection_sub_stages: ERECTION_SUB_STAGES,
    default_unit_prices: DEFAULT_TEIAS_UNIT_PRICES,
    enforce_canton_stringing: true,
    enforce_prev_asset_order: true,
  },
  tm: {
    id: 'tm',
    name: 'Trafo Merkezi (TM)',
    short_label: 'TM',
    asset_label: 'Fider / Portal',
    asset_plural: 'fider',
    price_table_title: 'Trafo Merkezi Birim Fiyat Cetveli',
    stage_labels: {
      excavation: 'Şalt Sahası Kazı / Kanal',
      foundation: 'Temel Betonu & Ankraj',
      erection: 'Çelik Konstrüksiyon & Portal',
      fittings: 'Primer Teçhizat (Kesici/Ayırıcı)',
      stringing: 'Bara & Sekonder Kablolama',
      completed: 'SCADA, Test & Kabul',
    },
    erection_sub_stages: ERECTION_SUB_STAGES,
    default_unit_prices: DEFAULT_TEIAS_UNIT_PRICES,
    enforce_canton_stringing: false,
    enforce_prev_asset_order: false,
  },
  edas: {
    id: 'edas',
    name: 'EDAŞ / TEDAŞ Dağıtım (OG/AG)',
    short_label: 'EDAŞ',
    asset_label: 'Direk / Köşk',
    asset_plural: 'nokta',
    price_table_title: 'EDAŞ / TEDAŞ Sözleşme Birim Fiyat Cetveli',
    stage_labels: {
      excavation: 'Kazı / Kablo Kanalı',
      foundation: 'Temel Betonu / Kumlama',
      erection: 'Direk / Köşk Montajı',
      fittings: 'Travers, İzolatör & Topraklama',
      stringing: 'OG-AG İletken / Yeraltı Kablo',
      completed: 'Test & EDAŞ Kabulü',
    },
    erection_sub_stages: [
      { key: 'erection_delivery', label: 'Malzeme Sevkiyat & İndirme', weight_pct: 10, desc: 'Beton/demir direk veya köşk sahaya indirildi.' },
      { key: 'erection_legs', label: 'Direk Dikimi / Köşk Oturtma', weight_pct: 30, desc: 'Vinç ile dikim veya temel üzerine oturtma yapıldı.' },
      { key: 'erection_body', label: 'Travers & Konsol Montajı', weight_pct: 25, desc: 'OG/AG travers, konsol ve koruma aparatları takıldı.' },
      { key: 'erection_arms', label: 'Topraklama & Parafudr', weight_pct: 20, desc: 'İşletme/koruma topraklaması ve parafudr montajı bitti.' },
      { key: 'erection_torque', label: 'Şakül, Levha & Son Kontrol', weight_pct: 15, desc: 'Diklik ayarı, tehlike/numara levhaları tamamlandı.' },
    ],
    default_unit_prices: EDAS_UNIT_PRICES,
    enforce_canton_stringing: true,
    enforce_prev_asset_order: false,
  },
  ges: {
    id: 'ges',
    name: 'GES — Güneş Enerjisi Santrali EPC',
    short_label: 'GES',
    asset_label: 'Blok / İnvertör',
    asset_plural: 'blok',
    price_table_title: 'GES EPC Birim Fiyat Cetveli',
    stage_labels: {
      excavation: 'Saha Tesviye & Kanal Kazısı',
      foundation: 'Kazık Çakma / Temel',
      erection: 'Konstrüksiyon & Panel Montajı',
      fittings: 'İnvertör, Pano & Topraklama',
      stringing: 'DC / AC Kablolama',
      completed: 'IV-Curve, SCADA & Kabul',
    },
    erection_sub_stages: [
      { key: 'erection_delivery', label: 'Konstrüksiyon & Panel Sevkiyatı', weight_pct: 10, desc: 'Profiller ve PV panel paletleri bloğa dağıtıldı.' },
      { key: 'erection_legs', label: 'Ayak & Kazık Bağlantısı', weight_pct: 20, desc: 'Taşıyıcı ayaklar ve mafsal/tracker bağlantıları kuruldu.' },
      { key: 'erection_body', label: 'Aşık & Konstrüksiyon Kurulumu', weight_pct: 25, desc: 'Ana kiriş ve aşık profilleri monte edildi.' },
      { key: 'erection_arms', label: 'PV Panel Montajı', weight_pct: 30, desc: 'Güneş panelleri kelepçe ve cıvatalarla sabitlendi.' },
      { key: 'erection_torque', label: 'Tork, Hizalama & Son Kontrol', weight_pct: 15, desc: 'Tork kontrolü, seri numarası tarama ve gözle muayene bitti.' },
    ],
    default_unit_prices: GES_UNIT_PRICES,
    enforce_canton_stringing: false,
    enforce_prev_asset_order: false,
  },
  res: {
    id: 'res',
    name: 'RES — Rüzgar Enerjisi Santrali EPC',
    short_label: 'RES',
    asset_label: 'Türbin (WTG)',
    asset_plural: 'türbin',
    price_table_title: 'RES EPC Birim Fiyat Cetveli',
    stage_labels: {
      excavation: 'Platform & Temel Kazısı',
      foundation: 'Türbin Temel Betonu & Ankraj',
      erection: 'Kule, Nacelle & Kanat Montajı',
      fittings: 'İç Trafo, OG Hücre & Topraklama',
      stringing: '34.5 kV Ring Kablo & Fiber',
      completed: 'Komisyoning & Bakanlık Kabulü',
    },
    erection_sub_stages: [
      { key: 'erection_delivery', label: 'Bileşen Sevkiyat & Stoklama', weight_pct: 10, desc: 'Kule seksiyonları, nacelle ve kanatlar platforma indi.' },
      { key: 'erection_legs', label: 'Kule Seksiyonları Montajı', weight_pct: 25, desc: 'Alt, orta ve üst kule seksiyonları flanşlandı.' },
      { key: 'erection_body', label: 'Nacelle & Hub Montajı', weight_pct: 30, desc: 'Ana vinç ile nacelle ve rotor göbeği oturtuldu.' },
      { key: 'erection_arms', label: 'Kanat Montajı (3x)', weight_pct: 25, desc: '3 adet rüzgar kanadı rotor göbeğine bağlandı.' },
      { key: 'erection_torque', label: 'Tork, İç Bağlantı & Son Kontrol', weight_pct: 10, desc: 'Flanş torklama ve kule içi güç/fiber bağlantıları bitti.' },
    ],
    default_unit_prices: RES_UNIT_PRICES,
    enforce_canton_stringing: false,
    enforce_prev_asset_order: false,
  },
};

export const ALL_SECTOR_IDS: readonly ProjectSectorType[] = ['enh', 'edas', 'ges', 'res', 'tm'];

/**
 * Ortam değişkeni (`ENABLED_SECTORS`, örn. `"enh,edas,tm"` veya `"ges,res"`) ile
 * bu kurulumda izin verilen sektörleri döndürür. Boş/tanımsız ise tüm 5 sektör aktiftir.
 */
export function getEnabledSectors(envValue: string | undefined = process.env.ENABLED_SECTORS): ProjectSectorType[] {
  const raw = String(envValue || '').trim();
  if (!raw) return [...ALL_SECTOR_IDS];
  const validSet = new Set<string>(ALL_SECTOR_IDS);
  const parsed: ProjectSectorType[] = [];
  for (const part of raw.split(',')) {
    const id = part.trim().toLowerCase();
    if (validSet.has(id) && !parsed.includes(id as ProjectSectorType)) {
      parsed.push(id as ProjectSectorType);
    }
  }
  return parsed.length > 0 ? parsed : [...ALL_SECTOR_IDS];
}

/**
 * Arayüzdeki kurulum etiketi: ENABLED_SECTORS boşsa varsayılan "ENH ve trafo",
 * aksi halde etkin sektörlerin kısa adları (örn. "GES ve RES", "ENH, EDAŞ ve TM").
 */
export function instanceLabel(envValue: string | undefined = process.env.ENABLED_SECTORS): string {
  if (!String(envValue || '').trim()) return 'ENH ve trafo';
  const names = getEnabledSectors(envValue).map((id) => SECTOR_TEMPLATES[id].short_label);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ve ${names[names.length - 1]}` : names[0];
}

export function getEnabledSectorTemplates(envValue: string | undefined = process.env.ENABLED_SECTORS): SectorTemplate[] {
  return getEnabledSectors(envValue).map((id) => SECTOR_TEMPLATES[id]);
}

export function getSectorTemplate(projectType?: string | null): SectorTemplate {
  const key = String(projectType || 'enh').toLowerCase().trim() as ProjectSectorType;
  return SECTOR_TEMPLATES[key] || SECTOR_TEMPLATES.enh;
}

/** EDAŞ, GES veya RES için aşama bazlı birim fiyat satırlarını hesaplar (ENH/TM için teias-ledger kullanılır). */
export function computeSectorStageEntries(
  sector: ProjectSectorType,
  spec: PoleSpec,
  stage: LedgerStage,
  unitPrices: UnitPriceRow[]
) {
  const tpl = getSectorTemplate(sector);
  const byPoz = new Map<string, UnitPriceRow>();
  for (const p of tpl.default_unit_prices) byPoz.set(p.poz_code, p);
  for (const p of unitPrices) byPoz.set(p.poz_code, p);

  const mk = (pozCode: string, qty: number) => {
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

  const out: NonNullable<ReturnType<typeof mk>>[] = [];
  const push = (x: ReturnType<typeof mk>) => {
    if (x) out.push(x);
  };

  if (sector === 'edas') {
    if (stage === 'excavation') {
      const sc = String(spec.soil_class || '').toLowerCase();
      push(mk(sc.includes('kaya') ? 'TEDAS-KAZI-KAY' : 'TEDAS-KAZI-OG', Number(spec.excavation_m3 || 12)));
    } else if (stage === 'foundation') {
      push(mk('TEDAS-TEMEL-BET', Number(spec.concrete_m3 || 4.5)));
    } else if (stage === 'erection') {
      if (spec.structure_type === 'concrete' || /12\/|14\/|beton/i.test(spec.tower_type)) {
        push(mk('TEDAS-DIREK-BET', 1));
      } else {
        push(mk('TEDAS-DIREK-GALV', Math.max(0.5, Number(spec.steel_kg || 1800) / 1000)));
      }
    } else if (stage === 'fittings') {
      push(mk('TEDAS-IZOL-OG', Math.max(1, Number(spec.insulator_count || 3))));
      push(mk('TEDAS-TOPRAK', 1));
    } else if (stage === 'stringing') {
      const km = Math.max(0.05, Number(spec.span_m || 120) / 1000);
      push(mk('TEDAS-TEL-OG', km * (spec.circuit_type === 'cift_devre' ? 2 : 1)));
    } else if (stage === 'completed') {
      push(mk('TEDAS-TEST-EDAS', 1));
    }
    return out;
  }

  if (sector === 'ges') {
    if (stage === 'excavation') push(mk('GES-TESVIYE', Number(spec.excavation_m3 || 80)));
    else if (stage === 'foundation') push(mk('GES-KAZIK-TEMEL', Math.max(10, Number(spec.concrete_m3 || 40))));
    else if (stage === 'erection') push(mk('GES-KONSTRUKSIYON', Math.max(1, Number(spec.steel_kg || 12000) / 1000)));
    else if (stage === 'fittings') push(mk('GES-INVERTOR-PANO', Math.max(1, Number(spec.insulator_count || 2))));
    else if (stage === 'stringing') push(mk('GES-DC-AC-KABLO', Math.max(0.2, Number(spec.span_m || 600) / 1000)));
    else if (stage === 'completed') push(mk('GES-TEST-KABUL', 1));
    return out;
  }

  if (sector === 'res') {
    if (stage === 'excavation') push(mk('RES-KAZI-PLAT', Number(spec.excavation_m3 || 650)));
    else if (stage === 'foundation') {
      push(mk('RES-TEMEL-BETON', Number(spec.concrete_m3 || 420)));
      push(mk('RES-TEMEL-DEMIR', Number(spec.rebar_kg || 48000) / 1000));
    } else if (stage === 'erection') push(mk('RES-TURBIN-MONTAJ', Math.max(10, Number(spec.steel_kg || 260000) / 1000)));
    else if (stage === 'fittings') push(mk('RES-OG-HUCRE', 1));
    else if (stage === 'stringing') push(mk('RES-RING-KABLO', Math.max(0.2, Number(spec.span_m || 450) / 1000)));
    else if (stage === 'completed') push(mk('RES-TEST-KABUL', 1));
    return out;
  }

  return computeTeiasStageEntries(spec, stage, unitPrices);
}

/** Tüm sektörler için montaj alt aşamasının oransal hakediş satırlarını hesaplar. */
export function computeSectorErectionSubStageEntries(
  sector: ProjectSectorType,
  spec: PoleSpec,
  subStageKey: ErectionSubStageKey,
  unitPrices: UnitPriceRow[]
) {
  if (sector === 'enh' || sector === 'tm') {
    return computeErectionSubStageEntries(spec, subStageKey, unitPrices);
  }
  const tpl = getSectorTemplate(sector);
  const sub = tpl.erection_sub_stages.find((s) => s.key === subStageKey);
  if (!sub) return [];
  const ratio = sub.weight_pct / 100;
  const baseLines = computeSectorStageEntries(sector, spec, 'erection', unitPrices);
  return baseLines.map((ln) => {
    const qty = Math.round(ln.qty * ratio * 1000) / 1000;
    const total = Math.round(qty * ln.unit_price * 100) / 100;
    return {
      ...ln,
      item_name: `${ln.item_name} · ${sub.label} (%${sub.weight_pct})`,
      qty,
      total_amount: total,
    };
  });
}

/** Sektöre özel ana aşama veya montaj alt aşaması Türkçe etiketini döndürür. */
export function getSectorStageLabel(projectType: string | null | undefined, stage: string): string {
  const tpl = getSectorTemplate(projectType);
  if ((tpl.stage_labels as Record<string, string>)[stage]) {
    return (tpl.stage_labels as Record<string, string>)[stage];
  }
  const sub = tpl.erection_sub_stages.find((s) => s.key === stage);
  if (sub) return `${tpl.stage_labels.erection} · ${sub.label} (%${sub.weight_pct})`;
  return getStageLabelTr(stage);
}
