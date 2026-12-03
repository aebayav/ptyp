// Günlük hakediş defteri otomatik mühürleme: geçmiş günlerde mühürsüz kalan kayıtlar
// her gün LEDGER_AUTOSEAL_HOUR (Europe/Istanbul, varsayılan 0 = gece yarısı) saatinden
// sonra sistem tarafından mühürlenir (day_sealed_by = NULL → arayüzde "Otomatik").
//
// Master Key ile mühürden çıkarılan günler, düzeltme yapılabilsin diye çıkarıldıktan
// sonra LEDGER_UNSEAL_GRACE_HOURS (varsayılan 24) saat boyunca otomatik mühürlenmez.
import { pool } from './db';
import { config } from './config';

const TZ = 'Europe/Istanbul';

export function istanbulParts(d = new Date()): { date: string; hour: number } {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(d));
  return { date, hour };
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Bu anda mühürlenmesi gereken son iş günü (dahil). Saat eşiği gelmeden önce bir gün
 * öncesine kadar, eşikten sonra düne kadar olan günler mühürlenir. Örn. eşik 12 ise
 * 3 Aralık 11:00'de 1 Aralık ve öncesi, 12:00'den sonra 2 Aralık ve öncesi.
 */
export function sealCutoff(now = new Date(), sealHour = config.ledgerAutosealHour): string {
  const { date, hour } = istanbulParts(now);
  return addDays(date, hour >= sealHour ? -1 : -2);
}

export async function autoSealLedger(now = new Date()): Promise<{ sealed: number; days: number }> {
  const cutoff = sealCutoff(now);
  const r = await pool.query(
    `WITH sealed AS (
       UPDATE daily_hakedis_ledger l
          SET day_sealed = true, day_sealed_by = NULL, day_sealed_at = now()
        WHERE NOT l.day_sealed
          AND l.work_date <= $1::date
          AND NOT EXISTS (
            SELECT 1 FROM master_key_audit a
             WHERE a.project_id = l.project_id
               AND a.action = 'unseal_day'
               AND a.target_ref = l.work_date::text
               AND a.created_at > now() - ($2::int * interval '1 hour'))
        RETURNING l.project_id, l.work_date
     ),
     days AS (SELECT DISTINCT project_id, work_date FROM sealed),
     audit AS (
       INSERT INTO master_key_audit (project_id, user_id, username, display_name, action, target_ref, reason)
       SELECT project_id, NULL, 'system', 'Otomatik mühür', 'auto_seal_day', work_date::text,
              'Gün sonu otomatik mühürleme'
         FROM days
       RETURNING 1
     )
     SELECT (SELECT COUNT(*) FROM sealed)::int AS sealed, (SELECT COUNT(*) FROM audit)::int AS days`,
    [cutoff, config.ledgerUnsealGraceHours]
  );
  const res = { sealed: r.rows[0].sealed, days: r.rows[0].days };
  if (res.sealed > 0) console.log(`[PTYP] Hakediş defteri: ${res.days} gün otomatik mühürlendi (${res.sealed} kayıt).`);
  return res;
}

let timer: NodeJS.Timeout | null = null;

export function startLedgerAutoseal(): void {
  if (timer || config.ledgerAutosealHour < 0) return; // -1 = kapalı
  const tick = () => autoSealLedger().catch((e) => console.error('[PTYP] Otomatik mühürleme başarısız:', e?.message));
  setTimeout(tick, 10_000).unref();
  timer = setInterval(tick, 5 * 60_000);
  timer.unref();
}
