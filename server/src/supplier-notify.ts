// Olay tabanlı uygulama içi bildirimler (source = 'event'). Kural motoru bunları çözmez;
// satıcıya hedefli kayıtlar e-postaya ve yönetici sabah özetine girmez.
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>;
}

export interface EventNotice {
  kind: string;
  key: string;
  title: string;
  body?: string;
  link: string;
  severity?: 'info' | 'warning' | 'critical';
}

/** Aynı key tekrar gelirse kayıt güncellenir ve yeniden okunmamış olur. */
async function upsert(db: Queryable, supplierId: number | null, key: string, n: EventNotice): Promise<void> {
  const r = await db.query(
    `INSERT INTO notifications (dedupe_key, kind, severity, supplier_id, title, body, link, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'event')
     ON CONFLICT (dedupe_key) DO UPDATE
       SET kind = EXCLUDED.kind, title = EXCLUDED.title, body = EXCLUDED.body, link = EXCLUDED.link,
           severity = EXCLUDED.severity, supplier_id = EXCLUDED.supplier_id,
           created_at = now(), updated_at = now(), resolved_at = NULL
     RETURNING id, (xmax = 0) AS inserted`,
    [key, n.kind, n.severity ?? 'info', supplierId, n.title, n.body ?? '', n.link]
  );
  if (!r.rows[0].inserted) await db.query('DELETE FROM notification_reads WHERE notification_id = $1', [r.rows[0].id]);
}

export async function notifySupplier(db: Queryable, supplierId: number, n: EventNotice): Promise<void> {
  await upsert(db, supplierId, n.key, n);
}

export async function notifyAllSuppliers(db: Queryable, n: EventNotice): Promise<void> {
  const { rows } = await db.query('SELECT id FROM suppliers ORDER BY id');
  for (const s of rows) await upsert(db, s.id, `${n.key}:s${s.id}`, n);
}

export async function notifyStaff(db: Queryable, n: EventNotice): Promise<void> {
  await upsert(db, null, n.key, n);
}

export async function resolveNotice(db: Queryable, key: string): Promise<void> {
  await db.query('UPDATE notifications SET resolved_at = now() WHERE dedupe_key = $1 AND resolved_at IS NULL', [key]);
}
