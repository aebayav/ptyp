// Bildirim motoru: veritabanındaki durumdan uyarı üretir, `notifications` tablosuyla
// eşitler (dedupe_key ile tekil) ve her sabah owner'lara e-posta özeti gönderir.
//
// Kurallar (hepsi proje bazlı, tekrar değerlendirildiğinde güncellenir / çözülür):
//   late_tasks       — bitiş tarihi geçmiş, tamamlanmamış görevler
//   cert_expiring    — 30 gün içinde dolan / dolmuş İSG sertifikaları
//   ledger_unsealed  — geçmiş günlerde mühürlenmemiş günlük hakediş defteri kayıtları
//   stock_low        — keşfe göre kritik / tükenmiş / eksiye düşmüş stok
//   photo_review     — elle onay bekleyen saha fotoğrafları
//   quote_deadline   — son teklif tarihine 24 saatten az kalan, teklifsiz satıcılar
//   saha_requests    — 2 günden uzun süredir açık saha malzeme talepleri
import crypto from 'crypto';
import { pool } from './db';
import { config } from './config';
import { lateTaskSql } from './late-filter';
import { buildStockSummary } from './routes/stock';
import { isMailEnabled, sendMail } from './mailer';
import { addDays, projectWeather, todayIstanbul } from './weather';
import { deadlineClosesAt } from './quote-deadline';

export type Severity = 'info' | 'warning' | 'critical';

export interface Alert {
  key: string;
  kind: string;
  severity: Severity;
  project_id: number | null;
  supplier_id?: number | null;
  title: string;
  body: string;
  link: string;
}

interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
}

export const CERT_WARN_DAYS = 30;
export const SAHA_REQUEST_STALE_DAYS = 2;

const TZ = 'Europe/Istanbul';

/** İstanbul saatine göre takvim günü (YYYY-MM-DD). */
export function istanbulDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** İstanbul saatine göre saat (0-23). */
export function istanbulHour(d = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(d));
}

export function trDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return y && m && d ? `${d}.${m}.${y}` : String(iso);
}

const contentHash = (a: Alert) =>
  crypto.createHash('sha256').update(`${a.severity}|${a.title}|${a.body}`).digest('hex').slice(0, 32);

// ---------------------------------------------------------------- kurallar

async function lateTasks(db: Queryable): Promise<Alert[]> {
  const { rows } = await db.query(`
    SELECT w.project_id, p.name AS project_name, COUNT(*)::int AS c, MIN(t.due_date)::text AS oldest
    FROM tasks t
    JOIN work_groups w ON w.id = t.work_group_id
    JOIN projects p ON p.id = w.project_id
    WHERE ${lateTaskSql('t')}
    GROUP BY w.project_id, p.name`);
  return rows.map((r) => ({
    key: `late_tasks:p${r.project_id}`,
    kind: 'late_tasks',
    severity: r.c >= 5 ? 'critical' : 'warning',
    project_id: r.project_id,
    title: `${r.project_name}: ${r.c} gecikmiş görev`,
    body: `En eski bitiş tarihi ${trDate(r.oldest)}. İş takibinden durumlarını güncelleyin.`,
    link: '/is-takibi',
  }));
}

async function certExpiring(db: Queryable): Promise<Alert[]> {
  const { rows } = await db.query(
    `SELECT c.id, c.person_name, c.cert_type, c.expiry_date::text AS expiry, c.project_id,
            COALESCE(p.name, 'Genel') AS project_name,
            (c.expiry_date < CURRENT_DATE) AS expired,
            (c.expiry_date - CURRENT_DATE)::int AS days_left
     FROM certifications c
     LEFT JOIN projects p ON p.id = c.project_id
     WHERE c.expiry_date IS NOT NULL AND c.expiry_date <= CURRENT_DATE + $1::int`,
    [CERT_WARN_DAYS]
  );
  return rows.map((r) => ({
    key: `cert:${r.id}:${r.expired ? 'expired' : 'soon'}`,
    kind: 'cert_expiring',
    severity: r.expired ? 'critical' : 'warning',
    project_id: r.project_id,
    title: r.expired
      ? `${r.person_name} — ${r.cert_type} sertifikasının süresi doldu`
      : `${r.person_name} — ${r.cert_type} sertifikası ${r.days_left} gün içinde doluyor`,
    body: `${r.project_name} · Bitiş: ${trDate(r.expiry)}. Süresi dolan sertifikayla sahada çalışılmamalı.`,
    link: '/isg',
  }));
}

