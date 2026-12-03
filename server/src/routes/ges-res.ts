/**
 * GES / RES EPC Bağımsız Modül API Rotaları (`/api/ges-res`)
 *
 * ENH `poles` tablosundan bağımsız olarak `renewable_units`, `renewable_stage_locks` ve
 * `renewable_commissioning_checks` tablolarını yönetir; günlük hakediş kayıtlarını
 * mevcut SHA-256 `prev_hash` zincirli `daily_hakedis_ledger` tablosuna yazar.
 */
import { Router, Request, Response } from 'express';
import { PoolClient } from 'pg';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { toDateOrNull } from '../dates';
import {
  buildLedgerEntryHash,
  ErectionSubStageKey,
  LEDGER_GENESIS_HASH,
  LedgerStage,
  UnitPriceRow,
  verifyLedgerChain,
  verifyMasterKey,
} from '../teias-ledger';
import { getEnabledSectors, getSectorTemplate } from '../sector-templates';
import {
  computeCurrentStageFromLocks,
  computeRenewableStageEntries,
  computeRenewableSubStageEntries,
  ERECTION_SUB_STAGE_KEYS,
  getDefaultPlantChecks,
  getDefaultUnitChecks,
  normalizeUnitSpecs,
  RenewableSector,
  RENEWABLE_MAIN_STAGES,
  validateStageLockRequest,
} from '../ges-res-calc';

const router = Router();
router.use(requireAuth, requireRole('owner', 'field'));

const ERECTION_SUB_SET = new Set<string>(ERECTION_SUB_STAGE_KEYS);

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function asRenewableSector(type: unknown): RenewableSector | null {
  const t = String(type || '').toLowerCase().trim();
  if (t === 'ges' || t === 'res') return t;
  return null;
}

async function ensureProjectUnitPrices(
  client: PoolClient | typeof pool,
  projectId: number,
  sector: RenewableSector
): Promise<UnitPriceRow[]> {
  const existing = await client.query(
    'SELECT poz_code, stage, item_name, unit, unit_price, notes FROM project_unit_prices WHERE project_id = $1 ORDER BY id',
    [projectId]
  );
  if (existing.rows.length > 0) {
    return existing.rows.map((r: any) => ({
      poz_code: r.poz_code,
      stage: r.stage as LedgerStage,
      item_name: r.item_name,
      unit: r.unit,
      unit_price: Number(r.unit_price || 0),
      notes: r.notes || '',
    }));
  }
  const tpl = getSectorTemplate(sector);
  const defaults = tpl.default_unit_prices;
  for (const p of defaults) {
    await client.query(
      `INSERT INTO project_unit_prices (project_id, poz_code, stage, item_name, unit, unit_price, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (project_id, poz_code) DO NOTHING`,
      [projectId, p.poz_code, p.stage, p.item_name, p.unit, p.unit_price, p.notes || '']
    );
  }
  return defaults;
}

async function seedPlantChecks(
  client: PoolClient | typeof pool,
  projectId: number,
  sector: RenewableSector
): Promise<void> {
  for (const chk of getDefaultPlantChecks(sector)) {
    await client.query(
      `INSERT INTO renewable_commissioning_checks (project_id, unit_id, check_code, title, category)
       VALUES ($1, NULL, $2, $3, $4)
       ON CONFLICT (project_id, COALESCE(unit_id, 0), check_code) DO NOTHING`,
      [projectId, chk.check_code, chk.title, chk.category]
    );
  }
}

async function seedUnitChecks(
  client: PoolClient | typeof pool,
  projectId: number,
  unitId: number,
  sector: RenewableSector
): Promise<void> {
  for (const chk of getDefaultUnitChecks(sector)) {
    await client.query(
      `INSERT INTO renewable_commissioning_checks (project_id, unit_id, check_code, title, category)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (project_id, COALESCE(unit_id, 0), check_code) DO NOTHING`,
      [projectId, unitId, chk.check_code, chk.title, chk.category]
    );
  }
}

async function getLatestLedgerHash(client: PoolClient, projectId: number): Promise<string> {
  const r = await client.query(
    'SELECT entry_hash FROM daily_hakedis_ledger WHERE project_id = $1 ORDER BY id DESC LIMIT 1',
    [projectId]
  );
  return r.rows[0]?.entry_hash || LEDGER_GENESIS_HASH;
}

async function loadRenewableProject(projectId: number): Promise<{ id: number; name: string; type: RenewableSector; capacity: string; employer: string; contract_no: string; start_date: string; end_date: string } | null> {
  const { rows } = await pool.query(
    `SELECT id, name, type, capacity, employer, contract_no, start_date, end_date
     FROM projects WHERE id = $1 AND type IN ('ges', 'res')`,
    [projectId]
  );
  if (!rows.length) return null;
  return rows[0];
}

