// Satıcı faturası (proforma) alan modülü: taslak → gönderildi → kabul/ret → iptal.
// Tutarlar yalnızca SQL'de NUMERIC + ROUND ile hesaplanır; dışarıya metin olarak verilir.
// "Bir teklif, tek canlı fatura" kuralını uq_invoice_lines_active_quote indeksi zorlar.
import { pool } from './db';
import { toDateOrNull } from './dates';
import { Queryable, notifySupplier, notifyStaff, resolveNotice } from './supplier-notify';

export class InvoiceError extends Error {
  constructor(message: string, public status = 400, public details?: unknown) {
    super(message);
  }
}

export type InvoiceStatus = 'draft' | 'submitted' | 'accepted' | 'rejected' | 'cancelled';
export const VAT_RATES = [0, 1, 10, 20];
export const LOCKING_STATUSES: InvoiceStatus[] = ['submitted', 'accepted', 'rejected'];

export interface DraftInput {
  invoice_no: string;
  invoice_date: string;
  vat_rate: number;
  notes: string;
  quote_ids: number[];
}
export interface InvoiceLine {
  quote_id: number;
  position: number;
  material_code: string;
  material_name: string;
  unit: string;
  quantity: string;
  unit_price: string;
  amount: string;
}
export interface Party {
  name: string;
  tax_office: string;
  tax_number: string;
  address: string;
}
export interface InvoiceDetail {
  id: number;
  supplier_id: number;
  supplier_name: string;
  invoice_no: string;
  invoice_date: string;
  currency: string;
  vat_rate: string;
  subtotal: string;
  vat_amount: string;
  total: string;
  status: InvoiceStatus;
  notes: string;
  reject_reason: string;
  submitted_at: string | null;
  decided_at: string | null;
  created_at: string;
  seller: Party;
  buyer: Party;
  lines: InvoiceLine[];
  invalid_lines: { quote_id: number; material_name: string; reason: string }[];
}

const NOT_FOUND = 'Fatura bulunamadı.';
const NOT_DRAFT = 'Yalnızca taslak fatura değiştirilebilir.';

// Taslak kalemi geçerli mi: teklif hâlâ bu satıcının seçili teklifi ve para birimi faturayla aynı
const VALID_LINE = `q.status = 'selected' AND q.supplier_id = i.supplier_id AND q.currency = i.currency`;

function mapUnique(e: any): never {
  if (e?.code === '23505') {
    if (e.constraint === 'uq_invoice_lines_active_quote')
      throw new InvoiceError('Seçilen tekliflerden biri başka bir faturaya eklendi; listeyi yenileyin.', 409);
    if (e.constraint === 'uq_invoices_supplier_no') throw new InvoiceError('Bu fatura numarası zaten kullanılıyor.', 409);
  }
  throw e;
}

export const TX_CONFLICT = 'İşlem başka bir işlemle çakıştı; lütfen tekrar deneyin.';

/** pg kilitlenme (40P01) ve serileştirme (40001) hatalarını 409 InvoiceError'a çevirir; diğerlerini olduğu gibi döner. */
export function txConflict(e: unknown): unknown {
  const code = (e as { code?: string } | null)?.code;
  if (code === '40P01' || code === '40001') return new InvoiceError(TX_CONFLICT, 409);
  return e;
}

async function inTx<T>(fn: (c: Queryable) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    mapUnique(txConflict(e));
  } finally {
    client.release();
  }
}

interface CleanInput {
  invoice_no: string;
  invoice_date: string;
  vat_rate: number;
  notes: string;
  quote_ids: number[];
}

function cleanInput(input: DraftInput): CleanInput {
  const invoice_no = String(input?.invoice_no ?? '').trim();
  if (!invoice_no) throw new InvoiceError('Fatura numarası zorunludur.');
  let invoice_date: string | null;
  try {
    invoice_date = toDateOrNull(input.invoice_date, 'fatura tarihi');
  } catch {
    invoice_date = null;
  }
  if (!invoice_date) throw new InvoiceError('Fatura tarihi geçersiz.');
  const vat_rate = Number(input.vat_rate);
  if (!VAT_RATES.includes(vat_rate)) throw new InvoiceError('KDV oranı 0, 1, 10 veya 20 olmalıdır.');
  const raw = Array.isArray(input.quote_ids) ? input.quote_ids : [];
  if (raw.length === 0) throw new InvoiceError('En az bir teklif seçin.');
  const quote_ids: number[] = [];
  for (const v of raw) {
    const id = Number(v);
    if (!Number.isInteger(id) || id <= 0) throw new InvoiceError(`"#${String(v)}" faturalanabilir bir teklif değil.`);
    if (!quote_ids.includes(id)) quote_ids.push(id);
  }
  return { invoice_no, invoice_date, vat_rate, notes: String(input.notes ?? '').trim(), quote_ids };
}

