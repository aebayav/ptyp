// Yerel yapay zekâ asistanı: proje verisinden kısa bir "durum özeti" çıkarılır,
// soru bu özetle birlikte yerel Ollama modeline gönderilir. Model veritabanına
// erişmez ve SQL yazmaz; yalnızca özetteki rakamlarla cevap verir. Veri sunucudan
// çıkmaz. Ollama yoksa özet ve haftalık rapor yine de kural tabanlı üretilir.
import http from 'http';
import https from 'https';
import { pool } from './db';
import { config } from './config';
import { istanbulDate, trDate } from './notifications';
import { addDays } from './weather';
import { POLE_STATUSES } from './pole-statuses';
import { getStageLabelTr } from './teias-ledger';

const EASEMENT_LABELS: Record<string, string> = {
  belirsiz: 'Belirsiz',
  basvuruda: 'Başvuruda',
  izinli: 'İzinli',
  izinsiz: 'İzinsiz',
};

export interface StageCount {
  stage: string;
  label: string;
  poles: number;
}

export interface PeriodWork {
  from: string;
  to: string;
  stages: StageCount[];
  erected_poles: number; // direk montajı tamamlanan (erection veya erection_torque)
  amount: number;
}

export interface ProjectFacts {
  project: { id: number; name: string; employer: string };
  today: string;
  poles: { total: number; progress_pct: number; by_status: { status: string; label: string; count: number }[]; issues: string[] };
  month: PeriodWork;
  week: PeriodWork;
  last_ledger_date: string | null;
  parcels: { total: number; by_status: { status: string; label: string; count: number }[]; missing: { span: string; parcel_no: string; status: string }[] };
  requests: { open: number; overdue: { item: string; qty: number; unit: string; needed_by: string; pole_ref: string }[] };
  photos_needs_review: number;
  plate_mismatches: number;
  unsealed_days: number;
  isg: { expiring: { person: string; cert: string; expiry: string }[]; incidents_30d: number };
  tasks_overdue: { title: string; due: string }[];
  reports: { date: string; weather: string; wind_max_ms: number | null; crew: number; equipment: number; summary: string; issues: string }[];
}

const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

function monthStart(iso: string) {
  return iso.slice(0, 8) + '01';
}

const isErected = (stage: string) => stage === 'erection' || stage === 'erection_torque';

async function periodWork(projectId: number, from: string, to: string): Promise<PeriodWork> {
  // Ters kayıtlar (reversal) aynı direk/aşamayı düşer
  const { rows } = await pool.query(
    `SELECT pole_idx, stage, SUM(CASE WHEN entry_type = 'reversal' THEN -1 ELSE 1 END)::int AS n,
            SUM(total_amount)::float AS amount
     FROM daily_hakedis_ledger
     WHERE project_id = $1 AND work_date BETWEEN $2 AND $3
     GROUP BY pole_idx, stage`,
    [projectId, from, to]
  );
  const byStage = new Map<string, number>();
  const erected = new Set<number>();
  let amount = 0;
  for (const r of rows) {
    amount += Number(r.amount) || 0;
    if (r.n <= 0) continue;
    byStage.set(r.stage, (byStage.get(r.stage) || 0) + 1);
    if (isErected(r.stage)) erected.add(Number(r.pole_idx));
  }
  const stages = [...byStage.entries()]
    .map(([stage, poles]) => ({ stage, label: getStageLabelTr(stage), poles }))
    .sort((a, b) => a.stage.localeCompare(b.stage));
  return { from, to, stages, erected_poles: erected.size, amount: r2(amount) };
}