// ---------- 1. Genel Bakış ----------
router.get('/overview', async (_req: Request, res: Response) => {
  const enabled = getEnabledSectors().filter((s) => s === 'ges' || s === 'res');
  const { rows: projects } = await pool.query(`
    SELECT p.*,
      (SELECT COUNT(*)::int FROM renewable_units u WHERE u.project_id = p.id) AS unit_count,
      (SELECT COUNT(*)::int FROM renewable_units u WHERE u.project_id = p.id AND u.current_stage = 'completed') AS completed_units,
      (SELECT COALESCE(SUM(u.capacity_mw), 0)::float8 FROM renewable_units u WHERE u.project_id = p.id) AS units_mw,
      (SELECT COALESCE(SUM(l.total_amount), 0)::float8 FROM daily_hakedis_ledger l WHERE l.project_id = p.id) AS ledger_total,
      (SELECT COUNT(*)::int FROM renewable_commissioning_checks c WHERE c.project_id = p.id) AS checks_total,
      (SELECT COUNT(*)::int FROM renewable_commissioning_checks c WHERE c.project_id = p.id AND c.status = 'passed') AS checks_passed
    FROM projects p
    WHERE p.type IN ('ges', 'res')
    ORDER BY p.id DESC
  `);

  let totalUnits = 0;
  let completedUnits = 0;
  let totalMw = 0;
  let totalLedger = 0;
  let checksTotal = 0;
  let checksPassed = 0;

  const enriched = projects.map((p: any) => {
    const unitCount = Number(p.unit_count || 0);
    const doneUnits = Number(p.completed_units || 0);
    const mw = Number(p.units_mw || 0);
    const ledger = Number(p.ledger_total || 0);
    const cTotal = Number(p.checks_total || 0);
    const cPassed = Number(p.checks_passed || 0);
    totalUnits += unitCount;
    completedUnits += doneUnits;
    totalMw += mw;
    totalLedger += ledger;
    checksTotal += cTotal;
    checksPassed += cPassed;
    return {
      ...p,
      unit_count: unitCount,
      completed_units: doneUnits,
      units_mw: Math.round(mw * 1000) / 1000,
      ledger_total: Math.round(ledger * 100) / 100,
      checks_total: cTotal,
      checks_passed: cPassed,
      progress_pct: unitCount > 0 ? Math.round((doneUnits / unitCount) * 100) : 0,
      template: {
        name: getSectorTemplate(p.type).name,
        short_label: getSectorTemplate(p.type).short_label,
        asset_label: getSectorTemplate(p.type).asset_label,
        asset_plural: getSectorTemplate(p.type).asset_plural,
      },
    };
  });

  res.json({
    enabled_renewable_sectors: enabled,
    summary: {
      project_count: enriched.length,
      ges_count: enriched.filter((p: any) => p.type === 'ges').length,
      res_count: enriched.filter((p: any) => p.type === 'res').length,
      total_units: totalUnits,
      completed_units: completedUnits,
      progress_pct: totalUnits > 0 ? Math.round((completedUnits / totalUnits) * 100) : 0,
      total_mw: Math.round(totalMw * 1000) / 1000,
      total_ledger: Math.round(totalLedger * 100) / 100,
      checks_total: checksTotal,
      checks_passed: checksPassed,
      commissioning_pct: checksTotal > 0 ? Math.round((checksPassed / checksTotal) * 100) : 0,
    },
    projects: enriched,
  });
});

// ---------- 2. Santral Projeleri ----------
router.get('/projects', async (_req: Request, res: Response) => {
  const { rows } = await pool.query(`
    SELECT p.*,
      (SELECT COUNT(*)::int FROM renewable_units u WHERE u.project_id = p.id) AS unit_count,
      (SELECT COALESCE(SUM(u.capacity_mw), 0)::float8 FROM renewable_units u WHERE u.project_id = p.id) AS units_mw
    FROM projects p
    WHERE p.type IN ('ges', 'res')
    ORDER BY p.id DESC
  `);
  res.json(rows);
});

router.post('/projects', requireRole('owner'), async (req: Request, res: Response) => {
  const name = String(req.body?.name || '').trim();
  const sector = asRenewableSector(req.body?.type);
  const capacity = String(req.body?.capacity || '').trim();
  const employer = String(req.body?.employer || '').trim();
  const contract_no = String(req.body?.contract_no || '').trim();
  const start_date = toDateOrNull(req.body?.start_date, 'başlangıç tarihi');
  const end_date = toDateOrNull(req.body?.end_date, 'bitiş tarihi');

  if (!name) return res.status(400).json({ error: 'Santral proje adı zorunludur.' });
  if (!sector) return res.status(400).json({ error: 'Proje tipi yalnızca "ges" veya "res" olabilir.' });

  const enabled = getEnabledSectors();
  if (!enabled.includes(sector)) {
    return res.status(400).json({ error: `Bu kurulumda '${sector}' sektörü etkin değil.` });
  }

  const dup = await pool.query('SELECT 1 FROM projects WHERE lower(name) = lower($1)', [name]);
  if (dup.rowCount) return res.status(400).json({ error: `"${name}" adında bir proje zaten var.` });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO projects (name, type, capacity, employer, contract_no, start_date, end_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [name, sector, capacity, employer, contract_no, start_date, end_date]
    );
    const project = rows[0];
    await ensureProjectUnitPrices(client, project.id, sector);
    await seedPlantChecks(client, project.id, sector);
    await client.query('COMMIT');
    res.status(201).json({ ...project, unit_count: 0, units_mw: 0 });
  } catch (e: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message || 'Santral projesi oluşturulamadı.' });
  } finally {
    client.release();
  }
});

