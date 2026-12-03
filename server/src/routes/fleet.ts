/**
 * Makine, Ekipman & Filo Yönetimi (`/api/fleet`)
 * Şantiye bazlı makine/araç zimmeti, günlük çalışma saati, yakıt/bakım/kira gideri.
 * Kayıtlar otomatik olarak `costs.ts` üzerinden `ekipman` gider kategorisine yansır.
 */
import { Router, Request, Response } from 'express';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { toDateOrNull } from '../dates';
import { computeFleetLogCost } from '../fleet-personnel-calc';

const router = Router();
router.use(requireAuth, requireRole('owner', 'field'));

const VALID_CATEGORIES = ['vinc', 'ekskavator', 'kazik', 'mikser', 'arac', 'jenerator', 'diger'];
const VALID_OWNERSHIP = ['ozmal', 'kiralik'];
const VALID_STATUS = ['aktif', 'bakim', 'pasif'];

function pid(req: Request): number {
  return Number(req.query.project_id ?? req.body?.project_id);
}

router.get('/', async (req: Request, res: Response) => {
  const projectId = pid(req);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  }
  const [equipRes, logsRes, sumRes] = await Promise.all([
    pool.query(
      `SELECT e.*,
              COALESCE((SELECT SUM(l.hours_worked) FROM fleet_logs l WHERE l.equipment_id = e.id), 0)::float8 AS total_hours,
              COALESCE((SELECT SUM(l.fuel_liters) FROM fleet_logs l WHERE l.equipment_id = e.id), 0)::float8 AS total_fuel_liters,
              COALESCE((SELECT SUM(l.total_cost) FROM fleet_logs l WHERE l.equipment_id = e.id), 0)::float8 AS total_cost
       FROM fleet_equipment e
       WHERE e.project_id = $1
       ORDER BY e.status ASC, e.code ASC`,
      [projectId]
    ),
    pool.query(
      `SELECT l.*, e.code AS equipment_code, e.name AS equipment_name, e.ownership, e.category
       FROM fleet_logs l
       JOIN fleet_equipment e ON e.id = l.equipment_id
       WHERE l.project_id = $1
       ORDER BY l.log_date DESC, l.id DESC
       LIMIT 150`,
      [projectId]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS log_count,
              COALESCE(SUM(hours_worked), 0)::float8 AS total_hours,
              COALESCE(SUM(fuel_liters), 0)::float8 AS total_fuel_liters,
              COALESCE(SUM(fuel_cost), 0)::float8 AS total_fuel_cost,
              COALESCE(SUM(rental_cost), 0)::float8 AS total_rental_cost,
              COALESCE(SUM(maintenance_cost), 0)::float8 AS total_maintenance_cost,
              COALESCE(SUM(total_cost), 0)::float8 AS total_cost
       FROM fleet_logs WHERE project_id = $1`,
      [projectId]
    ),
  ]);

  res.json({
    equipment: equipRes.rows,
    logs: logsRes.rows,
    summary: {
      equipment_count: equipRes.rows.length,
      active_count: equipRes.rows.filter((e: any) => e.status === 'aktif').length,
      rental_count: equipRes.rows.filter((e: any) => e.ownership === 'kiralik').length,
      ...sumRes.rows[0],
    },
  });
});

router.post('/', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = pid(req);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  const code = String(req.body?.code || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  const category = VALID_CATEGORIES.includes(req.body?.category) ? req.body.category : 'diger';
  const ownership = VALID_OWNERSHIP.includes(req.body?.ownership) ? req.body.ownership : 'kiralik';
  const status = VALID_STATUS.includes(req.body?.status) ? req.body.status : 'aktif';
  if (!code || !name) return res.status(400).json({ error: 'Makine kodu ve adı zorunludur.' });

  try {
    const { rows } = await pool.query(
      `INSERT INTO fleet_equipment
         (project_id, code, name, category, plate_or_serial, ownership, vendor_name, daily_rate, hourly_rate, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [
        projectId,
        code,
        name,
        category,
        String(req.body?.plate_or_serial || '').trim(),
        ownership,
        String(req.body?.vendor_name || '').trim(),
        Math.max(0, Number(req.body?.daily_rate || 0)),
        Math.max(0, Number(req.body?.hourly_rate || 0)),
        status,
        String(req.body?.notes || '').trim(),
      ]
    );
    res.status(201).json(rows[0]);
  } catch (e: any) {
    if (e.code === '23505') return res.status(400).json({ error: `"${code}" kodlu makine bu projede zaten var.` });
    res.status(500).json({ error: e.message || 'Makine eklenemedi.' });
  }
});

router.put('/:id', requireRole('owner'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { rows: ex } = await pool.query('SELECT * FROM fleet_equipment WHERE id = $1', [id]);
  if (!ex.length) return res.status(404).json({ error: 'Makine bulunamadı.' });
  const cur = ex[0];
  const { rows } = await pool.query(
    `UPDATE fleet_equipment
     SET code=$1, name=$2, category=$3, plate_or_serial=$4, ownership=$5, vendor_name=$6,
         daily_rate=$7, hourly_rate=$8, status=$9, notes=$10
     WHERE id=$11 RETURNING *`,
    [
      String(req.body?.code ?? cur.code).trim().toUpperCase(),
      String(req.body?.name ?? cur.name).trim(),
      VALID_CATEGORIES.includes(req.body?.category) ? req.body.category : cur.category,
      String(req.body?.plate_or_serial ?? cur.plate_or_serial).trim(),
      VALID_OWNERSHIP.includes(req.body?.ownership) ? req.body.ownership : cur.ownership,
      String(req.body?.vendor_name ?? cur.vendor_name).trim(),
      Math.max(0, Number(req.body?.daily_rate ?? cur.daily_rate)),
      Math.max(0, Number(req.body?.hourly_rate ?? cur.hourly_rate)),
      VALID_STATUS.includes(req.body?.status) ? req.body.status : cur.status,
      String(req.body?.notes ?? cur.notes).trim(),
      id,
    ]
  );
  res.json(rows[0]);
});

router.delete('/:id', requireRole('owner'), async (req: Request, res: Response) => {
  const r = await pool.query('DELETE FROM fleet_equipment WHERE id = $1', [Number(req.params.id)]);
  if (!r.rowCount) return res.status(404).json({ error: 'Makine bulunamadı.' });
  res.status(204).end();
});

router.post('/logs', async (req: AuthedRequest, res: Response) => {
  const equipId = Number(req.body?.equipment_id);
  const { rows: eqRows } = await pool.query('SELECT * FROM fleet_equipment WHERE id = $1', [equipId]);
  if (!eqRows.length) return res.status(404).json({ error: 'Makine bulunamadı.' });
  const eq = eqRows[0];

  const logDate = toDateOrNull(req.body?.log_date, 'kayıt tarihi') || new Date().toISOString().slice(0, 10);
  const hoursWorked = Math.max(0, Number(req.body?.hours_worked || 0));
  const fuelLiters = Math.max(0, Number(req.body?.fuel_liters || 0));
  const costs = computeFleetLogCost({
    ownership: eq.ownership,
    daily_rate: Number(eq.daily_rate || 0),
    hourly_rate: Number(eq.hourly_rate || 0),
    hours_worked: hoursWorked,
    fuel_cost: Number(req.body?.fuel_cost || 0),
    maintenance_cost: Number(req.body?.maintenance_cost || 0),
    rental_cost_override:
      req.body?.rental_cost !== undefined && req.body?.rental_cost !== '' ? Number(req.body.rental_cost) : null,
  });

  const { rows } = await pool.query(
    `INSERT INTO fleet_logs
       (project_id, equipment_id, log_date, hours_worked, fuel_liters, fuel_cost, rental_cost, maintenance_cost, total_cost, operator_name, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [
      eq.project_id,
      equipId,
      logDate,
      hoursWorked,
      fuelLiters,
      costs.fuel_cost,
      costs.rental_cost,
      costs.maintenance_cost,
      costs.total_cost,
      String(req.body?.operator_name || '').trim(),
      String(req.body?.notes || '').trim(),
      req.user?.id ?? null,
    ]
  );
  res.status(201).json(rows[0]);
});

router.delete('/logs/:id', requireRole('owner'), async (req: Request, res: Response) => {
  const r = await pool.query('DELETE FROM fleet_logs WHERE id = $1', [Number(req.params.id)]);
  if (!r.rowCount) return res.status(404).json({ error: 'Kayıt bulunamadı.' });
  res.status(204).end();
});

export default router;
