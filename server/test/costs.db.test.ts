// Gerçek PostgreSQL ile maliyet raporu. PTYP_TEST_DB=1 yoksa atlanır.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('maliyet ve kârlılık (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let c: typeof import('../src/costs');
  let pid: number;

  beforeAll(async () => {
    db = await import('../src/db');
    c = await import('../src/costs');
    await db.initSchema();
    pid = (await db.pool.query(`INSERT INTO projects (name, contract_amount) VALUES ('Kârlılık Hattı', 100000) RETURNING id`)).rows[0].id;
    await db.pool.query(
      `INSERT INTO daily_hakedis_ledger (project_id, work_date, pole_idx, stage, poz_code, item_name, qty, unit_price, total_amount)
       VALUES ($1, '2026-11-10', 1, 'foundation', 'P', 'x', 1, 20000, 20000), ($1, '2026-12-02', 2, 'foundation', 'P', 'x', 1, 20000, 20000)`,
      [pid]
    );
    await db.pool.query(
      `INSERT INTO project_costs (project_id, cost_date, category, description, amount)
       VALUES ($1, '2026-11-15', 'malzeme', 'Beton', 8000), ($1, '2026-12-01', 'ekipman', 'Vinç', 4000)`,
      [pid]
    );
    const sub = (await db.pool.query(`INSERT INTO subcontractors (name) VALUES ('Maliyet Taşeron') RETURNING id`)).rows[0].id;
    const con = (
      await db.pool.query(`INSERT INTO subcontractor_contracts (project_id, subcontractor_id) VALUES ($1, $2) RETURNING id`, [pid, sub])
    ).rows[0].id;
    await db.pool.query(
      `INSERT INTO subcontractor_payments (contract_id, period_no, period_label, from_date, to_date, status, gross_amount, net_amount, approved_at)
       VALUES ($1, 1, 'Kasım', '2026-11-01', '2026-11-30', 'approved', 12000, 11400, '2026-12-01T09:00:00Z'),
              ($1, 2, 'Aralık', '2026-12-01', '2026-12-31', 'draft', 99999, 99999, NULL)`,
      [con]
    );
    await db.pool.query(`INSERT INTO project_budgets (project_id, category, amount) VALUES ($1, 'taseron', 50000)`, [pid]);
  });

  afterAll(async () => {
    await db?.pool.end();
  });

  it('defter gelirini, elle girilen giderleri ve onaylı taşeron hakedişini birleştirir', async () => {
    const r = (await c.projectProfitability(pid))!;
    expect(r.summary).toMatchObject({ earned: 40000, actual_cost: 24000, margin: 16000, progress_pct: 40, forecast_cost: 60000 });
    expect(r.categories.find((x) => x.key === 'taseron')).toMatchObject({ actual: 12000, budget: 50000 });
    expect(r.series.map((s) => [s.month, s.earned, s.cost])).toEqual([
      ['2026-11', 20000, 8000],
      ['2026-12', 20000, 16000],
    ]);
  });

  it('gider listesinde taşeron hakedişi salt okunur satır olarak görünür; taslak görünmez', async () => {
    const list = await c.listCosts(pid);
    expect(list.map((x) => [x.cost_date, x.category, x.amount, x.source])).toEqual([
      ['2026-12-01', 'ekipman', 4000, 'manual'],
      ['2026-12-01', 'taseron', 12000, 'subcontractor_payment'],
      ['2026-11-15', 'malzeme', 8000, 'manual'],
    ]);
  });
});
