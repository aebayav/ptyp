// Taşeron hakedişi: günlük hakediş defterinden, sözleşme kapsamına (aşamalar,
// direk aralığı, tarih) giren ve henüz bir taşeron hakedişine girmemiş mühürlü
// satırlar taşeron birim fiyatıyla hakedişe dönüştürülür. Defter değişmez;
// her satır `subcontractor_payment_items.ledger_id` UNIQUE ile bir kez ödenir.
import * as XLSX from 'xlsx';
import { pool } from './db';
import { getStageLabelTr, ORDERED_STAGES } from './teias-ledger';

export class SubError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export const CONTRACT_STAGES = ORDERED_STAGES.filter((s) => s !== 'completed');

export interface ContractTerms {
  rate_pct: number | string;
  retention_pct: number | string;
}

/** Taşeron birim fiyatı: poz için tanımlı fiyat, yoksa sözleşme fiyatının yüzdesi. */
export function subUnitPrice(contractUnitPrice: number, pozCode: string, terms: ContractTerms, rates: Map<string, number>): number {
  const explicit = rates.get(pozCode);
  if (explicit != null) return round2(explicit);
  return round2((Number(contractUnitPrice) * Number(terms.rate_pct)) / 100);
}

export interface PaymentTotals {
  gross_amount: number;
  retention_amount: number;
  other_deductions: number;
  net_amount: number;
}

/** Brüt, teminat kesintisi (yalnızca pozitif brütten) ve net. */
export function paymentTotals(amounts: number[], retentionPct: number, otherDeductions = 0): PaymentTotals {
  const gross = round2(amounts.reduce((s, a) => s + Number(a), 0));
  const retention = round2((Math.max(gross, 0) * Number(retentionPct)) / 100);
  const other = round2(Math.max(0, Number(otherDeductions) || 0));
  return { gross_amount: gross, retention_amount: retention, other_deductions: other, net_amount: round2(gross - retention - other) };
}

// ---------------------------------------------------------------- kapsam

/**
 * Sözleşme kapsamındaki, mühürlü ve henüz taşeron hakedişine girmemiş defter
 * satırları. 'erection' aşaması montaj alt aşamalarını (erection_*) da kapsar.
 */
const UNBILLED_SQL = `
  SELECT l.id, l.work_date::text AS work_date, l.pole_idx, l.pole_name, l.stage, l.poz_code,
         l.item_name, l.unit, l.qty::float AS qty, l.unit_price::float AS unit_price, l.entry_type
  FROM daily_hakedis_ledger l
  JOIN subcontractor_contracts c ON c.id = $1 AND c.project_id = l.project_id
  WHERE l.day_sealed
    AND l.work_date BETWEEN $2::date AND $3::date
    AND (c.start_date IS NULL OR l.work_date >= c.start_date)
    AND (c.end_date IS NULL OR l.work_date <= c.end_date)
    AND (c.pole_from IS NULL OR l.pole_idx >= c.pole_from)
    AND (c.pole_to IS NULL OR l.pole_idx <= c.pole_to)
    AND (cardinality(c.stages) = 0 OR l.stage = ANY(c.stages)
         OR ('erection' = ANY(c.stages) AND l.stage LIKE 'erection\\_%'))
    AND NOT EXISTS (SELECT 1 FROM subcontractor_payment_items i WHERE i.ledger_id = l.id)
  ORDER BY l.work_date, l.pole_idx, l.id`;

interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
}

export async function getContract(db: Queryable, id: number, forUpdate = false) {
  const { rows } = await db.query(
    `SELECT c.*, c.start_date::text AS start_date, c.end_date::text AS end_date,
            s.name AS subcontractor_name, p.name AS project_name
     FROM subcontractor_contracts c
     JOIN subcontractors s ON s.id = c.subcontractor_id
     JOIN projects p ON p.id = c.project_id
     WHERE c.id = $1 ${forUpdate ? 'FOR UPDATE OF c' : ''}`,
    [id]
  );
  if (!rows[0]) throw new SubError('Sözleşme bulunamadı.', 404);
  return rows[0];
}

async function contractRates(db: Queryable, contractId: number): Promise<Map<string, number>> {
  const { rows } = await db.query('SELECT poz_code, unit_price FROM subcontractor_rates WHERE contract_id = $1', [contractId]);
  return new Map(rows.map((r) => [String(r.poz_code), Number(r.unit_price)]));
}

export interface PricedEntry {
  ledger_id: number;
  work_date: string;
  pole_idx: number;
  pole_name: string;
  stage: string;
  stage_label: string;
  poz_code: string;
  item_name: string;
  unit: string;
  qty: number;
  contract_unit_price: number;
  unit_price: number;
  amount: number;
}

