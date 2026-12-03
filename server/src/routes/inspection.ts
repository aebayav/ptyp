// İşveren / kontrol mühendisi portalı. Inspector yalnızca atandığı projeleri
// görür ve karar verir; owner tüm projelerdeki kararları görür ve yetki atar.
import { Router, Request, Response, NextFunction } from 'express';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { pool } from '../db';
import {
  InspectionError,
  TargetType,
  accessibleProjects,
  assertProjectAccess,
  decide,
  getPayment,
  history,
  listDays,
  listPayments,
  setInspectorProjects,
} from '../inspection';

const router = Router();
router.use(requireAuth, requireRole('owner', 'inspector'));

type H = (req: AuthedRequest, res: Response) => Promise<unknown>;
const wrap = (fn: H) => (req: Request, res: Response, _n: NextFunction) =>
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof InspectionError) return res.status(e.status).json({ error: e.message });
    console.error('[PTYP denetim]', e?.message);
    res.status(500).json({ error: 'İşlem başarısız.' });
  });

async function project(req: AuthedRequest): Promise<number> {
  const pid = Number(req.params.projectId);
  if (!Number.isInteger(pid) || pid <= 0) throw new InspectionError('Geçersiz proje.');
  await assertProjectAccess(req.user!, pid);
  return pid;
}

const inspectorOnly = requireRole('inspector');

// ---------------------------------------------------------------- owner: yetki

router.get(
  '/inspectors/:userId/projects',
  requireRole('owner'),
  wrap(async (req, res) => {
    const { rows } = await pool.query('SELECT project_id FROM inspector_projects WHERE user_id = $1', [Number(req.params.userId) || 0]);
    res.json(rows.map((r) => r.project_id));
  })
);

router.put(
  '/inspectors/:userId/projects',
  requireRole('owner'),
  wrap(async (req, res) => {
    const ids = Array.isArray(req.body?.project_ids) ? req.body.project_ids.map(Number) : [];
    if (ids.some((n: number) => !Number.isInteger(n) || n <= 0)) throw new InspectionError('Geçersiz proje listesi.');
    await setInspectorProjects(Number(req.params.userId) || 0, ids);
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------- okuma

router.get('/projects', wrap(async (req, res) => res.json(await accessibleProjects(req.user!))));
router.get('/:projectId/days', wrap(async (req, res) => res.json(await listDays(await project(req)))));
router.get('/:projectId/payments', wrap(async (req, res) => res.json(await listPayments(await project(req)))));
router.get(
  '/:projectId/payments/:id',
  wrap(async (req, res) => res.json(await getPayment(await project(req), Number(req.params.id) || 0)))
);
router.get(
  '/:projectId/history',
  wrap(async (req, res) => {
    const pid = await project(req);
    const type = String(req.query.type) as TargetType;
    if (!['ledger_day', 'progress_payment'].includes(type)) throw new InspectionError('Geçersiz tür.');
    res.json(await history(pid, type, String(req.query.ref || '')));
  })
);

// ---------------------------------------------------------------- karar (yalnızca inspector)

router.post(
  '/:projectId/days/:date/decision',
  inspectorOnly,
  wrap(async (req, res) => {
    const pid = await project(req);
    res.status(201).json(await decide(req.user!, pid, 'ledger_day', String(req.params.date), req.body?.decision, req.body?.comment));
  })
);

router.post(
  '/:projectId/payments/:id/decision',
  inspectorOnly,
  wrap(async (req, res) => {
    const pid = await project(req);
    res.status(201).json(await decide(req.user!, pid, 'progress_payment', String(req.params.id), req.body?.decision, req.body?.comment));
  })
);

export default router;
