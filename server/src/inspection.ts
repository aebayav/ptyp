// İşveren / kontrol mühendisi onayı: mühürlü günlük defter günleri ve aylık
// hakedişler için onay veya itiraz. Kararlar silinmez, son karar geçerlidir.
// Karar anındaki içerik özeti (content_hash) saklanır; içerik sonradan
// değişirse karar "güncel değil" sayılır ve yeniden onay gerekir.
import crypto from 'crypto';
import { pool } from './db';
import type { AuthedUser } from './auth';
import { getStageLabelTr } from './teias-ledger';

export class InspectionError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type TargetType = 'ledger_day' | 'progress_payment';
export type Decision = 'approved' | 'objected';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);

interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
}

/** Kullanıcının erişebildiği projeler (owner: hepsi; inspector: atananlar). */
export async function accessibleProjects(user: AuthedUser) {
  if (user.role === 'owner') {
    return (await pool.query('SELECT id, name, employer FROM projects ORDER BY name')).rows;
  }
  const { rows } = await pool.query(
    `SELECT p.id, p.name, p.employer FROM inspector_projects ip JOIN projects p ON p.id = ip.project_id
     WHERE ip.user_id = $1 ORDER BY p.name`,
    [user.id]
  );
  return rows;
}

export async function assertProjectAccess(user: AuthedUser, projectId: number) {
  if (user.role === 'owner') return;
  const r = await pool.query('SELECT 1 FROM inspector_projects WHERE user_id = $1 AND project_id = $2', [user.id, projectId]);
  if (!r.rowCount) throw new InspectionError('Bu projeye erişim yetkiniz yok.', 403);
}

// ---------------------------------------------------------------- içerik özetleri

export async function dayContentHash(db: Queryable, projectId: number, workDate: string): Promise<string | null> {
  const { rows } = await db.query(
    `SELECT id, entry_hash, total_amount::text AS t, day_sealed FROM daily_hakedis_ledger
     WHERE project_id = $1 AND work_date = $2 ORDER BY id`,
    [projectId, workDate]
  );
  if (rows.length === 0) return null;
  return sha(rows.map((r) => `${r.id}:${r.entry_hash}:${r.t}`).join('|'));
}

export async function paymentContentHash(db: Queryable, paymentId: number): Promise<string | null> {
  const p = await db.query('SELECT id, period_label FROM progress_payments WHERE id = $1', [paymentId]);
  if (!p.rows[0]) return null;
  const { rows } = await db.query(
    `SELECT item_name, unit, contract_qty::text AS c, previous_qty::text AS pq, current_qty::text AS q, unit_price::text AS u
     FROM progress_payment_items WHERE payment_id = $1 ORDER BY id`,
    [paymentId]
  );
  return sha(`${p.rows[0].period_label}|` + rows.map((r) => [r.item_name, r.unit, r.c, r.pq, r.q, r.u].join(':')).join('|'));
}

/** Her hedef için son karar. */
async function latestDecisions(projectId: number, type: TargetType): Promise<Map<string, any>> {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (target_ref) target_ref, decision, comment, content_hash, user_name, created_at
     FROM inspection_decisions WHERE project_id = $1 AND target_type = $2
     ORDER BY target_ref, id DESC`,
    [projectId, type]
  );
  return new Map(rows.map((r) => [String(r.target_ref), r]));
}

function withStatus(latest: any, currentHash: string | null) {
  if (!latest) return { status: 'pending' as const, decision: null };
  const stale = latest.content_hash !== currentHash;
  return {
    status: stale ? ('changed' as const) : (latest.decision as Decision),
    decision: {
      decision: latest.decision,
      comment: latest.comment,
      user_name: latest.user_name,
      created_at: latest.created_at,
      stale,
    },
  };
}

// ---------------------------------------------------------------- listeler

export async function listDays(projectId: number) {
  const [rowsRes, photos, latest] = await Promise.all([
    pool.query(
      `SELECT id, work_date::text AS work_date, pole_idx, pole_name, stage, poz_code, item_name, unit,
              qty::float AS qty, unit_price::float AS unit_price, total_amount::float AS total_amount,
              entry_type, override_reason, entry_hash, day_sealed
       FROM daily_hakedis_ledger WHERE project_id = $1 ORDER BY work_date DESC, id`,
      [projectId]
    ),
    pool.query(
      `SELECT pole_idx, stage, COUNT(*)::int AS c FROM pole_photos WHERE project_id = $1 GROUP BY pole_idx, stage`,
      [projectId]
    ),
    latestDecisions(projectId, 'ledger_day'),
  ]);
  const photoMap = new Map(photos.rows.map((r) => [`${r.pole_idx}:${r.stage || ''}`, Number(r.c)]));
  const days = new Map<string, any>();
  const hashParts = new Map<string, string[]>();
  for (const r of rowsRes.rows) {
    if (!days.has(r.work_date)) {
      days.set(r.work_date, { work_date: r.work_date, day_total: 0, sealed: true, entries: [] });
      hashParts.set(r.work_date, []);
    }
    const d = days.get(r.work_date);
    d.day_total = Math.round((d.day_total + r.total_amount) * 100) / 100;
    if (!r.day_sealed) d.sealed = false;
    d.entries.push({
      id: r.id,
      pole_name: r.pole_name || `#${r.pole_idx}`,
      stage_label: getStageLabelTr(r.stage),
      poz_code: r.poz_code,
      item_name: r.item_name,
      unit: r.unit,
      qty: r.qty,
      unit_price: r.unit_price,
      total_amount: r.total_amount,
      entry_type: r.entry_type,
      override_reason: r.override_reason,
      evidence_photo_count: photoMap.get(`${r.pole_idx}:${r.stage}`) || 0,
    });
  }
  // Satırlar id sırasıyla özetlenmeli (dayContentHash ile aynı)
  const byId = [...rowsRes.rows].sort((a, b) => a.id - b.id);
  for (const r of byId) hashParts.get(r.work_date)!.push(`${r.id}:${r.entry_hash}:${Number(r.total_amount).toFixed(2)}`);
  return [...days.values()].map((d) => {
    const hash = sha(hashParts.get(d.work_date)!.join('|'));
    return { ...d, ...withStatus(latest.get(d.work_date), hash) };
  });
}

