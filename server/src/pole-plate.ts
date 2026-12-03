// Fotoğraftan direk numarası doğrulama: ocr-service /read-pole-plate ile direk
// numara levhası okunur, okunan numara fotoğrafın yüklendiği direkle
// karşılaştırılır. Levha başka bir direği gösteriyorsa fotoğraf incelemeye düşer.
import http from 'http';
import https from 'https';
import { ocrAuthHeaders } from './ocr-client';
import { poleNumberFromName } from './pole-statuses';

const OCR_URL = (process.env.OCR_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');

export interface PlateRead {
  plate_found: boolean;
  texts: string[];
  pole_number: string;
  confidence: number;
  model?: string;
}

export type PlateStatus = 'match' | 'mismatch' | 'uncertain' | 'unreadable' | 'not_applicable';

export interface PlateCheck {
  status: PlateStatus;
  expected_number: number | null;
  read_number: number | null;
  read_numbers: number[];
  texts: string[];
  matched_pole_idx: number | null;
  matched_pole_name: string;
  confidence: number;
  model: string;
  analyzed_at: string;
}

/** Bu güvenin altındaki uyuşmazlıklar puanı etkilemez, yalnızca not düşülür. */
export const PLATE_MIN_CONFIDENCE = 50;

const PLATE_DELTA: Record<string, number> = { match: 5, mismatch_known: -25, mismatch_unknown: -15 };

// Direk numarası olmayan sayılar: gerilim, güç, uzunluk, ağırlık (ör. "154 kV", "34,5 kV", "12 m")
const UNIT_RE = /\d+(?:[.,]\d+)?\s*(?:kv|kva|mva|mw|v|m|mm|cm|kg|ton)\b/giu;
// Açık numara işaretli kalıplar: "DİREK NO: 42", "D-42", "T42", "No.42", "P_7"
const EXPLICIT_RE = /(?<!\p{L})(?:direk(?:\s*no)?|dir\.|numara|no|nr|dp|d|t|p)\s*[:.#_\-]?\s*(\d{1,4})(?![\d.,])/giu;
const STANDALONE_RE = /(?<![\d.,])(\d{1,4})(?![\d.,])/g;

const isYearLike = (n: number, raw: string) => raw.length === 4 && n >= 1950 && n <= 2100;

/**
 * Okunan levhadan direk numarası adaylarını çıkarır.
 * primary: VLM'in direk numarası ve "No/D/T" gibi işaretli sayılar.
 * loose: işaretsiz tek başına sayılar (yalnızca eşleşmeyi doğrulamak için).
 */
export function plateNumberCandidates(read: PlateRead | null): { primary: number[]; loose: number[] } {
  const primary: number[] = [];
  const loose: number[] = [];
  if (!read) return { primary, loose };
  const push = (arr: number[], n: number) => {
    if (Number.isInteger(n) && n > 0 && !arr.includes(n)) arr.push(n);
  };
  const vlmNum = String(read.pole_number || '').match(/(\d{1,4})/);
  if (vlmNum && !isYearLike(Number(vlmNum[1]), vlmNum[1])) push(primary, Number(vlmNum[1]));

  for (const rawText of read.texts || []) {
    const text = String(rawText || '')
      .toLocaleLowerCase('tr-TR')
      .replace(UNIT_RE, ' ');
    for (const m of text.matchAll(EXPLICIT_RE)) push(primary, Number(m[1]));
    for (const m of text.matchAll(STANDALONE_RE)) {
      const n = Number(m[1]);
      if (!isYearLike(n, m[1])) push(loose, n);
    }
  }
  return { primary, loose: loose.filter((n) => !primary.includes(n)) };
}

export function evaluatePlate(params: {
  read: PlateRead | null;
  poleName: string;
  poles: { idx: number; name: string }[];
  now?: Date;
}): PlateCheck {
  const { read, poleName, poles } = params;
  const expected = poleNumberFromName(poleName);
  const { primary, loose } = plateNumberCandidates(read);
  const base: PlateCheck = {
    status: 'unreadable',
    expected_number: expected,
    read_number: null,
    read_numbers: [...primary, ...loose],
    texts: (read?.texts || []).slice(0, 12),
    matched_pole_idx: null,
    matched_pole_name: '',
    confidence: Math.max(0, Math.min(100, Math.round(Number(read?.confidence) || 0))),
    model: String(read?.model || ''),
    analyzed_at: (params.now || new Date()).toISOString(),
  };
  if (expected == null) return { ...base, status: 'not_applicable' };
  if (!read || base.read_numbers.length === 0) return base;

  if (base.read_numbers.includes(expected)) return { ...base, status: 'match', read_number: expected };

  // İşaretsiz sayılar (ör. levhadaki hat kodu) tek başına uyuşmazlık sayılmaz
  if (primary.length === 0) return { ...base, status: 'uncertain', read_number: loose[0] ?? null };

  const readNumber = primary[0];
  const other = poles.find((p) => poleNumberFromName(p.name) === readNumber && poleNumberFromName(p.name) !== expected);
  const withPole = {
    ...base,
    read_number: readNumber,
    matched_pole_idx: other ? Number(other.idx) : null,
    matched_pole_name: other ? String(other.name) : '',
  };
  if (base.confidence < PLATE_MIN_CONFIDENCE) return { ...withPole, status: 'uncertain' };
  return { ...withPole, status: 'mismatch' };
}

const isPlateFlag = (f: string) => f.startsWith('Levha uyuşmuyor:');
const isPlateReason = (r: string) => r.startsWith('Levha ');

/**
 * Levha sonucunu fotoğraf karnesine işler. Önceki levha etkisi geri alınır,
 * böylece yeniden analiz puanı katlamaz. Manuel kararlar ezilmez.
 */
export function applyPlateCheck(params: {
  check: PlateCheck;
  currentScore: number;
  currentStatus: string;
  currentScorecard: any;
}): { newScore: number; newStatus: string; newScorecard: any; escalated: boolean } {
  const { check, currentStatus } = params;
  const sc = { ...(params.currentScorecard || {}) };
  const prevDelta = Number(sc.plate?.delta) || 0;
  const flags: string[] = Array.isArray(sc.flags) ? sc.flags.filter((f: string) => !isPlateFlag(f)) : [];
  const reasons: string[] = Array.isArray(sc.reasons) ? sc.reasons.filter((r: string) => !isPlateReason(r)) : [];

  let delta = 0;
  let escalate = false;
  const shown = (n: number | null) => (n == null ? '?' : String(n));
  switch (check.status) {
    case 'match':
      delta = PLATE_DELTA.match;
      reasons.push(`Levha doğrulandı: fotoğraftaki direk numarası ${shown(check.read_number)} (%${check.confidence})`);
      break;
    case 'mismatch':
      escalate = true;
      delta = check.matched_pole_name ? PLATE_DELTA.mismatch_known : PLATE_DELTA.mismatch_unknown;
      flags.push(
        `Levha uyuşmuyor: Fotoğraftaki levhada ${shown(check.read_number)} okundu, beklenen ${shown(check.expected_number)}.` +
          (check.matched_pole_name ? ` Fotoğraf "${check.matched_pole_name}" direğine ait olabilir.` : '')
      );
      break;
    case 'uncertain':
      reasons.push(`Levha belirsiz: ${shown(check.read_number)} okundu, beklenen ${shown(check.expected_number)}; puan değişmedi.`);
      break;
    case 'unreadable':
      reasons.push('Levha okunamadı: fotoğrafta direk numarası seçilemedi.');
      break;
    default:
      break;
  }

  const base = (Number(params.currentScore) || 0) - prevDelta;
  const newScore = Math.max(0, Math.min(100, base + delta));
  const escalated = escalate && currentStatus === 'auto_approved';
  sc.flags = flags;
  sc.reasons = reasons;
  sc.plate = { ...check, delta: newScore - base };
  return { newScore, newStatus: escalated ? 'needs_review' : currentStatus, newScorecard: sc, escalated };
}

/** ocr-service /read-pole-plate çağrısı; servis yoksa veya hata verirse null. */
export async function readPolePlate(buffer: Buffer, filename: string): Promise<PlateRead | null> {
  try {
    const boundary = '----PtypPlate' + Date.now().toString(16);
    const safeName = (filename || 'pole.jpg').replace(/["\r\n]/g, '_');
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: image/jpeg\r\n\r\n`,
        'utf8'
      ),
      buffer,
      Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
    ]);
    const url = new URL(`${OCR_URL}/read-pole-plate`);
    const lib = url.protocol === 'https:' ? https : http;
    const data = await new Promise<any>((resolve, reject) => {
      const req = lib.request(
        {
          hostname: url.hostname,
          port: url.port || (url.protocol === 'https:' ? 443 : 80),
          path: url.pathname,
          method: 'POST',
          headers: {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': body.length,
            ...ocrAuthHeaders(),
          },
          timeout: 200_000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            try {
              const raw = Buffer.concat(chunks).toString('utf8');
              if ((res.statusCode || 500) >= 400) return reject(new Error(raw.slice(0, 200)));
              resolve(JSON.parse(raw));
            } catch (err) {
              reject(err);
            }
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.write(body);
      req.end();
    });
    if (!data || typeof data !== 'object') return null;
    return {
      plate_found: Boolean(data.plate_found),
      texts: Array.isArray(data.texts) ? data.texts.map((t: any) => String(t).slice(0, 120)).slice(0, 12) : [],
      pole_number: String(data.pole_number || '').slice(0, 24),
      confidence: Number(data.confidence) || 0,
      model: String(data.model || ''),
    };
  } catch (e: any) {
    console.warn('[PTYP] direk levhası okunamadı:', e?.message || e);
    return null;
  }
}
