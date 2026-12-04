import { Router, Request, Response } from 'express';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { toDateOrNull } from '../dates';
import { QUOTE_SELECT, VALID_CURRENCIES } from '../quote-sql';
import { BulkQuoteError, saveBulkQuotes } from '../bulk-quotes';
import { lockSupplierQuoteFields, supplierQuoteBlock } from '../quote-deadline';
import { InvoiceError, lockedQuotes, releaseDraftLines, txConflict } from '../invoices';
import { Queryable, notifySupplier } from '../supplier-notify';

const router = Router();

const VALID_STATUSES = ['requested', 'received', 'selected'];

const LOCK_SUFFIX = 'önce faturanın iptal edilmesi gerekir.';

/** Teklif satırını kilitler ve faturada (gönderilmiş/kabul/ret) ise 409 fırlatır. `db` işlem istemcisi olmalıdır. */
export async function assertQuoteMutable(db: Queryable, quoteId: number): Promise<void> {
  await db.query('SELECT id FROM quotes WHERE id = $1 FOR UPDATE', [quoteId]);
  const locked = await lockedQuotes(db, [quoteId]);
  const no = locked.get(quoteId);
  if (no) throw new InvoiceError(`Bu teklif ${no} numaralı faturada; ${LOCK_SUFFIX}`, 409);
}

/** Silmeden önce (taslak kalemler bırakıldıktan sonra) çağrılır: hâlâ fatura kalemi olan teklif silinemez. */
export async function assertQuoteDeletable(db: Queryable, quoteIds: number[]): Promise<void> {
  if (quoteIds.length === 0) return;
  const { rows } = await db.query(
    `SELECT i.invoice_no FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
     WHERE l.quote_id = ANY($1::int[]) ORDER BY l.id LIMIT 1`,
    [quoteIds]
  );
  if (rows.length) {
    throw new InvoiceError(
      `Bu teklif ${rows[0].invoice_no} numaralı iptal edilmiş faturada kayıtlı; geçmiş korunması için silinemez.`,
      409
    );
  }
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

function sendInvoiceError(res: Response, e: unknown): Response {
  if (e instanceof InvoiceError) return res.status(e.status).json({ error: e.message });
  throw e;
}

/** Teklifi seçer; aynı malzemedeki önceki seçili teklifi düşürür ve satıcılara bildirim gönderir. */
export async function selectQuote(
  db: Queryable,
  quoteId: number
): Promise<{ selected_id: number; unselected_id: number | null }> {
  const { rows } = await db.query(
    `SELECT q.id, q.status, q.price, q.currency, q.supplier_id, q.material_id, m.name AS material_name
     FROM quotes q JOIN materials m ON m.id = q.material_id WHERE q.id = $1`,
    [quoteId]
  );
  if (rows.length === 0) throw new InvoiceError('Teklif bulunamadı.', 404);
  const target = rows[0];
  const locks = await db.query(
    `SELECT id, supplier_id FROM quotes
     WHERE material_id = $1 AND (id = $2 OR status = 'selected') ORDER BY id FOR UPDATE`,
    [target.material_id, quoteId]
  );
  const previous = locks.rows.filter((r) => Number(r.id) !== quoteId);
  if (previous.length) {
    const locked = await lockedQuotes(db, previous.map((r) => Number(r.id)));
    const no = [...locked.values()][0];
    if (no) throw new InvoiceError(`Bu teklif ${no} numaralı faturada; ${LOCK_SUFFIX}`, 409);
  }
  await db.query(`UPDATE quotes SET status = 'selected', updated_at = now() WHERE id = $1`, [quoteId]);
  await db.query(
    `UPDATE quotes SET status = 'received', updated_at = now()
     WHERE material_id = $1 AND id != $2 AND status = 'selected'`,
    [target.material_id, quoteId]
  );
  await notifySupplier(db, Number(target.supplier_id), {
    kind: 'quote_selected',
    key: `quote_selected:${quoteId}`,
    title: `"${target.material_name}" teklifiniz seçildi`,
    body: `${Number(target.price)} ${target.currency}`,
    link: '/tekliflerim',
  });
  for (const p of previous) {
    await notifySupplier(db, Number(p.supplier_id), {
      kind: 'quote_unselected',
      key: `quote_selected:${p.id}`,
      severity: 'warning',
      title: `"${target.material_name}" teklifinizin seçimi kaldırıldı`,
      link: '/tekliflerim',
    });
  }
  return { selected_id: quoteId, unselected_id: previous.length ? Number(previous[0].id) : null };
}

/** Seçimi kaldırır; seçili olan teklifin satıcısına bildirim gönderir. */
export async function unselectQuote(db: Queryable, quoteId: number): Promise<void> {
  const { rows } = await db.query(
    `SELECT q.status, q.supplier_id, m.name AS material_name
     FROM quotes q JOIN materials m ON m.id = q.material_id WHERE q.id = $1`,
    [quoteId]
  );
  if (rows.length === 0) throw new InvoiceError('Teklif bulunamadı.', 404);
  await assertQuoteMutable(db, quoteId);
  await db.query(`UPDATE quotes SET status = 'received', updated_at = now() WHERE id = $1`, [quoteId]);
  if (rows[0].status === 'selected') {
    await notifySupplier(db, Number(rows[0].supplier_id), {
      kind: 'quote_unselected',
      key: `quote_selected:${quoteId}`,
      severity: 'warning',
      title: `"${rows[0].material_name}" teklifinizin seçimi kaldırıldı`,
      link: '/tekliflerim',
    });
  }
}

type QuoteInput = ReturnType<typeof normalize>;

/**
 * Teklif ekler. "Seçildi" durumu doğrudan yazılmaz: teklif "alındı" olarak eklenir ve
 * aynı işlemde selectQuote çağrılır (fatura kilidi, önceki seçimin düşürülmesi, bildirimler).
 */
export async function createQuote(q: QuoteInput): Promise<number> {
  return inTx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO quotes (material_id, supplier_id, price, currency, delivery_days, validity_date, status, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [q.material_id, q.supplier_id, q.price, q.currency, q.delivery_days, q.validity_date,
       q.status === 'selected' ? 'received' : q.status, q.notes]
    );
    const id = Number(rows[0].id);
    if (q.status === 'selected') await selectQuote(c, id);
    return id;
  });
}

