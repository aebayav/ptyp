// Toplu teklif: satıcı birçok açık malzemeye tek istekte, hep-ya-hiç fiyat verir.
import { pool } from './db';
import { toDateOrNull } from './dates';
import { supplierQuoteBlock } from './quote-deadline';
import { QUOTE_SELECT, VALID_CURRENCIES } from './quote-sql';

export interface BulkQuoteInput {
  currency: string;
  validity_date: string;
  notes: string;
  items: { material_id: number; price: number; delivery_days: number | null }[];
}

export class BulkQuoteError extends Error {
  constructor(message: string, public rowErrors: { material_id: number; error: string }[] = []) {
    super(message);
  }
}

export async function saveBulkQuotes(supplierId: number, input: BulkQuoteInput): Promise<any[]> {
  // Ortak alanlar
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new BulkQuoteError('En az bir malzeme için teklif girin.');
  }
  const currency = String(input.currency || 'TRY').toUpperCase();
  if (!VALID_CURRENCIES.includes(currency)) throw new BulkQuoteError('Para birimi TRY, USD veya EUR olmalıdır.');
  let validity: string | null;
  try {
    validity = toDateOrNull(input.validity_date, 'geçerlilik tarihi');
  } catch (e: any) {
    throw new BulkQuoteError(e.message);
  }
  const notes = String(input.notes || '').trim();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Satıcının ilgili malzemelerdeki teklifleri kilitlenir (eşzamanlı güncelleme/ekleme kararı için)
    const ids = [...new Set(input.items.map((i) => i.material_id).filter((n) => Number.isInteger(n) && n > 0))];
    const existing = await client.query(
      `SELECT id, material_id, status FROM quotes
       WHERE supplier_id = $1 AND material_id = ANY($2::int[])
       ORDER BY updated_at DESC, id DESC
       FOR UPDATE`,
      [supplierId, ids]
    );
    const latest = new Map<number, number>(); // material_id -> en son güncellenen teklif id
    const selected = new Set<number>();
    for (const r of existing.rows) {
      if (!latest.has(r.material_id)) latest.set(r.material_id, r.id);
      if (r.status === 'selected') selected.add(r.material_id);
    }

    // Tüm satırlar doğrulanır, hatalar toplanır
    const rowErrors: { material_id: number; error: string }[] = [];
    const seen = new Set<number>();
    for (const it of input.items) {
      let err: string | null = null;
      if (!Number.isInteger(it.material_id) || it.material_id <= 0) err = 'Geçerli bir malzeme seçin.';
      else if (seen.has(it.material_id)) err = 'Bu malzeme listede birden fazla kez var.';
      else if (!Number.isFinite(it.price) || it.price <= 0) err = "Teklif fiyatı 0'dan büyük olmalıdır.";
      else if (it.delivery_days != null && (!Number.isInteger(it.delivery_days) || it.delivery_days < 0)) {
        err = 'Teslim süresi geçersiz.';
      } else {
        err = await supplierQuoteBlock(client, it.material_id);
        if (!err && selected.has(it.material_id)) err = 'Seçilmiş teklif değiştirilemez.';
      }
      seen.add(it.material_id);
      if (err) rowErrors.push({ material_id: it.material_id, error: err });
    }
    if (rowErrors.length > 0) {
      throw new BulkQuoteError('Bazı satırlar kaydedilemedi; hiçbir teklif gönderilmedi.', rowErrors);
    }

    const savedIds: number[] = [];
    for (const it of input.items) {
      const qid = latest.get(it.material_id);
      if (qid != null) {
        await client.query(
          `UPDATE quotes SET price=$1, currency=$2, delivery_days=$3, validity_date=$4, notes=$5,
                  status='received', updated_at = now()
           WHERE id=$6`,
          [it.price, currency, it.delivery_days, validity, notes, qid]
        );
        savedIds.push(qid);
      } else {
        const ins = await client.query(
          `INSERT INTO quotes (material_id, supplier_id, price, currency, delivery_days, validity_date, status, notes)
           VALUES ($1,$2,$3,$4,$5,$6,'received',$7) RETURNING id`,
          [it.material_id, supplierId, it.price, currency, it.delivery_days, validity, notes]
        );
        savedIds.push(ins.rows[0].id);
      }
    }
    const out = await client.query(QUOTE_SELECT + ' WHERE q.id = ANY($1::int[])', [savedIds]);
    await client.query('COMMIT');
    const order = new Map(savedIds.map((id, i) => [id, i]));
    return out.rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
