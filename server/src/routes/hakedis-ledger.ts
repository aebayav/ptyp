import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { computePoleParcelBlockers, syncWorkGroupsFromSaha } from '../work-plan-generator';
import {
  buildDefaultPoleSpec,
  buildLedgerEntryHash,
  computeErectionSubStageEntries,
  computeTeiasStageEntries,
  DEFAULT_TEIAS_UNIT_PRICES,
  ERECTION_SUB_STAGES,
  evaluateErectionSubProgress,
  evaluatePoleNextStage,
  getStageLabelTr,
  LEDGER_GENESIS_HASH,
  LedgerStage,
  ORDERED_STAGES,
  PoleSpec,
  STAGE_LABELS_TR,
  UnitPriceRow,
  verifyLedgerChain,
  verifyMasterKey,
} from '../teias-ledger';
import {
  TEIAS_SERIES,
  TEIAS_SOIL_LABELS,
  TEIAS_TOWER_CATALOG,
} from '../teias-catalog';
import {
  computeSectorStageEntries,
  getEnabledSectors,
  getEnabledSectorTemplates,
  getSectorTemplate,
  ProjectSectorType,
} from '../sector-templates';

const router = Router();
router.use(requireAuth, requireRole('owner', 'field'));

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function ensureProjectPrices(projectId: number): Promise<UnitPriceRow[]> {
  const existing = await pool.query(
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
  const pRes = await pool.query('SELECT type FROM projects WHERE id = $1', [projectId]);
  const tpl = getSectorTemplate(pRes.rows[0]?.type);
  const defaults = tpl.default_unit_prices || DEFAULT_TEIAS_UNIT_PRICES;
  for (const p of defaults) {
    await pool.query(
      `INSERT INTO project_unit_prices (project_id, poz_code, stage, item_name, unit, unit_price, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (project_id, poz_code) DO NOTHING`,
      [projectId, p.poz_code, p.stage, p.item_name, p.unit, p.unit_price, p.notes || '']
    );
  }
  return defaults;
}

function computeEntriesForProject(
  sector: ProjectSectorType,
  spec: PoleSpec,
  stage: LedgerStage,
  prices: UnitPriceRow[]
) {
  if (sector === 'edas' || sector === 'ges' || sector === 'res') {
    return computeSectorStageEntries(sector, spec, stage, prices);
  }
  return computeTeiasStageEntries(spec, stage, prices);
}

function computeSubErectionEntriesForProject(
  sector: ProjectSectorType,
  spec: PoleSpec,
  subKey: 'erection_delivery' | 'erection_legs' | 'erection_body' | 'erection_arms' | 'erection_torque',
  prices: UnitPriceRow[]
) {
  const tpl = getSectorTemplate(sector);
  const sub = tpl.erection_sub_stages.find((s) => s.key === subKey);
  if (!sub) return [];
  if (sector === 'enh' || sector === 'tm') {
    return computeErectionSubStageEntries(spec, subKey, prices);
  }
  const ratio = sub.weight_pct / 100;
  const full = computeSectorStageEntries(sector, spec, 'erection', prices);
  return full
    .map((ln) => {
      const qty = Math.round(ln.qty * ratio * 1000) / 1000;
      if (qty <= 0) return null;
      return {
        poz_code: ln.poz_code,
        item_name: `${ln.item_name} — ${sub.label} (%${sub.weight_pct})`,
        unit: ln.unit,
        qty,
        unit_price: ln.unit_price,
        total_amount: Math.round(qty * ln.unit_price * 100) / 100,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

/**
 * Mevcut (eski sistemden gelen) pole_status kayıtlarını, henüz hiç pole_stage_locks
 * kaydı olmayan direkler için otomatik başlangıç kilidi olarak içeri alır.
 */
async function bootstrapLegacyStageLocks(projectId: number): Promise<void> {
  const lockCount = await pool.query(
    'SELECT COUNT(*)::int AS c FROM pole_stage_locks WHERE project_id = $1',
    [projectId]
  );
  if (lockCount.rows[0].c > 0) return;

  const statusRes = await pool.query(
    `SELECT ps.pole_idx, ps.status, ps.note, ps.updated_by, ps.updated_at,
            COALESCE(u.display_name, u.username, 'Sistem (Başlangıç)') AS uname,
            COALESCE(u.role, 'owner') AS urole
     FROM pole_status ps
     LEFT JOIN users u ON u.id = ps.updated_by
     WHERE ps.project_id = $1 AND ps.status <> 'none' AND ps.status <> 'issue'`,
    [projectId]
  );
  for (const row of statusRes.rows) {
    const idx = ORDERED_STAGES.indexOf(row.status as LedgerStage);
    if (idx < 0) continue;
    const workDate = row.updated_at ? new Date(row.updated_at).toISOString().slice(0, 10) : todayIso();
    for (let i = 0; i <= idx; i++) {
      await pool.query(
        `INSERT INTO pole_stage_locks (project_id, pole_idx, stage, work_date, locked_by, locked_by_name, locked_by_role, locked_at, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8, now()),$9)
         ON CONFLICT DO NOTHING`,
        [
          projectId,
          row.pole_idx,
          ORDERED_STAGES[i],
          workDate,
          row.updated_by || null,
          row.uname,
          row.urole,
          row.updated_at || null,
          i === idx ? row.note || '' : 'Önceki ilerlemeden aktarıldı',
        ]
      );
    }
  }
}

async function loadProjectSpecMap(projectId: number) {
  const [projRes, polesRes, dtlRes, specRes] = await Promise.all([
    pool.query('SELECT id, name, type, capacity FROM projects WHERE id = $1', [projectId]),
    pool.query(
      `SELECT idx, name, lat, lon, meta, meta->>'tower_type' AS tower_type
       FROM poles WHERE project_id = $1 ORDER BY idx`,
      [projectId]
    ),
    pool.query('SELECT rows FROM project_dtl WHERE project_id = $1', [projectId]),
    pool.query('SELECT * FROM pole_specs WHERE project_id = $1', [projectId]),
  ]);

  const project = projRes.rows[0] || null;
  const dtlRows: any[] = Array.isArray(dtlRes.rows[0]?.rows) ? dtlRes.rows[0].rows : [];
  const dtlByPole = new Map<string, any>();
  for (const r of dtlRows) {
    const key = String(r?.pole || '').trim().toUpperCase();
    if (key) dtlByPole.set(key, r);
  }
  const savedSpecByIdx = new Map<number, any>();
  for (const s of specRes.rows) {
    savedSpecByIdx.set(Number(s.pole_idx), s);
  }

  const poles = polesRes.rows.map((p: any) => {
    const dtlRow = dtlByPole.get(String(p.name || '').trim().toUpperCase()) || null;
    const base = buildDefaultPoleSpec(p, dtlRow, project?.capacity || '');
    const saved = savedSpecByIdx.get(Number(p.idx));
    const spec: PoleSpec = saved
      ? {
          pole_idx: Number(p.idx),
          voltage_kv: saved.voltage_kv || base.voltage_kv,
          circuit_type: saved.circuit_type || base.circuit_type,
          structure_type: saved.structure_type || base.structure_type,
          tower_type: saved.tower_type || base.tower_type,
          pole_function: saved.pole_function || base.pole_function,
          body_ext_m: Number(saved.body_ext_m ?? base.body_ext_m),
          leg_ext: saved.leg_ext || base.leg_ext,
          soil_class: saved.soil_class || base.soil_class,
          foundation_type: saved.foundation_type || base.foundation_type,
          excavation_m3: Number(saved.excavation_m3 ?? base.excavation_m3),
          concrete_m3: Number(saved.concrete_m3 ?? base.concrete_m3),
          rebar_kg: Number(saved.rebar_kg ?? base.rebar_kg),
          steel_kg: Number(saved.steel_kg ?? base.steel_kg),
          insulator_type: saved.insulator_type || base.insulator_type,
          insulator_arrangement: saved.insulator_arrangement || base.insulator_arrangement,
          insulator_count: Number(saved.insulator_count ?? base.insulator_count),
          hardware_set: saved.hardware_set || base.hardware_set,
          has_jumper: Boolean(saved.has_jumper),
          conductor_type: saved.conductor_type || base.conductor_type,
          bundle_count: Number(saved.bundle_count ?? base.bundle_count),
          opgw_type: saved.opgw_type || base.opgw_type,
          span_m: Number(saved.span_m ?? base.span_m),
          grounding_type: saved.grounding_type || base.grounding_type,
          accessories: saved.accessories || base.accessories,
        }
      : base;
    return { ...p, spec };
  });

  return { project, poles };
}

// ---------- RESMİ TEİAŞ DİREK KATALOĞU (5 SERİ: PA1, 2FA1, CPA, 3PA1, 2PA1) ----------

router.get('/teias-catalog', (_req: Request, res: Response) => {
  res.json({
    series: TEIAS_SERIES,
    towers: TEIAS_TOWER_CATALOG,
    soil_labels: TEIAS_SOIL_LABELS,
  });
});

// ---------- SEKTÖR ŞABLONLARI (ENH, TM, EDAŞ, GES, RES) ----------

router.get('/sector-templates', (_req: Request, res: Response) => {
  const enabled = getEnabledSectors();
  res.json({
    templates: getEnabledSectorTemplates(),
    enabled_sectors: enabled,
    default_sector: enabled[0],
  });
});

// ---------- MASTER KEY YÖNETİMİ (YALNIZCA ANA KULLANICI / OWNER) ----------

router.get('/master-key/status', requireRole('owner'), async (req: AuthedRequest, res: Response) => {
  const uRes = await pool.query('SELECT master_key_hash FROM users WHERE id = $1', [req.user!.id]);
  const hash = uRes.rows[0]?.master_key_hash || '';
  const hasEnv = Boolean(String(process.env.PTYP_MASTER_KEY || '').trim());
  res.json({
    configured: Boolean(hash) || hasEnv,
    source: hash ? 'user' : hasEnv ? 'env' : 'none',
  });
});

router.post('/master-key/set', requireRole('owner'), async (req: AuthedRequest, res: Response) => {
  const newKey = String(req.body?.new_master_key || '').trim();
  const currentPassword = String(req.body?.current_password || '');
  if (newKey.length < 8) {
    return res.status(400).json({ error: 'Master Key en az 8 karakter olmalıdır.' });
  }
  const uRes = await pool.query('SELECT password_hash, username, display_name FROM users WHERE id = $1', [req.user!.id]);
  if (uRes.rowCount === 0) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
  if (!currentPassword || !(await bcrypt.compare(currentPassword, uRes.rows[0].password_hash))) {
    return res.status(401).json({ error: 'Mevcut giriş şifreniz hatalı.' });
  }
  const hash = bcrypt.hashSync(newKey, 10);
  await pool.query('UPDATE users SET master_key_hash = $1 WHERE id = $2', [hash, req.user!.id]);
  await pool.query(
    `INSERT INTO master_key_audit (project_id, user_id, username, display_name, action, target_ref, reason)
     VALUES (NULL, $1, $2, $3, 'set_master_key', 'owner', 'Ana kullanıcı Master Key tanımladı/güncelledi')`,
    [req.user!.id, uRes.rows[0].username, uRes.rows[0].display_name || uRes.rows[0].username]
  );
  res.json({ ok: true, configured: true });
});

// ---------- TEİAŞ BİRİM FİYAT CETVELİ ----------

router.get('/:projectId/prices', async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçersiz proje.' });
  const [prices, pRes] = await Promise.all([
    ensureProjectPrices(projectId),
    pool.query('SELECT type FROM projects WHERE id = $1', [projectId]),
  ]);
  const tpl = getSectorTemplate(pRes.rows[0]?.type);
  res.json({ items: prices, sector_template: tpl });
});

router.put('/:projectId/prices', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçersiz proje.' });
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0) return res.status(400).json({ error: 'Güncellenecek poz listesi boş.' });

  for (const it of items) {
    const poz = String(it.poz_code || '').trim();
    const stage = String(it.stage || '').trim();
    const name = String(it.item_name || '').trim();
    const unit = String(it.unit || 'adet').trim();
    const price = Number(it.unit_price ?? 0);
    const notes = String(it.notes || '').trim();
    if (!poz || !name || !Number.isFinite(price) || price < 0) continue;
    await pool.query(
      `INSERT INTO project_unit_prices (project_id, poz_code, stage, item_name, unit, unit_price, notes, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,now())
       ON CONFLICT (project_id, poz_code) DO UPDATE SET
         item_name = EXCLUDED.item_name,
         unit = EXCLUDED.unit,
         unit_price = EXCLUDED.unit_price,
         notes = EXCLUDED.notes,
         updated_at = now()`,
      [projectId, poz, stage, name, unit, price, notes]
    );
  }
  const updated = await ensureProjectPrices(projectId);
  res.json({ items: updated });
});

// ---------- DİREK TERTİBATI & KİLİTLİ AŞAMA DURUMU ----------

router.get('/:projectId/poles', async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçersiz proje.' });

  await bootstrapLegacyStageLocks(projectId);
  const [{ project, poles }, prices, locksRes, parcelsRes, photoRes] = await Promise.all([
    loadProjectSpecMap(projectId),
    ensureProjectPrices(projectId),
    pool.query(
      `SELECT id, pole_idx, stage, work_date, locked_by, locked_by_name, locked_by_role, locked_at, note
       FROM pole_stage_locks
       WHERE project_id = $1 AND is_active = true
       ORDER BY pole_idx, id`,
      [projectId]
    ),
    pool.query('SELECT pole_from_idx, pole_to_idx, parcel_no, owner_name, easement_status FROM parcels WHERE project_id = $1', [projectId]),
    pool.query('SELECT pole_idx, COUNT(*)::int AS c FROM pole_photos WHERE project_id = $1 GROUP BY pole_idx', [projectId]),
  ]);

  if (!project) return res.status(404).json({ error: 'Proje bulunamadı.' });
  const tpl = getSectorTemplate(project.type);

  const activeLocksByPole = new Map<number, Set<string>>();
  const lockDetailsByPole = new Map<number, any[]>();
  for (const lk of locksRes.rows) {
    const pidx = Number(lk.pole_idx);
    if (!activeLocksByPole.has(pidx)) activeLocksByPole.set(pidx, new Set());
    activeLocksByPole.get(pidx)!.add(lk.stage);
    if (!lockDetailsByPole.has(pidx)) lockDetailsByPole.set(pidx, []);
    lockDetailsByPole.get(pidx)!.push(lk);
  }

  const parcelBlockers = computePoleParcelBlockers(
    poles.map((p: any) => ({ idx: Number(p.idx), name: p.name })),
    parcelsRes.rows
  );
  const photoCountByPole = new Map<number, number>(photoRes.rows.map((r: any) => [Number(r.pole_idx), Number(r.c)]));
  const poleFuncList = poles.map((p: any) => ({
    idx: Number(p.idx),
    name: p.name,
    pole_function: p.spec.pole_function,
  }));

  const items = poles.map((p: any) => {
    const pidx = Number(p.idx);
    const blk = parcelBlockers[pidx];
    const blockedByParcel = blk?.severity === 'izinsiz';
    const check = evaluatePoleNextStage({
      poleIdx: pidx,
      allPoles: poleFuncList,
      activeLocksByPole,
      blockedByParcel,
      parcelNote: blk ? blk.summary_text || '' : '',
      enforcePrevAssetOrder: tpl.enforce_prev_asset_order,
      enforceCantonStringing: tpl.enforce_canton_stringing,
    });
    const locks = lockDetailsByPole.get(pidx) || [];
    const lastLock = locks.length > 0 ? locks[locks.length - 1] : null;
    const poleLockSet = activeLocksByPole.get(pidx) || new Set<string>();
    const erSub = evaluateErectionSubProgress(poleLockSet);
    const lockByStage = new Map<string, any>(locks.map((l: any) => [l.stage, l]));
    const erSteps = tpl.erection_sub_stages.map((s) => {
      const lk = lockByStage.get(s.key) || (poleLockSet.has('erection') ? lockByStage.get('erection') : null);
      const subLines = computeSubErectionEntriesForProject(tpl.id, p.spec, s.key, prices);
      const subAmount = Math.round(subLines.reduce((acc, ln) => acc + ln.total_amount, 0) * 100) / 100;
      return {
        ...s,
        done: erSub.completed_keys.includes(s.key),
        lock: lk || null,
        amount: subAmount,
      };
    });

    const isErectionSubStep = check.nextStage === 'erection' && erSub.next_sub != null;
    const nextSectorSub = isErectionSubStep
      ? tpl.erection_sub_stages.find((s) => s.key === erSub.next_sub!.key) || erSub.next_sub!
      : null;
    const nextPreview = isErectionSubStep
      ? computeSubErectionEntriesForProject(tpl.id, p.spec, erSub.next_sub!.key, prices)
      : check.nextStage
        ? computeEntriesForProject(tpl.id, p.spec, check.nextStage, prices)
        : [];
    const nextPreviewTotal = Math.round(nextPreview.reduce((s, l) => s + l.total_amount, 0) * 100) / 100;

    return {
      idx: pidx,
      name: p.name,
      spec: p.spec,
      locks,
      last_lock: lastLock,
      current_stage: lastLock ? lastLock.stage : 'none',
      current_stage_label: lastLock
        ? (tpl.stage_labels[lastLock.stage as LedgerStage] || getStageLabelTr(lastLock.stage))
        : 'Başlanmadı',
      next_stage: check.nextStage,
      next_stage_label: isErectionSubStep && nextSectorSub
        ? `Montaj · ${nextSectorSub.label} (%${nextSectorSub.weight_pct})`
        : check.nextStage
          ? tpl.stage_labels[check.nextStage] || STAGE_LABELS_TR[check.nextStage]
          : null,
      can_advance: check.allowed,
      block_reason: check.blockReason || null,
      next_stage_preview: nextPreview,
      next_stage_amount: nextPreviewTotal,
      erection_sub: {
        ...erSub,
        steps: erSteps,
      },
      photo_count: photoCountByPole.get(pidx) || 0,
    };
  });

  res.json({
    project,
    sector_template: tpl,
    stages: ORDERED_STAGES,
    stage_labels: tpl.stage_labels,
    erection_sub_stages: tpl.erection_sub_stages,
    poles: items,
  });
});

router.put('/:projectId/specs/:poleIdx', requireRole('owner'), async (req: AuthedRequest, res: Response) => {
  const projectId = Number(req.params.projectId);
  const poleIdx = Number(req.params.poleIdx);
  if (!Number.isInteger(projectId) || !Number.isInteger(poleIdx)) {
    return res.status(400).json({ error: 'Geçersiz proje veya direk.' });
  }
  const b = req.body || {};
  await pool.query(
    `INSERT INTO pole_specs (
       project_id, pole_idx, voltage_kv, circuit_type, structure_type, tower_type, pole_function,
       body_ext_m, leg_ext, soil_class, foundation_type,
       excavation_m3, concrete_m3, rebar_kg, steel_kg,
       insulator_type, insulator_arrangement, insulator_count, hardware_set, has_jumper,
       conductor_type, bundle_count, opgw_type, span_m, grounding_type, accessories,
       updated_by, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,now())
     ON CONFLICT (project_id, pole_idx) DO UPDATE SET
       voltage_kv = EXCLUDED.voltage_kv,
       circuit_type = EXCLUDED.circuit_type,
       structure_type = EXCLUDED.structure_type,
       tower_type = EXCLUDED.tower_type,
       pole_function = EXCLUDED.pole_function,
       body_ext_m = EXCLUDED.body_ext_m,
       leg_ext = EXCLUDED.leg_ext,
       soil_class = EXCLUDED.soil_class,
       foundation_type = EXCLUDED.foundation_type,
       excavation_m3 = EXCLUDED.excavation_m3,
       concrete_m3 = EXCLUDED.concrete_m3,
       rebar_kg = EXCLUDED.rebar_kg,
       steel_kg = EXCLUDED.steel_kg,
       insulator_type = EXCLUDED.insulator_type,
       insulator_arrangement = EXCLUDED.insulator_arrangement,
       insulator_count = EXCLUDED.insulator_count,
       hardware_set = EXCLUDED.hardware_set,
       has_jumper = EXCLUDED.has_jumper,
       conductor_type = EXCLUDED.conductor_type,
       bundle_count = EXCLUDED.bundle_count,
       opgw_type = EXCLUDED.opgw_type,
       span_m = EXCLUDED.span_m,
       grounding_type = EXCLUDED.grounding_type,
       accessories = EXCLUDED.accessories,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()`,
    [
      projectId,
      poleIdx,
      String(b.voltage_kv || '154 kV'),
      String(b.circuit_type || 'tek_devre'),
      String(b.structure_type || 'lattice_steel'),
      String(b.tower_type || ''),
      String(b.pole_function || 'tasiyici'),
      Number(b.body_ext_m || 0),
      String(b.leg_ext || ''),
      String(b.soil_class || 'toprak'),
      String(b.foundation_type || 'pabuclu'),
      Number(b.excavation_m3 || 0),
      Number(b.concrete_m3 || 0),
      Number(b.rebar_kg || 0),
      Number(b.steel_kg || 0),
      String(b.insulator_type || 'cam_u160'),
      String(b.insulator_arrangement || 'tek_aski'),
      Number(b.insulator_count || 3),
      String(b.hardware_set || ''),
      Boolean(b.has_jumper),
      String(b.conductor_type || '1272 MCM Pheasant'),
      Number(b.bundle_count || 1),
      String(b.opgw_type || '24 Core OPGW'),
      Number(b.span_m || 320),
      String(b.grounding_type || 'kazikli'),
      String(b.accessories || ''),
      req.user!.id,
    ]
  );
  res.json({ ok: true });
});

// ---------- KİLİTLİ AŞAMA İLERLETME -> DEĞİŞTİRİLEMEZ GÜNLÜK HAKEDİŞ DEFTERİ ----------

router.post('/:projectId/poles/:poleIdx/advance', async (req: AuthedRequest, res: Response) => {
  const projectId = Number(req.params.projectId);
  const poleIdx = Number(req.params.poleIdx);
  if (!Number.isInteger(projectId) || !Number.isInteger(poleIdx)) {
    return res.status(400).json({ error: 'Geçersiz proje veya direk.' });
  }

  await bootstrapLegacyStageLocks(projectId);
  const note = String(req.body?.note || '').slice(0, 300);
  const workDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.work_date || ''))
    ? String(req.body.work_date)
    : todayIso();

  // Mühürlenmiş güne yeni kayıt eklenemez
  const sealedCheck = await pool.query(
    'SELECT 1 FROM daily_hakedis_ledger WHERE project_id = $1 AND work_date = $2 AND day_sealed = true LIMIT 1',
    [projectId, workDate]
  );
  if ((sealedCheck.rowCount || 0) > 0) {
    return res.status(409).json({
      error: `${workDate} tarihli günlük hakediş defteri mühürlenmiş. Bu tarihe yeni kayıt eklenemez.`,
    });
  }

  const [{ project, poles }, prices, locksRes, parcelsRes, userRes] = await Promise.all([
    loadProjectSpecMap(projectId),
    ensureProjectPrices(projectId),
    pool.query(
      'SELECT pole_idx, stage FROM pole_stage_locks WHERE project_id = $1 AND is_active = true',
      [projectId]
    ),
    pool.query('SELECT pole_from_idx, pole_to_idx, parcel_no, owner_name, easement_status FROM parcels WHERE project_id = $1', [projectId]),
    pool.query('SELECT id, username, display_name, role FROM users WHERE id = $1', [req.user!.id]),
  ]);

  if (!project) return res.status(404).json({ error: 'Proje bulunamadı.' });
  const targetPole = poles.find((p: any) => Number(p.idx) === poleIdx);
  if (!targetPole) return res.status(404).json({ error: 'Direk bulunamadı.' });

  const activeLocksByPole = new Map<number, Set<string>>();
  for (const lk of locksRes.rows) {
    const k = Number(lk.pole_idx);
    if (!activeLocksByPole.has(k)) activeLocksByPole.set(k, new Set());
    activeLocksByPole.get(k)!.add(lk.stage);
  }

  const parcelBlockers = computePoleParcelBlockers(
    poles.map((p: any) => ({ idx: Number(p.idx), name: p.name })),
    parcelsRes.rows
  );
  const blk = parcelBlockers[poleIdx];

  const tpl = getSectorTemplate(project.type);
  const check = evaluatePoleNextStage({
    poleIdx,
    allPoles: poles.map((p: any) => ({ idx: Number(p.idx), name: p.name, pole_function: p.spec.pole_function })),
    activeLocksByPole,
    blockedByParcel: blk?.severity === 'izinsiz',
    parcelNote: blk ? blk.summary_text || '' : '',
    enforcePrevAssetOrder: tpl.enforce_prev_asset_order,
    enforceCantonStringing: tpl.enforce_canton_stringing,
  });

  if (!check.allowed || !check.nextStage) {
    return res.status(409).json({ error: check.blockReason || 'Bu aşamaya geçiş kilitli.' });
  }

  const mainStage = check.nextStage;
  const u = userRes.rows[0] || { id: req.user!.id, username: 'kullanici', display_name: '', role: req.user!.role };
  const lockerName = u.display_name || u.username;

  // Montaj aşamasındaysak sektörün 5 alt aşaması üzerinden oransal ilerle
  const poleLockSet = activeLocksByPole.get(poleIdx) || new Set<string>();
  const erSub = mainStage === 'erection' ? evaluateErectionSubProgress(poleLockSet) : null;
  const subStep = erSub?.next_sub || null;
  const stageToLock = subStep ? subStep.key : mainStage;
  const isFinalErectionSub = subStep?.key === 'erection_torque';
  const lines = subStep
    ? computeSubErectionEntriesForProject(tpl.id, targetPole.spec, subStep.key, prices)
    : computeEntriesForProject(tpl.id, targetPole.spec, mainStage, prices);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lockIns = await client.query(
      `INSERT INTO pole_stage_locks (project_id, pole_idx, stage, work_date, locked_by, locked_by_name, locked_by_role, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [projectId, poleIdx, stageToLock, workDate, u.id, lockerName, u.role, note]
    );
    const lockId = lockIns.rows[0].id;

    const insertedLedger: any[] = [];
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('ledger_chain_' || $1::text))`, [projectId]);
    const prevRes = await client.query(
      `SELECT entry_hash FROM daily_hakedis_ledger WHERE project_id = $1 ORDER BY id DESC LIMIT 1`,
      [projectId]
    );
    let prevHash: string = prevRes.rows[0]?.entry_hash || LEDGER_GENESIS_HASH;

    for (const ln of lines) {
      const hash = buildLedgerEntryHash({
        prev_hash: prevHash,
        project_id: projectId,
        work_date: workDate,
        pole_idx: poleIdx,
        stage: stageToLock,
        poz_code: ln.poz_code,
        qty: ln.qty,
        unit_price: ln.unit_price,
        total_amount: ln.total_amount,
        entry_type: 'normal',
        locked_by: u.id,
      });
      const r = await client.query(
        `INSERT INTO daily_hakedis_ledger (
           project_id, work_date, pole_idx, pole_name, stage,
           poz_code, item_name, unit, qty, unit_price, total_amount,
           entry_type, ref_lock_id, locked_by, locked_by_name, locked_by_role,
           prev_hash, entry_hash, spec_snapshot
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'normal',$12,$13,$14,$15,$16,$17,$18::jsonb)
         RETURNING *`,
        [
          projectId,
          workDate,
          poleIdx,
          targetPole.name,
          stageToLock,
          ln.poz_code,
          ln.item_name,
          ln.unit,
          ln.qty,
          ln.unit_price,
          ln.total_amount,
          lockId,
          u.id,
          lockerName,
          u.role,
          prevHash,
          hash,
          JSON.stringify(targetPole.spec),
        ]
      );
      prevHash = hash;
      insertedLedger.push(r.rows[0]);
    }

    // 5. alt aşama (Torklama & Son Kontrol) tamamlandığında ana 'erection' aşamasını da %100 kilitle
    if (isFinalErectionSub) {
      await client.query(
        `INSERT INTO pole_stage_locks (project_id, pole_idx, stage, work_date, locked_by, locked_by_name, locked_by_role, note)
         VALUES ($1,$2,'erection',$3,$4,$5,$6,$7)
         ON CONFLICT DO NOTHING`,
        [projectId, poleIdx, workDate, u.id, lockerName, u.role, note || '5/5 montaj alt aşaması tamamlandı']
      );
    }

    // Ana pole_status'u güncelle (ara montaj alt aşamalarında foundation kalır, 5/5 bitince erection olur)
    if (!subStep || isFinalErectionSub) {
      await client.query(
        `INSERT INTO pole_status (project_id, pole_idx, status, note, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (project_id, pole_idx) DO UPDATE SET
           status = EXCLUDED.status,
           note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE pole_status.note END,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
        [projectId, poleIdx, mainStage, note, u.id]
      );
    }

    await client.query('COMMIT');
    await syncWorkGroupsFromSaha(projectId, true).catch(() => {});

    const dayTotal = Math.round(insertedLedger.reduce((s, r) => s + Number(r.total_amount || 0), 0) * 100) / 100;
    res.status(201).json({
      lock: lockIns.rows[0],
      stage: stageToLock,
      stage_label: getStageLabelTr(stageToLock),
      erection_completed: isFinalErectionSub,
      ledger_entries: insertedLedger,
      added_amount: dayTotal,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ---------- DEĞİŞTİRİLEMEZ GÜNLÜK HAKEDİŞ DEFTERİ & MÜHÜRLEME ----------

router.get('/:projectId/daily', async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçersiz proje.' });

  const [rowsRes, photoRes] = await Promise.all([
    pool.query(
      `SELECT l.*,
              pp.period_label AS payment_period_label,
              CASE WHEN l.day_sealed AND l.day_sealed_by IS NULL THEN 'Otomatik'
                   ELSE COALESCE(NULLIF(u_seal.display_name, ''), u_seal.username) END AS sealed_by_name
       FROM daily_hakedis_ledger l
       LEFT JOIN progress_payments pp ON pp.id = l.payment_id
       LEFT JOIN users u_seal ON u_seal.id = l.day_sealed_by
       WHERE l.project_id = $1
       ORDER BY l.work_date DESC, l.id DESC`,
      [projectId]
    ),
    pool.query(
      `SELECT pole_idx, stage, COUNT(*)::int AS c
       FROM pole_photos WHERE project_id = $1
       GROUP BY pole_idx, stage`,
      [projectId]
    ),
  ]);

  const photoMap = new Map<string, number>();
  for (const r of photoRes.rows) {
    photoMap.set(`${r.pole_idx}:${r.stage || ''}`, Number(r.c));
  }

  const daysMap = new Map<string, any>();
  let grandTotal = 0;
  let unbilledTotal = 0;

  for (const r of rowsRes.rows) {
    const amt = Number(r.total_amount || 0);
    grandTotal += amt;
    if (!r.payment_id) unbilledTotal += amt;

    const wd = String(r.work_date);
    if (!daysMap.has(wd)) {
      daysMap.set(wd, {
        work_date: wd,
        day_total: 0,
        unbilled_total: 0,
        day_sealed: false,
        sealed_by_name: null,
        day_sealed_at: null,
        entries: [],
      });
    }
    const day = daysMap.get(wd)!;
    day.day_total = Math.round((day.day_total + amt) * 100) / 100;
    if (!r.payment_id) day.unbilled_total = Math.round((day.unbilled_total + amt) * 100) / 100;
    if (r.day_sealed) {
      day.day_sealed = true;
      day.sealed_by_name = r.sealed_by_name || day.sealed_by_name;
      day.day_sealed_at = r.day_sealed_at || day.day_sealed_at;
    }
    day.entries.push({
      ...r,
      qty: Number(r.qty || 0),
      unit_price: Number(r.unit_price || 0),
      total_amount: amt,
      stage_label: getStageLabelTr(r.stage),
      evidence_photo_count: photoMap.get(`${r.pole_idx}:${r.stage}`) || 0,
    });
  }

  res.json({
    days: Array.from(daysMap.values()),
    summary: {
      total_amount: Math.round(grandTotal * 100) / 100,
      unbilled_amount: Math.round(unbilledTotal * 100) / 100,
      day_count: daysMap.size,
      entry_count: rowsRes.rows.length,
    },
  });
});

router.post('/:projectId/daily/:workDate/seal', requireRole('owner'), async (req: AuthedRequest, res: Response) => {
  const projectId = Number(req.params.projectId);
  const workDate = String(req.params.workDate || '');
  if (!Number.isInteger(projectId) || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
    return res.status(400).json({ error: 'Geçersiz proje veya tarih.' });
  }
  const r = await pool.query(
    `UPDATE daily_hakedis_ledger
     SET day_sealed = true, day_sealed_by = $1, day_sealed_at = now()
     WHERE project_id = $2 AND work_date = $3 AND day_sealed = false`,
    [req.user!.id, projectId, workDate]
  );
  res.json({ ok: true, sealed_count: r.rowCount || 0 });
});

// ---------- FAIL-SAFE MASTER KEY MÜDAHALESİ (YALNIZCA ANA KULLANICI / OWNER) ----------

router.post('/:projectId/master-override', requireRole('owner'), async (req: AuthedRequest, res: Response) => {
  const projectId = Number(req.params.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçersiz proje.' });

  const masterKey = String(req.body?.master_key || '');
  const reason = String(req.body?.reason || '').trim();
  const action = String(req.body?.action || '').trim(); // 'revert_stage' | 'unseal_day'

  if (!reason || reason.length < 5) {
    return res.status(400).json({ error: 'Master Key müdahalesi için en az 5 karakterlik gerekçe zorunludur.' });
  }

  const uRes = await pool.query('SELECT id, username, display_name, role, master_key_hash FROM users WHERE id = $1', [req.user!.id]);
  const user = uRes.rows[0];
  if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });

  const valid = await verifyMasterKey(masterKey, user.master_key_hash);
  if (!valid) {
    return res.status(403).json({
      error: 'Master Key hatalı veya henüz tanımlanmamış (Hakediş Yönetimi → Master Key bölümünden tanımlayabilirsiniz).',
    });
  }

  const actorName = user.display_name || user.username;

  if (action === 'unseal_day') {
    const workDate = String(req.body?.work_date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return res.status(400).json({ error: 'Geçerli bir tarih seçin.' });
    await pool.query(
      `UPDATE daily_hakedis_ledger
       SET day_sealed = false, day_sealed_by = NULL, day_sealed_at = NULL
       WHERE project_id = $1 AND work_date = $2`,
      [projectId, workDate]
    );
    await pool.query(
      `INSERT INTO master_key_audit (project_id, user_id, username, display_name, action, target_ref, reason)
       VALUES ($1,$2,$3,$4,'unseal_day',$5,$6)`,
      [projectId, user.id, user.username, actorName, workDate, reason]
    );
    return res.json({ ok: true, message: `${workDate} günü Master Key ile mühürden çıkarıldı.` });
  }

  if (action === 'revert_stage') {
    const poleIdx = Number(req.body?.pole_idx);
    if (!Number.isInteger(poleIdx)) return res.status(400).json({ error: 'Geçersiz direk.' });

    const activeRes = await pool.query(
      `SELECT * FROM pole_stage_locks
       WHERE project_id = $1 AND pole_idx = $2 AND is_active = true
       ORDER BY id DESC`,
      [projectId, poleIdx]
    );
    if (activeRes.rows.length === 0) {
      return res.status(400).json({ error: 'Bu direkte geri alınacak kilitli aşama yok.' });
    }
    const latestLock = activeRes.rows[0];
    const alsoRevertTorque =
      latestLock.stage === 'erection' && activeRes.rows[1]?.stage === 'erection_torque'
        ? activeRes.rows[1]
        : null;
    const idsToRevert = alsoRevertTorque ? [latestLock.id, alsoRevertTorque.id] : [latestLock.id];
    const remainingLocks = activeRes.rows.filter((r: any) => !idsToRevert.includes(r.id));
    const lastMainLock = remainingLocks.find((r: any) => (ORDERED_STAGES as readonly string[]).includes(r.stage)) || null;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE pole_stage_locks
         SET is_active = false, reverted_by = $1, reverted_by_name = $2, reverted_at = now(), revert_reason = $3
         WHERE id = ANY($4::int[])`,
        [user.id, actorName, reason, idsToRevert]
      );

      // İlgili kilide bağlı günlük hakediş satırları için SİLMEDEN eksi (reversal) fişi kes
      const origLines = await client.query(
        `SELECT * FROM daily_hakedis_ledger WHERE ref_lock_id = ANY($1::int[]) AND entry_type = 'normal'`,
        [idsToRevert]
      );
      const revDate = todayIso();
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('ledger_chain_' || $1::text))`, [projectId]);
      const prevRes = await client.query(
        `SELECT entry_hash FROM daily_hakedis_ledger WHERE project_id = $1 ORDER BY id DESC LIMIT 1`,
        [projectId]
      );
      let prevHash: string = prevRes.rows[0]?.entry_hash || LEDGER_GENESIS_HASH;

      for (const ol of origLines.rows) {
        const revQty = -Math.abs(Number(ol.qty || 0));
        const revAmt = -Math.abs(Number(ol.total_amount || 0));
        const hash = buildLedgerEntryHash({
          prev_hash: prevHash,
          project_id: projectId,
          work_date: revDate,
          pole_idx: poleIdx,
          stage: ol.stage,
          poz_code: ol.poz_code,
          qty: revQty,
          unit_price: Number(ol.unit_price || 0),
          total_amount: revAmt,
          entry_type: 'reversal',
          locked_by: user.id,
        });
        await client.query(
          `INSERT INTO daily_hakedis_ledger (
             project_id, work_date, pole_idx, pole_name, stage,
             poz_code, item_name, unit, qty, unit_price, total_amount,
             entry_type, ref_lock_id, locked_by, locked_by_name, locked_by_role,
             prev_hash, entry_hash, override_reason, spec_snapshot
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'reversal',$12,$13,$14,$15,$16,$17,$18,$19::jsonb)`,
          [
            projectId,
            revDate,
            poleIdx,
            ol.pole_name,
            ol.stage,
            ol.poz_code,
            `${ol.item_name} (Master Key Ters Kayıt)`,
            ol.unit,
            revQty,
            Number(ol.unit_price || 0),
            revAmt,
            latestLock.id,
            user.id,
            actorName,
            user.role,
            prevHash,
            hash,
            reason,
            JSON.stringify(ol.spec_snapshot || {}),
          ]
        );
        prevHash = hash;
      }

      const newStatus = lastMainLock ? lastMainLock.stage : 'none';
      await client.query(
        `INSERT INTO pole_status (project_id, pole_idx, status, note, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (project_id, pole_idx) DO UPDATE SET
           status = EXCLUDED.status, note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [projectId, poleIdx, newStatus, `Master Key geri alma: ${reason}`, user.id]
      );

      await client.query(
        `INSERT INTO master_key_audit (project_id, user_id, username, display_name, action, target_ref, reason, before_json, after_json)
         VALUES ($1,$2,$3,$4,'revert_stage',$5,$6,$7::jsonb,$8::jsonb)`,
        [
          projectId,
          user.id,
          user.username,
          actorName,
          `D-${poleIdx} (${STAGE_LABELS_TR[latestLock.stage as LedgerStage] || latestLock.stage})`,
          reason,
          JSON.stringify({ stage: latestLock.stage, lock_id: latestLock.id, locked_by: latestLock.locked_by_name }),
          JSON.stringify({ stage: newStatus, reversed_lines: origLines.rows.length }),
        ]
      );

      await client.query('COMMIT');
      await syncWorkGroupsFromSaha(projectId, true).catch(() => {});
      return res.json({
        ok: true,
        reverted_stage: latestLock.stage,
        new_stage: newStatus,
        reversed_lines: origLines.rows.length,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  return res.status(400).json({ error: 'Geçersiz Master Key işlemi.' });
});

// ---------- AY SONU TEK TIKLA AYLIK HAKEDİŞ OLUŞTURMA ----------

router.post('/:projectId/generate-monthly', requireRole('owner'), async (req: AuthedRequest, res: Response) => {
  const projectId = Number(req.params.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçersiz proje.' });

  const now = new Date();
  const defaultFrom = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const defaultTo = todayIso();
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.from_date || '')) ? String(req.body.from_date) : defaultFrom;
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.to_date || '')) ? String(req.body.to_date) : defaultTo;

  const unbilledRes = await pool.query(
    `SELECT * FROM daily_hakedis_ledger
     WHERE project_id = $1 AND payment_id IS NULL AND work_date BETWEEN $2 AND $3
     ORDER BY work_date, id`,
    [projectId, fromDate, toDate]
  );
  if (unbilledRes.rows.length === 0) {
    return res.status(400).json({
      error: `${fromDate} – ${toDate} tarihleri arasında hakedişe aktarılacak faturalanmamış günlük kayıt bulunamadı.`,
    });
  }

  // Poz bazında özetle
  const byPoz = new Map<
    string,
    { poz_code: string; item_name: string; unit: string; qty: number; total_amount: number; poles: Set<string> }
  >();
  for (const r of unbilledRes.rows) {
    const key = r.poz_code;
    if (!byPoz.has(key)) {
      byPoz.set(key, {
        poz_code: r.poz_code,
        item_name: r.item_name.replace(/\s*\(Master Key Ters Kayıt\)$/, ''),
        unit: r.unit,
        qty: 0,
        total_amount: 0,
        poles: new Set<string>(),
      });
    }
    const g = byPoz.get(key)!;
    g.qty += Number(r.qty || 0);
    g.total_amount += Number(r.total_amount || 0);
    if (r.pole_name) g.poles.add(r.pole_name);
  }

  // Daha önce hakedişe girmiş kümülatif miktarlar
  const prevRes = await pool.query(
    `SELECT poz_code, COALESCE(SUM(qty), 0) AS prev_qty
     FROM daily_hakedis_ledger
     WHERE project_id = $1 AND payment_id IS NOT NULL
     GROUP BY poz_code`,
    [projectId]
  );
  const prevByPoz = new Map<string, number>(prevRes.rows.map((r: any) => [r.poz_code, Number(r.prev_qty || 0)]));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const maxNo = await client.query(
      'SELECT COALESCE(MAX(period_no), 0)::int AS m FROM progress_payments WHERE project_id = $1',
      [projectId]
    );
    const periodNo = maxNo.rows[0].m + 1;
    const periodLabel =
      String(req.body?.period_label || '').trim() ||
      `${periodNo} No'lu Aylık Hakediş (${fromDate} – ${toDate})`;

    const payIns = await client.query(
      `INSERT INTO progress_payments (project_id, period_no, period_label, status, notes)
       VALUES ($1,$2,$3,'draft',$4) RETURNING *`,
      [
        projectId,
        periodNo,
        periodLabel,
        `Günlük mühürlü defterden otomatik üretildi (${unbilledRes.rows.length} kayıt · ${fromDate} / ${toDate}).`,
      ]
    );
    const payment = payIns.rows[0];

    let createdItems = 0;
    for (const g of byPoz.values()) {
      const cleanQty = Math.round(g.qty * 1000) / 1000;
      if (cleanQty === 0) continue;
      const unitPrice = Math.round((g.total_amount / cleanQty) * 100) / 100;
      const prevQty = Math.round((prevByPoz.get(g.poz_code) || 0) * 1000) / 1000;
      const poleList = Array.from(g.poles).slice(0, 8).join(', ') + (g.poles.size > 8 ? ` (+${g.poles.size - 8})` : '');

      await client.query(
        `INSERT INTO progress_payment_items (payment_id, item_name, unit, contract_qty, previous_qty, current_qty, unit_price, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          payment.id,
          `[${g.poz_code}] ${g.item_name}`,
          g.unit,
          Math.max(prevQty + cleanQty, 0),
          prevQty,
          cleanQty,
          Math.abs(unitPrice),
          `Direkler: ${poleList}`,
        ]
      );
      createdItems++;
    }

    const ids = unbilledRes.rows.map((r: any) => r.id);
    await client.query(
      `UPDATE daily_hakedis_ledger
       SET payment_id = $1, day_sealed = true, day_sealed_by = COALESCE(day_sealed_by, $2), day_sealed_at = COALESCE(day_sealed_at, now())
       WHERE id = ANY($3::int[])`,
      [payment.id, req.user!.id, ids]
    );

    await client.query('COMMIT');
    res.status(201).json({
      payment,
      item_count: createdItems,
      ledger_count: ids.length,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ---------- HASH ZİNCİRİ DOĞRULAMA (TAMPER-EVIDENT AUDIT) ----------

router.get('/:projectId/verify-chain', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçersiz proje.' });
  const { rows } = await pool.query(
    `SELECT id, project_id, work_date::text AS work_date, pole_idx, stage, poz_code,
            qty, unit_price, total_amount, entry_type, locked_by, prev_hash, entry_hash
     FROM daily_hakedis_ledger
     WHERE project_id = $1
     ORDER BY id ASC`,
    [projectId]
  );
  res.json(verifyLedgerChain(rows));
});

// ---------- MASTER KEY DENETİM İZİ ----------

router.get('/:projectId/audit', requireRole('owner'), async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Geçersiz proje.' });
  const { rows } = await pool.query(
    `SELECT * FROM master_key_audit
     WHERE project_id = $1 OR project_id IS NULL
     ORDER BY created_at DESC LIMIT 100`,
    [projectId]
  );
  res.json({ items: rows });
});

export default router;