/**
 * Teklifi günceller. Seçime giren/çıkan durum değişikliği (ve seçili teklifin malzemesinin değişmesi)
 * selectQuote/unselectQuote üzerinden aynı işlemde yapılır.
 */
export async function updateQuote(id: number, q: QuoteInput): Promise<void> {
  await inTx(async (c) => {
    await assertQuoteMutable(c, id);
    const cur = await c.query('SELECT status, material_id FROM quotes WHERE id = $1', [id]);
    if (cur.rowCount === 0) throw new InvoiceError('Teklif bulunamadı.', 404);
    const oldStatus: string = cur.rows[0].status;
    const materialChanged = Number(cur.rows[0].material_id) !== q.material_id;
    const keep = q.status === 'selected' || oldStatus === 'selected' ? oldStatus : q.status;
    await c.query(
      `UPDATE quotes SET material_id=$1, supplier_id=$2, price=$3, currency=$4, delivery_days=$5,
              validity_date=$6, status=$7, notes=$8, updated_at = now()
       WHERE id=$9`,
      [q.material_id, q.supplier_id, q.price, q.currency, q.delivery_days, q.validity_date, keep, q.notes, id]
    );
    if (q.status === 'selected') {
      if (oldStatus !== 'selected' || materialChanged) await selectQuote(c, id);
    } else if (oldStatus === 'selected') {
      await unselectQuote(c, id);
      if (q.status !== 'received') {
        await c.query('UPDATE quotes SET status = $2, updated_at = now() WHERE id = $1', [id, q.status]);
      }
    }
  });
}

