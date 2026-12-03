import type { Express, NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { config } from './config';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function stripDangerousKeys(obj: unknown, depth = 0): void {
  if (!obj || typeof obj !== 'object' || depth > 12) return;
  if (Array.isArray(obj)) {
    for (const item of obj) stripDangerousKeys(item, depth + 1);
    return;
  }
  const rec = obj as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (DANGEROUS_KEYS.has(key)) {
      delete rec[key];
    } else {
      stripDangerousKeys(rec[key], depth + 1);
    }
  }
}

/**
 * Temel HTTP güvenlik katmanı: güvenlik başlıkları (CSP, Permissions-Policy),
 * Node.js Brotli (CVE-2026-111497) / sıkıştırılmış gövde engeli, Prototype Pollution koruması
 * ve kaba kuvvet / kötüye kullanım sınırları.
 */
export function applySecurity(app: Express): void {
  // Proxy arkasında req.ip'nin gerçek istemci IP'si olması için (rate-limit anahtarı)
  if (config.trustProxy) {
    const n = Number(config.trustProxy);
    app.set('trust proxy', Number.isFinite(n) ? n : config.trustProxy);
  }
  app.disable('x-powered-by');

  // Defense-in-depth: CVE-2026-111497 (Node.js Brotli decoder RCE) ve body-parser sıkıştırılmış
  // gövde DoS saldırılarına karşı istemciden gelen Brotli sıkıştırmalı gövdeleri reddet
  app.use((req: Request, res: Response, next: NextFunction) => {
    const ce = String(req.headers['content-encoding'] || '').toLowerCase();
    if (ce.split(',').some((p) => p.trim() === 'br' || p.trim() === 'brotli')) {
      return res.status(415).json({ error: 'Brotli içerik kodlaması desteklenmiyor.' });
    }
    next();
  });

  app.use(
    helmet({
      // Chromium / WebView XSS ve UXSS zafiyetlerine karşı derinlemesine savunma (CSP)
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: [
            "'self'",
            'https://unpkg.com',
            "'sha256-KK+J48E/UU3p79feRKJbSQDXsuTNq7uqo7kS9CF0cLE='",
          ],
          styleSrc: [
            "'self'",
            "'unsafe-inline'",
            'https://fonts.googleapis.com',
            'https://unpkg.com',
          ],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
          connectSrc: ["'self'", 'https:'],
          objectSrc: ["'none'"],
          baseUri: ["'none'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
          upgradeInsecureRequests: null,
        },
      },
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      // HSTS yalnızca HTTPS sonlandıran proxy'de ayarlanmalı (LAN'da http kullanılıyor)
      strictTransportSecurity: false,
    })
  );

  // Tarayıcı / Chromium WebView API kısıtlaması (yalnızca saha kamera ve GPS'e izin ver)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader(
      'Permissions-Policy',
      'camera=(self), geolocation=(self), microphone=(), usb=(), payment=(), interest-cohort=()'
    );
    next();
  });
}

/**
 * Prototype Pollution savunması: JSON gövdesindeki __proto__, constructor, prototype
 * anahtarlarını temizler (express.json()'dan hemen sonra bağlanır).
 * Not: Express 5'te req.query her erişimde yeniden ayrıştırılan bir getter'dır ve
 * varsayılan "simple" ayrıştırıcı iç içe nesne üretmez; bu yüzden yalnızca gövde temizlenir.
 */
export function sanitizeRequestKeys(req: Request, _res: Response, next: NextFunction): void {
  stripDangerousKeys(req.body);
  next();
}

const tooMany = (msg: string) => ({ error: msg });

/** Giriş denemeleri: IP + kullanıcı adı başına; başarılı girişler sayılmaz. */
export const loginLimiter = rateLimit({
  windowMs: config.loginRateWindowMin * 60 * 1000,
  limit: config.loginRateMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req: Request) => {
    const user = String(req.body?.username || '').trim().toLowerCase();
    return `${ipKeyGenerator(req.ip || '')}|${user}`;
  },
  message: tooMany(
    `Çok fazla başarısız giriş denemesi. Lütfen ${config.loginRateWindowMin} dakika sonra tekrar deneyin.`
  ),
});

/** Hassas işlemler (Master Key doğrulama, şifre değiştirme): 15 dk içinde en fazla 5 deneme. */
export const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    const uid = (req as Request & { user?: { id?: number } }).user?.id ?? 'anon';
    return `${ipKeyGenerator(req.ip || '')}|u:${uid}`;
  },
  message: tooMany('Çok fazla hassas işlem denemesi. Lütfen 15 dakika sonra tekrar deneyin.'),
});

/** Halka açık uçlar (satıcı teklif yükleme): IP başına. */
export const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: tooMany('Çok fazla istek gönderildi. Lütfen biraz sonra tekrar deneyin.'),
});
