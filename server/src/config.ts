import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

// .env dosyası server/ klasöründedir (veya PTYP_ENV_FILE ile ayrı ortam dosyası verilebilir)
dotenv.config({ path: process.env.PTYP_ENV_FILE || path.join(__dirname, '..', '.env') });

// Geliştirme ortamı için bilinen (güvensiz) varsayılanlar — üretimde KULLANILAMAZ
export const DEV_JWT_SECRET = 'ptyp-dev-gizli-anahtar-degistirin';
export const DEV_ADMIN_PASSWORD = 'admin123';

export const isProduction = process.env.NODE_ENV === 'production';

/**
 * Proje dokümanları da fotoğraflarla aynı yükleme klasörüne (uploads/docs) yazılır;
 * böylece Docker'da tek birim (/app/server/uploads) hepsini kalıcı tutar. Eski kurulumlar
 * dokümanları depo kökündeki uploads/docs altında tutuyordu: yeni klasör yoksa ve eski
 * klasör varsa eskisi kullanılmaya devam eder.
 */
export function resolveDocsUploadDir(
  env: NodeJS.ProcessEnv = process.env,
  baseDir: string = __dirname,
  exists: (p: string) => boolean = fs.existsSync
): string {
  if (env.PTYP_UPLOAD_DIR) return path.join(env.PTYP_UPLOAD_DIR, 'docs');
  const current = path.join(baseDir, '..', 'uploads', 'docs');
  const legacy = path.join(baseDir, '..', '..', 'uploads', 'docs');
  return !exists(current) && exists(legacy) ? legacy : current;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  demoMode: process.env.DEMO_MODE === 'true',
  uploadsDir: process.env.PTYP_UPLOAD_DIR || path.join(__dirname, '..', 'uploads'),
  docsUploadDir: resolveDocsUploadDir(),
  db: {
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'ptyp_app',
    password: process.env.PGPASSWORD || '',
    database: process.env.PGDATABASE || 'ptyp',
  },
  jwtSecret: process.env.JWT_SECRET || DEV_JWT_SECRET,
  jwtExpires: process.env.JWT_EXPIRES || '12h',
  adminUsername: process.env.PTYP_ADMIN_USERNAME || 'admin',
  adminPassword: process.env.PTYP_ADMIN_PASSWORD || DEV_ADMIN_PASSWORD,
  // Giriş denemesi sınırı: pencere (dk) başına IP+kullanıcı adı için en fazla deneme
  loginRateWindowMin: Number(process.env.LOGIN_RATE_WINDOW_MIN || 15),
  loginRateMax: Number(process.env.LOGIN_RATE_MAX || 10),
  // Reverse proxy (nginx / panel) arkasında gerçek istemci IP'si için
  trustProxy: process.env.TRUST_PROXY ?? (isProduction ? '1' : ''),
  // Otomatik endeks çekme (TCMB EVDS — TÜİK endekslerinin resmi dağıtımı).
  // Ücretsiz anahtar: https://evds2.tcmb.gov.tr → kayıt → API anahtarı.
  evdsApiKey: process.env.EVDS_API_KEY || '',
  evdsSeriesTuie: process.env.EVDS_SERIES_TUFE || 'TP.FG.J0', // TÜFE (2003=100)
  evdsSeriesUfe: process.env.EVDS_SERIES_UFE || 'TP.TUFE1YI.T1', // Yİ-ÜFE (2003=100)
  // E-posta bildirimleri (SMTP_HOST boşsa e-posta kapalıdır; uygulama içi bildirimler yine çalışır)
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true', // 465 için true; 587 STARTTLS için false
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || process.env.SMTP_USER || '',
  },
  // Günlük e-posta özetinin gönderileceği saat (Europe/Istanbul, 0-23)
  notifyDigestHour: Number(process.env.NOTIFY_DIGEST_HOUR ?? 7),
  // Bildirim kurallarının yeniden değerlendirilme aralığı (dakika); 0 = zamanlayıcı kapalı
  notifyIntervalMin: Number(process.env.NOTIFY_INTERVAL_MIN ?? 15),
  // E-postadaki bağlantılar için uygulamanın genel adresi (örn. https://ptyp.firma.com)
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
  // Montaj rüzgar eşikleri (m/s, 10 m ortalama rüzgar; hamle için 1,5 katı uygulanır)
  windCautionMs: Number(process.env.WIND_CAUTION_MS ?? 8),
  windStopMs: Number(process.env.WIND_STOP_MS ?? 12),
  // Yapay zekâ asistanı sağlayıcısı: 'evren' (SSB EVREN LLM API) veya 'ollama' (yerel)
  // EVREN_API_KEY tanımlıysa ve LLM_PROVIDER açıkça belirtilmemişse otomatik 'evren' kullanılır.
  llmProvider: (
    process.env.LLM_PROVIDER || (process.env.EVREN_API_KEY ? 'evren' : 'ollama')
  ).trim().toLowerCase() as 'evren' | 'ollama',
  evrenBaseUrl: (process.env.EVREN_BASE_URL || 'https://evren-llmapi.ssyz.org.tr/v1').replace(/\/$/, ''),
  evrenApiKey: (process.env.EVREN_API_KEY || '').trim(),
  evrenAssistantModel: (process.env.EVREN_ASSISTANT_MODEL || 'gemma-4-31b').trim(),
  evrenPlanningModel: (process.env.EVREN_PLANNING_MODEL || 'deepseek-v4.1-flash').trim(),
  evrenThinking: process.env.EVREN_THINKING === 'true' || process.env.EVREN_THINKING === '1',
  // Yerel yapay zekâ asistanı (Ollama). ASSISTANT_MODEL boş = soru-cevap kapalı (özetler yine çalışır)
  ollamaUrl: (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, ''),
  assistantModel: (process.env.ASSISTANT_MODEL ?? 'ptyp-ai').trim(),
  assistantTimeoutMs: Number(process.env.ASSISTANT_TIMEOUT_SEC ?? 120) * 1000,
  // Saha fotoğrafında direk numara levhası okunup yüklendiği direkle karşılaştırılır (0 = kapalı)
  polePlateCheck: (process.env.POLE_PLATE_CHECK ?? '1') !== '0',
  // Hakediş defteri dış kanıtı (RFC 3161 zaman damgası). LEDGER_TSA_URL boş = kapalı.
  ledgerTsaUrl: process.env.LEDGER_TSA_URL ?? 'https://freetsa.org/tsr',
  // Günlük damgalama saati (Europe/Istanbul, 0-23; otomatik mühürden sonra olmalı); -1 = zamanlayıcı kapalı
  ledgerAnchorHour: Number(process.env.LEDGER_ANCHOR_HOUR ?? 1),
  // Damga e-postasının ek alıcıları (virgülle; örn. işveren / kontrol mühendisi)
  ledgerAnchorEmail: (process.env.LEDGER_ANCHOR_EMAIL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // Hakediş defteri: geçmiş günlerin otomatik mühürlenme saati (Europe/Istanbul, 0-23; -1 = kapalı)
  ledgerAutosealHour: Number(process.env.LEDGER_AUTOSEAL_HOUR ?? 0),
  // Master Key ile mühürden çıkarılan gün kaç saat düzeltmeye açık kalır
  ledgerUnsealGraceHours: Number(process.env.LEDGER_UNSEAL_GRACE_HOURS ?? 24),
};

