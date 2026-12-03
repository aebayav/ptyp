// Taşeronlar, taşeron sözleşmeleri ve taşeron hakedişleri.
// Owner her şeyi yönetir; `subcontractor` rolündeki kullanıcı yalnızca kendi
// firmasının sözleşme ve hakedişlerini görür (/me).
import { Router, Request, Response, NextFunction } from 'express';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import {
  CONTRACT_STAGES,
  SubError,
  advancePayment,
  createPayment,
  deleteDraftPayment,
  getContract,
  getPayment,
  listPayments,
  paymentWorkbook,
  previewPayment,
} from '../subcontractors';
import { STAGE_LABELS_TR } from '../teias-ledger';
import { ensureProjectPrices } from './hakedis-ledger';

const router = Router();
router.use(requireAuth);

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());

type Handler = (req: AuthedRequest, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, _next: NextFunction) =>
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof SubError) return res.status(e.status).json({ error: e.message });
    if (e?.code === '23505') return res.status(409).json({ error: 'Bu kayıt zaten var.' });
    if (e?.code === '23503') return res.status(409).json({ error: 'Kayıt başka verilerde kullanılıyor; silinemez.' });
    console.error('[PTYP taşeron]', e?.message);
    res.status(500).json({ error: 'İşlem başarısız.' });
  });

function posInt(v: unknown, label: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new SubError(`Geçersiz ${label}.`);
  return n;
}
const optInt = (v: unknown) => (v === '' || v == null ? null : Number.isInteger(Number(v)) ? Number(v) : NaN);
const optDate = (v: unknown) => (v === '' || v == null ? null : ISO.test(String(v)) ? String(v) : 'x');
const str = (v: unknown, max = 500) => String(v ?? '').trim().slice(0, max);

function sendXlsx(res: Response, p: Awaited<ReturnType<typeof getPayment>>) {
  const name = `taseron-hakedis-${p.contract_id}-${p.period_no}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(paymentWorkbook(p));
}

// ================================================================ taşeron portalı

const subOnly = requireRole('subcontractor');

function mySubId(req: AuthedRequest): number {
  const id = req.user!.subcontractor_id;
  if (!id) throw new SubError('Hesabınız bir taşeron firmasına bağlı değil.', 403);
  return Number(id);
}

router.get(
  '/me',
  subOnly,
  wrap(async (req, res) => {
    const sid = mySubId(req);
    const firm = await pool.query('SELECT id, name, contact_name, phone, email FROM subcontractors WHERE id = $1', [sid]);
    const contracts = await pool.query(
      `SELECT c.id, c.title, c.project_id, p.name AS project_name, c.stages, c.pole_from, c.pole_to,
              c.start_date::text AS start_date, c.end_date::text AS end_date, c.retention_pct, c.active
       FROM subcontractor_contracts c JOIN projects p ON p.id = c.project_id
       WHERE c.subcontractor_id = $1 ORDER BY c.created_at DESC`,
      [sid]
    );
    // Taşeron, henüz hakedişe girmemiş mühürlü imalatını da görsün
    const pending = [];
    for (const c of contracts.rows.filter((x) => x.active)) {
      const pv = await previewPayment(pool, c.id, '1900-01-01', today());
      pending.push({ contract_id: c.id, item_count: pv.items.length, gross_amount: pv.totals.gross_amount });
    }
    res.json({ firm: firm.rows[0] || null, contracts: contracts.rows, pending, payments: await listPayments({ subcontractorId: sid }) });
  })
);

router.get(
  '/me/payments/:id',
  subOnly,
  wrap(async (req, res) => res.json(await getPayment(posInt(req.params.id, 'hakediş'), mySubId(req))))
);

router.get(
  '/me/payments/:id/excel',
  subOnly,
  wrap(async (req, res) => sendXlsx(res, await getPayment(posInt(req.params.id, 'hakediş'), mySubId(req))))
);

// ================================================================ owner

router.use(requireRole('owner'));

router.get('/meta', (_req, res) => {
  res.json({ stages: CONTRACT_STAGES.map((key) => ({ key, label: STAGE_LABELS_TR[key] })) });
});

// ---------------------------------------------------------------- firmalar

function firmInput(b: any) {
  const f = {
    name: str(b.name, 200),
    tax_no: str(b.tax_no, 40),
    contact_name: str(b.contact_name, 200),
    phone: str(b.phone, 40),
    email: str(b.email, 200),
    notes: str(b.notes, 2000),
    active: b.active === undefined ? true : Boolean(b.active),
  };
  if (!f.name) throw new SubError('Firma adı zorunludur.');
  return f;
}

router.get(
  '/',
  wrap(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT s.*,
              (SELECT COUNT(*)::int FROM subcontractor_contracts c WHERE c.subcontractor_id = s.id) AS contract_count,
              (SELECT COUNT(*)::int FROM users u WHERE u.subcontractor_id = s.id) AS user_count
       FROM subcontractors s ORDER BY s.active DESC, lower(s.name)`
    );
    res.json(rows);
  })
);

