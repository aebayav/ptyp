// Gerçek PostgreSQL ile taşeron hakedişi. PTYP_TEST_DB=1 yoksa atlanır.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as XLSX from 'xlsx';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('taşeron hakedişi (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let s: typeof import('../src/subcontractors');
  let pid: number;
  let subA: number;
  let subB: number;
  let cA: number;
  let cB: number;

  async function entry(date: string, pole: number, stage: string, qty: number, price: number, sealed = true, type = 'normal') {
    await db.pool.query(
      `INSERT INTO daily_hakedis_ledger (project_id, work_date, pole_idx, pole_name, stage, poz_code, item_name, unit,
         qty, unit_price, total_amount, entry_type, day_sealed)
       VALUES ($1,$2,$3,$4,$5,$6,'Kalem','adet',$7,$8,$7::numeric*$8::numeric,$9,$10)`,
      [pid, date, pole, 'D' + pole, stage, 'P-' + stage, qty, price, type, sealed]
    );
  }

  beforeAll(async () => {
    db = await import('../src/db');
    s = await import('../src/subcontractors');
    await db.initSchema();
    pid = (await db.pool.query(`INSERT INTO projects (name) VALUES ('Taşeron Hattı') RETURNING id`)).rows[0].id;
    subA = (await db.pool.query(`INSERT INTO subcontractors (name) VALUES ('Temelci A.Ş.') RETURNING id`)).rows[0].id;
    subB = (await db.pool.query(`INSERT INTO subcontractors (name) VALUES ('Montajcı Ltd.') RETURNING id`)).rows[0].id;
    // A: temel, direk 1-10, %70, %5 teminat; B: montaj (alt aşamalar dahil), tüm direkler, %80
    cA = (
      await db.pool.query(
        `INSERT INTO subcontractor_contracts (project_id, subcontractor_id, title, stages, pole_from, pole_to, rate_pct, retention_pct)
         VALUES ($1,$2,'Temel işleri','{foundation}',1,10,70,5) RETURNING id`,
        [pid, subA]
      )
    ).rows[0].id;
    cB = (
      await db.pool.query(
        `INSERT INTO subcontractor_contracts (project_id, subcontractor_id, title, stages, rate_pct)
         VALUES ($1,$2,'Montaj','{erection}',80) RETURNING id`,
        [pid, subB]
      )
    ).rows[0].id;
    await db.pool.query(`INSERT INTO subcontractor_rates (contract_id, poz_code, unit_price) VALUES ($1, 'P-foundation', 600)`, [cA]);

    await entry('2026-11-02', 1, 'foundation', 1, 1000);
    await entry('2026-11-03', 2, 'foundation', 2, 1000);
    await entry('2026-11-04', 12, 'foundation', 1, 1000); // aralık dışı
    await entry('2026-11-05', 3, 'foundation', 1, 1000, false); // mühürsüz
    await entry('2026-11-05', 3, 'excavation', 1, 400); // kapsam dışı aşama
    await entry('2026-11-06', 4, 'erection_legs', 0.25, 8000);
    await entry('2026-11-07', 2, 'foundation', -1, 1000, true, 'reversal');
  });

  afterAll(async () => {
    await db?.pool.end();
  });

  it('kapsama giren mühürlü satırları önizler', async () => {
    const pv = await s.previewPayment(db.pool, cA, '2026-11-01', '2026-11-30');
    expect(pv.items.map((i) => [i.pole_idx, i.qty, i.unit_price, i.amount])).toEqual([
      [1, 1, 600, 600],
      [2, 2, 600, 1200],
      [2, -1, 600, -600],
    ]);
    expect(pv.totals).toMatchObject({ gross_amount: 1200, retention_amount: 60, net_amount: 1140 });
    expect(pv.contract_amount).toBe(2000);

    const pvB = await s.previewPayment(db.pool, cB, '2026-11-01', '2026-11-30');
    expect(pvB.items.map((i) => [i.stage, i.unit_price, i.amount])).toEqual([['erection_legs', 6400, 1600]]);
  });

  it('hakediş oluşturur, aynı satırlar ikinci kez girmez', async () => {
    const p = await s.createPayment(cA, { from_date: '2026-11-01', to_date: '2026-11-30', other_deductions: 40, deduction_note: 'Yemek' }, null);
    expect(p).toMatchObject({ period_no: 1, status: 'draft', item_count: 3 });
    expect(Number(p.net_amount)).toBe(1100);
    await expect(s.createPayment(cA, { from_date: '2026-11-01', to_date: '2026-11-30' }, null)).rejects.toThrow(/mühürlü defter kaydı yok/);

    // Mühürlenince açık gün sonraki hakedişe girer
    await db.pool.query(`UPDATE daily_hakedis_ledger SET day_sealed = true WHERE project_id = $1 AND work_date = '2026-11-05'`, [pid]);
    const p2 = await s.createPayment(cA, { from_date: '2026-11-01', to_date: '2026-11-30' }, null);
    expect(p2).toMatchObject({ period_no: 2, item_count: 1 });
  });

  it('taslak silinince satırlar serbest kalır; onay ve ödeme sırası korunur', async () => {
    const [latest] = await s.listPayments({ contractId: cA });
    await s.deleteDraftPayment(latest.id);
    expect((await s.previewPayment(db.pool, cA, '2026-11-01', '2026-11-30')).items).toHaveLength(1);

    const [first] = await s.listPayments({ contractId: cA });
    await expect(s.advancePayment(first.id, 'pay', 1)).rejects.toThrow(/onaylı/);
    expect((await s.advancePayment(first.id, 'approve', 1)).status).toBe('approved');
    await expect(s.deleteDraftPayment(first.id)).rejects.toThrow(/taslak/);
    expect((await s.advancePayment(first.id, 'pay', 1)).status).toBe('paid');
  });

  it('taşeron yalnızca kendi hakedişini görür; Excel üretilir', async () => {
    const [first] = await s.listPayments({ contractId: cA });
    await expect(s.getPayment(first.id, subB)).rejects.toThrow(/bulunamadı/);
    const p = await s.getPayment(first.id, subA);
    expect((await s.listPayments({ subcontractorId: subB })).length).toBe(0);

    const wb = XLSX.read(s.paymentWorkbook(p));
    const rows = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    expect(rows[2]).toEqual(['Taşeron', 'Temelci A.Ş.']);
    expect(rows.at(-1)).toEqual(['', '', '', '', '', '', '', 'Net ödenecek', 1100]);
  });
});