/**
 * Güvenlik açısından kritik ayarları doğrular.
 * Üretimde (NODE_ENV=production) güvensiz varsayılanlarla açılışı REDDEDER;
 * geliştirmede yalnızca uyarı basar.
 */
export function validateConfig(): void {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!process.env.JWT_SECRET || process.env.JWT_SECRET === DEV_JWT_SECRET) {
    (isProduction ? errors : warnings).push(
      'JWT_SECRET ayarlı değil veya varsayılan değerde. Rastgele uzun bir değer üretin: ' +
        `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
    );
  } else if (process.env.JWT_SECRET.length < 32) {
    warnings.push('JWT_SECRET 32 karakterden kısa — daha uzun rastgele bir değer önerilir.');
  }

  if (process.env.PTYP_ADMIN_PASSWORD === DEV_ADMIN_PASSWORD) {
    warnings.push('PTYP_ADMIN_PASSWORD varsayılan değerde (admin123). Değiştirin.');
  }

  for (const w of warnings) console.warn('[PTYP] UYARI: ' + w);
  if (errors.length > 0) {
    for (const e of errors) console.error('[PTYP] HATA: ' + e);
    console.error('[PTYP] Üretim ortamında güvensiz ayarlarla başlatılmıyor. server/.env dosyasını düzeltin.');
    process.exit(1);
  }
}
