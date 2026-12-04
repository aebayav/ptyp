// Satıcıya hedefli bildirim altyapısı (PostgreSQL). PTYP_TEST_DB=1 olmadan atlanır.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

const sent: any[] = [];
vi.mock('../src/mailer', () => ({
  isMailEnabled: () => true,
  sendMail: async (m: unknown) => {
    sent.push(m);
  },
}));

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('satıcı bildirimleri (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let n: typeof import('../src/notifications');
  let sn: typeof import('../src/supplier-notify');
  let route: typeof import('../src/routes/notifications');
  const sfx = String(Date.now());
  let idA: number;
  let idB: number;
  let userA: { id: number; role: 'supplier'; supplier_id: number };
  let userB: { id: number; role: 'supplier'; supplier_id: number };
  let owner: { id: number; role: 'owner'; supplier_id: null };

  const row = async (key: string) =>
    (await db.pool.query('SELECT * FROM notifications WHERE dedupe_key = $1', [key])).rows[0];

  beforeAll(async () => {
    db = await import('../src/db');
    n = await import('../src/notifications');
    sn = await import('../src/supplier-notify');
    route = await import('../src/routes/notifications');
    await db.initSchema();
    idA = (await db.pool.query(`INSERT INTO suppliers (name) VALUES ($1) RETURNING id`, [`SN A ${sfx}`])).rows[0].id;
    idB = (await db.pool.query(`INSERT INTO suppliers (name) VALUES ($1) RETURNING id`, [`SN B ${sfx}`])).rows[0].id;
    const mk = async (name: string, role: string, supplierId: number | null, email = '') =>
      (
        await db.pool.query(
          `INSERT INTO users (username, password_hash, role, email, notify_email, supplier_id)
           VALUES ($1, 'x', $2, $3, true, $4) RETURNING id`,
          [`${name}${sfx}`, role, email, supplierId]
        )
      ).rows[0].id as number;
    userA = { id: await mk('sna', 'supplier', idA), role: 'supplier', supplier_id: idA };
    userB = { id: await mk('snb', 'supplier', idB), role: 'supplier', supplier_id: idB };
    owner = { id: await mk('sno', 'owner', null, `sno${sfx}@example.com`), role: 'owner', supplier_id: null };
  });

  afterAll(async () => {
    await db?.pool.end();
  });

  it('satıcı bildirimi yalnızca o satıcıya görünür', async () => {
    const key = `t_vis:${sfx}`;
    await sn.notifySupplier(db.pool, idA, { kind: 'quote_selected', key, title: `Görünür ${sfx}`, link: '/x' });
    const mine = (u: any) => route.listNotifications(db.pool, u).then((r) => r.items.filter((i: any) => i.title === `Görünür ${sfx}`));
    expect(await mine(userA)).toHaveLength(1);
    expect(await mine(userB)).toHaveLength(0);
    expect(await mine(owner)).toHaveLength(0);
  });

  it('eşitleme olay bildirimlerini çözmez', async () => {
    await sn.notifySupplier(db.pool, idA, { kind: 'k', key: `t_sync_s:${sfx}`, title: 'S', link: '/x' });
    await sn.notifyStaff(db.pool, { kind: 'k', key: `t_sync_f:${sfx}`, title: 'F', link: '/x' });
    await n.syncNotifications();
    expect((await row(`t_sync_s:${sfx}`)).resolved_at).toBeNull();
    expect((await row(`t_sync_f:${sfx}`)).resolved_at).toBeNull();
  });

  it('30 günden eski olay bildirimi eşitlemede çözülür', async () => {
    const key = `t_old:${sfx}`;
    await sn.notifySupplier(db.pool, idA, { kind: 'k', key, title: 'Eski', link: '/x' });
    await db.pool.query(`UPDATE notifications SET created_at = now() - interval '31 days' WHERE dedupe_key = $1`, [key]);
    await n.syncNotifications();
    expect((await row(key)).resolved_at).not.toBeNull();
  });

  it('aynı key ile yeniden bildirim okunmamışa döner', async () => {
    const key = `t_reopen:${sfx}`;
    const notice = { kind: 'k', key, title: `Yeniden ${sfx}`, link: '/x' };
    await sn.notifySupplier(db.pool, idA, notice);
    const id = (await row(key)).id;
    await db.pool.query('INSERT INTO notification_reads (notification_id, user_id) VALUES ($1, $2)', [id, userA.id]);
    const find = async () =>
      (await route.listNotifications(db.pool, userA)).items.find((i: any) => i.id === id);
    expect((await find()).read).toBe(true);
    await sn.notifySupplier(db.pool, idA, notice);
    expect((await find()).read).toBe(false);
    const r = await row(key);
    expect(r.source).toBe('event');
    expect(r.severity).toBe('info');
  });

  it('resolveNotice kaydı çözer', async () => {
    const key = `t_resolve:${sfx}`;
    await sn.notifySupplier(db.pool, idA, { kind: 'k', key, title: 'R', link: '/x' });
    await sn.resolveNotice(db.pool, key);
    expect((await row(key)).resolved_at).not.toBeNull();
  });

  it('notifyAllSuppliers her satıcıya bir kayıt açar', async () => {
    const key = `material_open:m5${sfx}`;
    await sn.notifyAllSuppliers(db.pool, { kind: 'material_open', key, title: 'Açık', link: '/x' });
    expect((await row(`${key}:s${idA}`)).supplier_id).toBe(idA);
    expect((await row(`${key}:s${idB}`)).supplier_id).toBe(idB);
  });

  it('sabah özeti satıcı kayıtlarını içermez', async () => {
    const title = `Gizli satıcı bildirimi ${sfx}`;
    await sn.notifySupplier(db.pool, idA, { kind: 'k', key: `t_digest:${sfx}`, title, link: '/x' });
    await sn.notifyStaff(db.pool, { kind: 'k', key: `t_digest_staff:${sfx}`, title: `Yönetici ${sfx}`, link: '/x' });
    const now = new Date();
    await db.pool.query('DELETE FROM notification_digests WHERE digest_date = $1', [n.istanbulDate(now)]);
    sent.length = 0;
    try {
      const res = await n.sendDailyDigest(now);
      expect(res.sent).toBe(true);
      expect(sent).toHaveLength(1);
      expect(sent[0].text).not.toContain(title);
      expect(sent[0].html).not.toContain(title);
      expect(sent[0].text).toContain(`Yönetici ${sfx}`);
    } finally {
      await db.pool.query('DELETE FROM notification_digests WHERE digest_date = $1', [n.istanbulDate(now)]);
    }
  });
});