router.put('/projects/:projectId', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  const existing = await loadRenewableProject(projectId);
  if (!existing) return res.status(404).json({ error: 'GES/RES projesi bulunamadı.' });

  const name = String(req.body?.name || existing.name).trim();
  const capacity = req.body?.capacity !== undefined ? String(req.body.capacity).trim() : existing.capacity;
  const employer = req.body?.employer !== undefined ? String(req.body.employer).trim() : existing.employer;
  const contract_no = req.body?.contract_no !== undefined ? String(req.body.contract_no).trim() : existing.contract_no;
  const start_date = req.body?.start_date !== undefined ? toDateOrNull(req.body.start_date, 'başlangıç tarihi') : existing.start_date;
  const end_date = req.body?.end_date !== undefined ? toDateOrNull(req.body.end_date, 'bitiş tarihi') : existing.end_date;

  if (!name) return res.status(400).json({ error: 'Santral proje adı zorunludur.' });
  const dup = await pool.query('SELECT 1 FROM projects WHERE lower(name) = lower($1) AND id != $2', [name, projectId]);
  if (dup.rowCount) return res.status(400).json({ error: `"${name}" adında bir proje zaten var.` });

  const { rows } = await pool.query(
    `UPDATE projects SET name=$1, capacity=$2, employer=$3, contract_no=$4, start_date=$5, end_date=$6
     WHERE id=$7 RETURNING *`,
    [name, capacity, employer, contract_no, start_date, end_date, projectId]
  );
  res.json(rows[0]);
});

router.delete('/projects/:projectId', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  const existing = await loadRenewableProject(projectId);
  if (!existing) return res.status(404).json({ error: 'GES/RES projesi bulunamadı.' });
  const total = await pool.query('SELECT COUNT(*)::int AS c FROM projects');
  if (total.rows[0].c <= 1) return res.status(400).json({ error: 'Sistemde en az bir proje kalmalıdır.' });
  await pool.query('DELETE FROM projects WHERE id = $1', [projectId]);
  res.status(204).end();
});

// ---------- 3. Santral Üniteleri (Blok / İnvertör veya Türbin WTG) ----------
router.get('/projects/:projectId/units', async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  const project = await loadRenewableProject(projectId);
  if (!project) return res.status(404).json({ error: 'GES/RES projesi bulunamadı.' });

  const tpl = getSectorTemplate(project.type);
  const { rows: units } = await pool.query(
    'SELECT * FROM renewable_units WHERE project_id = $1 ORDER BY sort_order ASC, id ASC',
    [projectId]
  );
  const { rows: locks } = await pool.query(
    `SELECT * FROM renewable_stage_locks WHERE project_id = $1 AND is_active = true ORDER BY locked_at ASC`,
    [projectId]
  );
  const { rows: checks } = await pool.query(
    `SELECT unit_id, COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'passed')::int AS passed,
            COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
     FROM renewable_commissioning_checks
     WHERE project_id = $1 AND unit_id IS NOT NULL
     GROUP BY unit_id`,
    [projectId]
  );

  const locksByUnit = new Map<number, any[]>();
  for (const l of locks) {
    const arr = locksByUnit.get(l.unit_id) || [];
    arr.push(l);
    locksByUnit.set(l.unit_id, arr);
  }
  const checksByUnit = new Map<number, { total: number; passed: number; failed: number }>();
  for (const c of checks) {
    checksByUnit.set(Number(c.unit_id), { total: c.total, passed: c.passed, failed: c.failed });
  }

  const enriched = units.map((u: any) => {
    const uLocks = locksByUnit.get(u.id) || [];
    const activeSet = new Set<string>(uLocks.map((l) => l.stage));
    const erectionPct = tpl.erection_sub_stages.reduce(
      (sum, sub) => sum + (activeSet.has(sub.key) || activeSet.has('erection') ? sub.weight_pct : 0),
      0
    );
    return {
      ...u,
      capacity_mw: Number(u.capacity_mw || 0),
      specs_json: normalizeUnitSpecs(project.type, u.specs_json),
      active_locks: uLocks,
      erection_pct: Math.min(100, erectionPct),
      checks_summary: checksByUnit.get(u.id) || { total: 0, passed: 0, failed: 0 },
    };
  });

  res.json({
    project,
    template: {
      id: tpl.id,
      name: tpl.name,
      short_label: tpl.short_label,
      asset_label: tpl.asset_label,
      asset_plural: tpl.asset_plural,
      stage_labels: tpl.stage_labels,
      erection_sub_stages: tpl.erection_sub_stages,
    },
    units: enriched,
  });
});

