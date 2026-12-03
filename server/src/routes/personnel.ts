/**
 * Personel Puantajı & İSG Sertifika Kilidi (`/api/personnel`)
 * Şantiye personel listesi, günlük puantaj, mesai, otomatik işçilik maliyeti (`personel` gideri)
 * ve mevcut `certifications` tablosuyla canlı İSG belge süresi doğrulaması.
 */
import { Router, Request, Response } from 'express';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { toDateOrNull } from '../dates';
import { AttendanceStatus, computeAttendanceCost, evaluatePersonCertStatus } from '../fleet-personnel-calc';

const router = Router();
router.use(requireAuth, requireRole('owner', 'field'));

const VALID_ATT: AttendanceStatus[] = ['tam', 'yarim', 'izin', 'rapor', 'devamsiz'];

function pid(req: Request): number {
  return Number(req.query.project_id ?? req.body?.project_id);
}

router.get('/', async (req: Request, res: Response) => {
  const projectId = pid(req);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  }
  const workDate = String(req.query.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const month = String(req.query.month || workDate.slice(0, 7)).slice(0, 7);

  const [peopleRes, certsRes, dayAttRes, monthSumRes] = await Promise.all([
    pool.query('SELECT * FROM site_personnel WHERE project_id = $1 ORDER BY status ASC, team_name ASC, full_name ASC', [projectId]),
    pool.query('SELECT person_name, cert_type, expiry_date FROM certifications WHERE project_id = $1', [projectId]),
    pool.query('SELECT * FROM attendance_logs WHERE project_id = $1 AND work_date = $2', [projectId, workDate]),
    pool.query(
      `SELECT person_id,
              COUNT(*) FILTER (WHERE status = 'tam')::int AS full_days,
              COUNT(*) FILTER (WHERE status = 'yarim')::int AS half_days,
              COALESCE(SUM(overtime_hours), 0)::float8 AS overtime_hours,
              COALESCE(SUM(computed_cost), 0)::float8 AS total_cost
       FROM attendance_logs
       WHERE project_id = $1 AND to_char(work_date, 'YYYY-MM') = $2
       GROUP BY person_id`,
      [projectId, month]
    ),
  ]);

  const attByPerson = new Map<number, any>();
  for (const a of dayAttRes.rows) attByPerson.set(Number(a.person_id), a);
  const sumByPerson = new Map<number, any>();
  for (const s of monthSumRes.rows) sumByPerson.set(Number(s.person_id), s);

  const workers = peopleRes.rows.map((p: any) => {
    const certStatus = evaluatePersonCertStatus(p.full_name, certsRes.rows, workDate);
    const m = sumByPerson.get(p.id) || { full_days: 0, half_days: 0, overtime_hours: 0, total_cost: 0 };
    return {
      ...p,
      daily_wage: Number(p.daily_wage || 0),
      overtime_hourly_rate: Number(p.overtime_hourly_rate || 0),
      cert_status: certStatus,
      day_attendance: attByPerson.get(p.id) || null,
      month_summary: {
        full_days: m.full_days,
        half_days: m.half_days,
        man_days: m.full_days + m.half_days * 0.5,
        overtime_hours: Number(m.overtime_hours || 0),
        total_cost: Number(m.total_cost || 0),
      },
    };
  });

  const totals = workers.reduce(
    (acc, w) => {
      acc.man_days += w.month_summary.man_days;
      acc.overtime_hours += w.month_summary.overtime_hours;
      acc.month_cost += w.month_summary.total_cost;
      if (w.cert_status.blocked) acc.expired_cert_workers += 1;
      return acc;
    },
    { worker_count: workers.length, active_count: workers.filter((w) => w.status === 'aktif').length, man_days: 0, overtime_hours: 0, month_cost: 0, expired_cert_workers: 0 }
  );

  res.json({ work_date: workDate, month, summary: totals, workers });
});