/** Asistanın tek bilgi kaynağı: projenin anlık durum özeti. */
export async function collectFacts(projectId: number, now = new Date()): Promise<ProjectFacts | null> {
  const today = istanbulDate(now);
  const proj = await pool.query('SELECT id, name, COALESCE(employer, \'\') AS employer FROM projects WHERE id = $1', [projectId]);
  if (!proj.rows[0]) return null;
  const weekFrom = addDays(today, -6);
  const [poles, month, week, lastLedger, parcels, requests, photos, unsealed, certs, incidents, tasks, reports] = await Promise.all([
    pool.query(
      `SELECT p.idx, p.name, COALESCE(s.status, 'none') AS status
       FROM poles p LEFT JOIN pole_status s ON s.project_id = p.project_id AND s.pole_idx = p.idx
       WHERE p.project_id = $1 ORDER BY p.idx`,
      [projectId]
    ),
    periodWork(projectId, monthStart(today), today),
    periodWork(projectId, weekFrom, today),
    pool.query('SELECT MAX(work_date)::text AS d FROM daily_hakedis_ledger WHERE project_id = $1', [projectId]),
    pool.query(
      `SELECT pa.parcel_no, pa.easement_status, pa.pole_from_idx, pa.pole_to_idx, pf.name AS from_name, pt.name AS to_name
       FROM parcels pa
       LEFT JOIN poles pf ON pf.project_id = pa.project_id AND pf.idx = pa.pole_from_idx
       LEFT JOIN poles pt ON pt.project_id = pa.project_id AND pt.idx = pa.pole_to_idx
       WHERE pa.project_id = $1 ORDER BY pa.pole_from_idx, pa.pole_to_idx, pa.id`,
      [projectId]
    ),
    pool.query(
      `SELECT item_name, qty::float AS qty, unit, needed_by::text AS needed_by, pole_ref
       FROM saha_requests WHERE project_id = $1 AND status = 'open' ORDER BY needed_by NULLS LAST, id`,
      [projectId]
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE decision_status = 'needs_review')::int AS review,
              COUNT(*) FILTER (WHERE scorecard->'plate'->>'status' = 'mismatch'
                               AND decision_status NOT IN ('manual_approved','manual_rejected'))::int AS plate
       FROM pole_photos WHERE project_id = $1`,
      [projectId]
    ),
    pool.query(
      `SELECT COUNT(DISTINCT work_date)::int AS c FROM daily_hakedis_ledger
       WHERE project_id = $1 AND NOT day_sealed AND work_date < $2`,
      [projectId, today]
    ),
    pool.query(
      `SELECT person_name, cert_type, expiry_date::text AS expiry FROM certifications
       WHERE project_id = $1 AND expiry_date IS NOT NULL AND expiry_date <= $2::date + 30
       ORDER BY expiry_date LIMIT 10`,
      [projectId, today]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS c FROM safety_incidents WHERE project_id = $1 AND incident_date > $2::date - 30`,
      [projectId, today]
    ),
    pool.query(
      `SELECT t.title, t.due_date::text AS due FROM tasks t JOIN work_groups w ON w.id = t.work_group_id
       WHERE w.project_id = $1 AND t.status <> 'done' AND t.due_date < $2 ORDER BY t.due_date LIMIT 8`,
      [projectId, today]
    ),
    pool.query(
      `SELECT r.report_date::text AS date, r.weather, r.wind_max_ms::float AS wind, r.work_summary, r.issues,
              (SELECT COALESCE(SUM(count), 0)::int FROM daily_report_crew c WHERE c.report_id = r.id) AS crew,
              (SELECT COALESCE(SUM(count), 0)::int FROM daily_report_equipment e WHERE e.report_id = r.id) AS equipment
       FROM daily_reports r WHERE r.project_id = $1 AND r.report_date BETWEEN $2 AND $3
       ORDER BY r.report_date DESC LIMIT 7`,
      [projectId, weekFrom, today]
    ),
  ]);

  const statusCounts = new Map<string, number>();
  let progressSum = 0;
  const issues: string[] = [];
  for (const p of poles.rows) {
    statusCounts.set(p.status, (statusCounts.get(p.status) || 0) + 1);
    progressSum += POLE_STATUSES[p.status]?.progress ?? 0;
    if (p.status === 'issue' && issues.length < 10) issues.push(p.name || `#${p.idx}`);
  }
  const total = poles.rows.length;

  const parcelCounts = new Map<string, number>();
  const missing: ProjectFacts['parcels']['missing'] = [];
  for (const pa of parcels.rows) {
    parcelCounts.set(pa.easement_status, (parcelCounts.get(pa.easement_status) || 0) + 1);
    if (pa.easement_status !== 'izinli' && missing.length < 15) {
      missing.push({
        span: `${pa.from_name || `#${pa.pole_from_idx}`} – ${pa.to_name || `#${pa.pole_to_idx}`}`,
        parcel_no: pa.parcel_no || '',
        status: EASEMENT_LABELS[pa.easement_status] || pa.easement_status,
      });
    }
  }

  return {
    project: { id: proj.rows[0].id, name: proj.rows[0].name, employer: proj.rows[0].employer },
    today,
    poles: {
      total,
      progress_pct: total ? Math.round((progressSum / total) * 10) / 10 : 0,
      by_status: Object.keys(POLE_STATUSES)
        .filter((k) => statusCounts.has(k))
        .map((k) => ({ status: k, label: POLE_STATUSES[k].label, count: statusCounts.get(k)! })),
      issues,
    },
    month,
    week,
    last_ledger_date: lastLedger.rows[0]?.d || null,
    parcels: {
      total: parcels.rows.length,
      by_status: Object.keys(EASEMENT_LABELS)
        .filter((k) => parcelCounts.has(k))
        .map((k) => ({ status: k, label: EASEMENT_LABELS[k], count: parcelCounts.get(k)! })),
      missing,
    },
    requests: {
      open: requests.rows.length,
      overdue: requests.rows
        .filter((r) => r.needed_by && r.needed_by < today)
        .slice(0, 8)
        .map((r) => ({ item: r.item_name, qty: Number(r.qty), unit: r.unit, needed_by: r.needed_by, pole_ref: r.pole_ref || '' })),
    },
    photos_needs_review: photos.rows[0]?.review || 0,
    plate_mismatches: photos.rows[0]?.plate || 0,
    unsealed_days: unsealed.rows[0]?.c || 0,
    isg: {
      expiring: certs.rows.map((c) => ({ person: c.person_name, cert: c.cert_type, expiry: c.expiry })),
      incidents_30d: incidents.rows[0]?.c || 0,
    },
    tasks_overdue: tasks.rows.map((t) => ({ title: t.title, due: t.due })),
    reports: reports.rows.map((r) => ({
      date: r.date,
      weather: r.weather || '',
      wind_max_ms: r.wind != null ? Number(r.wind) : null,
      crew: Number(r.crew) || 0,
      equipment: Number(r.equipment) || 0,
      summary: clip(r.work_summary, 220),
      issues: clip(r.issues, 160),
    })),
  };
}