router.post('/projects/:projectId/units', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  const project = await loadRenewableProject(projectId);
  if (!project) return res.status(404).json({ error: 'GES/RES projesi bulunamadı.' });

  const unitKind = project.type === 'ges' ? 'ges_block' : 'res_turbine';
  const defaultPrefix = project.type === 'ges' ? 'BLK-' : 'WTG-';
  const defaultMw = project.type === 'ges' ? 0.25 : 4.2;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const created: any[] = [];

    if (req.body?.bulk && typeof req.body.bulk === 'object') {
      const b = req.body.bulk;
      const prefix = String(b.prefix || defaultPrefix).trim() || defaultPrefix;
      const start = Math.max(1, Number(b.start || 1));
      const count = Math.min(200, Math.max(1, Number(b.count || 1)));
      const zone = String(b.zone || '').trim();
      const capMw = Number.isFinite(Number(b.capacity_mw)) && Number(b.capacity_mw) >= 0 ? Number(b.capacity_mw) : defaultMw;
      const specs = normalizeUnitSpecs(project.type, b.specs);

      const maxSort = await client.query(
        'SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM renewable_units WHERE project_id = $1',
        [projectId]
      );
      let sortOrder = Number(maxSort.rows[0]?.m || 0);

      for (let i = 0; i < count; i++) {
        const num = start + i;
        const code = `${prefix}${String(num).padStart(2, '0')}`;
        const name = project.type === 'ges' ? `Blok ${num}` : `Türbin ${num}`;
        sortOrder += 1;
        const { rows } = await client.query(
          `INSERT INTO renewable_units (project_id, unit_kind, code, name, zone, capacity_mw, specs_json, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
           ON CONFLICT (project_id, code) DO NOTHING
           RETURNING *`,
          [projectId, unitKind, code, name, zone, capMw, JSON.stringify(specs), sortOrder]
        );
        if (rows.length > 0) {
          await seedUnitChecks(client, projectId, rows[0].id, project.type);
          created.push(rows[0]);
        }
      }
    } else {
      const code = String(req.body?.code || '').trim();
      if (!code) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Ünite kodu zorunludur (örn. BLK-01 veya WTG-01).' });
      }
      const name = String(req.body?.name || code).trim();
      const zone = String(req.body?.zone || '').trim();
      const capMw = Number.isFinite(Number(req.body?.capacity_mw)) ? Number(req.body.capacity_mw) : defaultMw;
      const lat = req.body?.lat != null && req.body.lat !== '' ? Number(req.body.lat) : null;
      const lng = req.body?.lng != null && req.body.lng !== '' ? Number(req.body.lng) : null;
      const notes = String(req.body?.notes || '').trim();
      const specs = normalizeUnitSpecs(project.type, req.body?.specs_json || req.body?.specs);

      const maxSort = await client.query(
        'SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM renewable_units WHERE project_id = $1',
        [projectId]
      );
      const sortOrder = Number(maxSort.rows[0]?.m || 0) + 1;

      const { rows } = await client.query(
        `INSERT INTO renewable_units (project_id, unit_kind, code, name, zone, capacity_mw, lat, lng, specs_json, notes, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)
         RETURNING *`,
        [projectId, unitKind, code, name, zone, capMw, lat, lng, JSON.stringify(specs), notes, sortOrder]
      );
      await seedUnitChecks(client, projectId, rows[0].id, project.type);
      created.push(rows[0]);
    }

    await client.query('COMMIT');
    res.status(201).json({ created_count: created.length, units: created });
  } catch (e: any) {
    await client.query('ROLLBACK');
    if (e.code === '23505') return res.status(400).json({ error: 'Bu kodda bir ünite zaten mevcut.' });
    res.status(500).json({ error: e.message || 'Ünite oluşturulamadı.' });
  } finally {
    client.release();
  }
});