export async function listPayments(projectId: number) {
  const [pays, latest] = await Promise.all([
    pool.query(
      `SELECT p.id, p.period_no, p.period_label, p.status, p.submitted_at, p.approved_at,
              COUNT(i.id)::int AS item_count, COALESCE(SUM(i.current_qty * i.unit_price), 0)::float AS total_amount
       FROM progress_payments p LEFT JOIN progress_payment_items i ON i.payment_id = p.id
       WHERE p.project_id = $1 AND p.status <> 'draft'
       GROUP BY p.id ORDER BY p.period_no DESC`,
      [projectId]
    ),
    latestDecisions(projectId, 'progress_payment'),
  ]);
  const out = [];
  for (const p of pays.rows) {
    // status = onay durumu; hakedişin kendi durumu payment_status
    out.push({ ...p, payment_status: p.status, ...withStatus(latest.get(String(p.id)), await paymentContentHash(pool, p.id)) });
  }
  return out;
}

export async function getPayment(projectId: number, paymentId: number) {
  const p = await pool.query(`SELECT * FROM progress_payments WHERE id = $1 AND project_id = $2 AND status <> 'draft'`, [
    paymentId,
    projectId,
  ]);
  if (!p.rows[0]) throw new InspectionError('Hakediş bulunamadı.', 404);
  const items = await pool.query(
    `SELECT id, item_name, unit, contract_qty::float AS contract_qty, previous_qty::float AS previous_qty,
            current_qty::float AS current_qty, unit_price::float AS unit_price,
            (current_qty * unit_price)::float AS amount
     FROM progress_payment_items WHERE payment_id = $1 ORDER BY id`,
    [paymentId]
  );
  const latest = (await latestDecisions(projectId, 'progress_payment')).get(String(paymentId));
  return {
    ...p.rows[0],
    payment_status: p.rows[0].status,
    items: items.rows,
    ...withStatus(latest, await paymentContentHash(pool, paymentId)),
  };
}

export async function history(projectId: number, type: TargetType, ref: string) {
  const { rows } = await pool.query(
    `SELECT id, decision, comment, user_name, created_at, content_hash FROM inspection_decisions
     WHERE project_id = $1 AND target_type = $2 AND target_ref = $3 ORDER BY id DESC`,
    [projectId, type, ref]
  );
  return rows;
}

// ---------------------------------------------------------------- karar

export async function decide(
  user: AuthedUser & { display_name?: string },
  projectId: number,
  type: TargetType,
  ref: string,
  decision: Decision,
  comment: string
) {
  if (!['approved', 'objected'].includes(decision)) throw new InspectionError('Geçersiz karar.');
  const text = String(comment || '').trim().slice(0, 2000);
  if (decision === 'objected' && !text) throw new InspectionError('İtiraz için gerekçe yazın.');

  let hash: string | null;
  if (type === 'ledger_day') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ref)) throw new InspectionError('Geçersiz tarih.');
    const open = await pool.query(
      'SELECT COUNT(*) FILTER (WHERE NOT day_sealed)::int AS open, COUNT(*)::int AS n FROM daily_hakedis_ledger WHERE project_id = $1 AND work_date = $2',
      [projectId, ref]
    );
    if (!open.rows[0].n) throw new InspectionError('Bu günde defter kaydı yok.', 404);
    if (open.rows[0].open) throw new InspectionError('Gün henüz mühürlenmedi; mühürlenince onaylanabilir.', 409);
    hash = await dayContentHash(pool, projectId, ref);
  } else {
    const p = await pool.query(`SELECT status FROM progress_payments WHERE id = $1 AND project_id = $2`, [Number(ref) || 0, projectId]);
    if (!p.rows[0] || p.rows[0].status === 'draft') throw new InspectionError('Hakediş bulunamadı.', 404);
    hash = await paymentContentHash(pool, Number(ref));
  }
  const name = await pool.query(`SELECT COALESCE(NULLIF(display_name, ''), username) AS n FROM users WHERE id = $1`, [user.id]);
  const { rows } = await pool.query(
    `INSERT INTO inspection_decisions (project_id, target_type, target_ref, decision, comment, content_hash, user_id, user_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, decision, comment, user_name, created_at`,
    [projectId, type, ref, decision, text, hash, user.id, name.rows[0]?.n || user.username]
  );
  return rows[0];
}

// ---------------------------------------------------------------- yetki atama (owner)

export async function setInspectorProjects(userId: number, projectIds: number[]) {
  const u = await pool.query(`SELECT role FROM users WHERE id = $1`, [userId]);
  if (!u.rows[0]) throw new InspectionError('Kullanıcı bulunamadı.', 404);
  if (u.rows[0].role !== 'inspector') throw new InspectionError('Kullanıcı işveren / kontrol rolünde değil.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM inspector_projects WHERE user_id = $1', [userId]);
    for (const pid of [...new Set(projectIds)]) {
      await client.query('INSERT INTO inspector_projects (user_id, project_id) VALUES ($1, $2)', [userId, pid]);
    }
    await client.query('COMMIT');
  } catch (e: any) {
    await client.query('ROLLBACK');
    if (e?.code === '23503') throw new InspectionError('Proje bulunamadı.');
    throw e;
  } finally {
    client.release();
  }
}
