import { Router, Request, Response } from 'express';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { DEADLINE_TZ, deadlineClosesAt, parseDeadline } from '../quote-deadline';
import { Queryable, notifyAllSuppliers } from '../supplier-notify';
import { assertQuoteDeletable } from './quotes';
import { InvoiceError, lockedQuotes, releaseDraftLines, txConflict } from '../invoices';
import { trDate } from '../notifications';

const router = Router();

const LOCAL_DEADLINE = `to_char(m.quote_deadline AT TIME ZONE '${DEADLINE_TZ}', 'YYYY-MM-DD"T"HH24:MI')`;

/** Teklife açılan malzeme için tüm satıcılara bildirim (ekleme/güncelleme başarılı olduktan sonra). */
async function announceOpen(m: { id: number; name: string; quantity: unknown; unit: string }): Promise<void> {
  const { rows } = await pool.query(
    `SELECT to_char(quote_deadline AT TIME ZONE '${DEADLINE_TZ}', 'YYYY-MM-DD HH24:MI') AS dl FROM materials WHERE id = $1`,
    [m.id]
  );
  const dl: string | null = rows[0]?.dl ?? null;
  await notifyAllSuppliers(pool, {
    kind: 'material_open',
    key: `material_open:m${m.id}`,
    title: `"${m.name}" teklife açıldı`,
    body: `${Number(m.quantity)} ${m.unit}` + (dl ? ` · Son teklif: ${trDate(dl)} ${dl.slice(11, 16)}` : ''),
    link: '/malzemeler',
  });
}

/**
 * Malzemenin teklifleri kilitlenir; miktar/birim değişiyorsa ya da silinecekse ve tekliflerden biri
 * faturadaysa 409 fırlatır. `db` işlem istemcisi olmalıdır.
 */
export async function assertMaterialMutable(
  db: Queryable,
  materialId: number,
  changes: { quantity?: number; unit?: string } | 'delete'
): Promise<void> {
  if (changes !== 'delete' && changes.quantity === undefined && changes.unit === undefined) return;
  const { rows } = await db.query('SELECT id FROM quotes WHERE material_id = $1 ORDER BY id FOR UPDATE', [materialId]);
  const locked = await lockedQuotes(db, rows.map((r) => Number(r.id)));
  const no = [...locked.values()][0];
  if (no) throw new InvoiceError(`Bu malzemenin teklifi ${no} numaralı faturada; önce faturanın iptal edilmesi gerekir.`, 409);
}

async function inTx<T>(fn: (c: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw txConflict(e);
  } finally {
    client.release();
  }
}