// Teklif listesi:
//  - owner: tüm teklifler (karşılaştırma için)
//  - supplier: yalnızca kendi teklifleri (diğer satıcıların fiyatları GİZLİ)
router.get('/', requireAuth, requireRole('owner', 'supplier'), async (req: AuthedRequest, res: Response) => {
  const materialId = req.query.material_id;
  const params: any[] = [];
  let where = '';
  if (req.user!.role === 'supplier') {
    where += ` WHERE q.supplier_id = $${params.push(req.user!.supplier_id ?? -1)}`;
  }
  if (materialId) {
    params.push(Number(materialId));
    where += (where ? ' AND' : ' WHERE') + ` q.material_id = $${params.length}`;
  }
  const order = req.user!.role === 'supplier'
    ? ' ORDER BY q.created_at DESC'
    : ' ORDER BY q.price ASC, q.created_at DESC';
  const { rows } = await pool.query(QUOTE_SELECT + where + order, params);
  res.json(rows);
});

// Toplu teklif (yalnızca supplier): hep-ya-hiç. /:id route'larından önce tanımlanmalı.
router.post('/bulk', requireAuth, requireRole('supplier'), async (req: AuthedRequest, res: Response) => {
  const sid = req.user!.supplier_id;
  if (!sid) {
    return res.status(403).json({ error: 'Hesabınız bir satıcı firmasına bağlı değil. Yöneticinizle iletişime geçin.' });
  }
  const body = req.body || {};
  try {
    const quotes = await saveBulkQuotes(sid, {
      currency: String(body.currency || 'TRY'),
      validity_date: body.validity_date == null ? '' : String(body.validity_date),
      notes: String(body.notes || ''),
      items: Array.isArray(body.items)
        ? body.items.map((i: any) => ({
            material_id: Number(i?.material_id),
            price: Number(i?.price),
            delivery_days: i?.delivery_days === '' || i?.delivery_days == null ? null : Number(i.delivery_days),
          }))
        : [],
    });
    res.json({ quotes });
  } catch (e) {
    if (e instanceof BulkQuoteError) return res.status(400).json({ error: e.message, row_errors: e.rowErrors });
    throw e;
  }
});

function normalize(body: any) {
  const price = Number(body.price);
  return {
    material_id: Number(body.material_id),
    supplier_id: Number(body.supplier_id),
    price: Number.isFinite(price) ? price : NaN,
    currency: String(body.currency || 'TRY').toUpperCase(),
    delivery_days:
      body.delivery_days === '' || body.delivery_days == null ? null : Number(body.delivery_days),
    validity_date: toDateOrNull(body.validity_date, 'geçerlilik tarihi'),
    status: String(body.status || 'received'),
    notes: String(body.notes || '').trim(),
  };
}

async function validate(q: any): Promise<string | null> {
  if (!Number.isInteger(q.material_id) || q.material_id <= 0) return 'Geçerli bir malzeme seçin.';
  if (!Number.isInteger(q.supplier_id) || q.supplier_id <= 0) return 'Geçerli bir satıcı seçin.';
  if (!Number.isFinite(q.price) || q.price <= 0) return "Teklif fiyatı 0'dan büyük olmalıdır.";
  if (!VALID_CURRENCIES.includes(q.currency)) return 'Para birimi TRY, USD veya EUR olmalıdır.';
  if (!VALID_STATUSES.includes(q.status)) return 'Geçersiz teklif durumu.';
  const m = await pool.query('SELECT 1 FROM materials WHERE id = $1', [q.material_id]);
  if (m.rowCount === 0) return 'Seçilen malzeme bulunamadı.';
  const s = await pool.query('SELECT 1 FROM suppliers WHERE id = $1', [q.supplier_id]);
  if (s.rowCount === 0) return 'Seçilen satıcı bulunamadı.';
  return null;
}

// Yeni teklif:
//  - owner: herhangi bir satıcı için girebilir
//  - supplier: yalnızca KENDİ firması adına, yalnızca "open" malzemelere verir
router.post('/', requireAuth, requireRole('owner', 'supplier'), async (req: AuthedRequest, res: Response) => {
  const q = normalize(req.body || {});
  if (req.user!.role === 'supplier') {
    const sid = req.user!.supplier_id;
    if (!sid) {
      return res.status(403).json({ error: 'Hesabınız bir satıcı firmasına bağlı değil. Yöneticinizle iletişime geçin.' });
    }
    q.supplier_id = sid;
    q.status = 'received';
    const block = await supplierQuoteBlock(pool, q.material_id);
    if (block) return res.status(400).json({ error: block });
  }
  const err = await validate(q);
  if (err) return res.status(400).json({ error: err });

  let newId: number;
  try {
    newId = await createQuote(q);
  } catch (e) {
    return sendInvoiceError(res, e);
  }
  const created = await pool.query(QUOTE_SELECT + ' WHERE q.id = $1', [newId]);
  res.status(201).json(created.rows[0]);
});