/** Hakedişe girecek satırlar ve tutarlar (kaydetmeden önizleme). */
export async function previewPayment(db: Queryable, contractId: number, from: string, to: string) {
  const contract = await getContract(db, contractId);
  const rates = await contractRates(db, contractId);
  const { rows } = await db.query(UNBILLED_SQL, [contractId, from, to]);
  const items: PricedEntry[] = rows.map((r) => {
    const unitPrice = subUnitPrice(r.unit_price, r.poz_code, contract, rates);
    return {
      ledger_id: Number(r.id),
      work_date: r.work_date,
      pole_idx: Number(r.pole_idx),
      pole_name: r.pole_name,
      stage: r.stage,
      stage_label: getStageLabelTr(r.stage),
      poz_code: r.poz_code,
      item_name: r.item_name,
      unit: r.unit,
      qty: Number(r.qty),
      contract_unit_price: Number(r.unit_price),
      unit_price: unitPrice,
      amount: round2(Number(r.qty) * unitPrice),
    };
  });
  const totals = paymentTotals(
    items.map((i) => i.amount),
    Number(contract.retention_pct)
  );
  const contractAmount = round2(items.reduce((s, i) => s + i.qty * i.contract_unit_price, 0));
  return { contract, items, totals, contract_amount: contractAmount };
}

export interface CreatePaymentInput {
  from_date: string;
  to_date: string;
  period_label?: string;
  other_deductions?: number;
  deduction_note?: string;
}

export async function createPayment(contractId: number, input: CreatePaymentInput, userId: number | null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Aynı sözleşmeye eşzamanlı iki hakediş oluşturulmasın
    await getContract(client, contractId, true);
    const pv = await previewPayment(client, contractId, input.from_date, input.to_date);
    if (pv.items.length === 0) throw new SubError('Bu aralıkta hakedişe girecek mühürlü defter kaydı yok.');
    const totals = paymentTotals(
      pv.items.map((i) => i.amount),
      Number(pv.contract.retention_pct),
      input.other_deductions
    );
    const no = await client.query(
      'SELECT COALESCE(MAX(period_no), 0) + 1 AS n FROM subcontractor_payments WHERE contract_id = $1',
      [contractId]
    );
    const periodNo = Number(no.rows[0].n);
    const label = (input.period_label || '').trim() || `${periodNo} No'lu Taşeron Hakedişi`;
    const pay = await client.query(
      `INSERT INTO subcontractor_payments (contract_id, period_no, period_label, from_date, to_date,
         gross_amount, retention_pct, retention_amount, other_deductions, deduction_note, net_amount, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [
        contractId,
        periodNo,
        label,
        input.from_date,
        input.to_date,
        totals.gross_amount,
        Number(pv.contract.retention_pct),
        totals.retention_amount,
        totals.other_deductions,
        (input.deduction_note || '').trim(),
        totals.net_amount,
        userId,
      ]
    );
    const paymentId = Number(pay.rows[0].id);
    for (const it of pv.items) {
      await client.query(
        `INSERT INTO subcontractor_payment_items (payment_id, ledger_id, work_date, pole_idx, pole_name, stage,
           poz_code, item_name, unit, qty, contract_unit_price, unit_price, amount)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          paymentId,
          it.ledger_id,
          it.work_date,
          it.pole_idx,
          it.pole_name,
          it.stage,
          it.poz_code,
          it.item_name,
          it.unit,
          it.qty,
          it.contract_unit_price,
          it.unit_price,
          it.amount,
        ]
      );
    }
    await client.query('COMMIT');
    return getPayment(paymentId);
  } catch (e: any) {
    await client.query('ROLLBACK');
    if (e?.code === '23505') throw new SubError('Bazı defter kayıtları başka bir taşeron hakedişine eklendi; tekrar deneyin.', 409);
    throw e;
  } finally {
    client.release();
  }
}

const PAYMENT_SELECT = `
  SELECT sp.*, sp.from_date::text AS from_date, sp.to_date::text AS to_date,
         c.project_id, c.subcontractor_id, c.title AS contract_title,
         s.name AS subcontractor_name, p.name AS project_name,
         (SELECT COUNT(*)::int FROM subcontractor_payment_items i WHERE i.payment_id = sp.id) AS item_count
  FROM subcontractor_payments sp
  JOIN subcontractor_contracts c ON c.id = sp.contract_id
  JOIN subcontractors s ON s.id = c.subcontractor_id
  JOIN projects p ON p.id = c.project_id`;