/** Teklifleri kilitler (FOR SHARE) ve doğrular; faturanın para birimini döner. */
async function checkQuotes(db: Queryable, supplierId: number, ids: number[]): Promise<string> {
  const { rows } = await db.query(
    `SELECT q.id, q.supplier_id, q.status, q.currency, m.name
     FROM quotes q JOIN materials m ON m.id = q.material_id
     WHERE q.id = ANY($1::int[]) ORDER BY q.id FOR SHARE OF q`,
    [ids]
  );
  const byId = new Map<number, any>(rows.map((r: any) => [Number(r.id), r]));
  for (const id of ids) {
    const q = byId.get(id);
    // Başka satıcının ya da olmayan teklif: malzeme adı sızdırılmaz
    if (!q || Number(q.supplier_id) !== supplierId) throw new InvoiceError(`#${id} faturalanabilir bir teklif değil.`);
    if (q.status !== 'selected') throw new InvoiceError(`"${q.name}" faturalanabilir bir teklif değil.`);
  }
  const currency = byId.get(ids[0]).currency as string;
  if (ids.some((id) => byId.get(id).currency !== currency))
    throw new InvoiceError('Bir faturadaki tüm teklifler aynı para biriminde olmalıdır.');
  return currency;
}

async function insertLines(db: Queryable, invoiceId: number, ids: number[]): Promise<void> {
  await db.query(
    `INSERT INTO invoice_lines (invoice_id, quote_id, position, material_code, material_name, unit, quantity, unit_price, amount)
     SELECT $1, q.id, x.ord, m.code, m.name, m.unit, m.quantity, q.price, ROUND(m.quantity * q.price, 2)
     FROM unnest($2::int[]) WITH ORDINALITY AS x(qid, ord)
     JOIN quotes q ON q.id = x.qid JOIN materials m ON m.id = q.material_id
     ORDER BY q.id`, // kilitlenmeyi azaltmak için teklif sırasıyla eklenir; position girdi sırasını korur
    [invoiceId, ids]
  );
}

/** Taslağın toplamlarını yalnızca geçerli kalemlerden yeniden hesaplar. */
async function recalcTotals(db: Queryable, invoiceId: number): Promise<void> {
  await db.query(
    `UPDATE invoices i
     SET subtotal = s.sub, vat_amount = ROUND(s.sub * i.vat_rate / 100, 2), total = s.sub + ROUND(s.sub * i.vat_rate / 100, 2)
     FROM (SELECT COALESCE(SUM(l.amount), 0) AS sub
           FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id JOIN quotes q ON q.id = l.quote_id
           WHERE l.invoice_id = $1 AND ${VALID_LINE}) s
     WHERE i.id = $1 AND i.status = 'draft'`,
    [invoiceId]
  );
}

/** Taslak kalemlerini güncel teklif/malzeme değerleriyle yeniler; geçersiz kalemleri döner. */
async function refreshDraft(db: Queryable, invoiceId: number): Promise<InvoiceDetail['invalid_lines']> {
  await db.query(
    `UPDATE invoice_lines l
     SET material_code = m.code, material_name = m.name, unit = m.unit, quantity = m.quantity,
         unit_price = q.price, amount = ROUND(m.quantity * q.price, 2)
     FROM invoices i, quotes q, materials m
     WHERE l.invoice_id = $1 AND i.id = l.invoice_id AND i.status = 'draft'
       AND q.id = l.quote_id AND m.id = q.material_id AND ${VALID_LINE}`,
    [invoiceId]
  );
  await recalcTotals(db, invoiceId);
  const { rows } = await db.query(
    `SELECT l.quote_id, m.name AS material_name,
            CASE WHEN q.status <> 'selected' OR q.supplier_id <> i.supplier_id THEN 'Teklif artık seçili değil.'
                 ELSE 'Para birimi faturayla uyuşmuyor.' END AS reason
     FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
     JOIN quotes q ON q.id = l.quote_id JOIN materials m ON m.id = q.material_id
     WHERE l.invoice_id = $1 AND NOT (${VALID_LINE})
     ORDER BY l.position`,
    [invoiceId]
  );
  return rows.map((r: any) => ({ quote_id: Number(r.quote_id), material_name: r.material_name, reason: r.reason }));
}