const money = (n: number) =>
  new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n) + ' TL';

function periodLines(title: string, w: PeriodWork): string[] {
  const out = [`${title} (${trDate(w.from)} – ${trDate(w.to)}):`];
  if (!w.stages.length) {
    out.push('- Hakediş defterinde kayıt yok.');
    return out;
  }
  out.push(`- Direk montajı tamamlanan direk: ${w.erected_poles}`);
  for (const s of w.stages) out.push(`- ${s.label}: ${s.poles} direk`);
  out.push(`- Defter tutarı: ${money(w.amount)} (KDV hariç)`);
  return out;
}

/** Modelin bağlamı: düz, kısa Türkçe metin. Uydurma riskini azaltmak için sayılar hazır verilir. */
export function factsToText(f: ProjectFacts): string {
  const L: string[] = [];
  L.push(`Proje: ${f.project.name}${f.project.employer ? ` (işveren: ${f.project.employer})` : ''}`);
  L.push(`Bugün: ${trDate(f.today)}`);
  L.push('');
  L.push(`Direkler: toplam ${f.poles.total}, ortalama ilerleme %${f.poles.progress_pct}`);
  for (const s of f.poles.by_status) L.push(`- ${s.label}: ${s.count}`);
  if (f.poles.issues.length) L.push(`- Sorunlu direkler: ${f.poles.issues.join(', ')}`);
  L.push('');
  L.push(...periodLines('Bu ay yapılan iş', f.month));
  L.push(...periodLines('Son 7 gün yapılan iş', f.week));
  L.push(`Son defter kaydı: ${f.last_ledger_date ? trDate(f.last_ledger_date) : 'yok'}`);
  if (f.unsealed_days) L.push(`Mühürlenmemiş geçmiş defter günü: ${f.unsealed_days}`);
  L.push('');
  L.push(`Kamulaştırma / irtifak: toplam ${f.parcels.total} parsel`);
  for (const s of f.parcels.by_status) L.push(`- ${s.label}: ${s.count}`);
  if (f.parcels.missing.length) {
    L.push('İzni tamamlanmamış açıklıklar:');
    for (const m of f.parcels.missing) L.push(`- ${m.span}: parsel ${m.parcel_no || '?'} (${m.status})`);
  }
  L.push('');
  L.push(`Açık saha malzeme talebi: ${f.requests.open}`);
  for (const r of f.requests.overdue) {
    L.push(`- Gecikmiş: ${r.item} ${r.qty} ${r.unit}, gereken ${trDate(r.needed_by)}${r.pole_ref ? `, ${r.pole_ref}` : ''}`);
  }
  L.push(`İncelemede bekleyen saha fotoğrafı: ${f.photos_needs_review}${f.plate_mismatches ? ` (${f.plate_mismatches} tanesinde direk levhası uyuşmuyor)` : ''}`);
  if (f.tasks_overdue.length) {
    L.push('Gecikmiş görevler:');
    for (const t of f.tasks_overdue) L.push(`- ${t.title} (termin ${trDate(t.due)})`);
  }
  L.push(`İSG: son 30 günde ${f.isg.incidents_30d} olay`);
  for (const c of f.isg.expiring) L.push(`- Süresi dolan/dolacak belge: ${c.person}, ${c.cert}, ${trDate(c.expiry)}`);
  L.push('');
  if (f.reports.length) {
    L.push('Son günlük raporlar:');
    for (const r of f.reports) {
      const wind = r.wind_max_ms != null ? `, rüzgar ${r.wind_max_ms} m/s` : '';
      L.push(`- ${trDate(r.date)}: ${r.weather || 'hava ?'}${wind}, ${r.crew} kişi, ${r.equipment} ekipman. ${r.summary ? r.summary.replace(/[.!?…]?$/, '.') : ''}${r.issues ? ` Sorun: ${r.issues}` : ''}`);
    }
  } else {
    L.push('Son 7 günde günlük rapor yok.');
  }
  return L.join('\n');
}