async function ledgerUnsealed(db: Queryable): Promise<Alert[]> {
  const { rows } = await db.query(`
    SELECT l.project_id, p.name AS project_name,
           COUNT(DISTINCT l.work_date)::int AS days, MIN(l.work_date)::text AS oldest,
           COALESCE(SUM(l.total_amount), 0)::float AS amount
    FROM daily_hakedis_ledger l
    JOIN projects p ON p.id = l.project_id
    WHERE NOT l.day_sealed AND l.work_date < CURRENT_DATE
    GROUP BY l.project_id, p.name`);
  return rows.map((r) => ({
    key: `ledger_unsealed:p${r.project_id}`,
    kind: 'ledger_unsealed',
    severity: r.days >= 3 ? 'critical' : 'warning',
    project_id: r.project_id,
    title: `${r.project_name}: ${r.days} günün hakediş defteri mühürlenmedi`,
    body: `İlk mühürsüz gün ${trDate(r.oldest)}. Tutar: ${formatTl(r.amount)}. Aylık hakediş öncesi günleri mühürleyin.`,
    link: '/hakedisler',
  }));
}

async function stockLow(db: Queryable): Promise<Alert[]> {
  const projects = await db.query(`
    SELECT DISTINCT sm.project_id, p.name AS project_name
    FROM stock_movements sm JOIN projects p ON p.id = sm.project_id`);
  if (projects.rows.length === 0) return [];
  const { rows: matRows } = await db.query('SELECT id, name, code, unit, spec, target_price FROM materials');
  const alerts: Alert[] = [];
  for (const pr of projects.rows) {
    const [mov, kesif] = await Promise.all([
      db.query(
        `SELECT material_id,
                SUM(qty) FILTER (WHERE movement_type = 'giris')::float AS total_in,
                SUM(qty) FILTER (WHERE movement_type IN ('sevk','sarfiyat'))::float AS total_out
         FROM stock_movements WHERE project_id = $1 GROUP BY material_id`,
        [pr.project_id]
      ),
      db.query('SELECT item_name, SUM(qty)::float AS qty FROM kesif_items WHERE project_id = $1 GROUP BY item_name', [
        pr.project_id,
      ]),
    ]);
    const bad = buildStockSummary(matRows, mov.rows, kesif.rows).filter((s) =>
      ['deficit', 'depleted', 'critical'].includes(s.stock_status)
    );
    if (bad.length === 0) continue;
    const names = bad
      .slice(0, 5)
      .map((s) => `${s.name} (${s.remaining} ${s.unit})`)
      .join(', ');
    alerts.push({
      key: `stock_low:p${pr.project_id}`,
      kind: 'stock_low',
      severity: bad.some((s) => s.stock_status === 'deficit' || s.stock_status === 'depleted') ? 'critical' : 'warning',
      project_id: pr.project_id,
      title: `${pr.project_name}: ${bad.length} malzemede stok kritik`,
      body: names + (bad.length > 5 ? ` ve ${bad.length - 5} kalem daha` : ''),
      link: '/depo',
    });
  }
  return alerts;
}

async function photoReview(db: Queryable): Promise<Alert[]> {
  const { rows } = await db.query(`
    SELECT ph.project_id, p.name AS project_name, COUNT(*)::int AS c
    FROM pole_photos ph JOIN projects p ON p.id = ph.project_id
    WHERE ph.decision_status = 'needs_review'
    GROUP BY ph.project_id, p.name`);
  return rows.map((r) => ({
    key: `photo_review:p${r.project_id}`,
    kind: 'photo_review',
    severity: 'info',
    project_id: r.project_id,
    title: `${r.project_name}: ${r.c} saha fotoğrafı onay bekliyor`,
    body: 'Otomatik doğrulamadan geçemeyen fotoğraflar hakedişe yansımadan önce elle onaylanmalı.',
    link: '/saha',
  }));
}

async function sahaRequests(db: Queryable): Promise<Alert[]> {
  const { rows } = await db.query(
    `SELECT r.project_id, p.name AS project_name, COUNT(*)::int AS c, MIN(r.created_at)::date::text AS oldest
     FROM saha_requests r JOIN projects p ON p.id = r.project_id
     WHERE r.status = 'open' AND r.created_at < now() - ($1::int * interval '1 day')
     GROUP BY r.project_id, p.name`,
    [SAHA_REQUEST_STALE_DAYS]
  );
  return rows.map((r) => ({
    key: `saha_requests:p${r.project_id}`,
    kind: 'saha_requests',
    severity: 'warning',
    project_id: r.project_id,
    title: `${r.project_name}: ${r.c} saha malzeme talebi bekliyor`,
    body: `En eski talep ${trDate(r.oldest)} tarihli.`,
    link: '/depo',
  }));
}

