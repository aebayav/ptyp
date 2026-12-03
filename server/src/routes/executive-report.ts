/**
 * Yönetici Rapor Paketi (`/api/reports/executive`)
 * Hem ENH/EDAŞ hem GES/RES projeleri için haftalık/aylık özet veri, yazdırılabilir PDF verisi,
 * e-posta (SMTP) ve Telegram Bot API üzerinden tek tık özet gönderimi.
 */
import { Router, Request, Response } from 'express';
import { pool } from '../db';
import { requireAuth, requireRole } from '../auth';
import { projectProfitability } from '../costs';
import { getSectorTemplate } from '../sector-templates';
import { isMailEnabled, sendMail } from '../mailer';
import { buildExecutiveReportText } from '../fleet-personnel-calc';

const router = Router();
router.use(requireAuth, requireRole('owner'));

function periodWindow(period: string): { from: string; to: string; label: string } {
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  const d = new Date(now);
  if (period === 'monthly') {
    d.setDate(d.getDate() - 30);
    const from = d.toISOString().slice(0, 10);
    return { from, to, label: `Aylık Özet (${from} – ${to})` };
  }
  d.setDate(d.getDate() - 7);
  const from = d.toISOString().slice(0, 10);
  return { from, to, label: `Haftalık Özet (${from} – ${to})` };
}

