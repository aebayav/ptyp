// AI destekli İş Planlama ve Keşif (BOQ) oluşturucu (EVREN / Ollama)
import { pool } from './db';
import { config } from './config';
import { AssistantError, chatLLM, type LLMUsageMeta } from './assistant';
import type { DtlHeader, DtlRow } from './dtl-parser';
import { normalizeTowerType } from './tower-types';
import { generateKesifItems } from './routes/kesif';

export interface AiWorkGroup {
  code: string;
  name: string;
  weight: number;
  planned_start: string;
  planned_end: string;
  segment_from: number | null;
  segment_to: number | null;
  saha_stage: string;
  notes: string;
}

export interface AiTask {
  group_code: string;
  title: string;
  description: string;
  due_date: string | null;
  priority: 'low' | 'normal' | 'high';
}

export interface AiWorkPlanPreview {
  summary: string;
  resolved_dates: { start_date: string; end_date: string };
  groups: AiWorkGroup[];
  tasks: AiTask[];
  model: string;
  provider: 'evren' | 'ollama';
  usage: LLMUsageMeta;
}

export interface AiKesifItem {
  item_name: string;
  unit: string;
  qty: number;
  unit_price: number;
  notes: string;
}

export interface AiKesifPreview {
  summary: string;
  items: AiKesifItem[];
  model: string;
  provider: 'evren' | 'ollama';
  usage: LLMUsageMeta;
}

const VALID_STAGES = new Set(['', 'excavation', 'foundation', 'erection', 'fittings', 'stringing', 'completed']);
const VALID_PRIORITIES = new Set(['low', 'normal', 'high']);
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return todayIso();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function toIsoDate(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  const s = String(v).trim().slice(0, 10);
  return ISO_RE.test(s) ? s : null;
}

