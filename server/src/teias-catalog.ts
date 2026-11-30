/**
 * TEİAŞ Resmi Enerji İletim Hattı (ENH) Direk Kataloğu
 * Kaynak: https://www.teias.gov.tr/enerji-iletim-hatti-proje-dokumanlari
 *
 * Kapsanan Resmi Onaylı Seriler:
 *  1) PA1  — 154 kV Tek Devre 1272 MCM (Pheasant) (%3,5 Galvanizli)
 *  2) 2FA1 — 154 kV Çift Devre 2x1272 MCM (Pheasant) (%3,5 Galvanizli)
 *  3) CPA  — 170/154 kV Kompakt Çift Devre 2x1272 MCM (Pheasant) (26.09.2025 onaylı)
 *  4) 3PA1 — 400 kV Tek Devre 3B 1272 MCM (Pheasant) (3'lü Demet)
 *  5) 2PA1 — 400 kV Çift Devre 3B 1272 MCM (Pheasant) (Çift Devre 3'lü Demet)
 */

export type TeiasSeriesId = 'PA1' | '2FA1' | 'CPA' | '3PA1' | '2PA1';

export type TeiasSoilClass =
  | 'iyi_zemin'
  | 'normal_zemin'
  | 'zayif_zemin'
  | 'kaya_zemin'
  | 'mikro_kazik'
  | 'radye';

export const TEIAS_SOIL_LABELS: Record<TeiasSoilClass, string> = {
  iyi_zemin: 'İyi Zemin',
  normal_zemin: 'Normal Zemin',
  zayif_zemin: 'Zayıf Zemin',
  kaya_zemin: 'Kaya Zemin',
  mikro_kazik: 'Mikro Kazık',
  radye: 'Radye Temel',
};

export interface TeiasTowerUsage {
  role_tr: string;
  pole_function: 'tasiyici' | 'durdurucu' | 'kose_durdurucu' | 'nihayet';
  max_angle_grad: number;
  ruling_span_m: number;
  wind_span_m: { II: number; III: number; IV: number };
  weight_span_m: { II: number; III: number; IV: number };
  uplift_span_m?: number;
}

export interface TeiasTowerSpecRow {
  series: TeiasSeriesId;
  code: string;
  label: string;
  voltage_kv: string;
  circuit_type: 'tek_devre' | 'cift_devre';
  conductor_type: string;
  bundle_count: number;
  usage: TeiasTowerUsage;
  /** Gövde uzatması (m) -> Gövde ağırlığı (kg) */
  body_weights_kg: Record<number, number>;
  /** 1 ayak ağırlığı (kg), ayak boyu 1..9 m (düşük gövde / yüksek gövde bandı) */
  leg_weights_kg: {
    standard: Record<number, number>; // genelde -6..+9 gövdeler
    tall?: Record<number, number>;    // +12..+15 gövdeler
    extra?: Record<number, number>;   // +21..+27 gövdeler
  };
  /** 1 ayaklık stub ağırlığı (kg) zemin sınıfına göre (4 ayak için ×4 eklenir) */
  stub_weights_kg: Partial<Record<TeiasSoilClass, number>>;
  /** Zayıf zemin temeli uygulanabilir mi? (2PD1/2PE1/2PF1 için false) */
  weak_soil_allowed?: boolean;
}

export interface TeiasSeriesInfo {
  id: TeiasSeriesId;
  name: string;
  voltage_kv: string;
  circuit_type: 'tek_devre' | 'cift_devre';
  conductor_type: string;
  bundle_count: number;
  approved_date: string;
  source_url: string;
}

export const TEIAS_SERIES: TeiasSeriesInfo[] = [
  {
    id: 'PA1',
    name: 'PA1 Serisi — 154 kV Tek Devre 1272 MCM (Pheasant)',
    voltage_kv: '154 kV',
    circuit_type: 'tek_devre',
    conductor_type: '1272 MCM Pheasant',
    bundle_count: 1,
    approved_date: '12.10.2022',
    source_url: 'https://www.teias.gov.tr/enerji-iletim-hatti-proje-dokumanlari',
  },
  {
    id: '2FA1',
    name: '2FA1 Serisi — 154 kV Çift Devre 2x1272 MCM (Pheasant)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant',
    bundle_count: 1,
    approved_date: '12.10.2022',
    source_url: 'https://www.teias.gov.tr/enerji-iletim-hatti-proje-dokumanlari',
  },
  {
    id: 'CPA',
    name: 'CPA Serisi — 170/154 kV Kompakt Çift Devre 2x1272 MCM (Pheasant)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant (Kompakt)',
    bundle_count: 1,
    approved_date: '26.09.2025',
    source_url: 'https://www.teias.gov.tr/enerji-iletim-hatti-proje-dokumanlari',
  },
  {
    id: '3PA1',
    name: '3PA1 Serisi — 400 kV Tek Devre 3B 1272 MCM (Pheasant)',
    voltage_kv: '380 kV',
    circuit_type: 'tek_devre',
    conductor_type: '3B 1272 MCM Pheasant (3x Demet)',
    bundle_count: 3,
    approved_date: '20.10.2021',
    source_url: 'https://www.teias.gov.tr/enerji-iletim-hatti-proje-dokumanlari',
  },
  {
    id: '2PA1',
    name: '2PA1 Serisi — 400 kV Çift Devre 3B 1272 MCM (Pheasant)',
    voltage_kv: '380 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x3B 1272 MCM Pheasant (Çift Devre 3x Demet)',
    bundle_count: 3,
    approved_date: '16.01.2022',
    source_url: 'https://www.teias.gov.tr/enerji-iletim-hatti-proje-dokumanlari',
  },
];