router.put('/units/:unitId', async (req: Request, res: Response) => {
  const unitId = Number(req.params.unitId);
  const { rows: existingRows } = await pool.query(
    `SELECT u.*, p.type AS project_type
     FROM renewable_units u
     JOIN projects p ON p.id = u.project_id
     WHERE u.id = $1 AND p.type IN ('ges', 'res')`,
    [unitId]
  );
  if (!existingRows.length) return res.status(404).json({ error: 'Ünite bulunamadı.' });
  const existing = existingRows[0];
  const sector = existing.project_type as RenewableSector;

  const code = req.body?.code !== undefined ? String(req.body.code).trim() : existing.code;
  const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
  const zone = req.body?.zone !== undefined ? String(req.body.zone).trim() : existing.zone;
  const capacity_mw = req.body?.capacity_mw !== undefined ? Number(req.body.capacity_mw) : Number(existing.capacity_mw || 0);
  const lat = req.body?.lat !== undefined ? (req.body.lat === '' || req.body.lat === null ? null : Number(req.body.lat)) : existing.lat;
  const lng = req.body?.lng !== undefined ? (req.body.lng === '' || req.body.lng === null ? null : Number(req.body.lng)) : existing.lng;
  const notes = req.body?.notes !== undefined ? String(req.body.notes).trim() : existing.notes;
  const specs =
    req.body?.specs_json !== undefined || req.body?.specs !== undefined
      ? normalizeUnitSpecs(sector, { ...(existing.specs_json || {}), ...(req.body.specs_json || req.body.specs || {}) })
      : normalizeUnitSpecs(sector, existing.specs_json);

  if (!code) return res.status(400).json({ error: 'Ünite kodu boş olamaz.' });

  try {
    const { rows } = await pool.query(
      `UPDATE renewable_units
       SET code=$1, name=$2, zone=$3, capacity_mw=$4, lat=$5, lng=$6, specs_json=$7::jsonb, notes=$8, updated_at=now()
       WHERE id=$9 RETURNING *`,
      [code, name, zone, capacity_mw, lat, lng, JSON.stringify(specs), notes, unitId]
    );
    res.json(rows[0]);
  } catch (e: any) {
    if (e.code === '23505') return res.status(400).json({ error: `"${code}" kodu bu projede zaten kullanılıyor.` });
    res.status(500).json({ error: e.message || 'Ünite güncellenemedi.' });
  }
});

router.delete('/units/:unitId', requireRole('owner'), async (req: Request, res: Response) => {
  const unitId = Number(req.params.unitId);
  const r = await pool.query('DELETE FROM renewable_units WHERE id = $1', [unitId]);
  if (r.rowCount === 0) return res.status(404).json({ error: 'Ünite bulunamadı.' });
  res.status(204).end();
});

// ---------- 4. Aşama Kilitleme & Geri Alma (SHA-256 Hash-Zincirli Hakediş) ----------
router.post('/units/:unitId/lock-stage', async (req: AuthedRequest, res: Response) => {
  const unitId = Number(req.params.unitId);
  const requestedStage = String(req.body?.stage || '').trim();
  const workDate = String(req.body?.work_date || todayIso()).slice(0, 10);
  const note = String(req.body?.note || '').trim();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: unitRows } = await client.query(
      `SELECT u.*, p.type AS project_type
       FROM renewable_units u
       JOIN projects p ON p.id = u.project_id
       WHERE u.id = $1 AND p.type IN ('ges', 'res')
       FOR UPDATE OF u`,
      [unitId]
    );
    if (!unitRows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Ünite bulunamadı.' });
    }
    const unit = unitRows[0];
    const sector = unit.project_type as RenewableSector;
    const projectId = Number(unit.project_id);

    // Proje hakediş hash zinciri için seri kilit
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('ledger_project_' || $1::text))`, [projectId]);

    const { rows: activeLockRows } = await client.query(
      'SELECT stage FROM renewable_stage_locks WHERE unit_id = $1 AND is_active = true',
      [unitId]
    );
    const activeStages = activeLockRows.map((r: any) => String(r.stage));

    const check = validateStageLockRequest(activeStages, requestedStage);
    if (!check.ok) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: check.error });
    }

    const prices = await ensureProjectUnitPrices(client, projectId, sector);
    const specs = normalizeUnitSpecs(sector, unit.specs_json);
    const userId = req.user?.id ?? null;
    const userName = req.user?.username || '';
    const userRole = req.user?.role || '';

    let prevHash = await getLatestLedgerHash(client, projectId);
    const createdLocks: any[] = [];
    const createdLedger: any[] = [];
    const poleIdxProxy = -Math.abs(unitId);

    for (const stageKey of check.stagesToLock) {
      const { rows: lockRows } = await client.query(
        `INSERT INTO renewable_stage_locks
           (project_id, unit_id, stage, work_date, locked_by, locked_by_name, locked_by_role, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [projectId, unitId, stageKey, workDate, userId, userName, userRole, note]
      );
      const lock = lockRows[0];
      createdLocks.push(lock);

      const lines = ERECTION_SUB_SET.has(stageKey)
        ? computeRenewableSubStageEntries(sector, specs, stageKey as ErectionSubStageKey, prices)
        : computeRenewableStageEntries(sector, specs, stageKey as LedgerStage, prices);

      for (const ln of lines) {
        const entryHash = buildLedgerEntryHash({
          prev_hash: prevHash,
          project_id: projectId,
          work_date: workDate,
          pole_idx: poleIdxProxy,
          stage: stageKey,
          poz_code: ln.poz_code,
          qty: ln.qty,
          unit_price: ln.unit_price,
          total_amount: ln.total_amount,
          entry_type: 'normal',
          locked_by: userId,
        });
        const { rows: lRows } = await client.query(
          `INSERT INTO daily_hakedis_ledger
             (project_id, work_date, pole_idx, pole_name, stage, poz_code, item_name, unit, qty, unit_price, total_amount,
              entry_type, ref_lock_id, renewable_unit_id, renewable_lock_id, locked_by, locked_by_name, locked_by_role,
              entry_hash, prev_hash, spec_snapshot)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'normal',NULL,$12,$13,$14,$15,$16,$17,$18,$19::jsonb)
           RETURNING *`,
          [
            projectId,
            workDate,
            poleIdxProxy,
            unit.code,
            stageKey,
            ln.poz_code,
            ln.item_name,
            ln.unit,
            ln.qty,
            ln.unit_price,
            ln.total_amount,
            unitId,
            lock.id,
            userId,
            userName,
            userRole,
            entryHash,
            prevHash,
            JSON.stringify(specs),
          ]
        );
        prevHash = entryHash;
        createdLedger.push(lRows[0]);
      }
    }

    const nextActive = [...activeStages, ...check.stagesToLock];
    const nextStage = computeCurrentStageFromLocks(nextActive);
    await client.query(
      'UPDATE renewable_units SET current_stage = $1, updated_at = now() WHERE id = $2',
      [nextStage, unitId]
    );

    await client.query('COMMIT');
    res.status(201).json({
      unit_id: unitId,
      current_stage: nextStage,
      locks: createdLocks,
      ledger_entries: createdLedger,
    });
  } catch (e: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message || 'Aşama kilitlenemedi.' });
  } finally {
    client.release();
  }
});