/** Model çıktısından (markdown fence dahil) ilk geçerli JSON nesnesini çıkarır. */
export function parseJsonObject(raw: string): Record<string, any> | null {
  const cleaned = String(raw || '')
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  try {
    const obj = JSON.parse(cleaned);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const obj = JSON.parse(cleaned.slice(start, end + 1));
        return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** Ağırlık dizisini toplamı tam 100 olacak şekilde tamsayıya normalize eder. */
function normalizeWeightsTo100(weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const safe = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
  const sum = safe.reduce((a, b) => a + b, 0);
  const raw = safe.map((w) => (w / sum) * 100);
  const floored = raw.map((x) => Math.max(1, Math.floor(x)));
  let diff = 100 - floored.reduce((a, b) => a + b, 0);
  const order = raw
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac);
  let idx = 0;
  while (diff > 0) {
    floored[order[idx % n].i] += 1;
    diff -= 1;
    idx += 1;
  }
  while (diff < 0) {
    const k = order[(n - 1 - (idx % n) + n) % n].i;
    if (floored[k] > 1) {
      floored[k] -= 1;
      diff += 1;
    }
    idx += 1;
    if (idx > n * 10) break;
  }
  return floored;
}

export function normalizeAiPlan(
  parsed: Record<string, any>,
  fallbackStart: string,
  fallbackEnd: string,
  minPole: number | null,
  maxPole: number | null
): {
  summary: string;
  resolved_dates: { start_date: string; end_date: string };
  groups: AiWorkGroup[];
  tasks: AiTask[];
} {
  const startDate = toIsoDate(parsed?.resolved_dates?.start_date) || fallbackStart;
  let endDate = toIsoDate(parsed?.resolved_dates?.end_date) || fallbackEnd;
  if (endDate <= startDate) endDate = addDaysIso(startDate, 180);

  const rawGroups = Array.isArray(parsed?.groups) ? parsed.groups : [];
  const groups: AiWorkGroup[] = [];
  const seenCodes = new Set<string>();

  for (let i = 0; i < rawGroups.length && groups.length < 12; i++) {
    const g = rawGroups[i] || {};
    const name = String(g.name || '').trim().slice(0, 120);
    if (!name) continue;
    let code = String(g.code || `FAZ-${String(groups.length + 1).padStart(2, '0')}`)
      .trim()
      .toUpperCase()
      .slice(0, 24);
    if (!code || seenCodes.has(code)) {
      code = `FAZ-${String(groups.length + 1).padStart(2, '0')}`;
    }
    seenCodes.add(code);

    let ps = toIsoDate(g.planned_start) || startDate;
    let pe = toIsoDate(g.planned_end) || endDate;
    if (pe < ps) pe = addDaysIso(ps, 14);

    const stage = String(g.saha_stage || '').trim().toLowerCase();
    const segFrom = Number.isInteger(Number(g.segment_from)) && g.segment_from !== null && g.segment_from !== ''
      ? Number(g.segment_from)
      : minPole;
    const segTo = Number.isInteger(Number(g.segment_to)) && g.segment_to !== null && g.segment_to !== ''
      ? Number(g.segment_to)
      : maxPole;

    groups.push({
      code,
      name,
      weight: Number(g.weight) || 10,
      planned_start: ps,
      planned_end: pe,
      segment_from: segFrom,
      segment_to: segTo,
      saha_stage: VALID_STAGES.has(stage) ? stage : '',
      notes: String(g.notes || '').trim().slice(0, 300),
    });
  }

  if (groups.length === 0) {
    throw new AssistantError('AI geçerli bir iş planı üretemedi, lütfen tekrar deneyin.', 502);
  }

  const normWeights = normalizeWeightsTo100(groups.map((g) => g.weight));
  groups.forEach((g, idx) => {
    g.weight = normWeights[idx];
  });

  const groupByCode = new Map(groups.map((g) => [g.code, g]));
  const rawTasks = Array.isArray(parsed?.tasks) ? parsed.tasks : [];
  const tasks: AiTask[] = [];
  for (const t of rawTasks.slice(0, 60)) {
    const title = String(t?.title || '').trim().slice(0, 160);
    if (!title) continue;
    const gc = String(t?.group_code || '').trim().toUpperCase();
    const targetGroup = groupByCode.get(gc) || groups[0];
    const pr = String(t?.priority || 'normal').trim().toLowerCase();
    tasks.push({
      group_code: targetGroup.code,
      title,
      description: String(t?.description || '').trim().slice(0, 300),
      due_date: toIsoDate(t?.due_date) || targetGroup.planned_end,
      priority: (VALID_PRIORITIES.has(pr) ? pr : 'normal') as 'low' | 'normal' | 'high',
    });
  }

  return {
    summary: String(parsed?.summary || '').trim().slice(0, 600),
    resolved_dates: { start_date: startDate, end_date: endDate },
    groups,
    tasks,
  };
}

export function normalizeAiKesif(parsed: Record<string, any>): {
  summary: string;
  items: AiKesifItem[];
} {
  const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
  const items: AiKesifItem[] = [];
  for (const it of rawItems.slice(0, 80)) {
    const name = String(it?.item_name || '').trim().slice(0, 180);
    if (!name) continue;
    const unit = String(it?.unit || 'adet').trim().slice(0, 24) || 'adet';
    const qtyRaw = Number(it?.qty);
    const priceRaw = Number(it?.unit_price);
    items.push({
      item_name: name,
      unit,
      qty: Number.isFinite(qtyRaw) && qtyRaw >= 0 ? Math.round(qtyRaw * 1000) / 1000 : 0,
      unit_price: Number.isFinite(priceRaw) && priceRaw >= 0 ? Math.round(priceRaw * 100) / 100 : 0,
      notes: String(it?.notes || '').trim().slice(0, 280),
    });
  }
  if (items.length === 0) {
    throw new AssistantError('AI geçerli keşif kalemleri üretemedi, lütfen tekrar deneyin.', 502);
  }
  return {
    summary: String(parsed?.summary || '').trim().slice(0, 600),
    items,
  };
}

function summarizeDtl(header: DtlHeader, rows: DtlRow[]) {
  const typeCount: Record<string, number> = {};
  const insulatorCount: Record<string, number> = {};
  const crossings: string[] = [];
  let totalSpan = 0;
  let portalCount = 0;
  const poleNums: number[] = [];

  for (const r of rows) {
    const t = normalizeTowerType(r.tower_type || '') || 'BİLİNMEYEN';
    if (t === 'PORTAL') portalCount++;
    typeCount[t] = (typeCount[t] || 0) + 1;
    const ins = String(r.insulator_set || '').trim().toUpperCase();
    if (ins) insulatorCount[ins] = (insulatorCount[ins] || 0) + 1;
    const sp = Number(r.span_m);
    if (Number.isFinite(sp) && sp > 0) totalSpan += sp;
    const cr = String(r.crossing || '').trim();
    if (cr && crossings.length < 20) crossings.push(`${r.pole || '?'}: ${cr}`);
    const m = String(r.pole || '').match(/\d+/);
    if (m) poleNums.push(Number(m[0]));
  }

  return {
    header,
    row_count: rows.length,
    portal_count: portalCount,
    total_span_km: Math.round((totalSpan / 1000) * 1000) / 1000,
    type_counts: typeCount,
    insulator_sets: insulatorCount,
    crossings,
    min_pole: poleNums.length ? Math.min(...poleNums) : null,
    max_pole: poleNums.length ? Math.max(...poleNums) : null,
  };
}

export async function generateAiWorkPlanPreview(
  projectId: number,
  opts: { instructions?: string; start_date?: string | null; end_date?: string | null } = {}
): Promise<AiWorkPlanPreview> {
  const projRes = await pool.query(
    `SELECT id, name, type, location, start_date, end_date, notes FROM projects WHERE id = $1`,
    [projectId]
  );
  if (projRes.rowCount === 0) throw new AssistantError('Proje bulunamadı.', 404);
  const proj = projRes.rows[0];

  const [dtlRes, polesRes, parcelsRes, kesifRes] = await Promise.all([
    pool.query(`SELECT header, rows FROM project_dtl WHERE project_id = $1`, [projectId]),
    pool.query(
      `SELECT status, COUNT(*)::int AS cnt FROM poles WHERE project_id = $1 GROUP BY status`,
      [projectId]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE COALESCE(permission_status, '') NOT IN ('approved', 'izinli', 'paid', 'odendi'))::int AS unpermitted
       FROM parcels WHERE project_id = $1`,
      [projectId]
    ).catch(() => ({ rows: [{ total: 0, unpermitted: 0 }] })),
    pool.query(
      `SELECT item_name, unit, qty, unit_price FROM kesif_items WHERE project_id = $1 ORDER BY sort_order LIMIT 25`,
      [projectId]
    ),
  ]);

  const header: DtlHeader = dtlRes.rows[0]?.header || {};
  const dtlRows: DtlRow[] = Array.isArray(dtlRes.rows[0]?.rows) ? dtlRes.rows[0].rows : [];
  const dtlSummary = summarizeDtl(header, dtlRows);

  const fallbackStart = toIsoDate(opts.start_date) || toIsoDate(proj.start_date) || todayIso();
  const fallbackEnd = toIsoDate(opts.end_date) || toIsoDate(proj.end_date) || addDaysIso(fallbackStart, 180);

  const contextObj = {
    project: {
      name: proj.name,
      sector: proj.type || 'enh',
      location: proj.location || '',
      planned_start: fallbackStart,
      planned_end: fallbackEnd,
      notes: proj.notes || '',
    },
    dtl: dtlSummary,
    poles_by_status: polesRes.rows,
    expropriation: parcelsRes.rows[0] || { total: 0, unpermitted: 0 },
    kesif_sample: kesifRes.rows,
    user_instructions: String(opts.instructions || '').trim().slice(0, 1200),
  };

  const systemPrompt =
    'Sen TEİAŞ ENH, EDAŞ dağıtım, GES, RES ve Trafo Merkezi projelerinde deneyimli bir proje planlama (PMP / şantiye şefi) mühendisisin.\n' +
    'Verilen proje, DTL, kamulaştırma, direk ve kullanıcı kısıtlarına göre gerçekçi bir iş programı (iş grupları/fazlar + somut görevler) üret.\n' +
    'KURALLAR:\n' +
    '1) YALNIZCA geçerli bir JSON nesnesi döndür; başka açıklama veya markdown yazma.\n' +
    '2) 5 ile 9 arası iş grubu (groups) oluştur. Ağırlıkların (weight) toplamı tam 100 olsun.\n' +
    '3) Tarihler YYYY-MM-DD biçiminde ve başlangıç-bitiş takvimiyle uyumlu, mantıklı çakışmalarla (fast-track) planlansın.\n' +
    '4) Her iş grubunda saha_stage alanı şu değerlerden biri olsun: "", "excavation", "foundation", "erection", "fittings", "stringing", "completed".\n' +
    '5) Projeye özgü görevler (tasks) ekle: DTL geçişleri (karayolu, OG, EİH vb.), izinsiz kamulaştırma parselleri, kullanıcı notundaki ekip/mevsim kısıtları görevlere yansısın.\n' +
    'JSON ŞEMASI:\n' +
    '{"summary":"2-3 cümle planlama özeti ve kritik yol","resolved_dates":{"start_date":"YYYY-MM-DD","end_date":"YYYY-MM-DD"},"groups":[{"code":"FAZ-01","name":"...","weight":10,"planned_start":"YYYY-MM-DD","planned_end":"YYYY-MM-DD","saha_stage":"","notes":"..."}],"tasks":[{"group_code":"FAZ-01","title":"...","description":"...","due_date":"YYYY-MM-DD","priority":"high"}]}';

  const { text, meta } = await chatLLM(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: JSON.stringify(contextObj) },
    ],
    {
      model: config.llmProvider === 'evren' ? config.evrenPlanningModel : undefined,
      numPredict: 3200,
      responseFormat: 'json_object',
      temperature: 0.15,
    }
  );

  const parsed = parseJsonObject(text);
  if (!parsed) throw new AssistantError('AI yanıtı geçerli JSON olarak ayrıştırılamadı.', 502);

  const normalized = normalizeAiPlan(parsed, fallbackStart, fallbackEnd, dtlSummary.min_pole, dtlSummary.max_pole);
  return {
    ...normalized,
    model: meta.routed_model || meta.model,
    provider: meta.provider,
    usage: meta,
  };
}

export async function generateAiKesifPreview(
  projectId: number,
  opts: { instructions?: string } = {}
): Promise<AiKesifPreview> {
  const projRes = await pool.query(
    `SELECT id, name, type, location, notes FROM projects WHERE id = $1`,
    [projectId]
  );
  if (projRes.rowCount === 0) throw new AssistantError('Proje bulunamadı.', 404);
  const proj = projRes.rows[0];

  const dtlRes = await pool.query(`SELECT header, rows FROM project_dtl WHERE project_id = $1`, [projectId]);
  const header: DtlHeader = dtlRes.rows[0]?.header || {
    title: '',
    voltage_kv: '',
    conductor: '',
    line_name: '',
    notes: '',
  };
  const dtlRows: DtlRow[] = Array.isArray(dtlRes.rows[0]?.rows) ? dtlRes.rows[0].rows : [];
  const userNote = String(opts.instructions || '').trim().slice(0, 1200);

  if (dtlRows.length === 0 && !userNote) {
    throw new AssistantError(
      'Keşif üretmek için projede DTL verisi olmalı veya teknik not alanında kapsam belirtilmelidir.',
      400
    );
  }

  const dtlSummary = summarizeDtl(header, dtlRows);
  const baselineItems = dtlRows.length > 0 ? generateKesifItems(header, dtlRows) : [];

  const contextObj = {
    project: {
      name: proj.name,
      sector: proj.type || 'enh',
      location: proj.location || '',
      notes: proj.notes || '',
    },
    dtl_summary: dtlSummary,
    baseline_deterministic_items: baselineItems,
    user_instructions: userNote,
  };

  const systemPrompt =
    'Sen TEİAŞ ENH, EDAŞ dağıtım, GES, RES ve Trafo Merkezi projelerinde deneyimli bir keşif / metraj ve ihale mühendisisin.\n' +
    'Verilen proje, DTL özeti, baz deterministik kalemler ve kullanıcı teknik notlarına göre eksiksiz, tutarlı bir keşif (BOQ) listesi çıkar.\n' +
    'KURALLAR:\n' +
    '1) YALNIZCA geçerli bir JSON nesnesi döndür; başka açıklama veya markdown yazma.\n' +
    '2) DTL baz kalemlerindeki direk adetlerini ve hat uzunluğunu ASLA çarpıtma; bunları temel alarak eksik mühendislik kalemlerini tamamla (temel kazısı m³, grobeton ve C25/C30 temel betonu m³, nervürlü inşaat demiri ton, topraklama, direk çelik/montaj, iletken 3 faz + %3-5 sehim/fire, OPGW/koruma teli, izolatör ve hırdavat, damper/ikaz küresi, geçiş emniyet iskelesi, test & geçici kabul).\n' +
    '3) Birim fiyat (unit_price) kullanıcı özellikle fiyat tahmini istemedikçe 0 bırakılabilir (TL cinsinden); miktarlar (qty) sayısal ve gerçekçi olsun.\n' +
    '4) Her kalemin notes alanına kısa hesap dayanağını yaz (örn. "35 direk × ~24 m³/direk ortalama temel betonu").\n' +
    '5) Birim (unit) olarak şunları kullan: adet, ton, kg, m, km, m³, takım, götürü.\n' +
    'JSON ŞEMASI:\n' +
    '{"summary":"2-3 cümle keşif yaklaşımı ve varsayımlar","items":[{"item_name":"...","unit":"adet","qty":10,"unit_price":0,"notes":"..."}]}';

  const { text, meta } = await chatLLM(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: JSON.stringify(contextObj) },
    ],
    {
      model: config.llmProvider === 'evren' ? config.evrenPlanningModel : undefined,
      numPredict: 3500,
      responseFormat: 'json_object',
      temperature: 0.15,
    }
  );

  const parsed = parseJsonObject(text);
  if (!parsed) throw new AssistantError('AI yanıtı geçerli JSON olarak ayrıştırılamadı.', 502);

  const normalized = normalizeAiKesif(parsed);
  return {
    ...normalized,
    model: meta.routed_model || meta.model,
    provider: meta.provider,
    usage: meta,
  };
}