// Önümüzdeki 3 günde montajı durduracak / dikkat gerektiren rüzgar (Open-Meteo tahmini)
async function windForecast(db: Queryable): Promise<Alert[]> {
  const { rows } = await db.query(`
    SELECT p.id, p.name FROM projects p
    WHERE EXISTS (SELECT 1 FROM poles WHERE project_id = p.id)`);
  const alerts: Alert[] = [];
  const start = todayIstanbul();
  for (const p of rows) {
    const days = await projectWeather(p.id, start, addDays(start, 2));
    const risky = days.filter((d) => d.wind_risk !== 'ok');
    if (risky.length === 0) continue;
    const stop = risky.some((d) => d.wind_risk === 'stop');
    const detail = risky
      .map((d) => `${trDate(d.date)}: rüzgar ${d.wind_max_ms ?? '?'} m/s, hamle ${d.gust_max_ms ?? '?'} m/s`)
      .join(' · ');
    alerts.push({
      key: `wind:p${p.id}`,
      kind: 'wind_forecast',
      severity: stop ? 'critical' : 'warning',
      project_id: p.id,
      title: `${p.name}: ${stop ? 'montaj için tehlikeli rüzgar bekleniyor' : 'kuvvetli rüzgar bekleniyor'}`,
      body: `${detail}. Direk dikimi ve vinç operasyonlarını planlarken dikkate alın.`,
      link: '/gunluk-raporlar',
    });
  }
  return alerts;
}

/** İşverenin / kontrol mühendisinin itiraz ettiği ve henüz değişmemiş kayıtlar. */
async function inspectionObjections(db: Queryable): Promise<Alert[]> {
  const { rows } = await db.query(`
    SELECT d.project_id, p.name AS project_name, COUNT(*)::int AS c, MIN(d.created_at) AS since,
           (array_agg(d.target_type || ':' || d.target_ref ORDER BY d.id))[1] AS first_ref
    FROM (
      SELECT DISTINCT ON (project_id, target_type, target_ref) *
      FROM inspection_decisions ORDER BY project_id, target_type, target_ref, id DESC
    ) d
    JOIN projects p ON p.id = d.project_id
    WHERE d.decision = 'objected'
    GROUP BY d.project_id, p.name`);
  return rows.map((r) => {
    const [type, ref] = String(r.first_ref).split(':');
    const what = type === 'ledger_day' ? `${trDate(ref)} günü` : 'aylık hakediş';
    return {
      key: `inspection_objection:p${r.project_id}`,
      kind: 'inspection_objection',
      severity: 'critical' as Severity,
      project_id: r.project_id,
      title: `${r.project_name}: işveren ${r.c} kayda itiraz etti`,
      body: `İlk itiraz: ${what}. Kaydı düzeltin veya gerekçeyle yeniden onaya sunun.`,
      link: '/denetim',
    };
  });
}

async function quoteDeadline(db: Queryable): Promise<Alert[]> {
  const { rows } = await db.query(`
    SELECT m.id AS mid, m.name, s.id AS sid,
           to_char(m.quote_deadline AT TIME ZONE 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI') AS dl
    FROM materials m
    CROSS JOIN suppliers s
    WHERE m.status = 'open'
      AND ${deadlineClosesAt('m')} > now() AND ${deadlineClosesAt('m')} <= now() + interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.material_id = m.id AND q.supplier_id = s.id)
    ORDER BY m.id, s.id`);
  return rows.map((r) => ({
    key: `quote_deadline:m${r.mid}:s${r.sid}`,
    kind: 'quote_deadline',
    severity: 'warning' as Severity,
    project_id: null,
    supplier_id: r.sid,
    title: `"${r.name}" için son teklif: ${r.dl}`,
    body: 'Henüz teklif vermediniz.',
    link: '/malzemeler',
  }));
}

export const RULES: Record<string, (db: Queryable) => Promise<Alert[]>> = {
  late_tasks: lateTasks,
  cert_expiring: certExpiring,
  ledger_unsealed: ledgerUnsealed,
  stock_low: stockLow,
  photo_review: photoReview,
  saha_requests: sahaRequests,
  wind_forecast: windForecast,
  inspection_objection: inspectionObjections,
  quote_deadline: quoteDeadline,
};