// Ortak TEİAŞ kullanım koşulları (PA1, 2FA1, 3PA1, 2PA1 revize direkleri)
const USAGE_A: TeiasTowerUsage = {
  role_tr: 'Hafif Taşıyıcı Direk (0–2 Grad)',
  pole_function: 'tasiyici',
  max_angle_grad: 2,
  ruling_span_m: 400,
  wind_span_m: { II: 400, III: 400, IV: 400 },
  weight_span_m: { II: 710, III: 600, IV: 430 },
};
const USAGE_B: TeiasTowerUsage = {
  role_tr: 'Ağır Taşıyıcı Direk (0–4 Grad)',
  pole_function: 'tasiyici',
  max_angle_grad: 4,
  ruling_span_m: 400,
  wind_span_m: { II: 550, III: 550, IV: 550 },
  weight_span_m: { II: 1000, III: 850, IV: 610 },
};
const USAGE_D: TeiasTowerUsage = {
  role_tr: 'Durdurucu / Açıda Durdurucu (0–11 Grad)',
  pole_function: 'durdurucu',
  max_angle_grad: 11,
  ruling_span_m: 400,
  wind_span_m: { II: 550, III: 550, IV: 550 },
  weight_span_m: { II: 1180, III: 1000, IV: 720 },
  uplift_span_m: -400,
};
const USAGE_E: TeiasTowerUsage = {
  role_tr: 'Açıda Durdurucu / Köşe (0–33 Grad)',
  pole_function: 'kose_durdurucu',
  max_angle_grad: 33,
  ruling_span_m: 400,
  wind_span_m: { II: 650, III: 650, IV: 650 },
  weight_span_m: { II: 1420, III: 1200, IV: 860 },
  uplift_span_m: -500,
};
const USAGE_F: TeiasTowerUsage = {
  role_tr: 'Ağır Köşe Durdurucu / Nihayet (0–66 / 50 Grad)',
  pole_function: 'nihayet',
  max_angle_grad: 66,
  ruling_span_m: 400,
  wind_span_m: { II: 650, III: 650, IV: 650 },
  weight_span_m: { II: 1540, III: 1300, IV: 940 },
  uplift_span_m: -500,
};

