// Keşif (BOQ) + DTL + Direk Tipi Özeti — biçimlendirilmiş ve dinamik formüllü Excel (.xlsx) üretici
import ExcelJS from 'exceljs';
import type { DtlHeader, DtlRow } from './dtl-parser';
import { normalizeTowerType } from './tower-types';

export interface KesifExportItem {
  item_name: string;
  unit: string;
  qty: number;
  unit_price: number;
  notes?: string;
}

export interface KesifExcelInput {
  projectName: string;
  header: DtlHeader;
  fileName?: string | null;
  updatedAt?: string | Date | null;
  items: KesifExportItem[];
  dtlRows: DtlRow[];
}

const COLORS = {
  navy: 'FF1E3A5F',
  navyLight: 'FFE8EEF5',
  slateHeader: 'FF334155',
  zebra: 'FFF8FAFC',
  white: 'FFFFFFFF',
  border: 'FFCBD5E1',
  borderDark: 'FF64748B',
  totalBg: 'FFE2E8F0',
  grandBg: 'FF1E3A5F',
  accentText: 'FF0F172A',
  mutedText: 'FF475569',
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: COLORS.border } },
  left: { style: 'thin', color: { argb: COLORS.border } },
  bottom: { style: 'thin', color: { argb: COLORS.border } },
  right: { style: 'thin', color: { argb: COLORS.border } },
};

const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'medium', color: { argb: COLORS.navy } },
  left: { style: 'thin', color: { argb: COLORS.border } },
  bottom: { style: 'double', color: { argb: COLORS.navy } },
  right: { style: 'thin', color: { argb: COLORS.border } },
};