async function liveParties(db: Queryable, supplierId: number): Promise<{ seller: Party; buyer: Party }> {
  const s = await db.query('SELECT name, tax_office, tax_number, address FROM suppliers WHERE id = $1', [supplierId]);
  const b = await db.query('SELECT name, tax_office, tax_number, address FROM company_profile WHERE id = 1');
  const party = (r: any): Party => ({
    name: r?.name ?? '',
    tax_office: r?.tax_office ?? '',
    tax_number: r?.tax_number ?? '',
    address: r?.address ?? '',
  });
  return { seller: party(s.rows[0]), buyer: party(b.rows[0]) };
}

/** Faturayı kilitler; yoksa veya başka satıcınınsa 404. */
async function lockInvoice(db: Queryable, id: number, supplierId?: number): Promise<any> {
  const { rows } = await db.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [id]);
  const r = rows[0];
  if (!r || (supplierId !== undefined && Number(r.supplier_id) !== supplierId)) throw new InvoiceError(NOT_FOUND, 404);
  return r;
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * `db` işlem istemcisi olmalıdır: fatura satırı FOR UPDATE ile kilitlenir; taslak yenilemesi yalnızca
 * kilit altında durum hâlâ 'draft' iken yapılır (eşzamanlı gönderim kalemleri değiştirmesin).
 */
async function loadInvoice(db: Queryable, id: number, supplierId?: number): Promise<InvoiceDetail> {
  const head = await db.query('SELECT supplier_id, status FROM invoices WHERE id = $1 FOR UPDATE', [id]);
  const h = head.rows[0];
  if (!h || (supplierId !== undefined && Number(h.supplier_id) !== supplierId)) throw new InvoiceError(NOT_FOUND, 404);
  const isDraft = h.status === 'draft';
  const invalid_lines = isDraft ? await refreshDraft(db, id) : [];
  const { rows } = await db.query(
    `SELECT i.*, i.invoice_date::text AS invoice_date, i.vat_rate::text AS vat_rate, i.subtotal::text AS subtotal,
            i.vat_amount::text AS vat_amount, i.total::text AS total, s.name AS supplier_name
     FROM invoices i JOIN suppliers s ON s.id = i.supplier_id WHERE i.id = $1`,
    [id]
  );
  const r = rows[0];
  const lines = await db.query(
    `SELECT l.quote_id, l.position, l.material_code, l.material_name, l.unit,
            l.quantity::text AS quantity, l.unit_price::text AS unit_price, l.amount::text AS amount
     FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id JOIN quotes q ON q.id = l.quote_id
     WHERE l.invoice_id = $1 ${isDraft ? `AND ${VALID_LINE}` : ''}
     ORDER BY l.position, l.id`,
    [id]
  );
  const parties = isDraft
    ? await liveParties(db, Number(r.supplier_id))
    : {
        seller: { name: r.seller_name, tax_office: r.seller_tax_office, tax_number: r.seller_tax_number, address: r.seller_address },
        buyer: { name: r.buyer_name, tax_office: r.buyer_tax_office, tax_number: r.buyer_tax_number, address: r.buyer_address },
      };
  return {
    id: Number(r.id),
    supplier_id: Number(r.supplier_id),
    supplier_name: r.supplier_name,
    invoice_no: r.invoice_no,
    invoice_date: r.invoice_date,
    currency: r.currency,
    vat_rate: r.vat_rate,
    subtotal: r.subtotal,
    vat_amount: r.vat_amount,
    total: r.total,
    status: r.status,
    notes: r.notes,
    reject_reason: r.reject_reason,
    submitted_at: iso(r.submitted_at),
    decided_at: iso(r.decided_at),
    created_at: iso(r.created_at)!,
    ...parties,
    lines: lines.rows.map((l: any) => ({ ...l, quote_id: Number(l.quote_id), position: Number(l.position) })),
    invalid_lines,
  };
}

export async function listBillableQuotes(db: Queryable, supplierId: number, invoiceId?: number): Promise<any[]> {
  const { rows } = await db.query(
    `SELECT q.id AS quote_id, m.code AS material_code, m.name AS material_name, m.unit,
            m.quantity::text AS quantity, q.price::text AS price, q.currency,
            ROUND(m.quantity * q.price, 2)::text AS amount
     FROM quotes q JOIN materials m ON m.id = q.material_id
     WHERE q.supplier_id = $1 AND q.status = 'selected'
       AND NOT EXISTS (SELECT 1 FROM invoice_lines l
                       WHERE l.quote_id = q.id AND l.active AND l.invoice_id IS DISTINCT FROM $2::int)
     ORDER BY m.code, q.id`,
    [supplierId, invoiceId ?? null]
  );
  return rows.map((r: any) => ({ ...r, quote_id: Number(r.quote_id) }));
}

