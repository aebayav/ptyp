// Faturadaki tekliflerin yönetici işlemlerine karşı kilidi + teklif seçim bildirimleri.
import { describe, it, expect, beforeAll } from 'vitest';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('fatura kilidi ve seçim bildirimleri (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let inv: typeof import('../src/invoices');
  let quotes: typeof import('../src/routes/quotes');
  let materials: typeof import('../src/routes/materials');
  let suppliers: typeof import('../src/routes/suppliers');
  const sfx = String(Date.now());
  let A: number;
  let uid: number;
  let n = 0;

  const mkMaterial = async () => {
    const tag = `${sfx}-${++n}`;
    const m = await db.pool.query(
      `INSERT INTO materials (code, name, unit, quantity) VALUES ($1, $2, 'adet', 5) RETURNING id, name`,
      [`LK-${tag}`, `Kilit Malz ${tag}`]
    );
    return m.rows[0] as { id: number; name: string };
  };
  const mkQuote = async (materialId: number, sid: number, price = 100, status = 'selected') =>
    (
      await db.pool.query(
        `INSERT INTO quotes (material_id, supplier_id, price, currency, status) VALUES ($1,$2,$3,'TRY',$4) RETURNING id`,
        [materialId, sid, price, status]
      )
    ).rows[0].id as number;
  const mkSupplier = async () =>
    (await db.pool.query(`INSERT INTO suppliers (name, tax_office, tax_number, address) VALUES ($1, 'Çankaya', '1234567890', 'Ankara') RETURNING id`, [`LK Sat ${sfx}-${++n}`])).rows[0]
      .id as number;
  const draft = (sid: number, quote_ids: number[]) =>
    inv.createDraft(sid, uid, {
      invoice_no: `LK-${sfx}-${++n}`,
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

  beforeAll(async () => {
    db = await import('../src/db');
    inv = await import('../src/invoices');
    quotes = await import('../src/routes/quotes');
    materials = await import('../src/routes/materials');
    suppliers = await import('../src/routes/suppliers');
    await db.initSchema();
    await db.pool.query(
      `INSERT INTO company_profile (id, name, tax_office, tax_number, address)
       VALUES (1, 'PTYP Enerji', 'Kavaklıdere', '9876543210', 'Ankara')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, tax_office = EXCLUDED.tax_office,
         tax_number = EXCLUDED.tax_number, address = EXCLUDED.address`
    );
    A = await mkSupplier();
    uid = (
      await db.pool.query(`INSERT INTO users (username, password_hash, role) VALUES ($1, 'x', 'owner') RETURNING id`, [
        `lk-owner-${sfx}`,
      ])
    ).rows[0].id;
  });

  it('gönderilmiş faturadaki teklif değiştirilemez', async () => {
    const m = await mkMaterial();
    const q = await mkQuote(m.id, A);
    const d = await draft(A, [q]);
    await inv.submitInvoice(d.id, A);
    const e = await fail(quotes.assertQuoteMutable(db.pool, q));
    expect(e.status).toBe(409);
    expect(e.message).toContain(d.invoice_no);
    expect(e.message).toBe(`Bu teklif ${d.invoice_no} numaralı faturada; önce faturanın iptal edilmesi gerekir.`);
    const e2 = await fail(materials.assertMaterialMutable(db.pool, m.id, 'delete'));
    expect(e2.status).toBe(409);
    expect(e2.message).toContain(d.invoice_no);
  });

  it('taslaktaki teklif değiştirilebilir, silinince taslak kalemi de düşer', async () => {
    const m = await mkMaterial();
    const q = await mkQuote(m.id, A, 250);
    const d = await draft(A, [q]);
    await quotes.assertQuoteMutable(db.pool, q);
    await inv.releaseDraftLines(db.pool, [q]);
    await db.pool.query('DELETE FROM quotes WHERE id = $1', [q]);
    const after = await inv.getInvoice(d.id, A);
    expect(after.lines).toHaveLength(0);
  });

  it('kilitli teklifin malzemesinde miktar değişmez, ad değişir', async () => {
    const m = await mkMaterial();
    const q = await mkQuote(m.id, A);
    const d = await draft(A, [q]);
    await inv.submitInvoice(d.id, A);
    const e = await fail(materials.assertMaterialMutable(db.pool, m.id, { quantity: 99 }));
    expect(e.status).toBe(409);
    expect(e.message).toContain(d.invoice_no);
    await fail(materials.assertMaterialMutable(db.pool, m.id, { unit: 'kg' }));
    await materials.assertMaterialMutable(db.pool, m.id, {});
  });

  it('iptal edilmiş faturası olan satıcı silinemez', async () => {
    const S = await mkSupplier();
    const m = await mkMaterial();
    const q = await mkQuote(m.id, S);
    const d = await draft(S, [q]);
    await inv.submitInvoice(d.id, S);
    await inv.decideInvoice(d.id, uid, 'reject', 'hatalı');
    await inv.cancelInvoice(d.id, S);
    const e = await fail(suppliers.assertSupplierDeletable(db.pool, S));
    expect(e.status).toBe(409);
    expect(e.message).toBe('Bu satıcının faturaları var; geçmiş korunması için silinemez.');
  });

  it('iptal edilmiş faturadaki teklif silinemez ama düzenlenebilir/seçimi kaldırılabilir', async () => {
    const m = await mkMaterial();
    const q = await mkQuote(m.id, A);
    const d = await draft(A, [q]);
    await inv.submitInvoice(d.id, A);
    await inv.decideInvoice(d.id, uid, 'reject', 'hatalı');
    await fail(quotes.assertQuoteMutable(db.pool, q));
    await inv.cancelInvoice(d.id, A);
    await quotes.assertQuoteMutable(db.pool, q);
    await quotes.unselectQuote(db.pool, q);
    const e = await fail(quotes.assertQuoteDeletable(db.pool, [q]));
    expect(e.status).toBe(409);
    expect(e.message).toBe(
      `Bu teklif ${d.invoice_no} numaralı iptal edilmiş faturada kayıtlı; geçmiş korunması için silinemez.`
    );
    await quotes.assertQuoteDeletable(db.pool, []);
  });

  it('yalnızca taslağı olan satıcı silinebilir (taslak faturalar da gider)', async () => {
    const S = await mkSupplier();
    const m = await mkMaterial();
    const q = await mkQuote(m.id, S);
    const d = await draft(S, [q]);
    await suppliers.assertSupplierDeletable(db.pool, S);
    await suppliers.deleteSupplierCascade(db.pool, S);
    const r = await db.pool.query('SELECT 1 FROM invoices WHERE id = $1', [d.id]);
    expect(r.rowCount).toBe(0);
    const s = await db.pool.query('SELECT 1 FROM suppliers WHERE id = $1', [S]);
    expect(s.rowCount).toBe(0);
  });

  it('seçim bildirimi', async () => {
    const S1 = await mkSupplier();
    const S2 = await mkSupplier();
    const m = await mkMaterial();
    const q1 = await mkQuote(m.id, S1, 10, 'received');
    const q2 = await mkQuote(m.id, S2, 20, 'received');
    const r1 = await quotes.selectQuote(db.pool, q1);
    expect(r1).toEqual({ selected_id: q1, unselected_id: null });
    const n1 = await db.pool.query('SELECT * FROM notifications WHERE dedupe_key = $1', [`quote_selected:${q1}`]);
    expect(n1.rows[0].kind).toBe('quote_selected');
    expect(n1.rows[0].supplier_id).toBe(S1);
    expect(n1.rows[0].title).toBe(`"${m.name}" teklifiniz seçildi`);
    const r2 = await quotes.selectQuote(db.pool, q2);
    expect(r2).toEqual({ selected_id: q2, unselected_id: q1 });
    const n1b = await db.pool.query('SELECT * FROM notifications WHERE dedupe_key = $1', [`quote_selected:${q1}`]);
    expect(n1b.rows[0].kind).toBe('quote_unselected');
    expect(n1b.rows[0].severity).toBe('warning');
    const n2 = await db.pool.query('SELECT kind, supplier_id FROM notifications WHERE dedupe_key = $1', [`quote_selected:${q2}`]);
    expect(n2.rows[0]).toMatchObject({ kind: 'quote_selected', supplier_id: S2 });
    await quotes.unselectQuote(db.pool, q2);
    const n2b = await db.pool.query('SELECT kind FROM notifications WHERE dedupe_key = $1', [`quote_selected:${q2}`]);
    expect(n2b.rows[0].kind).toBe('quote_unselected');
  });

  it('seçili teklif faturadaysa başka teklif seçilemez; QUOTE_SELECT fatura no döner', async () => {
    const S1 = await mkSupplier();
    const S2 = await mkSupplier();
    const m = await mkMaterial();
    const q1 = await mkQuote(m.id, S1, 10, 'selected');
    const q2 = await mkQuote(m.id, S2, 20, 'received');
    const d = await draft(S1, [q1]);
    await inv.submitInvoice(d.id, S1);
    const e = await fail(quotes.selectQuote(db.pool, q2));
    expect(e.status).toBe(409);
    expect(e.message).toContain(d.invoice_no);
    const { QUOTE_SELECT } = await import('../src/quote-sql');
    const r = await db.pool.query(QUOTE_SELECT + ' WHERE q.id = $1', [q1]);
    expect(r.rows[0].invoice_no).toBe(d.invoice_no);
    expect(r.rows[0].invoice_status).toBe('submitted');
  });
  const ownerInput = (materialId: number, supplierId: number, status: string, price = 30) => ({
    material_id: materialId,
    supplier_id: supplierId,
    price,
    currency: 'TRY',
    delivery_days: null,
    validity_date: null,
    status,
    notes: '',
  });
  const statuses = async (materialId: number) =>
    (await db.pool.query('SELECT id, status FROM quotes WHERE material_id = $1 ORDER BY id', [materialId])).rows.map(
      (r) => [r.id, r.status]
    );

  it('yönetici formu: faturadaki seçili teklifin malzemesine "seçildi" teklif eklenemez/düzenlenemez', async () => {
    const S1 = await mkSupplier();
    const S2 = await mkSupplier();
    const m = await mkMaterial();
    const q1 = await mkQuote(m.id, S1, 10, 'selected');
    const q2 = await mkQuote(m.id, S2, 20, 'received');
    const d = await draft(S1, [q1]);
    await inv.submitInvoice(d.id, S1);
    const before = await statuses(m.id);
    const e1 = await fail(quotes.createQuote(ownerInput(m.id, S2, 'selected')));
    expect(e1.status).toBe(409);
    expect(e1.message).toContain(d.invoice_no);
    const e2 = await fail(quotes.updateQuote(q2, ownerInput(m.id, S2, 'selected', 20)));
    expect(e2.status).toBe(409);
    expect(await statuses(m.id)).toEqual(before);
  });

  it('yönetici formu: "seçildi" durumu selectQuote/unselectQuote üzerinden gider', async () => {
    const S1 = await mkSupplier();
    const S2 = await mkSupplier();
    const m = await mkMaterial();
    const q1 = await mkQuote(m.id, S1, 10, 'selected');
    const created = await quotes.createQuote(ownerInput(m.id, S2, 'selected'));
    expect(await statuses(m.id)).toEqual([
      [q1, 'received'],
      [created, 'selected'],
    ]);
    const n1 = await db.pool.query('SELECT kind FROM notifications WHERE dedupe_key = $1', [`quote_selected:${q1}`]);
    expect(n1.rows[0].kind).toBe('quote_unselected');
    const n2 = await db.pool.query('SELECT kind FROM notifications WHERE dedupe_key = $1', [`quote_selected:${created}`]);
    expect(n2.rows[0].kind).toBe('quote_selected');
    await quotes.updateQuote(q1, ownerInput(m.id, S1, 'selected', 10));
    expect(await statuses(m.id)).toEqual([
      [q1, 'selected'],
      [created, 'received'],
    ]);
    await quotes.updateQuote(q1, ownerInput(m.id, S1, 'requested', 10));
    expect(await statuses(m.id)).toEqual([
      [q1, 'requested'],
      [created, 'received'],
    ]);
    const n1b = await db.pool.query('SELECT kind FROM notifications WHERE dedupe_key = $1', [`quote_selected:${q1}`]);
    expect(n1b.rows[0].kind).toBe('quote_unselected');
  });

  it('selectQuote: önceden seçili iki teklif varsa ve biri faturadaysa 409, hiçbiri düşürülmez', async () => {
    const S1 = await mkSupplier();
    const S2 = await mkSupplier();
    const S3 = await mkSupplier();
    const m = await mkMaterial();
    const q1 = await mkQuote(m.id, S1, 10, 'selected');
    const q2 = await mkQuote(m.id, S2, 20, 'selected');
    const q3 = await mkQuote(m.id, S3, 30, 'received');
    const d = await draft(S2, [q2]);
    await inv.submitInvoice(d.id, S2);
    const e = await fail(quotes.selectQuote(db.pool, q3));
    expect(e.status).toBe(409);
    expect(e.message).toContain(d.invoice_no);
    expect(await statuses(m.id)).toEqual([
      [q1, 'selected'],
      [q2, 'selected'],
      [q3, 'received'],
    ]);
  });

  it('selectQuote: önceden seçili tüm teklifler düşürülür ve hepsine bildirim gider', async () => {
    const S1 = await mkSupplier();
    const S2 = await mkSupplier();
    const S3 = await mkSupplier();
    const m = await mkMaterial();
    const q1 = await mkQuote(m.id, S1, 10, 'selected');
    const q2 = await mkQuote(m.id, S2, 20, 'selected');
    const q3 = await mkQuote(m.id, S3, 30, 'received');
    await quotes.selectQuote(db.pool, q3);
    expect(await statuses(m.id)).toEqual([
      [q1, 'received'],
      [q2, 'received'],
      [q3, 'selected'],
    ]);
    for (const q of [q1, q2]) {
      const r = await db.pool.query('SELECT kind, supplier_id FROM notifications WHERE dedupe_key = $1', [`quote_selected:${q}`]);
      expect(r.rows[0].kind).toBe('quote_unselected');
    }
  });
});