/** Ollama olmadan da çalışan haftalık özet (işverene / ekibe gönderilebilir düz metin). */
export function weeklySummaryText(f: ProjectFacts): string {
  const L: string[] = [];
  L.push(`${f.project.name} — haftalık özet (${trDate(f.week.from)} – ${trDate(f.week.to)})`);
  L.push('');
  L.push(`Genel ilerleme: %${f.poles.progress_pct} (${f.poles.total} direk)`);
  if (f.week.stages.length) {
    L.push(`Bu hafta: ${f.week.stages.map((s) => `${s.label} ${s.poles}`).join(', ')}.`);
    L.push(`Direk montajı tamamlanan: ${f.week.erected_poles} direk. Defter tutarı ${money(f.week.amount)}.`);
  } else {
    L.push('Bu hafta hakediş defterine iş kaydı girilmedi.');
  }
  const workDays = f.reports.length;
  const crewAvg = workDays ? Math.round(f.reports.reduce((s, r) => s + r.crew, 0) / workDays) : 0;
  L.push(`Günlük rapor: ${workDays} gün${workDays ? `, ortalama ${crewAvg} kişi` : ''}.`);
  const windy = f.reports.filter((r) => r.wind_max_ms != null && r.wind_max_ms >= config.windCautionMs);
  if (windy.length) L.push(`Rüzgarlı günler: ${windy.map((r) => `${trDate(r.date)} (${r.wind_max_ms} m/s)`).join(', ')}.`);
  const reportIssues = f.reports.filter((r) => r.issues).map((r) => `${trDate(r.date)}: ${r.issues}`);
  const risks: string[] = [];
  if (f.poles.issues.length) risks.push(`Sorunlu direkler: ${f.poles.issues.join(', ')}`);
  const izinsiz = f.parcels.missing.filter((m) => m.status !== 'İzinli');
  if (izinsiz.length) risks.push(`İzni tamamlanmamış ${izinsiz.length} açıklık: ${izinsiz.slice(0, 5).map((m) => m.span).join('; ')}`);
  if (f.requests.overdue.length) risks.push(`Gecikmiş ${f.requests.overdue.length} malzeme talebi`);
  if (f.tasks_overdue.length) risks.push(`Gecikmiş ${f.tasks_overdue.length} görev`);
  if (f.isg.expiring.length) risks.push(`Süresi dolan/dolacak ${f.isg.expiring.length} İSG belgesi`);
  if (f.isg.incidents_30d) risks.push(`Son 30 günde ${f.isg.incidents_30d} İSG olayı`);
  if (f.unsealed_days) risks.push(`${f.unsealed_days} defter günü mühürlenmedi`);
  if (reportIssues.length || risks.length) {
    L.push('');
    L.push('Dikkat gerektirenler:');
    for (const r of risks) L.push(`- ${r}`);
    for (const r of reportIssues.slice(0, 5)) L.push(`- ${r}`);
  }
  return L.join('\n');
}

