// Gerçek PostgreSQL ile işveren onay akışı. PTYP_TEST_DB=1 yoksa atlanır.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('işveren / kontrol onayı (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let ins: typeof import('../src/inspection');
  let n: typeof import('../src/notifications');
  let pid: number;
  let other: number;
  let payId: number;
  let inspector: any;

  beforeAll(async () => {
    db = await import('../src/db');
    ins = await import('../src/inspection');
    n = await import('../src/notifications');
    await db.initSchema();
    pid = (await db.pool.query(`INSERT INTO projects (name) VALUES ('Onay Hattı') RETURNING id`)).rows[0].id;
    other = (await db.pool.query(`INSERT INTO projects (name) VALUES ('Başka Hat') RETURNING id`)).rows[0].id;
    await db.pool.query(
      `INSERT INTO daily_hakedis_ledger (project_id, work_date, pole_idx, stage, poz_code, item_name, qty, unit_price, total_amount, entry_hash, day_sealed)
       VALUES ($1, '2026-11-20', 1, 'foundation', 'P', 'Temel', 1, 1000, 1000, 'aaa', true),
              ($1, '2026-11-20', 2, 'foundation', 'P', 'Temel', 1, 1000, 1000, 'bbb', true),
              ($1, '2026-11-21', 3, 'foundation', 'P', 'Temel', 1, 1000, 1000, 'ccc', false)`,
      [pid]
    );
    payId = (
      await db.pool.query(
        `INSERT INTO progress_payments (project_id, period_no, period_label, status) VALUES ($1, 1, 'Kasım', 'submitted') RETURNING id`,
        [pid]
      )
    ).rows[0].id;
    await db.pool.query(
      `INSERT INTO progress_payment_items (payment_id, item_name, current_qty, unit_price) VALUES ($1, 'Temel', 2, 1000)`,
      [payId]
    );
    await db.pool.query(`INSERT INTO progress_payments (project_id, period_no, period_label, status) VALUES ($1, 2, 'Taslak', 'draft')`, [pid]);
    const u = await db.pool.query(
      `INSERT INTO users (username, password_hash, role, display_name) VALUES ('kontrol1', 'x', 'inspector', 'Kontrol Müh.') RETURNING id, username, role`
    );
    inspector = { ...u.rows[0], supplier_id: null, subcontractor_id: null };
    await ins.setInspectorProjects(inspector.id, [pid]);
  });

  afterAll(async () => {
    await db?.pool.end();
  });

  it('inspector yalnızca atandığı projeyi görür', async () => {
    expect((await ins.accessibleProjects(inspector)).map((p: any) => p.id)).toEqual([pid]);
    await expect(ins.assertProjectAccess(inspector, other)).rejects.toThrow(/yetkiniz yok/);
  });

  it('mühürsüz gün onaylanamaz; itiraz gerekçe ister', async () => {
    await expect(ins.decide(inspector, pid, 'ledger_day', '2026-11-21', 'approved', '')).rejects.toThrow(/mühürlenmedi/);
    await expect(ins.decide(inspector, pid, 'ledger_day', '2026-11-20', 'objected', ' ')).rejects.toThrow(/gerekçe/);
  });

  it('günü onaylar; içerik değişince "changed" olur', async () => {
    await ins.decide(inspector, pid, 'ledger_day', '2026-11-20', 'approved', 'Uygun');
    let day = (await ins.listDays(pid)).find((d) => d.work_date === '2026-11-20')!;
    expect(day.status).toBe('approved');
    expect(day.decision).toMatchObject({ user_name: 'Kontrol Müh.', comment: 'Uygun', stale: false });
    expect((await ins.listDays(pid)).find((d) => d.work_date === '2026-11-21')!.status).toBe('pending');

    await db.pool.query(`UPDATE daily_hakedis_ledger SET total_amount = 1500 WHERE project_id = $1 AND pole_idx = 2`, [pid]);
    day = (await ins.listDays(pid)).find((d) => d.work_date === '2026-11-20')!;
    expect(day.status).toBe('changed');
  });

  it('aylık hakedişe itiraz bildirim üretir; onaylanınca kalkar; taslak görünmez', async () => {
    expect((await ins.listPayments(pid)).map((p) => [p.period_label, p.payment_status, p.status])).toEqual([['Kasım', 'submitted', 'pending']]);
    await ins.decide(inspector, pid, 'progress_payment', String(payId), 'objected', 'Miktar fazla');
    expect((await ins.getPayment(pid, payId)).status).toBe('objected');
    let alerts = (await n.collectAlerts()).alerts.filter((a) => a.kind === 'inspection_objection' && a.project_id === pid);
    expect(alerts).toHaveLength(1);

    await db.pool.query(`UPDATE progress_payment_items SET current_qty = 1 WHERE payment_id = $1`, [payId]);
    expect((await ins.getPayment(pid, payId)).status).toBe('changed');
    await ins.decide(inspector, pid, 'progress_payment', String(payId), 'approved', '');
    expect((await ins.getPayment(pid, payId)).status).toBe('approved');
    alerts = (await n.collectAlerts()).alerts.filter((a) => a.kind === 'inspection_objection' && a.project_id === pid);
    expect(alerts).toHaveLength(0);
    expect((await ins.history(pid, 'progress_payment', String(payId))).map((h) => h.decision)).toEqual(['approved', 'objected']);
  });
});
