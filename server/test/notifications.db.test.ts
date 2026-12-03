// Gerçek PostgreSQL ile bildirim kuralları + eşitleme. PTYP_TEST_DB=1 ve PG* ortam
// değişkenleri verilmezse atlanır (CI'da postgres servisiyle çalışır).
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

const sent: any[] = [];
vi.mock('../src/mailer', () => ({
  isMailEnabled: () => true,
  sendMail: async (m: unknown) => {
    sent.push(m);
  },
}));

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('bildirim motoru (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let n: typeof import('../src/notifications');
  let projectId: number;

  beforeAll(async () => {
    db = await import('../src/db');
    n = await import('../src/notifications');
    await db.initSchema();
    const p = await db.pool.query(`INSERT INTO projects (name) VALUES ('Test ENH Hattı') RETURNING id`);
    projectId = p.rows[0].id;
    const w = await db.pool.query(
      `INSERT INTO work_groups (code, name, project_id) VALUES ('WG-N', 'Temel', $1) RETURNING id`,
      [projectId]
    );
    await db.pool.query(
      `INSERT INTO tasks (work_group_id, title, due_date, status) VALUES
         ($1, 'Geç 1', CURRENT_DATE - 5, 'todo'), ($1, 'Geç 2', CURRENT_DATE - 1, 'in_progress'),
         ($1, 'Bitti', CURRENT_DATE - 9, 'done'), ($1, 'İleri', CURRENT_DATE + 3, 'todo')`,
      [w.rows[0].id]
    );
    await db.pool.query(
      `INSERT INTO certifications (project_id, person_name, cert_type, expiry_date) VALUES
         ($1, 'Ali Usta', 'Yüksekte Çalışma', CURRENT_DATE - 1),
         ($1, 'Veli Usta', 'Elektrik', CURRENT_DATE + 10),
         ($1, 'Can Usta', 'İlk Yardım', CURRENT_DATE + 200)`,
      [projectId]
    );
    await db.pool.query(
      `INSERT INTO daily_hakedis_ledger (project_id, work_date, pole_idx, stage, poz_code, item_name, total_amount)
       VALUES ($1, CURRENT_DATE - 2, 1, 'temel', 'TEIAS-1', 'Temel', 1000),
              ($1, CURRENT_DATE, 2, 'temel', 'TEIAS-1', 'Temel', 500)`,
      [projectId]
    );
    await db.pool.query(
      `INSERT INTO users (username, password_hash, role, email) VALUES ('mailowner', 'x', 'owner', 'owner@example.com')`
    );
  });

  afterAll(async () => {
    await db?.pool.end();
  });

  it('kurallar beklenen uyarıları üretir', async () => {
    const { alerts, failed } = await n.collectAlerts();
    expect(failed).toEqual([]);
    const mine = alerts.filter((a) => a.project_id === projectId);
    const late = mine.find((a) => a.kind === 'late_tasks')!;
    expect(late.title).toContain('2 gecikmiş görev');
    const certs = mine.filter((a) => a.kind === 'cert_expiring');
    expect(certs.map((c) => c.severity).sort()).toEqual(['critical', 'warning']);
    const ledger = mine.find((a) => a.kind === 'ledger_unsealed')!;
    expect(ledger.title).toContain('1 günün');
  });

  it('eşitleme: değişen içerik okundu bilgisini sıfırlar, düzelen durum çözülür', async () => {
    await n.syncNotifications();
    const key = `late_tasks:p${projectId}`;
    const row = (await db.pool.query('SELECT id FROM notifications WHERE dedupe_key = $1', [key])).rows[0];
    const uid = (await db.pool.query(`SELECT id FROM users WHERE username = 'mailowner'`)).rows[0].id;
    await db.pool.query('INSERT INTO notification_reads (notification_id, user_id) VALUES ($1, $2)', [row.id, uid]);

    // Aynı durum: okundu bilgisi korunur
    await n.syncNotifications();
    expect((await db.pool.query('SELECT 1 FROM notification_reads WHERE notification_id = $1', [row.id])).rowCount).toBe(1);

    // Bir görev daha gecikti: içerik değişti → yeniden okunmamış
    await db.pool.query(`UPDATE tasks SET due_date = CURRENT_DATE - 2 WHERE title = 'İleri'`);
    await n.syncNotifications();
    expect((await db.pool.query('SELECT 1 FROM notification_reads WHERE notification_id = $1', [row.id])).rowCount).toBe(0);

    // Hepsi tamamlandı → çözüldü
    await db.pool.query(`UPDATE tasks SET status = 'done'`);
    await n.syncNotifications();
    const after = (await db.pool.query('SELECT resolved_at FROM notifications WHERE id = $1', [row.id])).rows[0];
    expect(after.resolved_at).not.toBeNull();
  });

  it('günlük özet günde bir kez gönderilir', async () => {
    const now = new Date();
    const first = await n.sendDailyDigest(now);
    const second = await n.sendDailyDigest(now);
    expect(first.sent).toBe(true);
    expect(second).toEqual({ sent: false, reason: 'already_sent' });
    expect(sent).toHaveLength(1);
    expect(sent[0].bcc).toContain('owner@example.com');
    expect(sent[0].subject).toMatch(/PTYP günlük özet/);
  });
});