/** Tüm kuralları çalıştırır; bir kural hata verirse diğerleri yine değerlendirilir. */
export async function collectAlerts(db: Queryable = pool): Promise<{ alerts: Alert[]; failed: string[] }> {
  const alerts: Alert[] = [];
  const failed: string[] = [];
  for (const [name, rule] of Object.entries(RULES)) {
    try {
      alerts.push(...(await rule(db)));
    } catch (e: any) {
      failed.push(name);
      console.error(`[PTYP bildirim] "${name}" kuralı başarısız:`, e?.message);
    }
  }
  return { alerts, failed };
}

// ---------------------------------------------------------------- eşitleme

/**
 * Üretilen uyarıları tabloyla eşitler: yeni olanları ekler, içeriği değişenleri günceller
 * (okundu bilgisi sıfırlanır, böylece kötüleşen durum yeniden dikkat çeker), artık
 * üretilmeyenleri çözüldü olarak işaretler. Başarısız kuralların kayıtlarına dokunulmaz.
 */
export async function syncNotifications(): Promise<{ open: number; created: number; resolved: number }> {
  const { alerts, failed } = await collectAlerts();
  const client = await pool.connect();
  let created = 0;
  try {
    await client.query('BEGIN');
    for (const a of alerts) {
      const hash = contentHash(a);
      const r = await client.query(
        `INSERT INTO notifications (dedupe_key, kind, severity, project_id, title, body, link, content_hash, supplier_id, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'rule')
         ON CONFLICT (dedupe_key) DO UPDATE
           SET severity = EXCLUDED.severity, title = EXCLUDED.title, body = EXCLUDED.body,
               link = EXCLUDED.link, content_hash = EXCLUDED.content_hash, updated_at = now(),
               resolved_at = NULL
           WHERE notifications.content_hash IS DISTINCT FROM EXCLUDED.content_hash
              OR notifications.resolved_at IS NOT NULL
         RETURNING id, (xmax = 0) AS inserted`,
        [a.key, a.kind, a.severity, a.project_id, a.title, a.body, a.link, hash, a.supplier_id ?? null]
      );
      if (r.rowCount) {
        if (r.rows[0].inserted) created++;
        else await client.query('DELETE FROM notification_reads WHERE notification_id = $1', [r.rows[0].id]);
      }
    }
    const keys = alerts.map((a) => a.key);
    const res = await client.query(
      `UPDATE notifications SET resolved_at = now()
       WHERE resolved_at IS NULL AND source = 'rule' AND NOT (dedupe_key = ANY($1::text[])) AND NOT (kind = ANY($2::text[]))`,
      [keys, failed]
    );
    // Olay bildirimleri kural motoruyla çözülmez; yalnızca 30 günden eskileri kapatılır
    await client.query(
      `UPDATE notifications SET resolved_at = now()
       WHERE source = 'event' AND resolved_at IS NULL AND created_at < now() - interval '30 days'`
    );
    await client.query('COMMIT');
    return { open: alerts.length, created, resolved: res.rowCount ?? 0 };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------- e-posta özeti

function formatTl(n: number): string {
  return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 }).format(n || 0);
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
const SEVERITY_LABEL: Record<Severity, string> = { critical: 'Kritik', warning: 'Uyarı', info: 'Bilgi' };
const SEVERITY_COLOR: Record<Severity, string> = { critical: '#b42318', warning: '#b54708', info: '#175cd3' };

export interface DigestItem {
  severity: Severity;
  title: string;
  body: string;
  link: string;
}

/** Günlük özet e-postasının konu, düz metin ve HTML gövdesi. */
export function buildDigestEmail(items: DigestItem[], date: string, baseUrl = config.publicBaseUrl) {
  const sorted = [...items].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const critical = sorted.filter((i) => i.severity === 'critical').length;
  const subject =
    `PTYP günlük özet ${trDate(date)}: ${sorted.length} uyarı` + (critical ? ` (${critical} kritik)` : '');
  const url = (link: string) => (baseUrl ? `${baseUrl}${link}` : '');

  const text = [
    `PTYP günlük özet — ${trDate(date)}`,
    '',
    ...sorted.map((i) => `[${SEVERITY_LABEL[i.severity]}] ${i.title}\n  ${i.body}${url(i.link) ? `\n  ${url(i.link)}` : ''}`),
    '',
    'Bu e-postayı almak istemiyorsanız yöneticinizden bildirim ayarınızı kapatmasını isteyin.',
  ].join('\n');

  const rowsHtml = sorted
    .map((i) => {
      const href = url(i.link);
      const title = href ? `<a href="${escapeHtml(href)}" style="color:#101828">${escapeHtml(i.title)}</a>` : escapeHtml(i.title);
      return `<tr><td style="padding:10px 12px;border-bottom:1px solid #eaecf0;vertical-align:top">
        <span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;color:#fff;background:${SEVERITY_COLOR[i.severity]}">${SEVERITY_LABEL[i.severity]}</span>
      </td><td style="padding:10px 12px;border-bottom:1px solid #eaecf0">
        <div style="font-weight:600">${title}</div>
        <div style="color:#475467;font-size:14px;margin-top:2px">${escapeHtml(i.body)}</div>
      </td></tr>`;
    })
    .join('');
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#101828;margin:0;padding:24px;background:#f9fafb">
  <div style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #eaecf0;border-radius:8px">
    <div style="padding:16px 20px;border-bottom:1px solid #eaecf0"><strong>PTYP günlük özet</strong> · ${trDate(date)}</div>
    <table style="width:100%;border-collapse:collapse">${rowsHtml}</table>
    <div style="padding:12px 20px;color:#667085;font-size:12px">Bu e-postayı almak istemiyorsanız yöneticinizden bildirim ayarınızı kapatmasını isteyin.</div>
  </div></body></html>`;
  return { subject, text, html };
}

/** E-posta alacak owner'lar (adresi tanımlı ve bildirimi açık olanlar). */
async function digestRecipients(): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT DISTINCT email FROM users WHERE role = 'owner' AND notify_email AND email <> '' ORDER BY email`
  );
  return rows.map((r) => r.email);
}