router.post('/units/:unitId/revert-stage', requireRole('owner'), async (req: AuthedRequest, res: Response) => {
  const unitId = Number(req.params.unitId);
  const stage = String(req.body?.stage || '').trim();
  const masterKey = String(req.body?.master_key || '').trim();
  const reason = String(req.body?.reason || '').trim();

  if (!stage) return res.status(400).json({ error: 'Geri alınacak aşama belirtilmelidir.' });
  if (!reason) return res.status(400).json({ error: 'Geri alma gerekçesi zorunludur.' });

  const { rows: userRows } = await pool.query('SELECT master_key_hash FROM users WHERE id = $1', [req.user?.id]);
  const validKey = await verifyMasterKey(masterKey, userRows[0]?.master_key_hash);
  if (!validKey) {
    return res.status(403).json({ error: 'Master Key doğrulanamadı.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: unitRows } = await client.query(
      `SELECT u.*, p.type AS project_type
       FROM renewable_units u
       JOIN projects p ON p.id = u.project_id
       WHERE u.id = $1 AND p.type IN ('ges', 'res')
       FOR UPDATE OF u`,
      [unitId]
    );
    if (!unitRows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Ünite bulunamadı.' });
    }
    const unit = unitRows[0];
    const projectId = Number(unit.project_id);

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('ledger_project_' || $1::text))`, [projectId]);

    const { rows: lockRows } = await client.query(
      'SELECT * FROM renewable_stage_locks WHERE unit_id = $1 AND stage = $2 AND is_active = true',
      [unitId, stage]
    );
    if (!lockRows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Bu aşama için aktif kilit bulunamadı.' });
    }
    const lock = lockRows[0];
    const userId = req.user?.id ?? null;
    const userName = req.user?.username || '';
    const userRole = req.user?.role || '';

    await client.query(
      `UPDATE renewable_stage_locks
       SET is_active = false, reverted_by = $1, reverted_by_name = $2, reverted_at = now(), revert_reason = $3
       WHERE id = $4`,
      [userId, userName, reason, lock.id]
    );

    const { rows: origEntries } = await client.query(
      'SELECT * FROM daily_hakedis_ledger WHERE renewable_lock_id = $1 AND entry_type = $2 ORDER BY id ASC',
      [lock.id, 'normal']
    );

    let prevHash = await getLatestLedgerHash(client, projectId);
    const workDate = todayIso();
    const poleIdxProxy = -Math.abs(unitId);

    for (const orig of origEntries) {
      const negQty = -Math.abs(Number(orig.qty || 0));
      const negAmt = -Math.abs(Number(orig.total_amount || 0));
      const up = Number(orig.unit_price || 0);
      const entryHash = buildLedgerEntryHash({
        prev_hash: prevHash,
        project_id: projectId,
        work_date: workDate,
        pole_idx: poleIdxProxy,
        stage: orig.stage,
        poz_code: orig.poz_code,
        qty: negQty,
        unit_price: up,
        total_amount: negAmt,
        entry_type: 'override_revert',
        locked_by: userId,
      });
      await client.query(
        `INSERT INTO daily_hakedis_ledger
           (project_id, work_date, pole_idx, pole_name, stage, poz_code, item_name, unit, qty, unit_price, total_amount,
            entry_type, ref_lock_id, renewable_unit_id, renewable_lock_id, locked_by, locked_by_name, locked_by_role,
            entry_hash, prev_hash, override_reason, spec_snapshot)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'override_revert',NULL,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb)`,
        [
          projectId,
          workDate,
          poleIdxProxy,
          unit.code,
          orig.stage,
          orig.poz_code,
          `${orig.item_name} (Geri Alındı)`,
          orig.unit,
          negQty,
          up,
          negAmt,
          unitId,
          lock.id,
          userId,
          userName,
          userRole,
          entryHash,
          prevHash,
          reason,
          JSON.stringify(orig.spec_snapshot || {}),
        ]
      );
      prevHash = entryHash;
    }

    const { rows: remLocks } = await client.query(
      'SELECT stage FROM renewable_stage_locks WHERE unit_id = $1 AND is_active = true',
      [unitId]
    );
    const nextStage = computeCurrentStageFromLocks(remLocks.map((r: any) => String(r.stage)));
    await client.query(
      'UPDATE renewable_units SET current_stage = $1, updated_at = now() WHERE id = $2',
      [nextStage, unitId]
    );

    await client.query(
      `INSERT INTO master_key_audit (project_id, user_id, username, display_name, action, target_ref, reason, before_json, after_json)
       VALUES ($1,$2,$3,$4,'renewable_revert_stage',$5,$6,$7::jsonb,$8::jsonb)`,
      [
        projectId,
        userId,
        req.user?.username || '',
        userName,
        `${unit.code} · ${stage}`,
        reason,
        JSON.stringify({ lock_id: lock.id, current_stage: unit.current_stage }),
        JSON.stringify({ current_stage: nextStage }),
      ]
    );

    await client.query('COMMIT');
    res.json({ unit_id: unitId, reverted_stage: stage, current_stage: nextStage });
  } catch (e: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message || 'Aşama geri alınamadı.' });
  } finally {
    client.release();
  }
});

// ---------- 5. Birim Fiyatlar & Günlük Hakediş Defteri ----------
router.get('/projects/:projectId/prices', async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  const project = await loadRenewableProject(projectId);
  if (!project) return res.status(404).json({ error: 'GES/RES projesi bulunamadı.' });
  const prices = await ensureProjectUnitPrices(pool, projectId, project.type);
  const tpl = getSectorTemplate(project.type);
  res.json({
    project,
    title: tpl.price_table_title,
    stage_labels: tpl.stage_labels,
    prices,
  });
});

router.put('/projects/:projectId/prices', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  const project = await loadRenewableProject(projectId);
  if (!project) return res.status(404).json({ error: 'GES/RES projesi bulunamadı.' });

  const items = Array.isArray(req.body?.prices) ? req.body.prices : [];
  if (!items.length) return res.status(400).json({ error: 'Birim fiyat listesi boş olamaz.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const item of items) {
      const poz = String(item.poz_code || '').trim();
      const stage = String(item.stage || '').trim();
      const name = String(item.item_name || '').trim();
      const unit = String(item.unit || 'adet').trim();
      const price = Number(item.unit_price || 0);
      const notes = String(item.notes || '').trim();
      if (!poz || !name || !Number.isFinite(price) || price < 0) continue;
      await client.query(
        `INSERT INTO project_unit_prices (project_id, poz_code, stage, item_name, unit, unit_price, notes, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (project_id, poz_code)
         DO UPDATE SET stage=EXCLUDED.stage, item_name=EXCLUDED.item_name, unit=EXCLUDED.unit,
                       unit_price=EXCLUDED.unit_price, notes=EXCLUDED.notes, updated_at=now()`,
        [projectId, poz, stage, name, unit, price, notes]
      );
    }
    await client.query('COMMIT');
    const updated = await ensureProjectUnitPrices(pool, projectId, project.type);
    res.json({ prices: updated });
  } catch (e: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message || 'Birim fiyatlar güncellenemedi.' });
  } finally {
    client.release();
  }
});

router.get('/projects/:projectId/ledger', async (req: AuthedRequest, res: Response) => {
  const projectId = Number(req.params.projectId);
  const project = await loadRenewableProject(projectId);
  if (!project) return res.status(404).json({ error: 'GES/RES projesi bulunamadı.' });

  const { rows: allRows } = await pool.query(
    `SELECT id, project_id, work_date, pole_idx, pole_name, stage, poz_code, item_name, unit,
            qty, unit_price, total_amount, entry_type, renewable_unit_id, renewable_lock_id,
            locked_by, locked_by_name, locked_by_role, locked_at, day_sealed, day_sealed_at,
            entry_hash, prev_hash, payment_id, override_reason
     FROM daily_hakedis_ledger
     WHERE project_id = $1
     ORDER BY id ASC`,
    [projectId]
  );

  const chain = verifyLedgerChain(allRows as any);

  const byDate = new Map<string, { work_date: string; total_amount: number; entry_count: number; day_sealed: boolean }>();
  let grandTotal = 0;
  let unbilledTotal = 0;

  for (const r of allRows) {
    const d = String(r.work_date).slice(0, 10);
    const amt = Number(r.total_amount || 0);
    grandTotal += amt;
    if (!r.payment_id) unbilledTotal += amt;
    const cur = byDate.get(d) || { work_date: d, total_amount: 0, entry_count: 0, day_sealed: true };
    cur.total_amount = Math.round((cur.total_amount + amt) * 100) / 100;
    cur.entry_count += 1;
    if (!r.day_sealed) cur.day_sealed = false;
    byDate.set(d, cur);
  }

  const { rows: payments } = await pool.query(
    'SELECT * FROM progress_payments WHERE project_id = $1 ORDER BY payment_no DESC, id DESC',
    [projectId]
  );

  const { rows: userRows } = await pool.query('SELECT master_key_hash FROM users WHERE id = $1', [req.user?.id]);
  const masterKeyConfigured = Boolean(userRows[0]?.master_key_hash) || Boolean(process.env.PTYP_MASTER_KEY);

  res.json({
    project,
    chain,
    master_key_configured: masterKeyConfigured,
    summary: {
      grand_total: Math.round(grandTotal * 100) / 100,
      unbilled_total: Math.round(unbilledTotal * 100) / 100,
      entry_count: allRows.length,
    },
    daily_summary: Array.from(byDate.values()).sort((a, b) => b.work_date.localeCompare(a.work_date)),
    entries: [...allRows].reverse(),
    payments,
  });
});

// ---------- 6. Test, Devreye Alma & Kabul ----------
router.get('/projects/:projectId/commissioning', async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  const project = await loadRenewableProject(projectId);
  if (!project) return res.status(404).json({ error: 'GES/RES projesi bulunamadı.' });

  await seedPlantChecks(pool, projectId, project.type);

  const { rows: checks } = await pool.query(
    `SELECT c.*, u.code AS unit_code, u.name AS unit_name
     FROM renewable_commissioning_checks c
     LEFT JOIN renewable_units u ON u.id = c.unit_id
     WHERE c.project_id = $1
     ORDER BY (c.unit_id IS NOT NULL), u.sort_order ASC NULLS FIRST, c.id ASC`,
    [projectId]
  );

  const { rows: units } = await pool.query(
    'SELECT id, code, name, current_stage FROM renewable_units WHERE project_id = $1 ORDER BY sort_order ASC, id ASC',
    [projectId]
  );

  res.json({ project, units, checks });
});

router.post('/projects/:projectId/commissioning', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  const project = await loadRenewableProject(projectId);
  if (!project) return res.status(404).json({ error: 'GES/RES projesi bulunamadı.' });

  const title = String(req.body?.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Kontrol kalemi başlığı zorunludur.' });
  const unitId = req.body?.unit_id ? Number(req.body.unit_id) : null;
  const category = ['test', 'commissioning', 'acceptance'].includes(req.body?.category) ? req.body.category : 'test';
  const checkCode =
    String(req.body?.check_code || '').trim().toUpperCase() ||
    `CUSTOM-${Date.now().toString(36).toUpperCase()}`;

  try {
    const { rows } = await pool.query(
      `INSERT INTO renewable_commissioning_checks (project_id, unit_id, check_code, title, category)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [projectId, unitId, checkCode, title, category]
    );
    res.status(201).json(rows[0]);
  } catch (e: any) {
    if (e.code === '23505') return res.status(400).json({ error: 'Bu kontrol kodu zaten mevcut.' });
    res.status(500).json({ error: e.message || 'Kontrol kalemi eklenemedi.' });
  }
});

