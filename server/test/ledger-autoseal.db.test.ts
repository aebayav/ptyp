// PTYP_TEST_DB=1 ve PG* ortam değişkenleri yoksa atlanır.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('otomatik mühürleme (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let m: typeof import('../src/ledger-autoseal');
  let pid: number;

  beforeAll(async () => {
    db = await import('../src/db');
    m = await import('../src/ledger-autoseal');
    await db.initSchema();
    pid = (await db.pool.query(`INSERT INTO projects (name) VALUES ('Mühür Testi') RETURNING id`)).rows[0].id;
    await db.pool.query(
      `INSERT INTO daily_hakedis_ledger (project_id, work_date, pole_idx, stage, poz_code, item_name) VALUES
         ($1, '2026-11-30', 1, 'temel', 'P', 'x'), ($1, '2026-11-30', 2, 'temel', 'P', 'x'),
         ($1, '2026-12-01', 3, 'temel', 'P', 'x'), ($1, '2026-12-02', 4, 'temel', 'P', 'x'),
         ($1, '2026-12-03', 5, 'temel', 'P', 'x')`,
      [pid]
    );
    // 01.12 Master Key ile az önce mühürden çıkarılmış: düzeltme süresi içinde
    await db.pool.query(
      `INSERT INTO master_key_audit (project_id, username, action, target_ref, reason)
       VALUES ($1, 'admin', 'unseal_day', '2026-12-01', 'düzeltme')`,
      [pid]
    );
  });

  afterAll(async () => {
    await db?.pool.end();
  });

  it('geçmiş günleri mühürler, bugünü ve düzeltmedeki günü açık bırakır', async () => {
    // 3 Aralık 10:00 İstanbul, eşik 0 → 2 Aralık dahil önceki günler
    // Diğer DB testlerinin kayıtları da mühürlenebilir; yalnızca bu projeye bakılır
    const res = await m.autoSealLedger(new Date('2026-12-03T07:00:00Z'));
    expect(res.sealed).toBeGreaterThanOrEqual(3);
    expect(res.days).toBeGreaterThanOrEqual(2);
    const { rows } = await db.pool.query(
      `SELECT work_date::text AS d, bool_and(day_sealed) AS s, bool_and(day_sealed_by IS NULL) AS sys
       FROM daily_hakedis_ledger WHERE project_id = $1 GROUP BY work_date ORDER BY work_date`,
      [pid]
    );
    expect(rows.map((r) => [r.d, r.s])).toEqual([
      ['2026-11-30', true],
      ['2026-12-01', false],
      ['2026-12-02', true],
      ['2026-12-03', false],
    ]);
    const audit = await db.pool.query(
      `SELECT target_ref FROM master_key_audit WHERE project_id = $1 AND action = 'auto_seal_day' ORDER BY target_ref`,
      [pid]
    );
    expect(audit.rows.map((r) => r.target_ref)).toEqual(['2026-11-30', '2026-12-02']);
  });

  it('tekrar çalıştırmak bir şey değiştirmez', async () => {
    await m.autoSealLedger(new Date('2026-12-03T07:00:00Z'));
    const { rows } = await db.pool.query(
      `SELECT COUNT(*)::int AS c FROM master_key_audit WHERE project_id = $1 AND action = 'auto_seal_day'`,
      [pid]
    );
    expect(rows[0].c).toBe(2);
  });
});
