import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('satıcı portalı şeması ve vergi alanları (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let suppliers: typeof import('../src/routes/suppliers');

  beforeAll(async () => {
    db = await import('../src/db');
    suppliers = await import('../src/routes/suppliers');
    await db.initSchema();
  });
  afterAll(async () => {
    await db.pool.end();
  });

  it('migrasyon 26 tabloları ve kısmi indexleri oluşturur', async () => {
    const { rows } = await db.pool.query(
      `SELECT indexname FROM pg_indexes WHERE indexname IN ('uq_invoice_lines_active_quote','uq_invoices_supplier_no')`
    );
    const names = rows.map((r: any) => r.indexname).sort();
    expect(names).toEqual(['uq_invoice_lines_active_quote', 'uq_invoices_supplier_no']);
    await expect(db.initSchema()).resolves.not.toThrow();
  });

  it('validateTaxNumber', () => {
    const msg = 'Vergi numarası 10 (VKN) veya 11 (TCKN) haneli olmalıdır.';
    expect(suppliers.validateTaxNumber('')).toBeNull();
    expect(suppliers.validateTaxNumber('1234567890')).toBeNull();
    expect(suppliers.validateTaxNumber('12345678901')).toBeNull();
    expect(suppliers.validateTaxNumber('12345')).toBe(msg);
    expect(suppliers.validateTaxNumber('12345abcde')).toBe(msg);
  });

  it('company_profile tek satırdır', async () => {
    await expect(db.pool.query('INSERT INTO company_profile (id) VALUES (2)')).rejects.toThrow();
  });

  it('satıcı kendi kartında iç notları görmez', async () => {
    const name = `Gizlilik Testi ${Date.now()}`;
    const ins = await db.pool.query(
      `INSERT INTO suppliers (name, notes, tax_number) VALUES ($1, 'ic-not', '1234567890') RETURNING id`,
      [name]
    );
    const row = await suppliers.getSupplierSelf(db.pool, ins.rows[0].id);
    expect(row.name).toBe(name);
    expect(row.tax_number).toBe('1234567890');
    expect(row).not.toHaveProperty('notes');
    expect(row).not.toHaveProperty('created_at');
    expect(suppliers.SUPPLIER_SELF_COLUMNS).not.toContain('notes');
    await db.pool.query('DELETE FROM suppliers WHERE id = $1', [ins.rows[0].id]);
  });
});
