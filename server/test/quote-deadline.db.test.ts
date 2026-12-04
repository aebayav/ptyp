// Son teklif tarihi (PostgreSQL). PTYP_TEST_DB=1 olmadan atlanır.
import { describe, it, expect, beforeAll } from 'vitest';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('son teklif tarihi (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let n: typeof import('../src/notifications');
  let qd: typeof import('../src/quote-deadline');
  const sfx = String(Date.now());
  let sidA: number;
  let sidB: number;

  const mat = async (tag: string, deadlineSql: string, status = 'open') =>
    (
      await db.pool.query(
        `INSERT INTO materials (code, name, status, quote_deadline) VALUES ($1, $2, $3, ${deadlineSql}) RETURNING id`,
        [`QD-${tag}-${sfx}`, `QD ${tag} ${sfx}`, status]
      )
    ).rows[0].id as number;

  beforeAll(async () => {
    db = await import('../src/db');
    n = await import('../src/notifications');
    qd = await import('../src/quote-deadline');
    await db.initSchema();
    sidA = (await db.pool.query(`INSERT INTO suppliers (name) VALUES ($1) RETURNING id`, [`QD A ${sfx}`])).rows[0].id;
    sidB = (await db.pool.query(`INSERT INTO suppliers (name) VALUES ($1) RETURNING id`, [`QD B ${sfx}`])).rows[0].id;
  });

  it('süresi geçmiş malzemeye satıcı teklif veremez', async () => {
    const id = await mat('past', `now() - interval '2 minutes'`);
    expect(await qd.supplierQuoteBlock(db.pool, id)).toBe('Bu malzeme için son teklif tarihi geçti.');
  });

  it('süresi gelecekte olan malzeme serbest', async () => {
    const id = await mat('future', `now() + interval '2 days'`);
    expect(await qd.supplierQuoteBlock(db.pool, id)).toBeNull();
  });

  it('kapalı ve olmayan malzeme engellenir', async () => {
    const id = await mat('closed', 'NULL', 'closed');
    expect(await qd.supplierQuoteBlock(db.pool, id)).toBe('Bu malzeme için teklif toplama kapatılmış.');
    expect(await qd.supplierQuoteBlock(db.pool, 2147483000)).toBe('Seçilen malzeme bulunamadı.');
  });

  it('deadline kuralı yalnızca teklifi olmayan satıcıya uyarı üretir', async () => {
    const id = await mat('rule', `now() + interval '2 hours'`);
    await db.pool.query(`INSERT INTO quotes (material_id, supplier_id, price, currency, status) VALUES ($1, $2, 10, 'TRY', 'received')`, [id, sidA]);
    // Paylaşılan DB'de başka satıcılar da olabilir; yalnızca A ve B'ye bakılır.
    const all = (await n.RULES.quote_deadline(db.pool)).filter((a) => a.key.startsWith(`quote_deadline:m${id}:`));
    expect(all.filter((a) => a.supplier_id === sidA)).toHaveLength(0);
    const alerts = all.filter((a) => a.supplier_id === sidB);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].supplier_id).toBe(sidB);
    expect(alerts[0].key).toBe(`quote_deadline:m${id}:s${sidB}`);
    expect(alerts[0].kind).toBe('quote_deadline');
    expect(alerts[0].severity).toBe('warning');
    expect(alerts[0].body).toBe('Henüz teklif vermediniz.');
  });

  it('deadline 24 saatten uzaksa uyarı yok', async () => {
    const id = await mat('far', `now() + interval '30 hours'`);
    const alerts = (await n.RULES.quote_deadline(db.pool)).filter((a) => a.key.startsWith(`quote_deadline:m${id}:`));
    expect(alerts).toHaveLength(0);
  });
  it('son teklif dakikasının sonuna kadar açık (23:59 → 24:00 kapanır)', async () => {
    const open = await mat('edge-open', `now() - interval '30 seconds'`);
    expect(await qd.supplierQuoteBlock(db.pool, open)).toBeNull();
    const closed = await mat('edge-closed', `now() - interval '61 seconds'`);
    expect(await qd.supplierQuoteBlock(db.pool, closed)).toBe('Bu malzeme için son teklif tarihi geçti.');
    const rule = (await n.RULES.quote_deadline(db.pool)).filter((a) => a.key.startsWith(`quote_deadline:m${open}:`));
    expect(rule.some((a) => a.supplier_id === sidB)).toBe(true);
    const gone = (await n.RULES.quote_deadline(db.pool)).filter((a) => a.key.startsWith(`quote_deadline:m${closed}:`));
    expect(gone).toHaveLength(0);
    const near = await mat('edge-24h', `now() + interval '23 hours 59 minutes 30 seconds'`);
    const nearAlerts = (await n.RULES.quote_deadline(db.pool)).filter((a) => a.key.startsWith(`quote_deadline:m${near}:`));
    expect(nearAlerts).toHaveLength(0);
  });
});