async function assembleExecutiveReport(projectId: number, period: string) {
  const { rows: pRows } = await pool.query('SELECT * FROM projects WHERE id = $1', [projectId]);
  if (!pRows.length) return null;
  const project = pRows[0];
  const isRenewable = project.type === 'ges' || project.type === 'res';
  const tpl = getSectorTemplate(project.type);
  const win = periodWindow(period);

  const [profit, fleetSum, laborSum, isgInc, isgCerts, periodLedger, lateTasks] = await Promise.all([
    projectProfitability(projectId),
    pool.query(
      `SELECT COALESCE(SUM(hours_worked), 0)::float8 AS hours,
              COALESCE(SUM(fuel_liters), 0)::float8 AS fuel_liters,
              COALESCE(SUM(total_cost), 0)::float8 AS total_cost
       FROM fleet_logs WHERE project_id = $1 AND log_date BETWEEN $2 AND $3`,
      [projectId, win.from, win.to]
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'tam')::int AS full_days,
              COUNT(*) FILTER (WHERE status = 'yarim')::int AS half_days,
              COALESCE(SUM(overtime_hours), 0)::float8 AS overtime_hours,
              COALESCE(SUM(computed_cost), 0)::float8 AS total_cost
       FROM attendance_logs WHERE project_id = $1 AND work_date BETWEEN $2 AND $3`,
      [projectId, win.from, win.to]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE incident_type = 'kaza')::int AS kaza,
              COUNT(*) FILTER (WHERE incident_type = 'ramak_kala')::int AS ramak_kala
       FROM safety_incidents WHERE project_id = $1 AND incident_date BETWEEN $2 AND $3`,
      [projectId, win.from, win.to]
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE expiry_date IS NOT NULL AND expiry_date < CURRENT_DATE)::int AS expired,
              COUNT(*) FILTER (WHERE expiry_date IS NOT NULL AND expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 30)::int AS expiring
       FROM certifications WHERE project_id = $1`,
      [projectId]
    ),
    pool.query(
      `SELECT COALESCE(SUM(total_amount), 0)::float8 AS period_earned, COUNT(*)::int AS period_entries
       FROM daily_hakedis_ledger WHERE project_id = $1 AND work_date BETWEEN $2 AND $3`,
      [projectId, win.from, win.to]
    ),
    pool.query(
      `SELECT t.id, t.title, t.planned_end, t.progress
       FROM tasks t
       JOIN work_groups wg ON wg.id = t.group_id
       WHERE wg.project_id = $1 AND t.planned_end IS NOT NULL AND t.planned_end <> '' AND t.planned_end < $2 AND t.progress < 100
       ORDER BY t.planned_end ASC LIMIT 10`,
      [projectId, win.to]
    ),
  ]);

  let totalAssets = 0;
  let completedAssets = 0;
  let totalMw = 0;
  if (isRenewable) {
    const uRes = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE current_stage = 'completed')::int AS done,
              COALESCE(SUM(capacity_mw), 0)::float8 AS mw
       FROM renewable_units WHERE project_id = $1`,
      [projectId]
    );
    totalAssets = Number(uRes.rows[0]?.total || 0);
    completedAssets = Number(uRes.rows[0]?.done || 0);
    totalMw = Number(uRes.rows[0]?.mw || 0);
  } else {
    const pRes = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'completed')::int AS done
       FROM poles WHERE project_id = $1`,
      [projectId]
    );
    totalAssets = Number(pRes.rows[0]?.total || 0);
    completedAssets = Number(pRes.rows[0]?.done || 0);
  }

  const progressPct = totalAssets > 0 ? Math.round((completedAssets / totalAssets) * 100) : 0;
  const manDays = Number(laborSum.rows[0]?.full_days || 0) + Number(laborSum.rows[0]?.half_days || 0) * 0.5;
  const fleetHours = Math.round(Number(fleetSum.rows[0]?.hours || 0) * 10) / 10;
  const fleetCost = Math.round(Number(fleetSum.rows[0]?.total_cost || 0) * 100) / 100;
  const laborCost = Math.round(Number(laborSum.rows[0]?.total_cost || 0) * 100) / 100;

  const summary = {
    projectName: project.name,
    projectType: project.type,
    periodLabel: win.label,
    progressPct,
    completedAssets,
    totalAssets,
    assetPlural: tpl.asset_plural,
    earnedTotal: profit?.summary?.earned || 0,
    actualCost: profit?.summary?.actual_cost || 0,
    margin: profit?.summary?.margin || 0,
    fleetCost,
    fleetHours,
    laborCost,
    manDays,
    expiredCerts: Number(isgCerts.rows[0]?.expired || 0),
    openIncidents: Number(isgInc.rows[0]?.total || 0),
  };

  return {
    project: {
      id: project.id,
      name: project.name,
      type: project.type,
      sector_name: tpl.name,
      capacity: project.capacity,
      employer: project.employer,
      contract_no: project.contract_no,
      start_date: project.start_date,
      end_date: project.end_date,
      total_mw: totalMw,
    },
    period: win,
    generated_at: new Date().toISOString(),
    progress: {
      pct: progressPct,
      completed: completedAssets,
      total: totalAssets,
      asset_label: tpl.asset_label,
      asset_plural: tpl.asset_plural,
    },
    finance: {
      ...(profit?.summary || {}),
      period_earned: Number(periodLedger.rows[0]?.period_earned || 0),
      period_entries: Number(periodLedger.rows[0]?.period_entries || 0),
      categories: profit?.categories || [],
    },
    fleet: {
      hours: fleetHours,
      fuel_liters: Math.round(Number(fleetSum.rows[0]?.fuel_liters || 0) * 10) / 10,
      total_cost: fleetCost,
    },
    personnel: {
      man_days: manDays,
      overtime_hours: Math.round(Number(laborSum.rows[0]?.overtime_hours || 0) * 10) / 10,
      total_cost: laborCost,
    },
    isg: {
      incidents_total: Number(isgInc.rows[0]?.total || 0),
      kaza: Number(isgInc.rows[0]?.kaza || 0),
      ramak_kala: Number(isgInc.rows[0]?.ramak_kala || 0),
      expired_certs: Number(isgCerts.rows[0]?.expired || 0),
      expiring_certs: Number(isgCerts.rows[0]?.expiring || 0),
    },
    late_tasks: lateTasks.rows,
    channels: {
      email_enabled: isMailEnabled(),
      telegram_enabled: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
    },
    text_summary: buildExecutiveReportText(summary),
  };
}

router.get('/', async (req: Request, res: Response) => {
  const projectId = Number(req.query.project_id);
  const period = String(req.query.period || 'weekly');
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  }
  const report = await assembleExecutiveReport(projectId, period);
  if (!report) return res.status(404).json({ error: 'Proje bulunamadı.' });
  res.json(report);
});

router.post('/send', async (req: Request, res: Response) => {
  const projectId = Number(req.body?.project_id);
  const period = String(req.body?.period || 'weekly');
  const channel = String(req.body?.channel || 'email');
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  }
  const report = await assembleExecutiveReport(projectId, period);
  if (!report) return res.status(404).json({ error: 'Proje bulunamadı.' });

  if (channel === 'telegram') {
    const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = String(req.body?.chat_id || process.env.TELEGRAM_CHAT_ID || '').trim();
    if (!token || !chatId) {
      return res.status(400).json({ error: 'Telegram gönderimi için TELEGRAM_BOT_TOKEN ve TELEGRAM_CHAT_ID tanımlı olmalıdır.' });
    }
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: report.text_summary }),
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      return res.status(502).json({ error: `Telegram API hatası (${resp.status}): ${body.slice(0, 160)}` });
    }
    return res.json({ ok: true, channel: 'telegram' });
  }

  const to = String(req.body?.to || '').trim();
  if (!to) return res.status(400).json({ error: 'Alıcı e-posta adresi zorunludur.' });
  if (!isMailEnabled()) return res.status(400).json({ error: 'SMTP ayarları (SMTP_HOST, SMTP_FROM) sunucuda tanımlı değil.' });
  await sendMail({
    to,
    subject: `PTYP Yönetici Raporu — ${report.project.name} (${report.period.label})`,
    text: report.text_summary,
  });
  res.json({ ok: true, channel: 'email' });
});

export default router;