export const SYSTEM_PROMPT = [
  'Sen PTYP adlı ENH (enerji nakil hattı) proje yönetim yazılımının asistanısın.',
  'Yalnızca aşağıdaki PROJE DURUMU metnindeki bilgilere dayanarak Türkçe, kısa ve net cevap ver.',
  'Sayıları değiştirme, tahmin yürütme. Bilgi metinde yoksa "Bu bilgi sistemde yok." de.',
  'Liste gerekiyorsa madde işareti kullan. Markdown tablo kullanma.',
].join(' ');

export function buildMessages(facts: ProjectFacts, question: string) {
  return [
    { role: 'system', content: `${SYSTEM_PROMPT}\n\nPROJE DURUMU\n${factsToText(facts)}` },
    { role: 'user', content: clip(question, 500) },
  ];
}

export class AssistantError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

let busy = false;

/** Yerel Ollama /api/chat çağrısı (tek seferde bir istek; model belleği sınırlı). */
export async function chatOllama(messages: { role: string; content: string }[], opts: { numPredict?: number } = {}): Promise<string> {
  if (!config.assistantModel) throw new AssistantError('Asistan kapalı (ASSISTANT_MODEL boş).', 503);
  if (busy) throw new AssistantError('Asistan başka bir soruyu cevaplıyor, birkaç saniye sonra tekrar deneyin.', 429);
  busy = true;
  try {
    const url = new URL('/api/chat', config.ollamaUrl);
    const body = Buffer.from(
      JSON.stringify({
        model: config.assistantModel,
        messages,
        stream: false,
        think: false,
        keep_alive: '30m',
        options: { temperature: 0.1, num_ctx: 4096, num_predict: opts.numPredict ?? 400 },
      })
    );
    const lib = url.protocol === 'https:' ? https : http;
    const data = await new Promise<any>((resolve, reject) => {
      const req = lib.request(
        {
          hostname: url.hostname,
          port: url.port || (url.protocol === 'https:' ? 443 : 80),
          path: url.pathname,
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Length': body.length },
          timeout: config.assistantTimeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            if ((res.statusCode || 500) >= 400) {
              return reject(new AssistantError(res.statusCode === 404 ? `Model bulunamadı: ${config.assistantModel}` : `Ollama HTTP ${res.statusCode}`));
            }
            try {
              resolve(JSON.parse(raw));
            } catch {
              reject(new AssistantError('Ollama yanıtı okunamadı.'));
            }
          });
        }
      );
      req.on('timeout', () => req.destroy(new AssistantError('Asistan zaman aşımına uğradı.', 504)));
      req.on('error', (e: any) => reject(e instanceof AssistantError ? e : new AssistantError('Yerel modele (Ollama) ulaşılamadı.', 503)));
      req.write(body);
      req.end();
    });
    let text = String(data?.message?.content || '').trim();
    text = text.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '').trim();
    if (!text) throw new AssistantError('Model boş cevap döndü.');
    return text;
  } finally {
    busy = false;
  }
}

