import { Router, Request, Response } from 'express';
import { pool } from '../db';
import { requireAuth, requireRole, AuthedRequest } from '../auth';
import { Queryable } from '../supplier-notify';
import { InvoiceError, txConflict } from '../invoices';

const router = Router();

/** Boş değer geçerlidir; dolu ise 10 (VKN) veya 11 (TCKN) rakam olmalıdır. Hata mesajı ya da null döner. */
export function validateTaxNumber(raw: string): string | null {
  const v = String(raw ?? '').trim();
  if (v === '') return null;
  return /^\d{10,11}$/.test(v) ? null : 'Vergi numarası 10 (VKN) veya 11 (TCKN) haneli olmalıdır.';
}

/** Satıcıya dönen kolonlar; iç `notes` alanı bilerek yok. */
export const SUPPLIER_SELF_COLUMNS = 'id, name, contact_name, phone, email, address, tax_office, tax_number';

export async function getSupplierSelf(q: { query: (sql: string, p?: any[]) => Promise<{ rows: any[] }> }, sid: number) {
  const { rows } = await q.query(`SELECT ${SUPPLIER_SELF_COLUMNS} FROM suppliers WHERE id = $1`, [sid]);
  return rows[0] ?? null;
}

/** Satıcının taslak dışında faturası (iptaller dahil) varsa 409 fırlatır; teklifleri kilitler. `db` işlem istemcisi olmalıdır. */
export async function assertSupplierDeletable(db: Queryable, supplierId: number): Promise<void> {
  await db.query('SELECT id FROM quotes WHERE supplier_id = $1 ORDER BY id FOR UPDATE', [supplierId]);
  const { rows } = await db.query(
    `SELECT invoice_no FROM invoices WHERE supplier_id = $1 AND status <> 'draft' ORDER BY id LIMIT 1`,
    [supplierId]
  );
  if (rows.length) throw new InvoiceError('Bu satıcının faturaları var; geçmiş korunması için silinemez.', 409);
}

/** Taslak faturaları siler, ardından satıcıyı (ve cascade ile tekliflerini) siler. Silinen satır sayısını döner. */
export async function deleteSupplierCascade(db: Queryable, supplierId: number): Promise<number> {
  await db.query(`DELETE FROM invoices WHERE supplier_id = $1 AND status = 'draft'`, [supplierId]);
  const r = await db.query('DELETE FROM suppliers WHERE id = $1', [supplierId]);
  return r.rowCount ?? 0;
}

const NO_SUPPLIER = 'Hesabınız bir satıcı firmasına bağlı değil. Yöneticinizle iletişime geçin.';

// Satıcının kendi kartı (owner kısıtından önce tanımlanır)
router.get('/me', requireAuth, requireRole('supplier'), async (req: AuthedRequest, res: Response) => {
  const sid = req.user!.supplier_id;
  if (!sid) return res.status(403).json({ error: NO_SUPPLIER });
  const row = await getSupplierSelf(pool, sid);
  if (!row) return res.status(404).json({ error: 'Satıcı bulunamadı.' });
  res.json(row);
});

router.put('/me', requireAuth, requireRole('supplier'), async (req: AuthedRequest, res: Response) => {
  const sid = req.user!.supplier_id;
  if (!sid) return res.status(403).json({ error: NO_SUPPLIER });
  const b = req.body || {};
  const str = (k: string) => String(b[k] ?? '').trim();
  const taxErr = validateTaxNumber(str('tax_number'));
  if (taxErr) return res.status(400).json({ error: taxErr });
  const { rows } = await pool.query(
    `UPDATE suppliers SET phone=$1, email=$2, address=$3, tax_office=$4, tax_number=$5
     WHERE id=$6 RETURNING ${SUPPLIER_SELF_COLUMNS}`,
    [str('phone'), str('email'), str('address'), str('tax_office'), str('tax_number'), sid]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Satıcı bulunamadı.' });
  res.json(rows[0]);
});

// Satıcı yönetimi yalnızca iş sahibine açık
router.use(requireAuth, requireRole('owner'));

// Tüm satıcılar (teklif sayısıyla)
router.get('/', async (_req: Request, res: Response) => {
  const { rows } = await pool.query(`
    SELECT s.*, COUNT(q.id)::int AS quote_count
    FROM suppliers s
    LEFT JOIN quotes q ON q.supplier_id = s.id
    GROUP BY s.id
    ORDER BY s.name
  `);
  res.json(rows);
});

function normalize(body: any) {
  return {
    name: String(body.name || '').trim(),
    contact_name: String(body.contact_name || '').trim(),
    phone: String(body.phone || '').trim(),
    email: String(body.email || '').trim(),
    address: String(body.address || '').trim(),
    notes: String(body.notes || '').trim(),
    tax_office: String(body.tax_office || '').trim(),
    tax_number: String(body.tax_number || '').trim(),
  };
}

// Yeni satıcı
router.post('/', async (req: Request, res: Response) => {
  const s = normalize(req.body || {});
  if (!s.name) return res.status(400).json({ error: 'Firma adı zorunludur.' });
  const taxErr = validateTaxNumber(s.tax_number);
  if (taxErr) return res.status(400).json({ error: taxErr });

  const dup = await pool.query('SELECT 1 FROM suppliers WHERE name = $1', [s.name]);
  if (dup.rowCount) return res.status(400).json({ error: `"${s.name}" zaten kayıtlı.` });

  const { rows } = await pool.query(
    `INSERT INTO suppliers (name, contact_name, phone, email, address, notes, tax_office, tax_number)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [s.name, s.contact_name, s.phone, s.email, s.address, s.notes, s.tax_office, s.tax_number]
  );
  res.status(201).json({ ...rows[0], quote_count: 0 });
});

// Satıcı güncelle
router.put('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await pool.query('SELECT 1 FROM suppliers WHERE id = $1', [id]);
  if (existing.rowCount === 0) return res.status(404).json({ error: 'Satıcı bulunamadı.' });

  const s = normalize(req.body || {});
  if (!s.name) return res.status(400).json({ error: 'Firma adı zorunludur.' });
  const taxErr = validateTaxNumber(s.tax_number);
  if (taxErr) return res.status(400).json({ error: taxErr });

  const dup = await pool.query('SELECT 1 FROM suppliers WHERE name = $1 AND id != $2', [s.name, id]);
  if (dup.rowCount) return res.status(400).json({ error: `"${s.name}" zaten kayıtlı.` });

  const { rows } = await pool.query(
    `UPDATE suppliers SET name=$1, contact_name=$2, phone=$3, email=$4, address=$5, notes=$6,
            tax_office=$7, tax_number=$8
     WHERE id=$9 RETURNING *`,
    [s.name, s.contact_name, s.phone, s.email, s.address, s.notes, s.tax_office, s.tax_number, id]
  );
  const cnt = await pool.query('SELECT COUNT(*)::int AS c FROM quotes WHERE supplier_id = $1', [id]);
  res.json({ ...rows[0], quote_count: cnt.rows[0].c });
});

// Satıcı sil (teklifleri de silinir)
router.delete('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await assertSupplierDeletable(client, id);
    const removed = await deleteSupplierCascade(client, id);
    await client.query('COMMIT');
    if (removed === 0) return res.status(404).json({ error: 'Satıcı bulunamadı.' });
  } catch (e) {
    await client.query('ROLLBACK');
    const err = txConflict(e);
    if (err instanceof InvoiceError) return res.status(err.status).json({ error: err.message });
    throw err;
  } finally {
    client.release();
  }
  res.status(204).end();
});

export default router;
