// Hakediş defteri dış kanıtı (zincir başı mühürleme).
//
// Günlük hakediş defteri zaten SHA-256 hash zinciridir; ancak veritabanına
// erişen biri tüm zinciri baştan hesaplayıp yeniden yazabilir. Bunu önlemek
// için zincirin başı (son kaydın özeti) her gün bağımsız bir zaman damgası
// otoritesine (RFC 3161 TSA) damgalatılır ve damga owner'lara / işverene
// e-postayla gönderilir. Damgalanmış bir zincir başı, o tarihten sonra
// geçmiş kayıtların değiştirilmediğinin PTYP'den bağımsız kanıtıdır.
import crypto from 'crypto';
import { pool } from './db';
import { config } from './config';
import { verifyLedgerChain, type LedgerChainRow } from './teias-ledger';
import { requestTimestamp, wrapTokenAsResp } from './tsa';
import { isMailEnabled, sendMail } from './mailer';
import { istanbulDate, istanbulHour, trDate } from './notifications';

export interface AnchorHead {
  project_id: number;
  anchor_date: string; // YYYY-MM-DD (Europe/Istanbul)
  head_entry_id: number;
  head_hash: string;
  entry_count: number;
}

/** Damgalanan metin. Bayt bayt aynı üretilmeli: openssl bu metnin özetini doğrular. */
export function anchorCanonical(h: AnchorHead): string {
  return ['PTYP-LEDGER-V1', h.project_id, h.anchor_date, h.head_entry_id, h.head_hash, h.entry_count].join('|');
}

export const anchorDigest = (canonical: string): Buffer => crypto.createHash('sha256').update(canonical, 'utf8').digest();

const CHAIN_COLUMNS = `id, project_id, work_date::text AS work_date, pole_idx, stage, poz_code,
  qty, unit_price, total_amount, entry_type, locked_by, prev_hash, entry_hash`;

async function loadChain(projectId: number, uptoId?: number): Promise<LedgerChainRow[]> {
  const { rows } = await pool.query(
    `SELECT ${CHAIN_COLUMNS} FROM daily_hakedis_ledger
     WHERE project_id = $1 AND ($2::int IS NULL OR id <= $2)
     ORDER BY id ASC`,
    [projectId, uptoId ?? null]
  );
  return rows;
}

export class AnchorError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export interface AnchorRow {
  id: number;
  project_id: number;
  anchor_date: string;
  head_entry_id: number;
  head_hash: string;
  entry_count: number;
  canonical: string;
  digest: string;
  tsa_url: string | null;
  tsa_gen_time: string | null;
  emailed_at: string | null;
  error: string | null;
  created_at: string;
}

const ANCHOR_COLUMNS = `id, project_id, anchor_date::text AS anchor_date, head_entry_id, head_hash, entry_count,
  canonical, digest, tsa_url, tsa_gen_time, emailed_at, error, created_at, (tsa_token IS NOT NULL) AS has_token`;

export async function listAnchors(projectId: number, limit = 60): Promise<AnchorRow[]> {
  const { rows } = await pool.query(
    `SELECT ${ANCHOR_COLUMNS} FROM ledger_anchors WHERE project_id = $1 ORDER BY id DESC LIMIT $2`,
    [projectId, limit]
  );
  return rows;
}

/** Son başarılı damganın zincir başı. */
async function lastAnchoredHead(projectId: number): Promise<number | null> {
  const { rows } = await pool.query(
    `SELECT head_entry_id FROM ledger_anchors
     WHERE project_id = $1 AND tsa_token IS NOT NULL ORDER BY id DESC LIMIT 1`,
    [projectId]
  );
  return rows[0] ? Number(rows[0].head_entry_id) : null;
}

export interface AnchorOutcome {
  status: 'anchored' | 'unchanged' | 'empty' | 'failed';
  anchor?: AnchorRow;
  error?: string;
}

/**
 * Projenin zincir başını damgalar. Zincir bozuksa damgalamaz (bozuk bir başı
 * kanıtlamak anlamsız) ve hatayı kaydeder. Son başarılı damgadan beri yeni kayıt
 * yoksa `force` olmadan bir şey yapmaz.
 */
