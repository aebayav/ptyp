import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { buildKesifWorkbookBuffer } from '../src/kesif-excel';

describe('buildKesifWorkbookBuffer', () => {
  it('3 sayfalık biçimlendirilmiş ve formüllü Excel üretir', async () => {
    const buf = await buildKesifWorkbookBuffer({
      projectName: 'Çekerek - Turhal ENH',
      header: {
        title: 'DTL',
        line_name: '154 kV Çekerek - Turhal',
        voltage_kv: '154 kV',
        conductor: '1272 MCM',
        notes: 'Test notu',
      },
      fileName: 'dtl.pdf',
      items: [
        { item_name: 'PA1 Tipi Direk — Temin ve Montaj', unit: 'adet', qty: 10, unit_price: 150000, notes: 'DTL' },
        { item_name: 'Temel Betonu C30', unit: 'm³', qty: 240, unit_price: 4500, notes: '10 × 24 m³' },
      ],
      dtlRows: [
        {
          pole: '1',
          tower_type: 'PA1',
          function: 'T',
          station_text: '0+000.00',
          span_m: 320,
          wind_span_m: 310,
          weight_span_m: 340,
          easting: 455000,
          northing: 4436000,
        } as any,
        {
          pole: '2',
          tower_type: 'PB1',
          function: 'T',
          station_text: '0+320.00',
          span_m: 380,
          wind_span_m: 350,
          weight_span_m: 390,
          easting: 455300,
          northing: 4436200,
        } as any,
      ],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);

    expect(wb.worksheets.map((w) => w.name)).toEqual(['Keşif Özeti', 'DTL', 'Direk Tipi Özeti']);

    const ks = wb.getWorksheet('Keşif Özeti')!;
    expect((ks.getCell('F10').value as any)?.formula).toBe('ROUND(D10*E10, 2)');
    expect((ks.getCell('F11').value as any)?.formula).toBe('ROUND(D11*E11, 2)');
    expect((ks.getCell('F12').value as any)?.formula).toBe('SUM(F10:F11)');
    expect((ks.getCell('F13').value as any)?.formula).toBe('ROUND(F12*E13, 2)');
    expect((ks.getCell('F14').value as any)?.formula).toBe('F12+F13');
    expect((ks.getCell('F5').value as any)?.formula).toBe('COUNTA(DTL!B2:B3)');

    const dtl = wb.getWorksheet('DTL')!;
    expect((dtl.getCell('G4').value as any)?.formula).toBe('SUM(G2:G3)');

    const types = wb.getWorksheet('Direk Tipi Özeti')!;
    expect((types.getCell('B2').value as any)?.formula).toBe('COUNTIF(DTL!$C$2:$C$3, A2)');
  });
});
