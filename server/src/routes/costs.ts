// Proje maliyet ve kârlılık takibi (yalnızca owner).
import { Router, Request, Response, NextFunction } from 'express';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { COST_CATEGORIES, isCostCategory, listCosts, projectProfitability } from '../costs';

const router = Router();
router.use(requireAuth, requireRole('owner'));

class Bad extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
type H = (req: AuthedRequest, res: Response) => Promise<unknown>;
const wrap = (fn: H) => (req: Request, res: Response, _n: NextFunction) =>
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof Bad) return res.status(e.status).json({ error: e.message });
    console.error('[PTYP maliyet]', e?.message);
    res.status(500).json({ error: 'İşlem başarısız.' });
  });

function pid(req: Request): number {
  const n = Number(req.params.projectId);
  if (!Number.isInteger(n) || n <= 0) throw new Bad('Geçersiz proje.');
  return n;
}

function costInput(b: any) {
  const c = {
    cost_date: String(b.cost_date || ''),
    category: String(b.category || ''),
    description: String(b.description || '').trim().slice(0, 500),
    vendor: String(b.vendor || '').trim().slice(0, 200),
    document_no: String(b.document_no || '').trim().slice(0, 100),
    amount: Number(b.amount),
  };
  if (!ISO.test(c.cost_date)) throw new Bad('Tarih YYYY-AA-GG biçiminde olmalı.');
  if (!isCostCategory(c.category)) throw new Bad('Geçersiz gider kategorisi.');
  if (!Number.isFinite(c.amount) || c.amount === 0 || Math.abs(c.amount) > 1e13) throw new Bad('Geçerli bir tutar girin.');
  if (!c.description) throw new Bad('Açıklama zorunludur.');
  return c;
}

router.get(
  '/:projectId',
  wrap(async (req, res) => {
    const id = pid(req);
    const report = await projectProfitability(id);
    if (!report) throw new Bad('Proje bulunamadı.', 404);
    const [proj, budgets] = await Promise.all([
      pool.query('SELECT contract_amount::float AS contract_amount FROM projects WHERE id = $1', [id]),
      pool.query('SELECT category, amount::float AS amount FROM project_budgets WHERE project_id = $1', [id]),
    ]);
    res.json({
      ...report,
      categories_meta: COST_CATEGORIES,
      settings: {
        contract_amount: proj.rows[0].contract_amount,
        budgets: Object.fromEntries(budgets.rows.map((r) => [r.category, r.amount])),
      },
      costs: await listCosts(id),
    });
  })
);

router.put(
  '/:projectId/settings',
  wrap(async (req, res) => {
    const id = pid(req);
    const raw = req.body?.contract_amount;
    const contract = raw === '' || raw == null ? null : Number(raw);
    if (contract != null && !(contract >= 0 && contract < 1e14)) throw new Bad('Geçersiz sözleşme bedeli.');
    const budgets = req.body?.budgets && typeof req.body.budgets === 'object' ? req.body.budgets : {};
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const u = await client.query('UPDATE projects SET contract_amount = $1 WHERE id = $2', [contract, id]);
      if (!u.rowCount) throw new Bad('Proje bulunamadı.', 404);
      await client.query('DELETE FROM project_budgets WHERE project_id = $1', [id]);
      for (const [cat, v] of Object.entries(budgets)) {
        if (v === '' || v == null) continue;
        const amount = Number(v);
        if (!isCostCategory(cat) || !(amount >= 0 && amount < 1e14)) throw new Bad('Geçersiz bütçe satırı.');
        await client.query('INSERT INTO project_budgets (project_id, category, amount) VALUES ($1,$2,$3)', [id, cat, amount]);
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

router.post(
  '/:projectId/costs',
  wrap(async (req, res) => {
    const id = pid(req);
    const c = costInput(req.body || {});
    const { rows } = await pool.query(
      `INSERT INTO project_costs (project_id, cost_date, category, description, vendor, document_no, amount, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [id, c.cost_date, c.category, c.description, c.vendor, c.document_no, c.amount, req.user!.id]
    );
    res.status(201).json({ id: rows[0].id });
  })
);

router.put(
  '/:projectId/costs/:id',
  wrap(async (req, res) => {
    const c = costInput(req.body || {});
    const r = await pool.query(
      `UPDATE project_costs SET cost_date=$1, category=$2, description=$3, vendor=$4, document_no=$5, amount=$6
       WHERE id = $7 AND project_id = $8`,
      [c.cost_date, c.category, c.description, c.vendor, c.document_no, c.amount, Number(req.params.id) || 0, pid(req)]
    );
    if (!r.rowCount) throw new Bad('Gider bulunamadı.', 404);
    res.json({ ok: true });
  })
);

router.delete(
  '/:projectId/costs/:id',
  wrap(async (req, res) => {
    const r = await pool.query('DELETE FROM project_costs WHERE id = $1 AND project_id = $2', [Number(req.params.id) || 0, pid(req)]);
    if (!r.rowCount) throw new Bad('Gider bulunamadı.', 404);
    res.json({ ok: true });
  })
);

export default router;
