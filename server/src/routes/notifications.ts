// Uygulama içi bildirim merkezi + e-posta ayarları.
import { Router, Response } from 'express';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { sensitiveLimiter } from '../security';
import { isMailEnabled, sendMail } from '../mailer';
import { syncNotifications } from '../notifications';

const router = Router();
router.use(requireAuth, requireRole('owner', 'field'));

// Saha ekibi yalnızca sahayı ilgilendiren uyarıları görür
const FIELD_KINDS = ['cert_expiring', 'photo_review', 'saha_requests', 'wind_forecast'];

function kindFilter(req: AuthedRequest): string[] | null {
  return req.user!.role === 'field' ? FIELD_KINDS : null;
}

// Açık bildirimler (en yeni / en kritik önce) + okunmamış sayısı
router.get('/', async (req: AuthedRequest, res: Response) => {
  const kinds = kindFilter(req);
  const { rows } = await pool.query(
    `SELECT n.id, n.kind, n.severity, n.project_id, n.title, n.body, n.link, n.updated_at,
            (r.user_id IS NOT NULL) AS read
     FROM notifications n
     LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $1
     WHERE n.resolved_at IS NULL AND ($2::text[] IS NULL OR n.kind = ANY($2::text[]))
     ORDER BY CASE n.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, n.updated_at DESC
     LIMIT 100`,
    [req.user!.id, kinds]
  );
  res.json({ items: rows, unread: rows.filter((r) => !r.read).length });
});

router.post('/:id/read', async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Geçersiz bildirim.' });
  await pool.query(
    `INSERT INTO notification_reads (notification_id, user_id)
     SELECT id, $2 FROM notifications WHERE id = $1 ON CONFLICT DO NOTHING`,
    [id, req.user!.id]
  );
  res.json({ ok: true });
});

router.post('/read-all', async (req: AuthedRequest, res: Response) => {
  await pool.query(
    `INSERT INTO notification_reads (notification_id, user_id)
     SELECT id, $1 FROM notifications
     WHERE resolved_at IS NULL AND ($2::text[] IS NULL OR kind = ANY($2::text[]))
     ON CONFLICT DO NOTHING`,
    [req.user!.id, kindFilter(req)]
  );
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
