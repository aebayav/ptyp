// Uygulama içi bildirim merkezi + e-posta ayarları.
import { Router, Response } from 'express';
import { pool } from '../db';
import { AuthedRequest, Role, requireAuth, requireRole } from '../auth';
import { sensitiveLimiter } from '../security';
import { isMailEnabled, sendMail } from '../mailer';
import { syncNotifications } from '../notifications';
import type { Queryable } from '../supplier-notify';

const router = Router();
router.use(requireAuth, requireRole('owner', 'field', 'supplier'));

// Saha ekibi yalnızca sahayı ilgilendiren uyarıları görür
const FIELD_KINDS = ['cert_expiring', 'photo_review', 'saha_requests', 'wind_forecast'];

interface NotifUser {
  id: number;
  role: Role;
  supplier_id: number | null;
}

/**
 * Kullanıcının görebileceği kayıtlar için kapsam: satıcı yalnızca kendi satıcısına hedefli
 * kayıtları, owner/field yalnızca personele (supplier_id NULL) hedefli kayıtları görür.
 * $1 = supplier_id (staff için NULL), $2 = tür filtresi (NULL = hepsi).
 */
const SCOPE_SQL = `(($1::int IS NULL AND n.supplier_id IS NULL) OR n.supplier_id = $1::int)
     AND ($2::text[] IS NULL OR n.kind = ANY($2::text[]))`;

function scopeParams(user: NotifUser): [number | null, string[] | null] | null {
  if (user.role === 'supplier') return user.supplier_id ? [user.supplier_id, null] : null;
  return [null, user.role === 'field' ? FIELD_KINDS : null];
}

// Açık bildirimler (en yeni / en kritik önce) + okunmamış sayısı
export async function listNotifications(
  db: Queryable,
  user: NotifUser
): Promise<{ items: any[]; unread: number }> {
  const scope = scopeParams(user);
  if (!scope) return { items: [], unread: 0 };
  const { rows } = await db.query(
    `SELECT n.id, n.kind, n.severity, n.project_id, n.title, n.body, n.link, n.updated_at,
            (r.user_id IS NOT NULL) AS read
     FROM notifications n
     LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $3
     WHERE n.resolved_at IS NULL AND ${SCOPE_SQL}
     ORDER BY CASE n.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, n.updated_at DESC
     LIMIT 100`,
    [...scope, user.id]
  );
  return { items: rows, unread: rows.filter((r) => !r.read).length };
}

router.get('/', async (req: AuthedRequest, res: Response) => {
  res.json(await listNotifications(pool, req.user!));
});

router.post('/:id/read', async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Geçersiz bildirim.' });
  const scope = scopeParams(req.user!);
  if (scope) {
    await pool.query(
      `INSERT INTO notification_reads (notification_id, user_id)
       SELECT n.id, $3 FROM notifications n WHERE n.id = $4 AND ${SCOPE_SQL} ON CONFLICT DO NOTHING`,
      [...scope, req.user!.id, id]
    );
  }
  res.json({ ok: true });
});

router.post('/read-all', async (req: AuthedRequest, res: Response) => {
  const scope = scopeParams(req.user!);
  if (scope) {
    await pool.query(
      `INSERT INTO notification_reads (notification_id, user_id)
       SELECT n.id, $3 FROM notifications n WHERE n.resolved_at IS NULL AND ${SCOPE_SQL}
       ON CONFLICT DO NOTHING`,
      [...scope, req.user!.id]
    );
  }
  res.json({ ok: true });
});

// Kuralları hemen yeniden değerlendir (yönetici)
router.post('/refresh', requireRole('owner'), async (_req: AuthedRequest, res: Response) => {
  res.json(await syncNotifications());
});

// E-posta yapılandırma durumu (yönetici)
router.get('/email-status', requireRole('owner'), async (_req: AuthedRequest, res: Response) => {
  const { rows } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE role = 'owner' AND notify_email AND email <> '')::int AS recipients,
            (SELECT MAX(digest_date)::text FROM notification_digests WHERE recipients > 0) AS last_digest
     FROM users`
  );
  res.json({ enabled: isMailEnabled(), ...rows[0] });
});

// Deneme e-postası: oturumdaki yöneticinin kendi adresine
router.post('/test-email', requireRole('owner'), sensitiveLimiter, async (req: AuthedRequest, res: Response) => {
  if (!isMailEnabled()) return res.status(400).json({ error: 'E-posta kapalı: sunucuda SMTP_HOST ve SMTP_FROM ayarlanmalı.' });
  const { rows } = await pool.query('SELECT email FROM users WHERE id = $1', [req.user!.id]);
  const to = rows[0]?.email;
  if (!to) return res.status(400).json({ error: 'Hesabınızda e-posta adresi tanımlı değil (Kullanıcılar sayfası).' });
  try {
    await sendMail({
      to,
      subject: 'PTYP deneme e-postası',
      text: 'PTYP e-posta bildirimleri çalışıyor. Günlük özet her sabah bu adrese gönderilecek.',
    });
  } catch (e: any) {
    console.error('[PTYP bildirim] Deneme e-postası gönderilemedi:', e?.message);
    return res.status(502).json({ error: 'E-posta gönderilemedi. SMTP ayarlarını ve sunucu günlüğünü kontrol edin.' });
  }
  res.json({ ok: true, to });
});

export default router;