export async function listPayments(filter: { projectId?: number; contractId?: number; subcontractorId?: number }) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.projectId) where.push(`c.project_id = $${params.push(filter.projectId)}`);
  if (filter.contractId) where.push(`sp.contract_id = $${params.push(filter.contractId)}`);
  if (filter.subcontractorId) where.push(`c.subcontractor_id = $${params.push(filter.subcontractorId)}`);
  const { rows } = await pool.query(
    `${PAYMENT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sp.created_at DESC, sp.id DESC`,
    params
  );
  return rows;
}

export async function getPayment(id: number, subcontractorId?: number) {
  const { rows } = await pool.query(`${PAYMENT_SELECT} WHERE sp.id = $1`, [id]);
  const p = rows[0];
  if (!p || (subcontractorId != null && Number(p.subcontractor_id) !== subcontractorId)) {
    throw new SubError('Hakediş bulunamadı.', 404);
  }
  const items = await pool.query(
    `SELECT i.*, i.work_date::text AS work_date, i.qty::float AS qty FROM subcontractor_payment_items i
     WHERE i.payment_id = $1 ORDER BY i.work_date, i.pole_idx, i.id`,
    [id]
  );
  return { ...p, items: items.rows.map((i) => ({ ...i, stage_label: getStageLabelTr(i.stage) })) };
}

const NEXT_STATUS: Record<string, { from: string; set: string }> = {
  approve: { from: 'draft', set: `status = 'approved', approved_at = now(), approved_by = $2` },
  pay: { from: 'approved', set: `status = 'paid', paid_at = now()` },
};

export async function advancePayment(id: number, action: 'approve' | 'pay', userId: number) {
  const step = NEXT_STATUS[action];
  const params: unknown[] = [id];
  if (action === 'approve') params.push(userId);
  const r = await pool.query(
    `UPDATE subcontractor_payments SET ${step.set} WHERE id = $1 AND status = '${step.from}' RETURNING id`,
    params
  );
  if (!r.rowCount) {
    throw new SubError(action === 'approve' ? 'Yalnızca taslak hakediş onaylanabilir.' : 'Yalnızca onaylı hakediş ödendi olarak işaretlenebilir.', 409);
  }
  return getPayment(id);
}

export async function deleteDraftPayment(id: number) {
  const r = await pool.query(`DELETE FROM subcontractor_payments WHERE id = $1 AND status = 'draft'`, [id]);
  if (!r.rowCount) throw new SubError('Yalnızca taslak hakediş silinebilir.', 409);
}

// ---------------------------------------------------------------- Excel

export function paymentWorkbook(p: Awaited<ReturnType<typeof getPayment>>): Buffer {
  const tr = (d: string) => (d ? d.split('-').reverse().join('.') : '');
  const rows: (string | number)[][] = [
    ['TAŞERON HAKEDİŞ CETVELİ'],
    [],
    ['Taşeron', p.subcontractor_name],
    ['Proje', p.project_name],
    ['Sözleşme', p.contract_title || `#${p.contract_id}`],
    ['Hakediş', `${p.period_label} (No ${p.period_no})`],
    ['Dönem', `${tr(p.from_date)} – ${tr(p.to_date)}`],
    ['Durum', { draft: 'Taslak', approved: 'Onaylandı', paid: 'Ödendi' }[p.status as string] || p.status],
    [],
    ['Tarih', 'Direk', 'Aşama', 'Poz', 'Kalem', 'Birim', 'Miktar', 'Birim Fiyat (TL)', 'Tutar (TL)'],
    ...p.items.map((i: any) => [
      tr(i.work_date),
      i.pole_name || `#${i.pole_idx}`,
      i.stage_label,
      i.poz_code,
      i.item_name,
      i.unit,
      Number(i.qty),
      Number(i.unit_price),
      Number(i.amount),
    ]),
    [],
    ['', '', '', '', '', '', '', 'Brüt', Number(p.gross_amount)],
    ['', '', '', '', '', '', '', `Teminat kesintisi (%${Number(p.retention_pct)})`, -Number(p.retention_amount)],
    ['', '', '', '', '', '', '', `Diğer kesinti${p.deduction_note ? ` (${p.deduction_note})` : ''}`, -Number(p.other_deductions)],
    ['', '', '', '', '', '', '', 'Net ödenecek', Number(p.net_amount)],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 12 }, { wch: 10 }, { wch: 28 }, { wch: 12 }, { wch: 32 }, { wch: 8 }, { wch: 10 }, { wch: 26 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Taşeron Hakedişi');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