// Teklif güncelle: supplier yalnızca kendi (seçilmemiş) teklifini düzenleyebilir
router.put('/:id', requireAuth, requireRole('owner', 'supplier'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const existing = await pool.query('SELECT * FROM quotes WHERE id = $1', [id]);
  if (existing.rowCount === 0) return res.status(404).json({ error: 'Teklif bulunamadı.' });

  if (req.user!.role === 'supplier') {
    if (existing.rows[0].supplier_id !== req.user!.supplier_id) {
      return res.status(403).json({ error: 'Yalnızca kendi tekliflerinizi düzenleyebilirsiniz.' });
    }
    if (existing.rows[0].status === 'selected') {
      return res.status(400).json({ error: 'Seçilmiş bir teklif değiştirilemez. Yöneticinizle iletişime geçin.' });
    }
    const block = await supplierQuoteBlock(pool, existing.rows[0].material_id);
    if (block) return res.status(400).json({ error: block });
  }

  let q = normalize(req.body || {});
  if (req.user!.role === 'supplier') {
    const sid = req.user!.supplier_id;
    if (!sid) {
      return res.status(403).json({ error: 'Hesabınız bir satıcı firmasına bağlı değil. Yöneticinizle iletişime geçin.' });
    }
    q = lockSupplierQuoteFields(q, existing.rows[0], sid);
  }
  const err = await validate(q);
  if (err) return res.status(400).json({ error: err });

  try {
    await updateQuote(id, q);
  } catch (e) {
    return sendInvoiceError(res, e);
  }
  const updated = await pool.query(QUOTE_SELECT + ' WHERE q.id = $1', [id]);
  res.json(updated.rows[0]);
});

// Teklif sil: supplier yalnızca kendi (seçilmemiş) teklifini silebilir
router.delete('/:id', requireAuth, requireRole('owner', 'supplier'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const existing = await pool.query('SELECT * FROM quotes WHERE id = $1', [id]);
  if (existing.rowCount === 0) return res.status(404).json({ error: 'Teklif bulunamadı.' });

  if (req.user!.role === 'supplier') {
    if (existing.rows[0].supplier_id !== req.user!.supplier_id) {
      return res.status(403).json({ error: 'Yalnızca kendi tekliflerinizi silebilirsiniz.' });
    }
    if (existing.rows[0].status === 'selected') {
      return res.status(400).json({ error: 'Seçilmiş bir teklif silinemez. Yöneticinizle iletişime geçin.' });
    }
    const block = await supplierQuoteBlock(pool, existing.rows[0].material_id);
    if (block) return res.status(400).json({ error: block });
  }

  try {
    const removed = await inTx(async (c) => {
      await assertQuoteMutable(c, id);
      await releaseDraftLines(c, [id]);
      await assertQuoteDeletable(c, [id]);
      const r = await c.query('DELETE FROM quotes WHERE id = $1', [id]);
      return r.rowCount ?? 0;
    });
    if (removed === 0) return res.status(404).json({ error: 'Teklif bulunamadı.' });
  } catch (e) {
    return sendInvoiceError(res, e);
  }
  res.status(204).end();
});

// Teklifi "seçili" yap (yalnızca owner) — aynı malzemenin diğer seçili teklifleri geri alınır
router.post('/:id/select', requireAuth, requireRole('owner'), async (req: Request, res: Response) => {
  try {
    const r = await inTx((c) => selectQuote(c, Number(req.params.id)));
    res.json({ ok: true, selected_id: r.selected_id });
  } catch (e) {
    return sendInvoiceError(res, e);
  }
});

// "Seçimi kaldır" (yalnızca owner)
router.post('/:id/unselect', requireAuth, requireRole('owner'), async (req: Request, res: Response) => {
  try {
    await inTx((c) => unselectQuote(c, Number(req.params.id)));
    res.json({ ok: true });
  } catch (e) {
    return sendInvoiceError(res, e);
  }
});

export default router;
