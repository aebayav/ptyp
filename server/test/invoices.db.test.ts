// Satıcı faturası alan modülü (PostgreSQL). PTYP_TEST_DB=1 olmadan atlanır.
import { describe, it, expect, beforeAll } from 'vitest';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('satıcı faturası (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let inv: typeof import('../src/invoices');
  const sfx = String(Date.now());
  let A: number; // vergi bilgisi dolu
  let B: number; // vergi bilgisi boş
  let uid: number;
  let n = 0;

  // Her çağrı yeni bir malzeme ve bu satıcının seçili teklifini oluşturur
  const selQuote = async (sid: number, qty: number, price: number, currency = 'TRY') => {
    const tag = `${sfx}-${++n}`;
    const m = await db.pool.query(
      `INSERT INTO materials (code, name, unit, quantity) VALUES ($1, $2, 'adet', $3) RETURNING id`,
      [`INV-${tag}`, `Fatura Malz ${tag}`, qty]
    );
    const q = await db.pool.query(
      `INSERT INTO quotes (material_id, supplier_id, price, currency, status) VALUES ($1,$2,$3,$4,'selected') RETURNING id`,
      [m.rows[0].id, sid, price, currency]
    );
    return q.rows[0].id as number;
  };
  const input = (quote_ids: number[], invoice_no = `F-${sfx}-${++n}`) => ({
    invoice_no,
    invoice_date: '2026-12-04',
    vat_rate: 20,
    notes: '',
    quote_ids,
  });
  const fail = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as InstanceType<typeof inv.InvoiceError>;
    }
    throw new Error('hata bekleniyordu');
  };

  let m1: number, m2: number, m3: number;

  beforeAll(async () => {
    db = await import('../src/db');
    inv = await import('../src/invoices');
    await db.initSchema();
    A = (
      await db.pool.query(
        `INSERT INTO suppliers (name, tax_office, tax_number, address) VALUES ($1, 'Çankaya', '1234567890', 'Ankara') RETURNING id`,
        [`INV A ${sfx}`]
      )
    ).rows[0].id;
    B = (await db.pool.query(`INSERT INTO suppliers (name) VALUES ($1) RETURNING id`, [`INV B ${sfx}`])).rows[0].id;
    uid = (
      await db.pool.query(`INSERT INTO users (username, password_hash, role) VALUES ($1, 'x', 'owner') RETURNING id`, [
        `inv-owner-${sfx}`,
      ])
    ).rows[0].id;
    await db.pool.query(
      `INSERT INTO company_profile (id, name, tax_office, tax_number, address)
       VALUES (1, 'PTYP Enerji', 'Kavaklıdere', '9876543210', 'Ankara')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, tax_office = EXCLUDED.tax_office,
         tax_number = EXCLUDED.tax_number, address = EXCLUDED.address`
    );
    m1 = await selQuote(A, 10, 12.5);
    m2 = await selQuote(A, 3, 100);
    m3 = await selQuote(A, 1, 50, 'USD');
  });

  it('taslak oluşturur ve toplamları SQL ile hesaplar', async () => {
    const d = await inv.createDraft(A, uid, input([m1, m2]));
    expect(d.status).toBe('draft');
    expect(d.currency).toBe('TRY');
    expect(d.subtotal).toBe('425.00');
    expect(d.vat_amount).toBe('85.00');
    expect(d.total).toBe('510.00');
    expect(d.lines.length).toBe(2);
    expect(d.lines.map((l) => l.quote_id)).toEqual([m1, m2]);
    expect(d.lines[0].amount).toBe('125.00');
    expect(d.invalid_lines).toEqual([]);
    expect(d.seller.tax_number).toBe('1234567890');
    expect(d.buyer.tax_number).toBe('9876543210');
    await inv.deleteDraft(d.id, A);
    await expect(inv.getInvoice(d.id)).rejects.toMatchObject({ status: 404 });
  });

  it('farklı para birimi reddedilir', async () => {
    const e = await fail(inv.createDraft(A, uid, input([m1, m3])));
    expect(e).toBeInstanceOf(inv.InvoiceError);
    expect(e.status).toBe(400);
    expect(e.message).toBe('Bir faturadaki tüm teklifler aynı para biriminde olmalıdır.');
  });

  it('aynı teklif iki taslağa aynı anda eklenemez', async () => {
    const q = await selQuote(A, 1, 10);
    const res = await Promise.allSettled([inv.createDraft(A, uid, input([q])), inv.createDraft(A, uid, input([q]))]);
    const ok = res.filter((r) => r.status === 'fulfilled');
    const bad = res.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0].reason).toBeInstanceOf(inv.InvoiceError);
    expect(bad[0].reason.status).toBe(409);
    expect(bad[0].reason.message).toBe('Seçilen tekliflerden biri başka bir faturaya eklendi; listeyi yenileyin.');
  });

  it('başka satıcının faturası 404', async () => {
    const q = await selQuote(A, 1, 10);
    const d = await inv.createDraft(A, uid, input([q]));
    const e = await fail(inv.getInvoice(d.id, B));
    expect(e.status).toBe(404);
    expect(e.message).toBe('Fatura bulunamadı.');
  });

  it('aynı fatura numarası 409', async () => {
    const no = `DUP-${sfx}`;
    await inv.createDraft(A, uid, input([await selQuote(A, 1, 10)], no));
    const e = await fail(inv.createDraft(A, uid, input([await selQuote(A, 1, 10)], no)));
    expect(e.status).toBe(409);
    expect(e.message).toBe('Bu fatura numarası zaten kullanılıyor.');
  });

  it('seçimi kaldırılan kalem gönderimi engeller', async () => {
    const qa = await selQuote(A, 10, 12.5);
    const qb = await selQuote(A, 3, 100);
    const d = await inv.createDraft(A, uid, input([qa, qb]));
    await db.pool.query(`UPDATE quotes SET status = 'received' WHERE id = $1`, [qb]);
    const g = await inv.getInvoice(d.id, A);
    expect(g.invalid_lines).toEqual([expect.objectContaining({ quote_id: qb, reason: 'Teklif artık seçili değil.' })]);
    expect(g.subtotal).toBe('125.00');
    const e = await fail(inv.submitInvoice(d.id, A));
    expect(e.status).toBe(400);
    expect(e.message).toBe('Bazı kalemler artık faturalanamaz.');
    expect((e.details as any).invalid_lines[0].quote_id).toBe(qb);
  });

  it('vergi bilgisi eksik satıcı gönderemez', async () => {
    const q = await selQuote(B, 1, 10);
    const d = await inv.createDraft(B, uid, input([q]));
    const e = await fail(inv.submitInvoice(d.id, B));
    expect(e.status).toBe(400);
    expect(e.message.startsWith('Firma bilgileriniz eksik')).toBe(true);
  });

  it('gönderim taraf bilgisini kopyalar ve personeli bilgilendirir', async () => {
    const d = await inv.createDraft(A, uid, input([await selQuote(A, 2, 10)]));
    const s = await inv.submitInvoice(d.id, A);
    expect(s.status).toBe('submitted');
    expect(s.submitted_at).toBeTruthy();
    const row = (await db.pool.query(`SELECT seller_tax_number, buyer_tax_number FROM invoices WHERE id = $1`, [d.id])).rows[0];
    expect(row.seller_tax_number).toBe('1234567890');
    expect(row.buyer_tax_number).toBe('9876543210');
    const nt = await db.pool.query(`SELECT supplier_id, title, body FROM notifications WHERE dedupe_key = $1`, [
      `invoice_submitted:${d.id}`,
    ]);
    expect(nt.rows).toHaveLength(1);
    expect(nt.rows[0].supplier_id).toBeNull();
    expect(nt.rows[0].body).toBe('24.00 TRY');
    // Gönderilmiş fatura güncellenemez
    const e = await fail(inv.updateDraft(d.id, A, input([await selQuote(A, 1, 10)])));
    expect(e.status).toBe(409);
    expect(e.message).toBe('Yalnızca taslak fatura değiştirilebilir.');
  });

  it('ret gerekçe ister; ret → iptal → teklif yeniden faturalanır', async () => {
    const q = await selQuote(A, 1, 10);
    const no = `RET-${sfx}`;
    const d = await inv.createDraft(A, uid, input([q], no));
    expect((await inv.listBillableQuotes(db.pool, A)).some((r) => r.quote_id === q)).toBe(false);
    expect((await inv.listBillableQuotes(db.pool, A, d.id)).some((r) => r.quote_id === q)).toBe(true);
    await inv.submitInvoice(d.id, A);
    const e = await fail(inv.decideInvoice(d.id, uid, 'reject', '  '));
    expect(e.status).toBe(400);
    expect(e.message).toBe('Ret gerekçesi zorunludur.');
    const r = await inv.decideInvoice(d.id, uid, 'reject', 'Tutar hatalı');
    expect(r.status).toBe('rejected');
    expect(r.reject_reason).toBe('Tutar hatalı');
    const dec = await db.pool.query(`SELECT supplier_id, severity, body FROM notifications WHERE dedupe_key = $1`, [
      `invoice_decision:${d.id}`,
    ]);
    expect(dec.rows[0]).toMatchObject({ supplier_id: A, severity: 'warning', body: 'Tutar hatalı' });
    const sub = await db.pool.query(`SELECT resolved_at FROM notifications WHERE dedupe_key = $1`, [`invoice_submitted:${d.id}`]);
    expect(sub.rows[0].resolved_at).not.toBeNull();
    const c = await inv.cancelInvoice(d.id, A);
    expect(c.status).toBe('cancelled');
    expect((await inv.listBillableQuotes(db.pool, A)).some((r) => r.quote_id === q)).toBe(true);
    const again = await inv.createDraft(A, uid, input([q], no));
    expect(again.invoice_no).toBe(no);
    // İptal edilmiş fatura için karar verilemez
    expect((await fail(inv.decideInvoice(d.id, uid, 'accept'))).status).toBe(409);
  });

  it('suggestInvoiceNo', async () => {
    const C = (await db.pool.query(`INSERT INTO suppliers (name) VALUES ($1) RETURNING id`, [`INV C ${sfx}`])).rows[0].id;
    expect(await inv.suggestInvoiceNo(db.pool, C, 2026)).toBe('PTYP-2026-0001');
    await inv.createDraft(C, uid, input([await selQuote(C, 1, 10)], 'PTYP-2026-0007'));
    expect(await inv.suggestInvoiceNo(db.pool, C, 2026)).toBe('PTYP-2026-0008');
  });

  it('lockedQuotes yalnızca kilitleyen durumları sayar', async () => {
    const qd = await selQuote(A, 1, 10);
    const qs = await selQuote(A, 1, 10);
    await inv.createDraft(A, uid, input([qd]));
    const s = await inv.createDraft(A, uid, input([qs]));
    await inv.submitInvoice(s.id, A);
    const map = await inv.lockedQuotes(db.pool, [qd, qs]);
    expect(map.has(qd)).toBe(false);
    expect(map.get(qs)).toBe(s.invoice_no);
  });

  it('releaseDraftLines taslaktan kalemi siler ve toplamı yeniden hesaplar', async () => {
    const qa = await selQuote(A, 10, 12.5);
    const qb = await selQuote(A, 3, 100);
    const d = await inv.createDraft(A, uid, input([qa, qb]));
    await inv.releaseDraftLines(db.pool, [qb]);
    const row = (await db.pool.query(`SELECT subtotal::text, total::text FROM invoices WHERE id = $1`, [d.id])).rows[0];
    expect(row).toEqual({ subtotal: '125.00', total: '150.00' });
    const list = await inv.listInvoices({ supplierId: A, status: 'draft' });
    expect(list.find((r) => r.id === d.id)).toMatchObject({ total: '150.00', line_count: 1 });
  });
  it('getInvoice gönderilmiş faturanın kalemlerini teklif fiyatı değişse de yenilemez (yarış dahil)', async () => {
    const q = await selQuote(A, 2, 100);
    const d = await inv.createDraft(A, uid, input([q]));
    await db.pool.query('UPDATE quotes SET price = 200 WHERE id = $1', [q]);
    // Başka bir işlem faturayı kilitleyip gönderilmiş yapar; getInvoice bu sırada çalışır.
    const t = await db.pool.connect();
    let pending: Promise<unknown> | undefined;
    try {
      await t.query('BEGIN');
      await t.query('SELECT id FROM invoices WHERE id = $1 FOR UPDATE', [d.id]);
      await t.query(`UPDATE invoices SET status = 'submitted', submitted_at = now() WHERE id = $1`, [d.id]);
      pending = inv.getInvoice(d.id, A);
      await new Promise((r) => setTimeout(r, 300));
      await t.query('COMMIT');
    } finally {
      t.release();
    }
    const got = (await pending) as Awaited<ReturnType<typeof inv.getInvoice>>;
    expect(got.status).toBe('submitted');
    expect(got.lines[0].unit_price).toBe('100.00');
    await db.pool.query('UPDATE quotes SET price = 300 WHERE id = $1', [q]);
    const again = await inv.getInvoice(d.id, A);
    expect(again.lines[0].unit_price).toBe('100.00');
    const raw = await db.pool.query('SELECT unit_price::text AS p FROM invoice_lines WHERE invoice_id = $1', [d.id]);
    expect(raw.rows[0].p).toBe('100.00');
  });
  it('kilitlenme/serileştirme hataları 409 çakışma hatasına çevrilir', () => {
    for (const code of ['40P01', '40001']) {
      const e = inv.txConflict(Object.assign(new Error('pg'), { code })) as InstanceType<typeof inv.InvoiceError>;
      expect(e).toBeInstanceOf(inv.InvoiceError);
      expect(e.status).toBe(409);
      expect(e.message).toBe('İşlem başka bir işlemle çakıştı; lütfen tekrar deneyin.');
    }
    const other = Object.assign(new Error('pg'), { code: '23503' });
    expect(inv.txConflict(other)).toBe(other);
  });

  it('kalemler teklif sırasıyla eklenir ama position girdi sırasını korur', async () => {
    const qa = await selQuote(A, 1, 10);
    const qb = await selQuote(A, 1, 20);
    const d = await inv.createDraft(A, uid, input([qb, qa]));
    expect(d.lines.map((l) => [l.quote_id, l.position])).toEqual([
      [qb, 1],
      [qa, 2],
    ]);
    const raw = await db.pool.query('SELECT quote_id FROM invoice_lines WHERE invoice_id = $1 ORDER BY id', [d.id]);
    expect(raw.rows.map((r) => r.quote_id)).toEqual([qa, qb]);
  });
  it('başka satıcının ya da olmayan teklif malzeme adını sızdırmaz', async () => {
    const qb = await selQuote(B, 1, 10);
    const e1 = await fail(inv.createDraft(A, uid, input([qb])));
    expect(e1.status).toBe(400);
    expect(e1.message).toBe(`#${qb} faturalanabilir bir teklif değil.`);
    const e2 = await fail(inv.createDraft(A, uid, input([999999999])));
    expect(e2.message).toBe('#999999999 faturalanabilir bir teklif değil.');
    const own = await selQuote(A, 1, 10);
    await db.pool.query(`UPDATE quotes SET status = 'received' WHERE id = $1`, [own]);
    const name = (await db.pool.query('SELECT m.name FROM quotes q JOIN materials m ON m.id = q.material_id WHERE q.id = $1', [own])).rows[0].name;
    const e3 = await fail(inv.createDraft(A, uid, input([own])));
    expect(e3.message).toBe(`"${name}" faturalanabilir bir teklif değil.`);
  });
});
