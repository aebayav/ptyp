// Gerçek PostgreSQL ile asistan durum özeti. PTYP_TEST_DB=1 yoksa atlanır.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('asistan durum özeti (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let a: typeof import('../src/assistant');
  let pid: number;
  const now = new Date('2026-12-03T09:00:00Z');

  beforeAll(async () => {
    db = await import('../src/db');
    a = await import('../src/assistant');
    await db.initSchema();
    pid = (await db.pool.query(`INSERT INTO projects (name, employer) VALUES ('Asistan Hattı', 'TEİAŞ') RETURNING id`)).rows[0].id;
    await db.pool.query(
      `INSERT INTO poles (project_id, idx, name, lat, lon) SELECT $1, g, 'D-' || g, 40, 27 FROM generate_series(1, 4) g`,
      [pid]
    );
    await db.pool.query(
      `INSERT INTO pole_status (project_id, pole_idx, status) VALUES ($1, 1, 'erection'), ($1, 2, 'foundation'), ($1, 3, 'issue')`,
      [pid]
    );
    const L = `INSERT INTO daily_hakedis_ledger (project_id, work_date, pole_idx, stage, poz_code, item_name, qty, unit_price, total_amount, entry_type, day_sealed)
               VALUES ($1, $2, $3, $4, 'P', 'x', 1, $5, $5, $6, $7)`;
    await db.pool.query(L, [pid, '2026-11-20', 2, 'foundation', 1000, 'normal', true]); // geçen ay
    await db.pool.query(L, [pid, '2026-12-01', 1, 'erection_torque', 5000, 'normal', true]);
    await db.pool.query(L, [pid, '2026-12-02', 2, 'erection_legs', 2000, 'normal', false]);
    await db.pool.query(L, [pid, '2026-12-02', 4, 'erection_torque', 5000, 'normal', false]);
    await db.pool.query(L, [pid, '2026-12-02', 4, 'erection_torque', -5000, 'reversal', false]); // geri alındı
    await db.pool.query(
      `INSERT INTO parcels (project_id, pole_from_idx, pole_to_idx, parcel_no, easement_status)
       VALUES ($1, 1, 2, '101/1', 'izinli'), ($1, 2, 3, '101/2', 'izinsiz'), ($1, 3, 4, '102/7', 'basvuruda')`,
      [pid]
    );
    await db.pool.query(
      `INSERT INTO saha_requests (project_id, item_name, qty, unit, needed_by, status)
       VALUES ($1, 'Cıvata', 50, 'adet', '2026-11-30', 'open'), ($1, 'Beton', 3, 'm3', '2026-12-10', 'open'),
              ($1, 'Eski', 1, 'adet', '2026-11-01', 'fulfilled')`,
      [pid]
    );
    const rep = (
      await db.pool.query(
        `INSERT INTO daily_reports (project_id, report_date, weather, work_summary, issues, wind_max_ms)
         VALUES ($1, '2026-12-02', 'Rüzgarlı', 'D-4 montajı', 'Vinç arızası', 10.5) RETURNING id`,
        [pid]
      )
    ).rows[0].id;
    await db.pool.query(`INSERT INTO daily_report_crew (report_id, role, count) VALUES ($1, 'Montajcı', 8), ($1, 'Şef', 1)`, [rep]);
  });

  afterAll(async () => {
    // Direkli proje bırakma: bildirim testinin hava durumu kuralı direkli projeler için ağa çıkar
    if (pid) await db.pool.query('DELETE FROM projects WHERE id = $1', [pid]);
    await db?.pool.end();
  });

  it('direk, defter, parsel, talep ve rapor verisini özetler', async () => {
    const f = (await a.collectFacts(pid, now))!;
    expect(f.today).toBe('2026-12-03');
    expect(f.poles).toMatchObject({ total: 4, progress_pct: 20, issues: ['D-3'] });
    expect(f.poles.by_status.map((s) => [s.status, s.count])).toEqual([
      ['none', 1],
      ['foundation', 1],
      ['erection', 1],
      ['issue', 1],
    ]);
    // Aralık: D-1 torklama (montaj tamam), D-2 ayaklar; D-4 geri alındı
    expect(f.month.erected_poles).toBe(1);
    expect(f.month.stages.map((s) => [s.stage, s.poles])).toEqual([
      ['erection_legs', 1],
      ['erection_torque', 1],
    ]);
    expect(f.month.amount).toBe(7000);
    expect(f.week.amount).toBe(7000);
    expect(f.unsealed_days).toBe(1);
    expect(f.parcels.missing).toEqual([
      { span: 'D-2 – D-3', parcel_no: '101/2', status: 'İzinsiz' },
      { span: 'D-3 – D-4', parcel_no: '102/7', status: 'Başvuruda' },
    ]);
    expect(f.requests.open).toBe(2);
    expect(f.requests.overdue.map((r) => r.item)).toEqual(['Cıvata']);
    expect(f.reports).toEqual([
      { date: '2026-12-02', weather: 'Rüzgarlı', wind_max_ms: 10.5, crew: 9, equipment: 0, summary: 'D-4 montajı', issues: 'Vinç arızası' },
    ]);
  });

  it('olmayan proje için null döner', async () => {
    expect(await a.collectFacts(999999, now)).toBeNull();
  });
});