function styleHeaderRow(row: ExcelJS.Row, colCount: number) {
  row.height = 28;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.white } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.navy } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  }
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function buildKesifWorkbookBuffer(input: KesifExcelInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PTYP';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const hasDtl = input.dtlRows.length > 0;
  const dtlLastRow = input.dtlRows.length + 1; // 1. satır başlık, 2..N+1 veri

  // =========================================================================
  // SAYFA 1: KEŞİF ÖZETİ (BOQ)
  // =========================================================================
  const ws = wb.addWorksheet('Keşif Özeti', {
    views: [{ state: 'frozen', ySplit: 9 }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
    },
  });

  ws.columns = [
    { key: 'seq', width: 18 },
    { key: 'name', width: 46 },
    { key: 'unit', width: 10 },
    { key: 'qty', width: 15 },
    { key: 'price', width: 20 },
    { key: 'amount', width: 20 },
    { key: 'notes', width: 46 },
  ];

  // Satır 1: Ana başlık banner
  ws.mergeCells('A1:G1');
  const titleCell = ws.getCell('A1');
  titleCell.value = `PROJE KEŞİF VE METRAJ CETVELİ (BOQ) — ${input.projectName}`;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: COLORS.white } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.navy } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 34;

  // Satır 2: Boşluk
  ws.getRow(2).height = 8;

  // Satır 3-7: Proje bilgi bloğu (sol ve sağ blok)
  const updatedStr = input.updatedAt ? new Date(input.updatedAt).toLocaleString('tr-TR') : new Date().toLocaleString('tr-TR');
  const infoPairs: [string, string | ExcelJS.CellFormulaValue, string, string | number | ExcelJS.CellFormulaValue][] = [
    ['Proje', input.projectName, 'Kaynak Belge', input.fileName || '—'],
    ['Hat / Güzergah', input.header.line_name || input.header.title || '—', 'Üretim Tarihi', updatedStr],
    ['Gerilim', input.header.voltage_kv || '—', 'Toplam Direk', hasDtl ? { formula: `COUNTA(DTL!B2:B${dtlLastRow})` } : 0],
    [
      'İletken',
      input.header.conductor || '—',
      'Hat Uzunluğu (km)',
      hasDtl ? { formula: `ROUND(SUM(DTL!G2:G${dtlLastRow})/1000, 3)` } : 0,
    ],
    ['Notlar', input.header.notes || '—', 'Kalem Sayısı', input.items.length],
  ];

  infoPairs.forEach(([l1, v1, l2, v2], idx) => {
    const rNum = 3 + idx;
    const row = ws.getRow(rNum);
    row.height = 20;

    ws.mergeCells(`B${rNum}:D${rNum}`);
    ws.mergeCells(`F${rNum}:G${rNum}`);

    const cL1 = ws.getCell(`A${rNum}`);
    const cV1 = ws.getCell(`B${rNum}`);
    const cL2 = ws.getCell(`E${rNum}`);
    const cV2 = ws.getCell(`F${rNum}`);

    cL1.value = l1;
    cV1.value = v1;
    cL2.value = l2;
    cV2.value = v2;

    for (const c of [cL1, cL2]) {
      c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.navy } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.navyLight } };
      c.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    }
    for (const c of [cV1, cV2]) {
      c.font = { name: 'Calibri', size: 10, color: { argb: COLORS.accentText } };
      c.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    }
    if (rNum === 6) {
      cV2.numFmt = '#,##0.000 "km"';
    } else if (rNum === 5 || rNum === 7) {
      cV2.numFmt = '#,##0';
    }

    for (let col = 1; col <= 7; col++) {
      row.getCell(col).border = THIN_BORDER;
    }
  });

  // Satır 8: Boşluk
  ws.getRow(8).height = 10;

  // Satır 9: Tablo başlığı
  const headerRowNum = 9;
  const headerRow = ws.getRow(headerRowNum);
  headerRow.values = ['Sıra', 'İş Kalemi', 'Birim', 'Miktar', 'Birim Fiyat (₺)', 'Tutar (₺)', 'Açıklama / Hesap Dayanağı'];
  styleHeaderRow(headerRow, 7);

  // Kalem satırları (Satır 10..)
  const firstItemRow = headerRowNum + 1;
  input.items.forEach((it, idx) => {
    const rNum = firstItemRow + idx;
    const qty = Number(it.qty) || 0;
    const price = Number(it.unit_price) || 0;
    const row = ws.getRow(rNum);
    row.height = 22;

    row.getCell(1).value = idx + 1;
    row.getCell(2).value = it.item_name;
    row.getCell(3).value = it.unit || 'adet';
    row.getCell(4).value = qty;
    row.getCell(5).value = price;
    row.getCell(6).value = { formula: `ROUND(D${rNum}*E${rNum}, 2)`, result: Math.round(qty * price * 100) / 100 };
    row.getCell(7).value = it.notes || '';

    const bg = idx % 2 === 1 ? COLORS.zebra : COLORS.white;
    for (let c = 1; c <= 7; c++) {
      const cell = row.getCell(c);
      cell.font = { name: 'Calibri', size: 10, color: { argb: COLORS.accentText } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      cell.border = THIN_BORDER;
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 1 || c === 3 ? 'center' : c >= 4 && c <= 6 ? 'right' : 'left',
        wrapText: c === 2 || c === 7,
      };
    }
    row.getCell(4).numFmt = '#,##0.##';
    row.getCell(5).numFmt = '#,##0.00 "₺"';
    row.getCell(6).numFmt = '#,##0.00 "₺"';
    row.getCell(6).font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.accentText } };
    row.getCell(7).font = { name: 'Calibri', size: 9.5, color: { argb: COLORS.mutedText } };
  });

  const lastItemRow = Math.max(firstItemRow, firstItemRow + input.items.length - 1);
  const rawSubtotal = input.items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unit_price) || 0), 0);
  const roundedSub = Math.round(rawSubtotal * 100) / 100;
  const roundedKdv = Math.round(roundedSub * 0.2 * 100) / 100;

  // Ara Toplam (KDV Hariç)
  const subRowNum = firstItemRow + input.items.length;
  const subRow = ws.getRow(subRowNum);
  subRow.height = 24;
  ws.mergeCells(`A${subRowNum}:E${subRowNum}`);
  subRow.getCell(1).value = 'ARA TOPLAM (KDV Hariç)';
  subRow.getCell(6).value = input.items.length > 0
    ? { formula: `SUM(F${firstItemRow}:F${lastItemRow})`, result: roundedSub }
    : 0;
  subRow.getCell(7).value = 'Birim fiyatları girince otomatik güncellenir';
  for (let c = 1; c <= 7; c++) {
    const cell = subRow.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.totalBg } };
    cell.border = THIN_BORDER;
    cell.font = { name: 'Calibri', size: 10.5, bold: c <= 6, color: { argb: c === 7 ? COLORS.mutedText : COLORS.accentText } };
    cell.alignment = { vertical: 'middle', horizontal: c === 1 || c === 6 ? 'right' : 'left' };
  }
  subRow.getCell(6).numFmt = '#,##0.00 "₺"';

  // KDV (%20 — oran E hücresinde düzenlenebilir)
  const kdvRowNum = subRowNum + 1;
  const kdvRow = ws.getRow(kdvRowNum);
  kdvRow.height = 22;
  ws.mergeCells(`A${kdvRowNum}:D${kdvRowNum}`);
  kdvRow.getCell(1).value = 'KDV ORANI / TUTARI';
  kdvRow.getCell(5).value = 0.2;
  kdvRow.getCell(5).numFmt = '0%';
  kdvRow.getCell(6).value = { formula: `ROUND(F${subRowNum}*E${kdvRowNum}, 2)`, result: roundedKdv };
  kdvRow.getCell(7).value = 'KDV oranını E hücresinden değiştirebilirsiniz';
  for (let c = 1; c <= 7; c++) {
    const cell = kdvRow.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.zebra } };
    cell.border = THIN_BORDER;
    cell.font = { name: 'Calibri', size: 10, bold: c === 5 || c === 6, color: { argb: c === 7 ? COLORS.mutedText : COLORS.accentText } };
    cell.alignment = { vertical: 'middle', horizontal: c === 1 || c === 5 || c === 6 ? 'right' : 'left' };
  }
  kdvRow.getCell(6).numFmt = '#,##0.00 "₺"';

  // Genel Toplam (KDV Dahil)
  const grandRowNum = kdvRowNum + 1;
  const grandRow = ws.getRow(grandRowNum);
  grandRow.height = 28;
  ws.mergeCells(`A${grandRowNum}:E${grandRowNum}`);
  grandRow.getCell(1).value = 'GENEL TOPLAM (KDV Dahil)';
  grandRow.getCell(6).value = { formula: `F${subRowNum}+F${kdvRowNum}`, result: Math.round((roundedSub + roundedKdv) * 100) / 100 };
  grandRow.getCell(7).value = '';
  for (let c = 1; c <= 7; c++) {
    const cell = grandRow.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.grandBg } };
    cell.border = TOTAL_BORDER;
    cell.font = { name: 'Calibri', size: 11.5, bold: true, color: { argb: COLORS.white } };
    cell.alignment = { vertical: 'middle', horizontal: c === 1 || c === 6 ? 'right' : 'left' };
  }
  grandRow.getCell(6).numFmt = '#,##0.00 "₺"';

  ws.autoFilter = {
    from: { row: headerRowNum, column: 1 },
    to: { row: lastItemRow, column: 7 },
  };

  // =========================================================================
  // SAYFA 2: DTL (DİREK TEVZİ LİSTESİ)
  // =========================================================================
  const dtlWs = wb.addWorksheet('DTL', {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  dtlWs.columns = [
    { key: 'seq', width: 9 },
    { key: 'pole', width: 10 },
    { key: 'type', width: 12 },
    { key: 'raw', width: 13 },
    { key: 'func', width: 10 },
    { key: 'station', width: 13 },
    { key: 'span', width: 14 },
    { key: 'wind', width: 14 },
    { key: 'weight', width: 14 },
    { key: 'angle', width: 14 },
    { key: 'crossing', width: 22 },
    { key: 'easting', width: 14 },
    { key: 'northing', width: 14 },
    { key: 'elev', width: 12 },
    { key: 'ins_set', width: 12 },
    { key: 'ins_cnt', width: 12 },
    { key: 'ice', width: 11 },
    { key: 'remarks', width: 28 },
  ];

  const dtlHdr = dtlWs.getRow(1);
  dtlHdr.values = [
    'Sıra',
    'Direk No',
    'Direk Tipi',
    'Okunan (ham)',
    'Fonksiyon',
    'İstasyon',
    'Ara Mesafe (m)',
    'Rüzgar Açıklığı',
    'Ağırlık Açıklığı',
    'Hat Açısı (grad)',
    'Geçiş',
    'X (E)',
    'Y (N)',
    'Zemin Kotu',
    'İzolatör Seti',
    'İzolatör Adedi',
    'Buz Bölgesi',
    'Notlar',
  ];
  styleHeaderRow(dtlHdr, 18);

  input.dtlRows.forEach((r, idx) => {
    const rNum = idx + 2;
    const row = dtlWs.getRow(rNum);
    row.height = 19;
    row.values = [
      idx + 1,
      r.pole || '',
      r.tower_type || '',
      r.tower_type_raw || '',
      r.function || '',
      r.station_text || '',
      numOrNull(r.span_m),
      numOrNull(r.wind_span_m),
      numOrNull(r.weight_span_m),
      numOrNull(r.line_angle_grad),
      r.crossing || '',
      numOrNull(r.easting),
      numOrNull(r.northing),
      numOrNull(r.ground_elev_m),
      r.insulator_set || '',
      r.insulator_count || '',
      numOrNull(r.ice_zone),
      r.remarks || '',
    ];

    const bg = idx % 2 === 1 ? COLORS.zebra : COLORS.white;
    for (let c = 1; c <= 18; c++) {
      const cell = row.getCell(c);
      cell.font = { name: 'Calibri', size: 9.5, color: { argb: COLORS.accentText } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      cell.border = THIN_BORDER;
      cell.alignment = {
        vertical: 'middle',
        horizontal: [1, 2, 3, 5, 15, 16, 17].includes(c) ? 'center' : [7, 8, 9, 10, 12, 13, 14].includes(c) ? 'right' : 'left',
      };
    }
    for (const c of [7, 8, 9, 12, 13, 14]) row.getCell(c).numFmt = '#,##0.00';
    row.getCell(10).numFmt = '0.0000';
  });

  if (hasDtl) {
    const sumRowNum = dtlLastRow + 1;
    const sumRow = dtlWs.getRow(sumRowNum);
    sumRow.height = 24;
    sumRow.getCell(1).value = 'ÖZET';
    sumRow.getCell(2).value = { formula: `COUNTA(B2:B${dtlLastRow})` };
    sumRow.getCell(6).value = 'Toplam / Ort.';
    sumRow.getCell(7).value = { formula: `SUM(G2:G${dtlLastRow})` };
    sumRow.getCell(8).value = { formula: `IFERROR(AVERAGE(H2:H${dtlLastRow}), 0)` };
    sumRow.getCell(9).value = { formula: `IFERROR(AVERAGE(I2:I${dtlLastRow}), 0)` };
    for (let c = 1; c <= 18; c++) {
      const cell = sumRow.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.totalBg } };
      cell.border = TOTAL_BORDER;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.navy } };
      cell.alignment = { vertical: 'middle', horizontal: [7, 8, 9].includes(c) ? 'right' : 'center' };
    }
    sumRow.getCell(2).numFmt = '#,##0 "direk"';
    sumRow.getCell(7).numFmt = '#,##0.00 "m"';
    sumRow.getCell(8).numFmt = '"Ort. " #,##0.0';
    sumRow.getCell(9).numFmt = '"Ort. " #,##0.0';

    dtlWs.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: dtlLastRow, column: 18 },
    };
  }

  // =========================================================================
  // SAYFA 3: DİREK TİPİ ÖZETİ (DTL SAYFASINA FORMÜLLE BAĞLI)
  // =========================================================================
  if (hasDtl) {
    const typeWs = wb.addWorksheet('Direk Tipi Özeti', {
      views: [{ state: 'frozen', ySplit: 1 }],
      pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    typeWs.columns = [
      { key: 'type', width: 22 },
      { key: 'count', width: 14 },
      { key: 'share', width: 14 },
    ];
    const tHdr = typeWs.getRow(1);
    tHdr.values = ['Direk Tipi', 'Adet', 'Oran (%)'];
    styleHeaderRow(tHdr, 3);

    const uniqueTypes = Array.from(
      new Set(
        input.dtlRows.map((r) => {
          const t = normalizeTowerType(r.tower_type || '');
          return t || '';
        })
      )
    ).sort((a, b) => {
      if (!a) return 1;
      if (!b) return -1;
      return a.localeCompare(b, 'tr');
    });

    const totalTypeRow = uniqueTypes.length + 2;
    uniqueTypes.forEach((t, idx) => {
      const rNum = idx + 2;
      const row = typeWs.getRow(rNum);
      row.height = 20;
      row.getCell(1).value = t || '(Tipi Boş)';
      row.getCell(2).value = t
        ? { formula: `COUNTIF(DTL!$C$2:$C$${dtlLastRow}, A${rNum})` }
        : { formula: `COUNTBLANK(DTL!$C$2:$C$${dtlLastRow})` };
      row.getCell(3).value = { formula: `IF($B$${totalTypeRow}>0, B${rNum}/$B$${totalTypeRow}, 0)` };

      const bg = idx % 2 === 1 ? COLORS.zebra : COLORS.white;
      for (let c = 1; c <= 3; c++) {
        const cell = row.getCell(c);
        cell.font = { name: 'Calibri', size: 10, color: { argb: COLORS.accentText } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.border = THIN_BORDER;
        cell.alignment = { vertical: 'middle', horizontal: c === 1 ? 'left' : 'right' };
      }
      row.getCell(2).numFmt = '#,##0';
      row.getCell(3).numFmt = '0.0%';
    });

    const tTot = typeWs.getRow(totalTypeRow);
    tTot.height = 24;
    tTot.getCell(1).value = 'TOPLAM';
    tTot.getCell(2).value = { formula: `SUM(B2:B${totalTypeRow - 1})` };
    tTot.getCell(3).value = { formula: `SUM(C2:C${totalTypeRow - 1})` };
    for (let c = 1; c <= 3; c++) {
      const cell = tTot.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.totalBg } };
      cell.border = TOTAL_BORDER;
      cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.navy } };
      cell.alignment = { vertical: 'middle', horizontal: c === 1 ? 'left' : 'right' };
    }
    tTot.getCell(2).numFmt = '#,##0';
    tTot.getCell(3).numFmt = '0.0%';
  }

  const arrayBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuf);
}
