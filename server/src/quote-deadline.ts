// Malzeme bazlı son teklif tarihi. Tarihler Europe/Istanbul saatine göre yorumlanır.
import type { Queryable } from './supplier-notify';

export const DEADLINE_TZ = 'Europe/Istanbul';

const INVALID = 'Son teklif tarihi geçersiz.';

/**
 * Son teklif tarihi o dakikanın SONUNDA dolar (23:59 → 24:00'te kapanır). SQL'de malzemenin kapanış anı;
 * `alias` boşsa sütun nitelendirilmez.
 */
export const deadlineClosesAt = (alias = '') => `(${alias ? alias + '.' : ''}quote_deadline + interval '1 minute')`;

/** '' | null | undefined → null; 'YYYY-MM-DD' → 23:59; 'YYYY-MM-DD[T ]HH:mm' → olduğu gibi. */
export function parseDeadline(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (s === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(s);
  if (!m) throw new Error(INVALID);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const h = m[4] == null ? 23 : Number(m[4]);
  const mi = m[5] == null ? 59 : Number(m[5]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || h > 23 || mi > 59) {
    throw new Error(INVALID);
  }
  const p = (n: number) => String(n).padStart(2, '0');
  return `${m[1]}-${m[2]}-${m[3]} ${p(h)}:${p(mi)}`;
}

/** null = teklif verilebilir; aksi halde kullanıcıya gösterilecek mesaj. */
export async function supplierQuoteBlock(db: Queryable, materialId: number): Promise<string | null> {
  const { rows } = await db.query(
    `SELECT status, (quote_deadline IS NOT NULL AND ${deadlineClosesAt()} <= now()) AS passed
     FROM materials WHERE id = $1`,
    [materialId]
  );
  if (rows.length === 0) return 'Seçilen malzeme bulunamadı.';
  if (rows[0].status !== 'open') return 'Bu malzeme için teklif toplama kapatılmış.';
  if (rows[0].passed) return 'Bu malzeme için son teklif tarihi geçti.';
  return null;
}

/** Satıcı PUT'unda alanlar sabitlenir: teklif başka bir malzemeye taşınamaz, firma ve durum zorlanır. */
export function lockSupplierQuoteFields<T extends { material_id: number; supplier_id: number; status: string }>(
  q: T,
  existing: { material_id: number },
  supplierId: number
): T {
  return { ...q, material_id: existing.material_id, supplier_id: supplierId, status: 'received' };
}