/**
 * Günün özetini bir kez gönderir. Birden fazla süreç/instance aynı anda denese de
 * `notification_digests` birincil anahtarı yalnızca birinin göndermesine izin verir.
 */
export async function sendDailyDigest(now = new Date()): Promise<{ sent: boolean; reason?: string }> {
  if (!isMailEnabled()) return { sent: false, reason: 'smtp_disabled' };
  const date = istanbulDate(now);
  const claim = await pool.query(
    'INSERT INTO notification_digests (digest_date) VALUES ($1) ON CONFLICT DO NOTHING RETURNING digest_date',
    [date]
  );
  if (claim.rowCount === 0) return { sent: false, reason: 'already_sent' };

  try {
    const { rows } = await pool.query(
      `SELECT severity, title, body, link FROM notifications WHERE resolved_at IS NULL AND supplier_id IS NULL`
    );
    const recipients = await digestRecipients();
    if (rows.length === 0 || recipients.length === 0) {
      await pool.query('UPDATE notification_digests SET alert_count = $2 WHERE digest_date = $1', [date, rows.length]);
      return { sent: false, reason: rows.length === 0 ? 'no_alerts' : 'no_recipients' };
    }
    const mail = buildDigestEmail(rows, date);
    // Alıcılar birbirini görmesin diye BCC
    await sendMail({ bcc: recipients, ...mail });
    await pool.query('UPDATE notification_digests SET recipients = $2, alert_count = $3 WHERE digest_date = $1', [
      date,
      recipients.length,
      rows.length,
    ]);
    return { sent: true };
  } catch (e: any) {
    // Başarısız gönderimi kaydı silerek bir sonraki turda yeniden dene
    await pool.query('DELETE FROM notification_digests WHERE digest_date = $1', [date]).catch(() => {});
    console.error('[PTYP bildirim] Günlük özet gönderilemedi:', e?.message);
    return { sent: false, reason: 'error' };
  }
}

// ---------------------------------------------------------------- zamanlayıcı

let timer: NodeJS.Timeout | null = null;

export async function notificationTick(now = new Date()): Promise<void> {
  try {
    await syncNotifications();
    if (istanbulHour(now) >= config.notifyDigestHour) await sendDailyDigest(now);
  } catch (e: any) {
    console.error('[PTYP bildirim] Değerlendirme başarısız:', e?.message);
  }
}

export function startNotificationScheduler(): void {
  if (timer || !(config.notifyIntervalMin > 0)) return;
  // Açılışta bir kez (migrasyonlardan sonra), sonra periyodik
  setTimeout(() => void notificationTick(), 5_000).unref();
  timer = setInterval(() => void notificationTick(), config.notifyIntervalMin * 60_000);
  timer.unref();
}