export async function suggestInvoiceNo(db: Queryable, supplierId: number, year: number): Promise<string> {
  const { rows } = await db.query(
    `SELECT COALESCE(MAX(substring(invoice_no FROM '(\\d{4})$')::int), 0) + 1 AS n
     FROM invoices WHERE supplier_id = $1 AND status <> 'cancelled' AND invoice_no ~ $2`,
    [supplierId, `^PTYP-${year}-\\d{4}$`]
  );
  return `PTYP-${year}-${String(rows[0].n).padStart(4, '0')}`;
}

export async function listInvoices(filter: { supplierId?: number; status?: InvoiceStatus }): Promise<any[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.supplierId !== undefined) where.push(`i.supplier_id = $${params.push(filter.supplierId)}`);
  if (filter.status) where.push(`i.status = $${params.push(filter.status)}`);
  const { rows } = await pool.query(
    `SELECT i.id, i.invoice_no, i.invoice_date::text AS invoice_date, i.supplier_id, s.name AS supplier_name,
            i.currency, i.total::text AS total, i.status, i.submitted_at, i.decided_at, i.created_at,
            (SELECT COUNT(*)::int FROM invoice_lines l WHERE l.invoice_id = i.id) AS line_count
     FROM invoices i JOIN suppliers s ON s.id = i.supplier_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY i.created_at DESC, i.id DESC`,
    params
  );
  return rows;
}

export async function getInvoice(id: number, supplierId?: number): Promise<InvoiceDetail> {
  return inTx((c) => loadInvoice(c, id, supplierId));
}