export async function anchorProject(
  projectId: number,
  opts: { now?: Date; createdBy?: number | null; force?: boolean } = {}
): Promise<AnchorOutcome> {
  if (!config.ledgerTsaUrl) throw new AnchorError('Zaman damgası sunucusu (LEDGER_TSA_URL) tanımlı değil.');
  const now = opts.now ?? new Date();
  const chain = await loadChain(projectId);
  if (chain.length === 0) return { status: 'empty' };
  const tail = chain[chain.length - 1];
  if (!opts.force && (await lastAnchoredHead(projectId)) === Number(tail.id)) return { status: 'unchanged' };

  const head: AnchorHead = {
    project_id: projectId,
    anchor_date: istanbulDate(now),
    head_entry_id: Number(tail.id),
    head_hash: tail.entry_hash,
    entry_count: chain.length,
  };
  const canonical = anchorCanonical(head);
  const digest = anchorDigest(canonical);

  let token: Buffer | null = null;
  let genTime: string | null = null;
  let error: string | null = null;
  const check = verifyLedgerChain(chain);
  if (!check.valid) {
    error = `Zincir doğrulanamadı, damgalanmadı: ${check.reason}`;
  } else {
    try {
      const r = await requestTimestamp(config.ledgerTsaUrl, digest);
      token = r.token;
      genTime = r.genTime;
    } catch (e: any) {
      error = `Zaman damgası alınamadı: ${e?.message || e}`;
    }
  }

  const { rows } = await pool.query(
    `INSERT INTO ledger_anchors (project_id, anchor_date, head_entry_id, head_hash, entry_count,
       canonical, digest, tsa_url, tsa_token, tsa_gen_time, error, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING ${ANCHOR_COLUMNS}`,
    [
      projectId,
      head.anchor_date,
      head.head_entry_id,
      head.head_hash,
      head.entry_count,
      canonical,
      digest.toString('hex'),
      config.ledgerTsaUrl,
      token,
      genTime,
      error,
      opts.createdBy ?? null,
    ]
  );
  const anchor: AnchorRow = rows[0];
  if (error) {
    console.error(`[PTYP defter damgası] Proje #${projectId}: ${error}`);
    return { status: 'failed', anchor, error };
  }
  await emailAnchor(anchor, token!).catch((e) =>
    console.error(`[PTYP defter damgası] E-posta gönderilemedi (#${anchor.id}):`, e?.message)
  );
  return { status: 'anchored', anchor };
}

// ---------------------------------------------------------------- e-posta

async function anchorRecipients(): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT DISTINCT email FROM users WHERE role = 'owner' AND notify_email AND email <> ''`
  );
  return [...new Set([...rows.map((r) => String(r.email)), ...config.ledgerAnchorEmail])];
}

export function anchorFileBase(a: Pick<AnchorRow, 'project_id' | 'anchor_date' | 'id'>): string {
  return `ptyp-defter-p${a.project_id}-${a.anchor_date}-${a.id}`;
}

export function verifyInstructions(base: string): string {
  return [
    'Bağımsız doğrulama (OpenSSL):',
    `  openssl ts -verify -data ${base}.txt -in ${base}.tsr -CAfile tsa-ca.pem -untrusted tsa.crt`,
    'tsa-ca.pem ve tsa.crt, zaman damgası sunucusunun yayımladığı sertifikalardır',
    `(${config.ledgerTsaUrl}). Çıktıda "Verification: OK" görülmelidir.`,
  ].join('\n');
}

async function emailAnchor(a: AnchorRow, token: Buffer): Promise<void> {
  if (!isMailEnabled()) return;
  const to = await anchorRecipients();
  if (to.length === 0) return;
  const { rows } = await pool.query('SELECT name FROM projects WHERE id = $1', [a.project_id]);
  const projectName = rows[0]?.name || `Proje #${a.project_id}`;
  const base = anchorFileBase(a);
  const text = [
    `${projectName} — hakediş defteri ${trDate(a.anchor_date)} tarihli zaman damgası`,
    '',
    `Kayıt sayısı : ${a.entry_count}`,
    `Son kayıt    : #${a.head_entry_id}`,
    `Zincir başı  : ${a.head_hash}`,
    `SHA-256      : ${a.digest}`,
    `Damga zamanı : ${a.tsa_gen_time ? new Date(a.tsa_gen_time).toISOString() : '-'}`,
    '',
    'Bu e-postayı saklayın. Ekteki damga, defterin bu tarihe kadarki kayıtlarının',
    'sonradan değiştirilmediğini PTYP\'den bağımsız olarak kanıtlar.',
    '',
    verifyInstructions(base),
  ].join('\n');
  await sendMail({
    bcc: to,
    subject: `PTYP · ${projectName} · Hakediş defteri damgası ${trDate(a.anchor_date)}`,
    text,
    attachments: [
      { filename: `${base}.txt`, content: a.canonical, contentType: 'text/plain' },
      { filename: `${base}.tsr`, content: wrapTokenAsResp(token), contentType: 'application/timestamp-reply' },
    ],
  });
  await pool.query('UPDATE ledger_anchors SET emailed_at = now() WHERE id = $1', [a.id]);
}

// ---------------------------------------------------------------- doğrulama

export interface AnchorVerification {
  valid: boolean;
  checks: { label: string; ok: boolean; detail?: string }[];
}

/**
 * Damgayı bugünkü defterle karşılaştırır: zincir damgalanan başa kadar sağlam mı,
 * baş özeti ve kayıt sayısı aynı mı, damgalanan metin ve özet tutarlı mı,
 * TSA token'ı bu özeti içeriyor mu. (TSA imzası için openssl kullanılır.)
 */
