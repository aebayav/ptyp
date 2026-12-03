import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config';
import { pool } from './db';

export type Role = 'owner' | 'supplier' | 'field' | 'subcontractor' | 'inspector';

export interface AuthedUser {
  id: number;
  username: string;
  role: Role;
  supplier_id: number | null;
  subcontractor_id: number | null;
}

export interface AuthedRequest extends Request {
  user?: AuthedUser;
}

interface TokenPayload {
  uid: number;
  /** users.token_version; eski (tv'siz) token'lar 1 kabul edilir */
  tv?: number;
}

/**
 * Oturum token'ı üretir. token_version gömülür: şifre değişimi, yönetici sıfırlaması
 * veya "tüm oturumları kapat" bu sayıyı artırır ve önceki token'ları geçersiz kılar.
 */
export function signToken(user: { id: number; token_version?: number | null }): string {
  return jwt.sign({ uid: user.id, tv: user.token_version ?? 1 } satisfies TokenPayload, config.jwtSecret, {
    expiresIn: config.jwtExpires as jwt.SignOptions['expiresIn'],
  });
}

/** Kullanıcının tüm mevcut token'larını geçersiz kılar; yeni sürümü döner. */
export async function revokeUserTokens(userId: number): Promise<number | null> {
  const r = await pool.query(
    'UPDATE users SET token_version = token_version + 1 WHERE id = $1 RETURNING token_version',
    [userId]
  );
  return r.rowCount ? Number(r.rows[0].token_version) : null;
}

// Kimlik doğrulama: Bearer token doğrulanır, kullanıcı DB'den tazelenir
// (silinmiş/rolü değişmiş kullanıcılar anında etkilenir)
export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) {
    res.status(401).json({ error: 'Oturum bulunamadı. Lütfen giriş yapın.' });
    return;
  }
  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, config.jwtSecret) as TokenPayload;
  } catch {
    res.status(401).json({ error: 'Oturum süresi doldu veya geçersiz. Lütfen tekrar giriş yapın.' });
    return;
  }
  const r = await pool.query(
    'SELECT id, username, role, supplier_id, subcontractor_id, token_version FROM users WHERE id = $1',
    [payload.uid]
  );
  if (r.rowCount === 0) {
    res.status(401).json({ error: 'Kullanıcı hesabı bulunamadı.' });
    return;
  }
  const { token_version, ...user } = r.rows[0];
  if ((payload.tv ?? 1) !== Number(token_version)) {
    res.status(401).json({ error: 'Oturumunuz sonlandırıldı (şifre değişmiş olabilir). Lütfen tekrar giriş yapın.' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Bu işlem için yetkiniz yok.' });
      return;
    }
    next();
  };
}
