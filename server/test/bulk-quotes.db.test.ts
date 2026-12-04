// Toplu teklif (PostgreSQL). PTYP_TEST_DB=1 olmadan atlanır.
import { describe, it, expect, beforeAll } from 'vitest';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('toplu teklif (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let bq: typeof import('../src/bulk-quotes');
  const sfx = String(Date.now());
  let sid: number;

  const mat = async (tag: string, deadlineSql = `now() + interval '2 days'`) =>
    (
      await db.pool.query(
        `INSERT INTO materials (code, name, status, quote_deadline) VALUES ($1, $2, 'open', ${deadlineSql}) RETURNING id`,
        [`BQ-${tag}-${sfx}`, `BQ ${tag} ${sfx}`]
      )
    ).rows[0].id as number;
  const quote = async (m: number, price: number, status = 'received') =>
    (
      await db.pool.query(
        `INSERT INTO quotes (material_id, supplier_id, price, currency, status) VALUES ($1,$2,$3,'TRY',$4) RETURNING id`,
        [m, sid, price, status]
      )
    ).rows[0].id as number;
  const price = async (m: number) =>
    Number((await db.pool.query(`SELECT price FROM quotes WHERE material_id=$1 AND supplier_id=$2`, [m, sid])).rows[0].price);
  const count = async (m: number) =>
    (await db.pool.query(`SELECT count(*)::int AS c FROM quotes WHERE material_id=$1 AND supplier_id=$2`, [m, sid])).rows[0].c as number;
  const input = (items: { material_id: number; price: number }[]) => ({
    currency: 'TRY',
    validity_date: '',
    notes: '',
    items: items.map((i) => ({ ...i, delivery_days: null })),
  });
  const fail = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as InstanceType<typeof bq.BulkQuoteError>;
    }
    throw new Error('hata bekleniyordu');
  };

  beforeAll(async () => {
    db = await import('../src/db');
    bq = await import('../src/bulk-quotes');
    await db.initSchema();
    sid = (await db.pool.query(`INSERT INTO suppliers (name) VALUES ($1) RETURNING id`, [`BQ S ${sfx}`])).rows[0].id;
  });

  it('geçerli iki satır kaydedilir; mevcut teklif güncellenir', async () => {
    const m1 = await mat('a1');
    const m2 = await mat('a2');
    await quote(m1, 100);
    const out = await bq.saveBulkQuotes(sid, input([{ material_id: m1, price: 120 }, { material_id: m2, price: 50 }]));
    expect(out).toHaveLength(2);
    expect(out[0].material_name).toBeTruthy();
    expect(await count(m1)).toBe(1);
    expect(await count(m2)).toBe(1);
    expect(await price(m1)).toBe(120);
    expect(await price(m2)).toBe(50);
  });

  it('bir satır süresi geçmişse hiçbiri kaydedilmez', async () => {
    const m1 = await mat('b1');
    const m2 = await mat('b2', `now() - interval '1 minute'`);
    await quote(m1, 100);
    const e = await fail(bq.saveBulkQuotes(sid, input([{ material_id: m1, price: 120 }, { material_id: m2, price: 50 }])));
    expect(e).toBeInstanceOf(bq.BulkQuoteError);
    expect(e.rowErrors).toEqual([{ material_id: m2, error: 'Bu malzeme için son teklif tarihi geçti.' }]);
    expect(await price(m1)).toBe(100);
    expect(await count(m2)).toBe(0);
  });

  it('seçilmiş teklif satırı reddedilir', async () => {
    const m1 = await mat('c1');
    await quote(m1, 100, 'selected');
    const e = await fail(bq.saveBulkQuotes(sid, input([{ material_id: m1, price: 90 }])));
    expect(e.rowErrors).toEqual([{ material_id: m1, error: 'Seçilmiş teklif değiştirilemez.' }]);
    expect(await price(m1)).toBe(100);
  });

  it('tekrarlanan malzeme reddedilir', async () => {
    const m1 = await mat('d1');
    const e = await fail(bq.saveBulkQuotes(sid, input([{ material_id: m1, price: 10 }, { material_id: m1, price: 20 }])));
    expect(e.rowErrors).toEqual([{ material_id: m1, error: 'Bu malzeme listede birden fazla kez var.' }]);
    expect(await count(m1)).toBe(0);
  });

  it('geçersiz fiyat satır hatası; ortak alan hataları satır hatası içermez', async () => {
    const m1 = await mat('e1');
    const e = await fail(bq.saveBulkQuotes(sid, input([{ material_id: m1, price: 0 }])));
    expect(e.rowErrors).toEqual([{ material_id: m1, error: "Teklif fiyatı 0'dan büyük olmalıdır." }]);
    const e2 = await fail(bq.saveBulkQuotes(sid, input([])));
    expect(e2.rowErrors).toEqual([]);
    const e3 = await fail(bq.saveBulkQuotes(sid, { ...input([{ material_id: m1, price: 5 }]), currency: 'GBP' }));
    expect(e3.rowErrors).toEqual([]);
    const e4 = await fail(bq.saveBulkQuotes(sid, { ...input([{ material_id: m1, price: 5 }]), validity_date: 'abc' }));
    expect(e4.rowErrors).toEqual([]);
    expect(await count(m1)).toBe(0);
  });
});