export async function verifyAnchor(projectId: number, anchorId: number): Promise<AnchorVerification> {
  const { rows } = await pool.query(
    `SELECT ${ANCHOR_COLUMNS}, tsa_token FROM ledger_anchors WHERE id = $1 AND project_id = $2`,
    [anchorId, projectId]
  );
  const a = rows[0];
  if (!a) throw new AnchorError('Damga bulunamadı.', 404);
  if (!a.tsa_token) throw new AnchorError('Bu kayıt başarısız bir damgalama denemesi; doğrulanacak token yok.');

  const chain = await loadChain(projectId, Number(a.head_entry_id));
  const chainCheck = verifyLedgerChain(chain);
  const tail = chain[chain.length - 1];
  const canonical = anchorCanonical({
    project_id: projectId,
    anchor_date: a.anchor_date,
    head_entry_id: Number(a.head_entry_id),
    head_hash: a.head_hash,
    entry_count: Number(a.entry_count),
  });
  const digest = anchorDigest(canonical);
  const checks = [
    { label: 'Defter zinciri damgalanan kayda kadar sağlam', ok: chainCheck.valid, detail: chainCheck.reason || undefined },
    {
      label: 'Son kayıt hâlâ mevcut ve özeti aynı',
      ok: !!tail && Number(tail.id) === Number(a.head_entry_id) && tail.entry_hash === a.head_hash,
      detail: tail ? `Bugünkü özet: ${tail.entry_hash}` : 'Kayıt silinmiş.',
    },
    {
      label: 'Kayıt sayısı aynı',
      ok: chain.length === Number(a.entry_count),
      detail: `Damgada ${a.entry_count}, bugün ${chain.length}`,
    },
    { label: 'Damgalanan metin ve özet tutarlı', ok: canonical === a.canonical && digest.toString('hex') === a.digest },
    { label: 'Zaman damgası bu özeti içeriyor', ok: Buffer.from(a.tsa_token).includes(digest) },
  ];
  return { valid: checks.every((c) => c.ok), checks };
}

export async function anchorFiles(projectId: number, anchorId: number) {
  const { rows } = await pool.query(
    `SELECT id, project_id, anchor_date::text AS anchor_date, canonical, tsa_token
     FROM ledger_anchors WHERE id = $1 AND project_id = $2`,
    [anchorId, projectId]
  );
  const a = rows[0];
  if (!a || !a.tsa_token) throw new AnchorError('Damga bulunamadı.', 404);
  return { base: anchorFileBase(a), canonical: String(a.canonical), tsr: wrapTokenAsResp(Buffer.from(a.tsa_token)) };
}

// ---------------------------------------------------------------- zamanlayıcı

/**
 * Günde bir kez (LEDGER_ANCHOR_HOUR'dan sonra) bugün henüz denenmemiş ve
 * zincir başı değişmiş projeleri damgalar. Advisory lock ile tek süreç çalışır.
 */
export async function ledgerAnchorTick(now = new Date()): Promise<AnchorOutcome[]> {
  if (!config.ledgerTsaUrl || config.ledgerAnchorHour < 0 || istanbulHour(now) < config.ledgerAnchorHour) return [];
  const c = await pool.connect();
  try {
    const lock = await c.query(`SELECT pg_try_advisory_lock(hashtext('ptyp_ledger_anchor')) AS ok`);
    if (!lock.rows[0].ok) return [];
    try {
      const today = istanbulDate(now);
      const { rows } = await c.query(
        `SELECT h.project_id FROM (
           SELECT project_id, max(id) AS head FROM daily_hakedis_ledger GROUP BY project_id
         ) h
         WHERE NOT EXISTS (SELECT 1 FROM ledger_anchors a WHERE a.project_id = h.project_id AND a.anchor_date = $1)
           AND h.head IS DISTINCT FROM (
             SELECT a.head_entry_id FROM ledger_anchors a
             WHERE a.project_id = h.project_id AND a.tsa_token IS NOT NULL ORDER BY a.id DESC LIMIT 1
           )
         ORDER BY h.project_id`,
        [today]
      );
      const out: AnchorOutcome[] = [];
      for (const r of rows) {
        try {
          out.push(await anchorProject(Number(r.project_id), { now }));
        } catch (e: any) {
          console.error(`[PTYP defter damgası] Proje #${r.project_id}:`, e?.message);
        }
      }
      return out;
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('ptyp_ledger_anchor'))`).catch(() => {});
    }
  } finally {
    c.release();
  }
}

let timer: NodeJS.Timeout | null = null;

export function startLedgerAnchorScheduler(): void {
  if (timer || !config.ledgerTsaUrl || config.ledgerAnchorHour < 0) return;
  const run = () => void ledgerAnchorTick().catch((e) => console.error('[PTYP defter damgası]', e?.message));
  setTimeout(run, 20_000).unref();
  timer = setInterval(run, 10 * 60_000);
  timer.unref();
}