router.post('/', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = pid(req);
  const fullName = String(req.body?.full_name || '').trim();
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  if (!fullName) return res.status(400).json({ error: 'Ad soyad zorunludur.' });

  const { rows } = await pool.query(
    `INSERT INTO site_personnel
       (project_id, full_name, role_title, team_name, tc_or_sicil, phone, daily_wage, overtime_hourly_rate, status, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [
      projectId,
      fullName,
      String(req.body?.role_title || '').trim(),
      String(req.body?.team_name || '').trim(),
      String(req.body?.tc_or_sicil || '').trim(),
      String(req.body?.phone || '').trim(),
      Math.max(0, Number(req.body?.daily_wage || 0)),
      Math.max(0, Number(req.body?.overtime_hourly_rate || 0)),
      req.body?.status === 'pasif' ? 'pasif' : 'aktif',
      String(req.body?.notes || '').trim(),
    ]
  );
  res.status(201).json(rows[0]);
});

router.put('/:id', requireRole('owner'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { rows: ex } = await pool.query('SELECT * FROM site_personnel WHERE id = $1', [id]);
  if (!ex.length) return res.status(404).json({ error: 'Personel bulunamadı.' });
  const cur = ex[0];
  const { rows } = await pool.query(
    `UPDATE site_personnel
     SET full_name=$1, role_title=$2, team_name=$3, tc_or_sicil=$4, phone=$5,
         daily_wage=$6, overtime_hourly_rate=$7, status=$8, notes=$9
     WHERE id=$10 RETURNING *`,
    [
      String(req.body?.full_name ?? cur.full_name).trim(),
      String(req.body?.role_title ?? cur.role_title).trim(),
      String(req.body?.team_name ?? cur.team_name).trim(),
      String(req.body?.tc_or_sicil ?? cur.tc_or_sicil).trim(),
      String(req.body?.phone ?? cur.phone).trim(),
      Math.max(0, Number(req.body?.daily_wage ?? cur.daily_wage)),
      Math.max(0, Number(req.body?.overtime_hourly_rate ?? cur.overtime_hourly_rate)),
      req.body?.status === 'pasif' ? 'pasif' : 'aktif',
      String(req.body?.notes ?? cur.notes).trim(),
      id,
    ]
  );
  res.json(rows[0]);
});

router.delete('/:id', requireRole('owner'), async (req: Request, res: Response) => {
  const r = await pool.query('DELETE FROM site_personnel WHERE id = $1', [Number(req.params.id)]);
  if (!r.rowCount) return res.status(404).json({ error: 'Personel bulunamadı.' });
  res.status(204).end();
});

router.post('/attendance/bulk', async (req: AuthedRequest, res: Response) => {
  const projectId = pid(req);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  const workDate = toDateOrNull(req.body?.work_date, 'puantaj tarihi') || new Date().toISOString().slice(0, 10);
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  const allowOverride = Boolean(req.body?.allow_expired_override) && req.user?.role === 'owner';

  const [peopleRes, certsRes] = await Promise.all([
    pool.query('SELECT * FROM site_personnel WHERE project_id = $1', [projectId]),
    pool.query('SELECT person_name, cert_type, expiry_date FROM certifications WHERE project_id = $1', [projectId]),
  ]);
  const byId = new Map<number, any>();
  for (const p of peopleRes.rows) byId.set(Number(p.id), p);

  const blockedWorkers: { person_id: number; full_name: string; warning: string }[] = [];
  for (const item of entries) {
    const p = byId.get(Number(item.person_id));
    if (!p) continue;
    const st = VALID_ATT.includes(item.status) ? item.status : 'tam';
    if (st === 'tam' || st === 'yarim') {
      const cert = evaluatePersonCertStatus(p.full_name, certsRes.rows, workDate);
      if (cert.blocked) {
        blockedWorkers.push({ person_id: p.id, full_name: p.full_name, warning: cert.warningText });
      }
    }
  }

  if (blockedWorkers.length > 0 && !allowOverride) {
    return res.status(409).json({
      error: `İSG belgesi süresi dolmuş ${blockedWorkers.length} personel sahaya yazılamaz.`,
      blocked_workers: blockedWorkers,
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let saved = 0;
    for (const item of entries) {
      const p = byId.get(Number(item.person_id));
      if (!p) continue;
      const st: AttendanceStatus = VALID_ATT.includes(item.status) ? item.status : 'tam';
      const ot = Math.max(0, Number(item.overtime_hours || 0));
      const cost = computeAttendanceCost({
        status: st,
        daily_wage: Number(p.daily_wage || 0),
        overtime_hours: ot,
        overtime_hourly_rate: Number(p.overtime_hourly_rate || 0),
      });
      const cert = evaluatePersonCertStatus(p.full_name, certsRes.rows, workDate);
      await client.query(
        `INSERT INTO attendance_logs (project_id, person_id, work_date, status, overtime_hours, computed_cost, cert_warning, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (person_id, work_date)
         DO UPDATE SET status=EXCLUDED.status, overtime_hours=EXCLUDED.overtime_hours,
                       computed_cost=EXCLUDED.computed_cost, cert_warning=EXCLUDED.cert_warning,
                       notes=EXCLUDED.notes, created_by=EXCLUDED.created_by`,
        [projectId, p.id, workDate, st, ot, cost, cert.warningText, String(item.notes || '').trim(), req.user?.id ?? null]
      );
      saved += 1;
    }
    await client.query('COMMIT');
    res.json({ saved, work_date: workDate, warnings: blockedWorkers });
  } catch (e: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message || 'Puantaj kaydedilemedi.' });
  } finally {
    client.release();
  }
});

export default router;
