import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { config } from '../config';
import { pool } from '../db';
import { AuthedRequest, requireAuth } from '../auth';
import { loginLimiter } from '../security';

const router = Router();

const DEMO_ACCOUNTS = [
  {
    username: 'demo-yonetici',
    role: 'owner',
    label: 'Yönetici (İş Sahibi)',
    desc: 'Tüm modüller: Projeler, Keşif, Harita, Saha, Hakediş, Fiyat Farkı, Stok, İSG',
  },
  {
    username: 'demo-saha',
    role: 'field',
    label: 'Saha Mühendisi',
    desc: 'Mobil saha fotoğrafı yükleme, GPS/VLM doğrulama ve direk aşamaları',
  },
  {
    username: 'demo-tedarikci',
    role: 'supplier',
    label: 'Tedarikçi (Satıcı)',
    desc: 'Malzeme talepleri ve teklif görüntüleme ekranı',
  },
];

function publicUser(u: any) {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    display_name: u.display_name,
    supplier_id: u.supplier_id,
  };
}

// Ortam bilgisi (yalnızca demo modunda tek tıkla giriş kartlarını gösterir)
router.get('/mode', (_req: Request, res: Response) => {
  res.json({
    demo_mode: config.demoMode,
    demo_accounts: config.demoMode ? DEMO_ACCOUNTS : [],
  });
});

// Tek tıkla demo girişi (yalnızca DEMO_MODE=true iken aktif, canlı ortamda 404)
router.post('/demo-login', loginLimiter, async (req: Request, res: Response) => {
  if (!config.demoMode) {
    return res.status(404).json({ error: 'İstenen kaynak bulunamadı.' });
  }
  const username = String(req.body?.username || '').trim();
  const allowed = DEMO_ACCOUNTS.some((a) => a.username === username);
  if (!allowed) {
    return res.status(400).json({ error: 'Geçersiz demo hesabı.' });
  }
  const r = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
  if (r.rowCount === 0) {
    return res.status(404).json({ error: 'Demo hesabı henüz oluşturulmamış.' });
  }
  const token = jwt.sign({ uid: r.rows[0].id }, config.jwtSecret, {
    expiresIn: config.jwtExpires as jwt.SignOptions['expiresIn'],
  });
  res.json({ token, user: publicUser(r.rows[0]) });
});

// Giriş
router.post('/login', loginLimiter, async (req: Request, res: Response) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (!username || !password) {
    return res.status(400).json({ error: 'Kullanıcı adı ve şifre zorunludur.' });
  }
  const r = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
  if (r.rowCount === 0 || !(await bcrypt.compare(password, r.rows[0].password_hash))) {
    return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
  }
  const token = jwt.sign({ uid: r.rows[0].id }, config.jwtSecret, {
    expiresIn: config.jwtExpires as jwt.SignOptions['expiresIn'],
  });
  res.json({ token, user: publicUser(r.rows[0]) });
});

// Oturumdaki kullanıcı bilgisi
router.get('/me', requireAuth, async (req: AuthedRequest, res: Response) => {
  const r = await pool.query('SELECT * FROM users WHERE id = $1', [req.user!.id]);
  res.json(publicUser(r.rows[0]));
});

// Şifre değiştir
router.post('/change-password', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (config.demoMode) {
    return res.status(403).json({ error: 'Demo ortamında şifre değiştirilemez.' });
  }
  const oldPassword = String(req.body?.old_password || '');
  const newPassword = String(req.body?.new_password || '');
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'Yeni şifre en az 6 karakter olmalıdır.' });
  }
  const r = await pool.query('SELECT * FROM users WHERE id = $1', [req.user!.id]);
  if (!bcrypt.compareSync(oldPassword, r.rows[0].password_hash)) {
    return res.status(400).json({ error: 'Mevcut şifre hatalı.' });
  }
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
    bcrypt.hashSync(newPassword, 10),
    req.user!.id,
  ]);
  res.json({ ok: true });
});

export default router;