export async function createDraft(supplierId: number, userId: number, input: DraftInput): Promise<InvoiceDetail> {
  const d = cleanInput(input);
  const id = await inTx(async (c) => {
    const currency = await checkQuotes(c, supplierId, d.quote_ids);
    const ins = await c.query(
      `INSERT INTO invoices (supplier_id, invoice_no, invoice_date, currency, vat_rate, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [supplierId, d.invoice_no, d.invoice_date, currency, d.vat_rate, d.notes, userId]
    );
    const invoiceId = Number(ins.rows[0].id);
    await insertLines(c, invoiceId, d.quote_ids);
    await recalcTotals(c, invoiceId);
    return invoiceId;
  });
  return getInvoice(id, supplierId);
}

export async function updateDraft(id: number, supplierId: number, input: DraftInput): Promise<InvoiceDetail> {
  await inTx(async (c) => {
    const cur = await lockInvoice(c, id, supplierId);
    if (cur.status !== 'draft') throw new InvoiceError(NOT_DRAFT, 409);
    const d = cleanInput(input);
    const currency = await checkQuotes(c, supplierId, d.quote_ids);
    await c.query(
      `UPDATE invoices SET invoice_no = $2, invoice_date = $3, currency = $4, vat_rate = $5, notes = $6, updated_at = now()
       WHERE id = $1`,
      [id, d.invoice_no, d.invoice_date, currency, d.vat_rate, d.notes]
    );
    await c.query('DELETE FROM invoice_lines WHERE invoice_id = $1', [id]);
    await insertLines(c, id, d.quote_ids);
    await recalcTotals(c, id);
  });
  return getInvoice(id, supplierId);
}

export async function deleteDraft(id: number, supplierId: number): Promise<void> {
  await inTx(async (c) => {
    const cur = await lockInvoice(c, id, supplierId);
    if (cur.status !== 'draft') throw new InvoiceError(NOT_DRAFT, 409);
    await c.query('DELETE FROM invoices WHERE id = $1', [id]); // kalemler CASCADE ile gider
  });
}

export async function submitInvoice(id: number, supplierId: number): Promise<InvoiceDetail> {
  await inTx(async (c) => {
    const cur = await lockInvoice(c, id, supplierId);
    if (cur.status !== 'draft') throw new InvoiceError('Yalnızca taslak fatura gönderilebilir.', 409);
    await c.query(
      `SELECT q.id FROM quotes q JOIN invoice_lines l ON l.quote_id = q.id
       WHERE l.invoice_id = $1 ORDER BY q.id FOR UPDATE OF q`,
      [id]
    );
    const invalid_lines = await refreshDraft(c, id);
    if (invalid_lines.length > 0) throw new InvoiceError('Bazı kalemler artık faturalanamaz.', 400, { invalid_lines });
    const cnt = await c.query('SELECT COUNT(*)::int AS n FROM invoice_lines WHERE invoice_id = $1', [id]);
    if (cnt.rows[0].n === 0) throw new InvoiceError('En az bir teklif seçin.');
    const { seller, buyer } = await liveParties(c, supplierId);
    if (!seller.name.trim() || !seller.tax_number.trim())
      throw new InvoiceError('Firma bilgileriniz eksik: "Firma bilgilerim" ekranından vergi dairesi ve vergi numaranızı girin.');
    if (!buyer.name.trim() || !buyer.tax_number.trim())
      throw new InvoiceError('Alıcı firma bilgileri eksik; yöneticinizle iletişime geçin.');
    const up = await c.query(
      `UPDATE invoices SET status = 'submitted', submitted_at = now(), updated_at = now(),
         seller_name = $2, seller_tax_office = $3, seller_tax_number = $4, seller_address = $5,
         buyer_name = $6, buyer_tax_office = $7, buyer_tax_number = $8, buyer_address = $9
       WHERE id = $1 RETURNING total::text AS total`,
      [id, seller.name, seller.tax_office, seller.tax_number, seller.address, buyer.name, buyer.tax_office, buyer.tax_number, buyer.address]
    );
    await notifyStaff(c, {
      kind: 'invoice_submitted',
      key: `invoice_submitted:${id}`,
      title: `${seller.name} fatura gönderdi: ${cur.invoice_no}`,
      body: `${up.rows[0].total} ${cur.currency}`,
      link: '/faturalar',
    });
  });
  return getInvoice(id, supplierId);
}

export async function cancelInvoice(id: number, supplierId: number): Promise<InvoiceDetail> {
  await inTx(async (c) => {
    const cur = await lockInvoice(c, id, supplierId);
    if (cur.status !== 'rejected') throw new InvoiceError('Yalnızca reddedilen fatura iptal edilebilir.', 409);
    await c.query(`UPDATE invoices SET status = 'cancelled', updated_at = now() WHERE id = $1`, [id]);
    await c.query('UPDATE invoice_lines SET active = false WHERE invoice_id = $1', [id]);
  });
  return getInvoice(id, supplierId);
}

export async function decideInvoice(
  id: number,
  userId: number,
  decision: 'accept' | 'reject',
  reason?: string
): Promise<InvoiceDetail> {
  if (decision !== 'accept' && decision !== 'reject') throw new InvoiceError('Geçersiz karar.');
  await inTx(async (c) => {
    const cur = await lockInvoice(c, id);
    if (cur.status !== 'submitted') throw new InvoiceError('Yalnızca gönderilmiş fatura için karar verilebilir.', 409);
    const accept = decision === 'accept';
    const why = accept ? '' : String(reason ?? '').trim();
    if (!accept && !why) throw new InvoiceError('Ret gerekçesi zorunludur.');
    await c.query(
      `UPDATE invoices SET status = $2, decided_at = now(), decided_by = $3, reject_reason = $4, updated_at = now()
       WHERE id = $1`,
      [id, accept ? 'accepted' : 'rejected', userId, why]
    );
    await resolveNotice(c, `invoice_submitted:${id}`);
    await notifySupplier(c, Number(cur.supplier_id), {
      kind: 'invoice_decision',
      key: `invoice_decision:${id}`,
      severity: accept ? 'info' : 'warning',
      title: accept ? `${cur.invoice_no} numaralı faturanız kabul edildi` : `${cur.invoice_no} numaralı faturanız reddedildi`,
      body: why,
      link: '/faturalarim',
    });
  });
  return getInvoice(id);
}

export async function lockedQuotes(db: Queryable, quoteIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (quoteIds.length === 0) return out;
  const { rows } = await db.query(
    `SELECT l.quote_id, i.invoice_no FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
     WHERE l.active AND i.status = ANY($2::text[]) AND l.quote_id = ANY($1::int[])`,
    [quoteIds, LOCKING_STATUSES]
  );
  for (const r of rows) out.set(Number(r.quote_id), r.invoice_no);
  return out;
}

export async function releaseDraftLines(db: Queryable, quoteIds: number[]): Promise<void> {
  if (quoteIds.length === 0) return;
  const { rows } = await db.query(
    `DELETE FROM invoice_lines l USING invoices i
     WHERE i.id = l.invoice_id AND i.status = 'draft' AND l.quote_id = ANY($1::int[])
     RETURNING l.invoice_id`,
    [quoteIds]
  );
  const ids = [...new Set(rows.map((r: any) => Number(r.invoice_id)))];
  for (const invoiceId of ids) await recalcTotals(db, invoiceId);
}