router.put('/commissioning/:checkId', async (req: AuthedRequest, res: Response) => {
  const checkId = Number(req.params.checkId);
  const status = String(req.body?.status || '').trim();
  const validStatuses = ['pending', 'in_progress', 'passed', 'failed', 'na'];
  if (status && !validStatuses.includes(status)) {
    return res.status(400).json({ error: 'Geçersiz kontrol durumu.' });
  }
  const { rows: existingRows } = await pool.query(
    'SELECT * FROM renewable_commissioning_checks WHERE id = $1',
    [checkId]
  );
  if (!existingRows.length) return res.status(404).json({ error: 'Kontrol kalemi bulunamadı.' });
  const existing = existingRows[0];

  const nextStatus = status || existing.status;
  const measured = req.body?.measured_value !== undefined ? String(req.body.measured_value).trim() : existing.measured_value;
  const notes = req.body?.notes !== undefined ? String(req.body.notes).trim() : existing.notes;
  const userId = req.user?.id ?? null;
  const userName = req.user?.username || '';

  const { rows } = await pool.query(
    `UPDATE renewable_commissioning_checks
     SET status=$1, measured_value=$2, notes=$3, checked_by=$4, checked_by_name=$5, checked_at=now()
     WHERE id=$6 RETURNING *`,
    [nextStatus, measured, notes, userId, userName, checkId]
  );
  res.json(rows[0]);
});

router.delete('/commissioning/:checkId', requireRole('owner'), async (req: Request, res: Response) => {
  const checkId = Number(req.params.checkId);
  const r = await pool.query('DELETE FROM renewable_commissioning_checks WHERE id = $1', [checkId]);
  if (r.rowCount === 0) return res.status(404).json({ error: 'Kontrol kalemi bulunamadı.' });
  res.status(204).end();
});

export default router;