export interface LLMUsageMeta {
  provider: 'evren' | 'ollama';
  model: string;
  routed_model?: string;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cached_tokens?: number;
  quota_weight?: string;
  daily_remaining_tokens?: string;
  credits?: Record<string, string>;
  request_id?: string;
  duration_ms: number;
}

export interface ChatLLMResult {
  text: string;
  meta: LLMUsageMeta;
}

export function activeAssistantModel(): string {
  return config.llmProvider === 'evren' ? config.evrenAssistantModel : config.assistantModel;
}

function headerStr(headers: http.IncomingHttpHeaders, key: string): string | undefined {
  const v = headers[key.toLowerCase()];
  if (Array.isArray(v)) return v.join(', ');
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function extractEvrenHeaders(headers: http.IncomingHttpHeaders) {
  const credits: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lk = k.toLowerCase();
    if (lk.startsWith('x-evren-credits-')) {
      const val = Array.isArray(v) ? v.join(', ') : String(v ?? '').trim();
      if (val) credits[lk.replace('x-evren-credits-', '')] = val;
    }
  }
  return {
    credits: Object.keys(credits).length > 0 ? credits : undefined,
    quota_weight: headerStr(headers, 'x-evren-quota-weight'),
    daily_remaining_tokens: headerStr(headers, 'x-evren-daily-remaining-tokens'),
    routed_model: headerStr(headers, 'x-evren-routed-model'),
    request_id: headerStr(headers, 'x-request-id') || headerStr(headers, 'x-evren-request-id'),
  };
}