export const TEIAS_TOWER_CATALOG: TeiasTowerSpecRow[] = [
  // ===================== 1. PA1 SERİSİ (154 kV TEK DEVRE) =====================
  {
    series: 'PA1',
    code: 'PA1',
    label: 'PA1 — Hafif Taşıyıcı (154 kV Tek Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'tek_devre',
    conductor_type: '1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_A,
    body_weights_kg: { 0: 4164, 3: 5007, 6: 5797, 9: 6138, 12: 7148, 15: 8222 },
    leg_weights_kg: {
      standard: { 1: 48, 2: 68, 3: 104, 4: 154, 5: 208, 6: 261 },
      tall: { 1: 76, 2: 120, 3: 167, 4: 206, 5: 254, 6: 369, 7: 420 },
    },
    stub_weights_kg: { iyi_zemin: 63, normal_zemin: 63, zayif_zemin: 60, kaya_zemin: 63, mikro_kazik: 42 },
  },
  {
    series: 'PA1',
    code: 'PB1',
    label: 'PB1 — Ağır Taşıyıcı (154 kV Tek Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'tek_devre',
    conductor_type: '1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_B,
    body_weights_kg: { 0: 4371, 3: 5268, 6: 6082, 9: 6455, 12: 7577, 15: 8654, 21: 11184, 27: 13926 },
    leg_weights_kg: {
      standard: { 1: 52, 2: 74, 3: 114, 4: 164, 5: 226, 6: 279 },
      tall: { 1: 88, 2: 125, 3: 183, 4: 221, 5: 271, 6: 392, 7: 447 },
      extra: { 1: 114, 2: 171, 3: 209, 4: 325, 5: 366, 6: 500, 7: 492 },
    },
    stub_weights_kg: { iyi_zemin: 78, normal_zemin: 78, zayif_zemin: 75, kaya_zemin: 78, mikro_kazik: 51 },
  },
  {
    series: 'PA1',
    code: 'PD1',
    label: 'PD1 — Durdurucu 0–11°G (154 kV Tek Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'tek_devre',
    conductor_type: '1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_D,
    body_weights_kg: { 0: 7211, 3: 8820, 6: 10118, 9: 10690, 12: 12463, 15: 14556 },
    leg_weights_kg: {
      standard: { 1: 131, 2: 156, 3: 207, 4: 302, 5: 386, 6: 417, 7: 483 },
      tall: { 1: 195, 2: 233, 3: 322, 4: 402, 5: 532, 6: 560, 7: 641, 8: 771, 9: 927 },
    },
    stub_weights_kg: { iyi_zemin: 161, normal_zemin: 161, zayif_zemin: 151, kaya_zemin: 153, mikro_kazik: 114 },
  },
  {
    series: 'PA1',
    code: 'PE1',
    label: 'PE1 — Köşe Durdurucu 0–33°G (154 kV Tek Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'tek_devre',
    conductor_type: '1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_E,
    body_weights_kg: { 0: 7904, 3: 9545, 6: 10849, 9: 11780, 12: 13953, 15: 15220, 21: 20360, 27: 25555 },
    leg_weights_kg: {
      standard: { 1: 183, 2: 228, 3: 278, 4: 401, 5: 506, 6: 555, 7: 666 },
      tall: { 1: 213, 2: 248, 3: 341, 4: 423, 5: 553, 6: 591, 7: 670, 8: 788, 9: 961 },
      extra: { 1: 287, 2: 330, 3: 423, 4: 553, 5: 700, 6: 698, 7: 782, 8: 953, 9: 1045 },
    },
    stub_weights_kg: { iyi_zemin: 188, normal_zemin: 188, zayif_zemin: 173, kaya_zemin: 188, mikro_kazik: 130 },
  },
  {
    series: 'PA1',
    code: 'PF1',
    label: 'PF1 (ND) — Ağır Köşe / Nihayet (154 kV Tek Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'tek_devre',
    conductor_type: '1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_F,
    body_weights_kg: { 0: 10711, 3: 12914, 6: 14307, 9: 15001, 12: 17702, 15: 20015, 21: 22602, 27: 28301 },
    leg_weights_kg: {
      standard: { 1: 222, 2: 279, 3: 356, 4: 460, 5: 560, 6: 675, 7: 830 },
      tall: { 1: 271, 2: 327, 3: 400, 4: 517, 5: 622, 6: 708, 7: 814, 8: 991, 9: 1201 },
      extra: { 1: 389, 2: 430, 3: 518, 4: 695, 5: 795, 6: 932, 7: 1034, 8: 1104, 9: 1348 },
    },
    stub_weights_kg: { iyi_zemin: 239, normal_zemin: 239, zayif_zemin: 220, kaya_zemin: 239, mikro_kazik: 176 },
  },

  // ===================== 2. 2FA1 SERİSİ (154 kV ÇİFT DEVRE) =====================
  {
    series: '2FA1',
    code: '2FA1',
    label: '2FA1 — Hafif Taşıyıcı (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_A,
    body_weights_kg: { 0: 6984, 3: 8160, 6: 9115, 9: 9693, 12: 11294, 15: 12355 },
    leg_weights_kg: {
      standard: { 1: 107, 2: 139, 3: 198, 4: 258, 5: 331, 6: 400 },
      tall: { 1: 131, 2: 181, 3: 239, 4: 305, 5: 380, 6: 495, 7: 558 },
    },
    stub_weights_kg: { iyi_zemin: 93, normal_zemin: 93, zayif_zemin: 86, kaya_zemin: 93, mikro_kazik: 59 },
  },
  {
    series: '2FA1',
    code: '2FB1',
    label: '2FB1 — Ağır Taşıyıcı (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_B,
    body_weights_kg: { 0: 7782, 3: 8985, 6: 10209, 9: 10804, 12: 12708, 15: 14554, 21: 19646, 27: 25323 },
    leg_weights_kg: {
      standard: { 1: 111, 2: 143, 3: 218, 4: 282, 5: 336, 6: 437 },
      tall: { 1: 160, 2: 207, 3: 285, 4: 315, 5: 405, 6: 546, 7: 611 },
      extra: { 1: 272, 2: 367, 3: 416, 4: 464, 5: 608, 6: 805, 7: 754 },
    },
    stub_weights_kg: { iyi_zemin: 102, normal_zemin: 102, zayif_zemin: 94, kaya_zemin: 102, mikro_kazik: 65 },
  },
  {
    series: '2FA1',
    code: '2FD1',
    label: '2FD1 — Durdurucu 0–11°G (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_D,
    body_weights_kg: { 0: 12322, 3: 14249, 6: 16037, 9: 17583, 12: 20179, 15: 21929 },
    leg_weights_kg: {
      standard: { 1: 277, 2: 311, 3: 407, 4: 543, 5: 584, 6: 670, 7: 859 },
      tall: { 1: 254, 2: 280, 3: 349, 4: 458, 5: 576, 6: 628, 7: 704, 8: 869, 9: 1076 },
    },
    stub_weights_kg: { iyi_zemin: 189, normal_zemin: 189, zayif_zemin: 178, kaya_zemin: 189, mikro_kazik: 133 },
  },
  {
    series: '2FA1',
    code: '2FE1',
    label: '2FE1 — Köşe Durdurucu 0–33°G (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_E,
    body_weights_kg: { 0: 14073, 3: 16459, 6: 18547, 9: 20193, 12: 23203, 15: 24903, 21: 33002, 27: 39287 },
    leg_weights_kg: {
      standard: { 1: 311, 2: 386, 3: 509, 4: 621, 5: 685, 6: 838, 7: 983 },
      tall: { 1: 293, 2: 334, 3: 436, 4: 552, 5: 678, 6: 746, 7: 845, 8: 1013, 9: 1227 },
      extra: { 1: 390, 2: 416, 3: 509, 4: 650, 5: 803, 6: 895, 7: 999, 8: 1172, 9: 1468 },
    },
    stub_weights_kg: { iyi_zemin: 256, normal_zemin: 256, zayif_zemin: 235, kaya_zemin: 256, mikro_kazik: 191 },
  },
  {
    series: '2FA1',
    code: '2FN1',
    label: '2FN1 (ND) — Ağır Köşe / Nihayet (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant',
    bundle_count: 1,
    usage: USAGE_F,
    body_weights_kg: { 0: 20239, 3: 23056, 6: 24561, 9: 26204, 12: 29482, 15: 32423, 21: 37426, 27: 44469 },
    leg_weights_kg: {
      standard: { 1: 352, 2: 449, 3: 530, 4: 670, 5: 797, 6: 915, 7: 1107 },
      tall: { 1: 413, 2: 466, 3: 597, 4: 780, 5: 906, 6: 1017, 7: 1184, 8: 1340, 9: 1615 },
      extra: { 1: 575, 2: 660, 3: 771, 4: 940, 5: 1069, 6: 1280, 7: 1423, 8: 1550, 9: 1903 },
    },
    stub_weights_kg: { iyi_zemin: 444, normal_zemin: 444, zayif_zemin: 400, kaya_zemin: 444, mikro_kazik: 350 },
  },

  // ===================== 3. CPA SERİSİ (170/154 kV KOMPAKT ÇİFT DEVRE — 2025) =====================
  {
    series: 'CPA',
    code: 'CPA',
    label: 'CPA — Kompakt Hafif Taşıyıcı (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant (Kompakt)',
    bundle_count: 1,
    usage: USAGE_A,
    body_weights_kg: { '-6': 7732, '-3': 8226, 0: 8859, 3: 9769, 6: 10575, 9: 11308, 12: 12202, 15: 12984 },
    leg_weights_kg: {
      standard: { 1: 134, 2: 204, 3: 272, 4: 352 },
      tall: { 1: 155, 2: 228, 3: 304, 4: 375, 5: 478 },
    },
    stub_weights_kg: { radye: 165, iyi_zemin: 165, normal_zemin: 165, mikro_kazik: 116 },
  },
  {
    series: 'CPA',
    code: 'CPBH',
    label: 'CPBH — Kompakt Ağır Taşıyıcı 0–6°G (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant (Kompakt)',
    bundle_count: 1,
    usage: { ...USAGE_B, role_tr: 'Kompakt Ağır Taşıyıcı (0–6 Grad)', max_angle_grad: 6 },
    body_weights_kg: { '-6': 9565, '-3': 10122, 0: 10814, 3: 11846, 6: 12767, 9: 13566, 12: 14587, 15: 15766, 21: 18156, 27: 20502 },
    leg_weights_kg: {
      standard: { 1: 141, 2: 214, 3: 286, 4: 371 },
      tall: { 1: 165, 2: 250, 3: 327, 4: 416, 5: 508 },
      extra: { 1: 201, 2: 303, 3: 393, 4: 498, 5: 603, 6: 731 },
    },
    stub_weights_kg: { radye: 225, iyi_zemin: 225, normal_zemin: 225, mikro_kazik: 165 },
  },
  {
    series: 'CPA',
    code: 'CPDH',
    label: 'CPDH — Kompakt Durdurucu 0–11°G (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant (Kompakt)',
    bundle_count: 1,
    usage: USAGE_D,
    body_weights_kg: { '-6': 10131, '-3': 11339, 0: 12490, 3: 13991, 6: 15511, 9: 16702, 12: 18218, 15: 19541 },
    leg_weights_kg: {
      standard: { 1: 220, 2: 308, 3: 463, 4: 596 },
      tall: { 1: 262, 2: 385, 3: 530, 4: 664, 5: 815 },
    },
    stub_weights_kg: { radye: 296, iyi_zemin: 296, normal_zemin: 296, mikro_kazik: 231 },
  },
  {
    series: 'CPA',
    code: 'CPEH',
    label: 'CPEH — Kompakt Köşe Durdurucu 0–33°G (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant (Kompakt)',
    bundle_count: 1,
    usage: USAGE_E,
    body_weights_kg: { '-6': 11042, '-3': 12459, 0: 13736, 3: 15731, 6: 17140, 9: 18608, 12: 20298, 15: 21850, 21: 25823, 27: 29649 },
    leg_weights_kg: {
      standard: { 1: 272, 2: 390, 3: 577, 4: 745, 5: 896 },
      tall: { 1: 334, 2: 468, 3: 651, 4: 840, 5: 1003, 6: 1195 },
      extra: { 1: 336, 2: 485, 3: 674, 4: 882, 5: 1037, 6: 1181, 7: 1388 },
    },
    stub_weights_kg: { radye: 457, iyi_zemin: 457, normal_zemin: 457, mikro_kazik: 331 },
  },
  {
    series: 'CPA',
    code: 'CPFH',
    label: 'CPFH (ND) — Kompakt Ağır Köşe / Nihayet (154 kV Çift Devre)',
    voltage_kv: '154 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x1272 MCM Pheasant (Kompakt)',
    bundle_count: 1,
    usage: USAGE_F,
    body_weights_kg: { '-6': 16716, '-3': 18693, 0: 20479, 3: 22748, 6: 24643, 9: 26826, 12: 29215, 15: 32201, 21: 36828, 27: 42495 },
    leg_weights_kg: {
      standard: { 1: 334, 2: 448, 3: 597, 4: 687, 5: 884, 6: 1053 },
      tall: { 1: 401, 2: 589, 3: 744, 4: 795, 5: 1004, 6: 1141, 7: 1341, 8: 1504 },
      extra: { 1: 439, 2: 609, 3: 806, 4: 838, 5: 1089, 6: 1211, 7: 1401, 8: 1595, 9: 1776 },
    },
    stub_weights_kg: { radye: 594, iyi_zemin: 594, normal_zemin: 594, mikro_kazik: 387 },
  },

  // ===================== 4. 3PA1 SERİSİ (400 kV TEK DEVRE 3B) =====================
  {
    series: '3PA1',
    code: '3PA1',
    label: '3PA1 — Hafif Taşıyıcı (400 kV Tek Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'tek_devre',
    conductor_type: '3B 1272 MCM Pheasant (3x Demet)',
    bundle_count: 3,
    usage: USAGE_A,
    body_weights_kg: { 0: 10467, 3: 12902, 6: 13571, 9: 14537, 12: 15659, 15: 16569 },
    leg_weights_kg: {
      standard: { 1: 200, 2: 242, 3: 338, 4: 426, 5: 467, 6: 547 },
      tall: { 1: 200, 2: 242, 3: 338, 4: 426, 5: 467, 6: 547, 7: 599 },
    },
    stub_weights_kg: { iyi_zemin: 121, normal_zemin: 121, zayif_zemin: 102, kaya_zemin: 90, mikro_kazik: 74 },
  },
  {
    series: '3PA1',
    code: '3PB1',
    label: '3PB1 — Ağır Taşıyıcı (400 kV Tek Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'tek_devre',
    conductor_type: '3B 1272 MCM Pheasant (3x Demet)',
    bundle_count: 3,
    usage: USAGE_B,
    body_weights_kg: { 0: 11440, 3: 14099, 6: 14912, 9: 15929, 12: 17088, 15: 18057, 21: 21510, 27: 24184 },
    leg_weights_kg: {
      standard: { 1: 206, 2: 250, 3: 350, 4: 438, 5: 486, 6: 568 },
      tall: { 1: 206, 2: 250, 3: 350, 4: 438, 5: 486, 6: 568, 7: 624 },
    },
    stub_weights_kg: { iyi_zemin: 144, normal_zemin: 144, zayif_zemin: 122, kaya_zemin: 109, mikro_kazik: 90 },
  },
  {
    series: '3PA1',
    code: '3PD1',
    label: '3PD1 — Durdurucu 0–11°G (400 kV Tek Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'tek_devre',
    conductor_type: '3B 1272 MCM Pheasant (3x Demet)',
    bundle_count: 3,
    usage: USAGE_D,
    body_weights_kg: { 0: 18156, 3: 21287, 6: 23603, 9: 25289, 12: 27517, 15: 29216 },
    leg_weights_kg: {
      standard: { 1: 387, 2: 517, 3: 590, 4: 717, 5: 797, 6: 917, 7: 999 },
      tall: { 1: 387, 2: 517, 3: 590, 4: 717, 5: 797, 6: 917, 7: 999, 8: 1113, 9: 1200 },
    },
    stub_weights_kg: { iyi_zemin: 189, normal_zemin: 189, zayif_zemin: 162, kaya_zemin: 145, mikro_kazik: 132 },
  },
  {
    series: '3PA1',
    code: '3PE1',
    label: '3PE1 — Köşe Durdurucu 0–33°G (400 kV Tek Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'tek_devre',
    conductor_type: '3B 1272 MCM Pheasant (3x Demet)',
    bundle_count: 3,
    usage: USAGE_E,
    body_weights_kg: { 0: 20277, 3: 24063, 6: 27410, 9: 29398, 12: 32145, 15: 33989, 21: 39246, 27: 43947 },
    leg_weights_kg: {
      standard: { 1: 470, 2: 635, 3: 719, 4: 880, 5: 977, 6: 1123, 7: 1221 },
      tall: { 1: 470, 2: 635, 3: 719, 4: 880, 5: 977, 6: 1123, 7: 1221, 8: 1365, 9: 1470 },
    },
    stub_weights_kg: { iyi_zemin: 314, normal_zemin: 314, zayif_zemin: 272, kaya_zemin: 262, mikro_kazik: 226 },
  },
  {
    series: '3PA1',
    code: '3PF1',
    label: '3PF1 (ND) — Ağır Köşe / Nihayet (400 kV Tek Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'tek_devre',
    conductor_type: '3B 1272 MCM Pheasant (3x Demet)',
    bundle_count: 3,
    usage: USAGE_F,
    body_weights_kg: { 0: 24495, 3: 28808, 6: 32527, 9: 34790, 12: 38175, 15: 40574, 21: 47057, 27: 52732 },
    leg_weights_kg: {
      standard: { 1: 566, 2: 762, 3: 869, 4: 1082, 5: 1196, 6: 1381, 7: 1509 },
      tall: { 1: 566, 2: 762, 3: 869, 4: 1082, 5: 1196, 6: 1381, 7: 1509, 8: 1691, 9: 1817 },
    },
    stub_weights_kg: { iyi_zemin: 569, normal_zemin: 569, zayif_zemin: 520, kaya_zemin: 479, mikro_kazik: 390 },
  },

  // ===================== 5. 2PA1 SERİSİ (400 kV ÇİFT DEVRE 3B) =====================
  {
    series: '2PA1',
    code: '2PA1',
    label: '2PA1 — Hafif Taşıyıcı (400 kV Çift Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x3B 1272 MCM Pheasant',
    bundle_count: 3,
    usage: USAGE_A,
    body_weights_kg: { 0: 23692, 3: 26569, 6: 28269, 9: 30124, 12: 31597, 15: 33740 },
    leg_weights_kg: {
      standard: { 1: 455, 2: 521, 3: 650, 4: 735, 5: 834, 6: 994 },
      tall: { 1: 455, 2: 521, 3: 650, 4: 735, 5: 834, 6: 994, 7: 1116 },
    },
    stub_weights_kg: { iyi_zemin: 251, normal_zemin: 246, zayif_zemin: 219, kaya_zemin: 251, mikro_kazik: 152 },
  },
  {
    series: '2PA1',
    code: '2PB1',
    label: '2PB1 — Ağır Taşıyıcı (400 kV Çift Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x3B 1272 MCM Pheasant',
    bundle_count: 3,
    usage: USAGE_B,
    body_weights_kg: { 0: 26385, 3: 29574, 6: 31945, 9: 33823, 12: 35325, 15: 37305, 21: 42298, 27: 47527 },
    leg_weights_kg: {
      standard: { 1: 510, 2: 579, 3: 691, 4: 785, 5: 898, 6: 1033 },
      tall: { 1: 510, 2: 579, 3: 691, 4: 785, 5: 898, 6: 1033, 7: 1167 },
      extra: { 1: 527, 2: 603, 3: 722, 4: 821, 5: 946, 6: 1081, 7: 1226 },
    },
    stub_weights_kg: { iyi_zemin: 337, normal_zemin: 317, zayif_zemin: 307, kaya_zemin: 337, mikro_kazik: 271 },
  },
  {
    series: '2PA1',
    code: '2PD1',
    label: '2PD1 — Durdurucu 0–11°G (400 kV Çift Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x3B 1272 MCM Pheasant',
    bundle_count: 3,
    usage: USAGE_D,
    body_weights_kg: { 0: 67806, 3: 74514, 6: 79320, 9: 83000, 12: 87622, 15: 91854 },
    leg_weights_kg: {
      standard: { 1: 834, 2: 1026, 3: 1360, 4: 1528, 5: 1873, 6: 2123, 7: 2414 },
      tall: { 1: 834, 2: 1026, 3: 1360, 4: 1528, 5: 1873, 6: 2123, 7: 2414, 8: 2697, 9: 2932 },
    },
    stub_weights_kg: { iyi_zemin: 1030, normal_zemin: 1030, kaya_zemin: 1030, mikro_kazik: 760 },
    weak_soil_allowed: false,
  },
  {
    series: '2PA1',
    code: '2PE1',
    label: '2PE1 — Köşe Durdurucu 0–33°G (400 kV Çift Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x3B 1272 MCM Pheasant',
    bundle_count: 3,
    usage: USAGE_E,
    body_weights_kg: { 0: 69581, 3: 75979, 6: 80535, 9: 84887, 12: 89621, 15: 94157, 21: 108297, 27: 117962 },
    leg_weights_kg: {
      standard: { 1: 850, 2: 1060, 3: 1390, 4: 1580, 5: 1930, 6: 2200, 7: 2500 },
      tall: { 1: 850, 2: 1060, 3: 1390, 4: 1580, 5: 1930, 6: 2200, 7: 2500, 8: 2810, 9: 3050 },
    },
    stub_weights_kg: { iyi_zemin: 1130, normal_zemin: 1130, kaya_zemin: 1130, mikro_kazik: 830 },
    weak_soil_allowed: false,
  },
  {
    series: '2PA1',
    code: '2PF1',
    label: '2PF1 (ND) — Ağır Köşe / Nihayet (400 kV Çift Devre 3B)',
    voltage_kv: '380 kV',
    circuit_type: 'cift_devre',
    conductor_type: '2x3B 1272 MCM Pheasant',
    bundle_count: 3,
    usage: USAGE_F,
    body_weights_kg: { 0: 81253, 3: 88615, 6: 93572, 9: 97973, 12: 102967, 15: 108274, 21: 119629, 27: 130693 },
    leg_weights_kg: {
      standard: { 1: 912, 2: 1132, 3: 1516, 4: 1706, 5: 2089, 6: 2287, 7: 2726 },
      tall: { 1: 912, 2: 1132, 3: 1516, 4: 1706, 5: 2089, 6: 2287, 7: 2726, 8: 2993, 9: 3305 },
    },
    stub_weights_kg: { iyi_zemin: 1272, normal_zemin: 1151, kaya_zemin: 1272, mikro_kazik: 960 },
    weak_soil_allowed: false,
  },
];

