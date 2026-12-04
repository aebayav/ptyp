import { Router, Request, Response } from 'express';
import { pool } from '../db';
import { requireAuth, requireRole } from '../auth';
import { validateTaxNumber } from './suppliers';

const router = Router();

const FIELDS = ['name', 'tax_office', 'tax_number', 'address', 'phone', 'email'] as const;

async function load() {
  const { rows } = await pool.query(
    'SELECT name, tax_office, tax_number, address, phone, email FROM company_profile WHERE id = 1'
  );
  return rows[0] ?? { name: '', tax_office: '', tax_number: '', address: '', phone: '', email: '' };
}

router.get('/', requireAuth, requireRole('owner', 'supplier'), async (_req: Request, res: Response) => {
  res.json(await load());
});

router.put('/', requireAuth, requireRole('owner'), async (req: Request, res: Response) => {
  const b = req.body || {};
  const v = Object.fromEntries(FIELDS.map((f) => [f, String(b[f] ?? '').trim()])) as Record<(typeof FIELDS)[number], string>;
  const taxErr = validateTaxNumber(v.tax_number);
  if (taxErr) return res.status(400).json({ error: taxErr });
  await pool.query(
    `INSERT INTO company_profile (id, name, tax_office, tax_number, address, phone, email, updated_at)
     VALUES (1, $1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (id) DO UPDATE SET name=$1, tax_office=$2, tax_number=$3, address=$4, phone=$5, email=$6, updated_at=now()`,
    FIELDS.map((f) => v[f])
  );
  res.json(await load());
});

export default router;