router.post(
  '/',
  wrap(async (req, res) => {
    const f = firmInput(req.body);
    const { rows } = await pool.query(
      `INSERT INTO subcontractors (name, tax_no, contact_name, phone, email, notes, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [f.name, f.tax_no, f.contact_name, f.phone, f.email, f.notes, f.active]
    );
    res.status(201).json(rows[0]);
  })
);

router.put(
  '/firms/:id',
  wrap(async (req, res) => {
    const f = firmInput(req.body);
    const { rows } = await pool.query(
      `UPDATE subcontractors SET name=$1, tax_no=$2, contact_name=$3, phone=$4, email=$5, notes=$6, active=$7
       WHERE id=$8 RETURNING *`,
      [f.name, f.tax_no, f.contact_name, f.phone, f.email, f.notes, f.active, posInt(req.params.id, 'firma')]
    );
    if (!rows[0]) throw new SubError('Firma bulunamadı.', 404);
    res.json(rows[0]);
  })
);

router.delete(
  '/firms/:id',
  wrap(async (req, res) => {
    const r = await pool.query('DELETE FROM subcontractors WHERE id = $1', [posInt(req.params.id, 'firma')]);
    if (!r.rowCount) throw new SubError('Firma bulunamadı.', 404);
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------- sözleşmeler

function contractInput(b: any) {
  const stages: string[] = Array.isArray(b.stages) ? b.stages.map(String) : [];
  const c = {
    project_id: posInt(b.project_id, 'proje'),
    subcontractor_id: posInt(b.subcontractor_id, 'taşeron'),
    title: str(b.title, 200),
    stages: [...new Set(stages)],
    pole_from: optInt(b.pole_from),
    pole_to: optInt(b.pole_to),
    start_date: optDate(b.start_date),
    end_date: optDate(b.end_date),
    rate_pct: Number(b.rate_pct ?? 100),
    retention_pct: Number(b.retention_pct ?? 0),
    active: b.active === undefined ? true : Boolean(b.active),
    notes: str(b.notes, 2000),
  };
  if (c.stages.some((s) => !(CONTRACT_STAGES as readonly string[]).includes(s))) throw new SubError('Geçersiz aşama.');
  if (Number.isNaN(c.pole_from) || Number.isNaN(c.pole_to)) throw new SubError('Direk aralığı tam sayı olmalı.');
  if (c.pole_from != null && c.pole_to != null && c.pole_from > c.pole_to) throw new SubError('Direk aralığı ters.');
  if (c.start_date === 'x' || c.end_date === 'x') throw new SubError('Tarih YYYY-AA-GG biçiminde olmalı.');
  if (c.start_date && c.end_date && c.start_date > c.end_date) throw new SubError('Bitiş tarihi başlangıçtan önce.');
  if (!(c.rate_pct >= 0 && c.rate_pct <= 1000)) throw new SubError('Fiyat oranı 0–1000 arasında olmalı.');
  if (!(c.retention_pct >= 0 && c.retention_pct <= 100)) throw new SubError('Teminat oranı 0–100 arasında olmalı.');
  return c;
}

router.get(
  '/contracts',
  wrap(async (req, res) => {
    const pid = req.query.project_id ? posInt(req.query.project_id, 'proje') : null;
    const { rows } = await pool.query(
      `SELECT c.*, c.start_date::text AS start_date, c.end_date::text AS end_date,
              s.name AS subcontractor_name, p.name AS project_name,
              (SELECT COUNT(*)::int FROM subcontractor_rates r WHERE r.contract_id = c.id) AS rate_count,
              COALESCE((SELECT SUM(net_amount) FROM subcontractor_payments sp
                        WHERE sp.contract_id = c.id AND sp.status <> 'draft'), 0)::float AS approved_net,
              COALESCE((SELECT SUM(net_amount) FROM subcontractor_payments sp
                        WHERE sp.contract_id = c.id AND sp.status = 'paid'), 0)::float AS paid_net
       FROM subcontractor_contracts c
       JOIN subcontractors s ON s.id = c.subcontractor_id
       JOIN projects p ON p.id = c.project_id
       WHERE ($1::int IS NULL OR c.project_id = $1)
       ORDER BY c.active DESC, c.created_at DESC`,
      [pid]
    );
    res.json(rows);
  })
);

router.post(
  '/contracts',
  wrap(async (req, res) => {
    const c = contractInput(req.body);
    const { rows } = await pool.query(
      `INSERT INTO subcontractor_contracts (project_id, subcontractor_id, title, stages, pole_from, pole_to,
         start_date, end_date, rate_pct, retention_pct, active, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [c.project_id, c.subcontractor_id, c.title, c.stages, c.pole_from, c.pole_to, c.start_date, c.end_date,
       c.rate_pct, c.retention_pct, c.active, c.notes]
    );
    res.status(201).json(await getContract(pool, rows[0].id));
  })
);

router.put(
  '/contracts/:id',
  wrap(async (req, res) => {
    const id = posInt(req.params.id, 'sözleşme');
    const c = contractInput(req.body);
    const old = await getContract(pool, id);
    // Hakedişi kesilmiş sözleşmenin projesi / taşeronu değiştirilemez
    const used = await pool.query('SELECT 1 FROM subcontractor_payments WHERE contract_id = $1 LIMIT 1', [id]);
    if (used.rowCount && (old.project_id !== c.project_id || old.subcontractor_id !== c.subcontractor_id)) {
      throw new SubError('Hakedişi olan sözleşmenin projesi veya taşeronu değiştirilemez.', 409);
    }
    await pool.query(
      `UPDATE subcontractor_contracts SET project_id=$1, subcontractor_id=$2, title=$3, stages=$4, pole_from=$5,
         pole_to=$6, start_date=$7, end_date=$8, rate_pct=$9, retention_pct=$10, active=$11, notes=$12 WHERE id=$13`,
      [c.project_id, c.subcontractor_id, c.title, c.stages, c.pole_from, c.pole_to, c.start_date, c.end_date,
       c.rate_pct, c.retention_pct, c.active, c.notes, id]
    );
    res.json(await getContract(pool, id));
  })
);

router.delete(
  '/contracts/:id',
  wrap(async (req, res) => {
    const r = await pool.query('DELETE FROM subcontractor_contracts WHERE id = $1', [posInt(req.params.id, 'sözleşme')]);
    if (!r.rowCount) throw new SubError('Sözleşme bulunamadı.', 404);
    res.json({ ok: true });
  })
);

// Taşeron birim fiyatları: projenin sözleşme pozları + taşerona özel fiyat
router.get(
  '/contracts/:id/rates',
  wrap(async (req, res) => {
    const c = await getContract(pool, posInt(req.params.id, 'sözleşme'));
    const prices = await ensureProjectPrices(c.project_id);
    const rates = await pool.query('SELECT poz_code, unit_price::float AS unit_price FROM subcontractor_rates WHERE contract_id = $1', [c.id]);
    const byPoz = new Map(rates.rows.map((r) => [r.poz_code, r.unit_price]));
    res.json({
      rate_pct: Number(c.rate_pct),
      items: prices.map((p: any) => ({
        poz_code: p.poz_code,
        stage: p.stage,
        item_name: p.item_name,
        unit: p.unit,
        contract_unit_price: Number(p.unit_price),
        unit_price: byPoz.get(p.poz_code) ?? null,
      })),
    });
  })
);

router.put(
  '/contracts/:id/rates',
  wrap(async (req, res) => {
    const c = await getContract(pool, posInt(req.params.id, 'sözleşme'));
    const items: any[] = Array.isArray(req.body?.items) ? req.body.items : [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM subcontractor_rates WHERE contract_id = $1', [c.id]);
      for (const it of items) {
        if (it.unit_price === '' || it.unit_price == null) continue;
        const price = Number(it.unit_price);
        if (!(price >= 0) || !str(it.poz_code, 60)) throw new SubError('Geçersiz birim fiyat.');
        await client.query('INSERT INTO subcontractor_rates (contract_id, poz_code, unit_price) VALUES ($1,$2,$3)', [
          c.id,
          str(it.poz_code, 60),
          price,
        ]);
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------- hakedişler

function range(q: any) {
  const from = String(q.from_date || '1900-01-01');
  const to = String(q.to_date || today());
  if (!ISO.test(from) || !ISO.test(to) || from > to) throw new SubError('Geçerli bir tarih aralığı seçin.');
  return { from, to };
}

router.get(
  '/contracts/:id/preview',
  wrap(async (req, res) => {
    const { from, to } = range(req.query);
    const pv = await previewPayment(pool, posInt(req.params.id, 'sözleşme'), from, to);
    res.json({ items: pv.items, totals: pv.totals, contract_amount: pv.contract_amount });
  })
);

router.post(
  '/contracts/:id/payments',
  wrap(async (req, res) => {
    const { from, to } = range(req.body || {});
    const p = await createPayment(
      posInt(req.params.id, 'sözleşme'),
      {
        from_date: from,
        to_date: to,
        period_label: str(req.body?.period_label, 200),
        other_deductions: Number(req.body?.other_deductions) || 0,
        deduction_note: str(req.body?.deduction_note, 500),
      },
      req.user!.id
    );
    res.status(201).json(p);
  })
);

router.get(
  '/payments',
  wrap(async (req, res) => {
    res.json(
      await listPayments({
        projectId: req.query.project_id ? posInt(req.query.project_id, 'proje') : undefined,
        contractId: req.query.contract_id ? posInt(req.query.contract_id, 'sözleşme') : undefined,
      })
    );
  })
);

router.get('/payments/:id', wrap(async (req, res) => res.json(await getPayment(posInt(req.params.id, 'hakediş')))));
router.get('/payments/:id/excel', wrap(async (req, res) => sendXlsx(res, await getPayment(posInt(req.params.id, 'hakediş')))));
router.post(
  '/payments/:id/approve',
  wrap(async (req, res) => res.json(await advancePayment(posInt(req.params.id, 'hakediş'), 'approve', req.user!.id)))
);
router.post(
  '/payments/:id/pay',
  wrap(async (req, res) => res.json(await advancePayment(posInt(req.params.id, 'hakediş'), 'pay', req.user!.id)))
);
router.delete(
  '/payments/:id',
  wrap(async (req, res) => {
    await deleteDraftPayment(posInt(req.params.id, 'hakediş'));
    res.json({ ok: true });
  })
);

export default router;