// Kategori listesi (form önerileri için — tüm giriş yapanlar görebilir)
router.get('/categories', requireAuth, async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT DISTINCT category FROM materials WHERE category != '' ORDER BY category`
  );
  res.json(rows.map((r) => r.category));
});

// Malzeme listesi:
//  - owner: hepsi (teklif sayısı + hedef fiyat dahil)
//  - supplier: yalnızca "open" durumundakiler; hedef fiyat, not ve teklif sayısı GİZLİ
//  - field (saha ekibi): erişimi YOK
router.get('/', requireAuth, requireRole('owner', 'supplier'), async (req: AuthedRequest, res: Response) => {
  if (req.user!.role === 'supplier') {
    const { rows } = await pool.query(
      `SELECT id, code, name, category, spec, unit, quantity, status, quote_deadline,
              (quote_deadline IS NOT NULL AND ${deadlineClosesAt()} <= now()) AS deadline_passed
       FROM materials WHERE status = 'open' ORDER BY code`
    );
    return res.json(rows);
  }
  const { rows } = await pool.query(`
    SELECT m.*, ${LOCAL_DEADLINE} AS quote_deadline_local, COUNT(q.id)::int AS quote_count
    FROM materials m
    LEFT JOIN quotes q ON q.material_id = m.id
    GROUP BY m.id
    ORDER BY m.code
  `);
  res.json(rows);
});

async function nextCode(): Promise<string> {
  const { rows } = await pool.query('SELECT COALESCE(MAX(id), 0) AS m FROM materials');
  return 'M-' + String(Number(rows[0].m) + 1).padStart(3, '0');
}

function normalize(body: any) {
  const qty = Number(body.quantity);
  // Hedef fiyat: boş → null; sayı değilse NaN yerine hata verilsin diye raw korunur (aşağıda kontrol edilir)
  const rawTarget = body.target_price === '' || body.target_price == null ? null : Number(body.target_price);
  return {
    code: String(body.code || '').trim(),
    name: String(body.name || '').trim(),
    category: String(body.category || '').trim(),
    spec: String(body.spec || '').trim(),
    unit: String(body.unit || 'adet').trim() || 'adet',
    quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
    target_price: rawTarget,
    status: String(body.status || 'open').trim() || 'open',
    notes: String(body.notes || '').trim(),
  };
}

/** target_price sayısal değilse açıklayıcı 400 döndürür (NaN DB'ye inip 500 olmasın) */
function invalidTargetPrice(m: { target_price: number | null }): string | null {
  if (m.target_price != null && !Number.isFinite(m.target_price)) {
    return 'Hedef fiyat geçerli bir sayı olmalıdır.';
  }
  if (m.target_price != null && m.target_price < 0) {
    return 'Hedef fiyat negatif olamaz.';
  }
  return null;
}

async function codeTaken(code: string, excludeId?: number): Promise<boolean> {
  const { rows } = excludeId
    ? await pool.query('SELECT 1 FROM materials WHERE code = $1 AND id != $2', [code, excludeId])
    : await pool.query('SELECT 1 FROM materials WHERE code = $1', [code]);
  return rows.length > 0;
}

// Yeni malzeme (yalnızca owner)
router.post('/', requireAuth, requireRole('owner'), async (req: Request, res: Response) => {
  const m = normalize(req.body || {});
  if (!m.name) return res.status(400).json({ error: 'Malzeme adı zorunludur.' });
  const tpErr = invalidTargetPrice(m);
  if (tpErr) return res.status(400).json({ error: tpErr });

  let deadline: string | null;
  try {
    deadline = parseDeadline(req.body?.quote_deadline);
  } catch (e: any) {
    return res.status(400).json({ error: e.message });
  }

  const code = m.code || (await nextCode());
  if (await codeTaken(code)) {
    return res.status(400).json({ error: `"${code}" kodu zaten kullanılıyor. Lütfen farklı bir kod girin.` });
  }

  const { rows } = await pool.query(
    `INSERT INTO materials (code, name, category, spec, unit, quantity, target_price, status, notes, quote_deadline)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamp AT TIME ZONE '${DEADLINE_TZ}')
     RETURNING *, ${LOCAL_DEADLINE.replace(/m\./g, '')} AS quote_deadline_local`,
    [code, m.name, m.category, m.spec, m.unit, m.quantity, m.target_price, m.status, m.notes, deadline]
  );
  if (rows[0].status === 'open') await announceOpen(rows[0]);
  res.status(201).json({ ...rows[0], quote_count: 0 });
});

// Malzeme güncelle (yalnızca owner)
router.put('/:id', requireAuth, requireRole('owner'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await pool.query('SELECT * FROM materials WHERE id = $1', [id]);
  if (existing.rowCount === 0) return res.status(404).json({ error: 'Malzeme bulunamadı.' });

  const m = normalize(req.body || {});
  if (!m.name) return res.status(400).json({ error: 'Malzeme adı zorunludur.' });
  const tpErr = invalidTargetPrice(m);
  if (tpErr) return res.status(400).json({ error: tpErr });

  let deadline: string | null;
  try {
    deadline = parseDeadline(req.body?.quote_deadline);
  } catch (e: any) {
    return res.status(400).json({ error: e.message });
  }

  const current = await pool.query('SELECT code FROM materials WHERE id = $1', [id]);
  const finalCode = m.code || current.rows[0].code;
  if (m.code && (await codeTaken(finalCode, id))) {
    return res.status(400).json({ error: `"${finalCode}" kodu başka bir malzemede kullanılıyor.` });
  }

  const changes: { quantity?: number; unit?: string } = {};
  if (Number(existing.rows[0].quantity) !== m.quantity) changes.quantity = m.quantity;
  if (existing.rows[0].unit !== m.unit) changes.unit = m.unit;

  let rows: any[];
  try {
    rows = await inTx(async (c) => {
      await assertMaterialMutable(c, id, changes);
      const r = await c.query(
    `UPDATE materials SET code=$1, name=$2, category=$3, spec=$4, unit=$5, quantity=$6,
            target_price=$7, status=$8, notes=$9,
            quote_deadline=$11::timestamp AT TIME ZONE '${DEADLINE_TZ}'
     WHERE id=$10 RETURNING *, ${LOCAL_DEADLINE.replace(/m\./g, '')} AS quote_deadline_local`,
    [finalCode, m.name, m.category, m.spec, m.unit, m.quantity, m.target_price, m.status, m.notes, id, deadline]
      );
      return r.rows;
    });
  } catch (e) {
    if (e instanceof InvoiceError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
  if (rows[0].status === 'open' && existing.rows[0].status !== 'open') await announceOpen(rows[0]);
  const cnt = await pool.query('SELECT COUNT(*)::int AS c FROM quotes WHERE material_id = $1', [id]);
  res.json({ ...rows[0], quote_count: cnt.rows[0].c });
});

// Malzeme sil (yalnızca owner — teklifleri de silinir)
router.delete('/:id', requireAuth, requireRole('owner'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  try {
    const removed = await inTx(async (c) => {
      await assertMaterialMutable(c, id, 'delete');
      const q = await c.query('SELECT id FROM quotes WHERE material_id = $1', [id]);
      const ids = q.rows.map((r) => Number(r.id));
      await releaseDraftLines(c, ids);
      await assertQuoteDeletable(c, ids);
      const r = await c.query('DELETE FROM materials WHERE id = $1', [id]);
      return r.rowCount ?? 0;
    });
    if (removed === 0) return res.status(404).json({ error: 'Malzeme bulunamadı.' });
  } catch (e) {
    if (e instanceof InvoiceError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
  res.status(204).end();
});

export default router;