/** Direk tip kodunu (örn. "PE1+6", "PA+3", "2FN1+12", "CPBH+9") katalog satırına eşler. */
export function findTeiasTowerByCode(rawTowerType: string): TeiasTowerSpecRow | null {
  const clean = String(rawTowerType || '').toUpperCase().trim();
  if (!clean) return null;
  const base = clean.replace(/[+-]\d+(?:\.\d+)?.*$/, '').replace(/\s*\(.*?\)\s*/g, '').trim();

  // Doğrudan eşleşme
  const exact = TEIAS_TOWER_CATALOG.find((t) => t.code.toUpperCase() === base);
  if (exact) return exact;

  // Kısa DTL kodları (PA -> PA1, PB -> PB1, PD -> PD1, PE -> PE1, PF -> PF1, KD -> PE1, D -> PD1, N -> PF1)
  const aliasMap: Record<string, string> = {
    PA: 'PA1',
    PB: 'PB1',
    PD: 'PD1',
    PE: 'PE1',
    PF: 'PF1',
    KD: 'PE1',
    D: 'PD1',
    N: 'PF1',
    '2FA': '2FA1',
    '2FB': '2FB1',
    '2FD': '2FD1',
    '2FE': '2FE1',
    '2FN': '2FN1',
    '3PA': '3PA1',
    '3PB': '3PB1',
    '3PD': '3PD1',
    '3PE': '3PE1',
    '3PF': '3PF1',
    '2PA': '2PA1',
    '2PB': '2PB1',
    '2PD': '2PD1',
    '2PE': '2PE1',
    '2PF': '2PF1',
  };
  if (aliasMap[base]) {
    return TEIAS_TOWER_CATALOG.find((t) => t.code === aliasMap[base]) || null;
  }
  return null;
}