/** EVREN LLM API (OpenAI uyumlu /v1/chat/completions) çağrısı. */
export async function chatEvren(
  messages: { role: string; content: string }[],
  opts: { numPredict?: number; model?: string; responseFormat?: 'json_object'; temperature?: number } = {}
): Promise<ChatLLMResult> {
  if (!config.evrenApiKey) {
    throw new AssistantError('EVREN API anahtarı tanımlı değil (EVREN_API_KEY).', 503);
  }
  const model = (opts.model || config.evrenAssistantModel || '').trim();
  if (!model) {
    throw new AssistantError('Asistan kapalı (EVREN_ASSISTANT_MODEL boş).', 503);
  }

  const maxTokens = config.evrenThinking
    ? Math.max(2048, opts.numPredict ?? 4096)
    : (opts.numPredict ?? 600);

  const payload: Record<string, unknown> = {
    model,
    messages,
    stream: false,
    temperature: opts.temperature ?? 0.1,
    max_tokens: maxTokens,
    thinking: config.evrenThinking,
  };
  if (opts.responseFormat === 'json_object') {
    payload.response_format = { type: 'json_object' };
  }
  const body = Buffer.from(JSON.stringify(payload));
  const url = new URL(`${config.evrenBaseUrl}/chat/completions`);
  const lib = url.protocol === 'https:' ? https : http;
  const startedAt = Date.now();

  const sendOnce = () =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; raw: string }>((resolve, reject) => {
      const req = lib.request(
        {
          hostname: url.hostname,
          port: url.port || (url.protocol === 'https:' ? 443 : 80),
          path: url.pathname + url.search,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': body.length,
            Authorization: `Bearer ${config.evrenApiKey}`,
          },
          timeout: config.assistantTimeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            resolve({
              status: res.statusCode || 500,
              headers: res.headers,
              raw: Buffer.concat(chunks).toString('utf8'),
            });
          });
        }
      );
      req.on('timeout', () => req.destroy(new AssistantError('EVREN asistan zaman aşımına uğradı.', 504)));
      req.on('error', (e: any) =>
        reject(e instanceof AssistantError ? e : new AssistantError('EVREN LLM API servisine ulaşılamadı.', 503))
      );
      req.write(body);
      req.end();
    });

  let resp = await sendOnce();
  if ((resp.status === 429 || resp.status === 503) && resp.headers['retry-after']) {
    const waitSec = Math.min(10, Math.max(1, Number(resp.headers['retry-after']) || 2));
    await new Promise((r) => setTimeout(r, waitSec * 1000));
    resp = await sendOnce();
  }

  let data: any = null;
  try {
    data = JSON.parse(resp.raw);
  } catch {
    // aşağıda durum koduna göre işlenir
  }

  if (resp.status >= 400) {
    const code = String(data?.error?.code || '');
    const msg = String(data?.error?.message || '');
    if (resp.status === 401) throw new AssistantError('EVREN API anahtarı geçersiz veya eksik.', 502);
    if (resp.status === 402 || code === 'insufficient_credits') {
      throw new AssistantError(`EVREN kredi bakiyesi yetersiz. ${msg}`.trim(), 402);
    }
    if (resp.status === 403 && code === 'terms_not_accepted') {
      throw new AssistantError('EVREN kullanım şartları onaylanmamış (POST /v1/terms/accept gerekli).', 403);
    }
    if (resp.status === 404) {
      throw new AssistantError(`EVREN modeli bulunamadı: ${model}`, 502);
    }
    if (resp.status === 429) {
      throw new AssistantError('EVREN hız/kota sınırı aşıldı, biraz sonra tekrar deneyin.', 429);
    }
    if (resp.status === 503) {
      throw new AssistantError('EVREN servisi şu an yoğun, biraz sonra tekrar deneyin.', 503);
    }
    throw new AssistantError(`EVREN HTTP ${resp.status}${msg ? `: ${msg}` : ''}`, 502);
  }

  if (!data) throw new AssistantError('EVREN yanıtı okunamadı.');

  let text = String(data?.choices?.[0]?.message?.content || '').trim();
  text = text.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '').trim();
  if (!text) throw new AssistantError('EVREN boş cevap döndü.');

  const evHeaders = extractEvrenHeaders(resp.headers);
  const usage = data?.usage || {};
  const cachedTokens =
    usage?.prompt_tokens_details?.cached_tokens ??
    usage?.cached_tokens ??
    undefined;

  const meta: LLMUsageMeta = {
    provider: 'evren',
    model: String(data?.model || model),
    routed_model: evHeaders.routed_model,
    prompt_tokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
    completion_tokens: typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined,
    total_tokens: typeof usage.total_tokens === 'number' ? usage.total_tokens : undefined,
    cached_tokens: typeof cachedTokens === 'number' ? cachedTokens : undefined,
    quota_weight: evHeaders.quota_weight,
    daily_remaining_tokens: evHeaders.daily_remaining_tokens,
    credits: evHeaders.credits,
    request_id: evHeaders.request_id,
    duration_ms: Date.now() - startedAt,
  };

  console.log(
    `[PTYP asistan][EVREN] model=${meta.routed_model || meta.model} ` +
      `tokens=${meta.prompt_tokens ?? '?'}/${meta.completion_tokens ?? '?'}/${meta.total_tokens ?? '?'} ` +
      `cached=${meta.cached_tokens ?? 0} weight=${meta.quota_weight ?? '-'} ` +
      `credits=${meta.credits ? JSON.stringify(meta.credits) : '-'} ` +
      `remaining_tokens=${meta.daily_remaining_tokens ?? '-'} ms=${meta.duration_ms}`
  );

  return { text, meta };
}

/** Yapılandırılmış sağlayıcıya (EVREN veya Ollama) sohbet çağrısı yapar. */
export async function chatLLM(
  messages: { role: string; content: string }[],
  opts: { numPredict?: number; model?: string; responseFormat?: 'json_object'; temperature?: number } = {}
): Promise<ChatLLMResult> {
  if (config.llmProvider === 'evren') {
    return chatEvren(messages, opts);
  }
  const startedAt = Date.now();
  const text = await chatOllama(messages, opts);
  return {
    text,
    meta: {
      provider: 'ollama',
      model: config.assistantModel,
      duration_ms: Date.now() - startedAt,
    },
  };
}

export async function askAssistant(projectId: number, question: string) {
  const q = String(question || '').trim();
  if (!q) throw new AssistantError('Bir soru yazın.', 400);
  const facts = await collectFacts(projectId);
  if (!facts) throw new AssistantError('Proje bulunamadı.', 404);
  const { text: answer, meta } = await chatLLM(buildMessages(facts, q));
  return {
    answer,
    model: meta.routed_model || meta.model,
    provider: meta.provider,
    usage: meta,
    facts_text: factsToText(facts),
  };
}