/** "A:2 / B:3 / C:2 / D:4" veya [2,3,2,4] formatındaki ayak boylarını (m) ayrıştırır. */
export function parseLegExtensions(legExt: string | number[]): number[] {
  if (Array.isArray(legExt)) {
    return legExt.slice(0, 4).map((n) => Math.max(0, Math.min(9, Math.round(Number(n) || 0))));
  }
  const nums = String(legExt || '')
    .match(/\d+(?:\.\d+)?/g)
    ?.map((s) => Math.max(0, Math.min(9, Math.round(Number(s) || 0))));
  if (!nums || nums.length === 0) return [0, 0, 0, 0];
  while (nums.length < 4) nums.push(nums[nums.length - 1] || 0);
  return nums.slice(0, 4);
}

/**
 * TEİAŞ resmi onaylı ağırlık formülü:
 *   Toplam (kg) = Gövde Ağırlığı + 4 Ayak Ağırlığı + 4 × Stub Ağırlığı
 */
export function calculateTeiasTowerWeightKg(params: {
  towerType: string;
  bodyExtM: number;
  legExt?: string | number[];
  soilClass?: string;
}): {
  matched: boolean;
  towerCode: string;
  series: TeiasSeriesId | null;
  body_kg: number;
  legs_kg: number;
  stubs_kg: number;
  total_kg: number;
  matched_body_ext: number;
  weak_soil_warning?: string;
} | null {
  const row = findTeiasTowerByCode(params.towerType);
  if (!row) return null;

  const availExts = Object.keys(row.body_weights_kg)
    .map(Number)
    .sort((a, b) => a - b);
  let bestExt = availExts[0];
  let bestDiff = Math.abs(bestExt - params.bodyExtM);
  for (const e of availExts) {
    const d = Math.abs(e - params.bodyExtM);
    if (d < bestDiff) {
      bestDiff = d;
      bestExt = e;
    }
  }

  const bodyKg = row.body_weights_kg[bestExt] || 0;
  const legTable =
    bestExt >= 21 && row.leg_weights_kg.extra
      ? row.leg_weights_kg.extra
      : bestExt >= 12 && row.leg_weights_kg.tall
        ? row.leg_weights_kg.tall
        : row.leg_weights_kg.standard;

  const legLens = parseLegExtensions(params.legExt || '');
  let legsKg = 0;
  for (const len of legLens) {
    if (len > 0) {
      legsKg += legTable[len] || 0;
    }
  }

  const soilMap: Record<string, TeiasSoilClass> = {
    iyi_zemin: 'iyi_zemin',
    normal_zemin: 'normal_zemin',
    zayif_zemin: 'zayif_zemin',
    kaya_zemin: 'kaya_zemin',
    mikro_kazik: 'mikro_kazik',
    radye: 'radye',
    // Eski zemin sınıflarıyla uyumluluk
    toprak: 'normal_zemin',
    kusku: 'iyi_zemin',
    kaya: 'kaya_zemin',
    bataklik: 'zayif_zemin',
  };
  const soilKey: TeiasSoilClass = soilMap[String(params.soilClass || 'normal_zemin').toLowerCase()] || 'normal_zemin';
  const stubSingle =
    row.stub_weights_kg[soilKey] ??
    row.stub_weights_kg.normal_zemin ??
    row.stub_weights_kg.radye ??
    row.stub_weights_kg.iyi_zemin ??
    0;
  const stubsKg = stubSingle * 4;

  return {
    matched: true,
    towerCode: row.code,
    series: row.series,
    body_kg: bodyKg,
    legs_kg: legsKg,
    stubs_kg: stubsKg,
    total_kg: bodyKg + legsKg + stubsKg,
    matched_body_ext: bestExt,
    weak_soil_warning:
      soilKey === 'zayif_zemin' && row.weak_soil_allowed === false
        ? `${row.code} direğinde TEİAŞ standardına göre zayıf zemin temeli uygulanmaz (Mikro Kazık / Normal Zemin seçin).`
        : undefined,
  };
}
