import { useEffect, useState } from 'react';
import { api } from './api';

export const CURRENCIES = ['TRY', 'USD', 'EUR'];

export const UNITS = ['adet', 'm', 'km', 'kg', 'ton', 'takım', 'set', 'varil'];

export const CATEGORY_SUGGESTIONS = [
  'ENH - Direk',
  'ENH - İletken',
  'ENH - İzolatör / Donanım',
  'ENH - Koruma İletkeni (OPGW)',
  'Trafo Merkezi - Güç Trafosu',
  'Trafo Merkezi - Şalt Ekipmanı',
  'Trafo Merkezi - Koruma & Kontrol',
  'Trafo Merkezi - Ölçü Ekipmanı',
  'Kablo',
  'Topraklama',
  'Aydınlatma',
  'Diğer',
];

export const MATERIAL_STATUS = {
  open: { label: 'Teklif toplanıyor', cls: 'badge-blue' },
  evaluating: { label: 'Değerlendirmede', cls: 'badge-amber' },
  ordered: { label: 'Sipariş verildi', cls: 'badge-green' },
  delivered: { label: 'Teslim alındı', cls: 'badge-gray' },
};

export const QUOTE_STATUS = {
  requested: { label: 'Talep edildi', cls: 'badge-amber' },
  received: { label: 'Teklif alındı', cls: 'badge-blue' },
  selected: { label: 'Seçildi', cls: 'badge-green' },
};

export const INVOICE_STATUS = {
  draft: { label: 'Taslak', cls: 'badge-gray' },
  submitted: { label: 'Gönderildi', cls: 'badge-blue' },
  accepted: { label: 'Kabul edildi', cls: 'badge-green' },
  rejected: { label: 'Reddedildi', cls: 'badge-red' },
  cancelled: { label: 'İptal', cls: 'badge-gray' },
};

export const VAT_RATES = [0, 1, 10, 20];

const TR_MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

// Son teklif tarihi metni (tarayıcının yerel saatine göre; sunucu Europe/Istanbul kullanır)
export function deadlineInfo(iso, now = new Date()) {
  if (!iso) return { text: 'Süre sınırı yok', level: 'none' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { text: 'Süre sınırı yok', level: 'none' };
  // Son teklif dakikasının sonunda dolar (23:59 → 24:00); kalan süre kapanış anına göre hesaplanır.
  const ms = d.getTime() + 60000 - now.getTime();
  if (ms <= 0) return { text: 'Süre doldu', level: 'passed' };
  const pad = (n) => String(n).padStart(2, '0');
  const when = `${d.getDate()} ${TR_MONTHS[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const hours = Math.floor(ms / 3600000);
  if (hours < 24) {
    const left = hours >= 1 ? `${hours} saat` : `${Math.max(1, Math.ceil(ms / 60000))} dk`;
    return { text: `Son gün: ${when} · ${left} kaldı`, level: 'soon' };
  }
  return { text: `Son gün: ${when} · ${Math.floor(hours / 24)} gün kaldı`, level: 'ok' };
}

export function fmtMoney(value, currency = 'TRY') {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return '—';
  try {
    return new Intl.NumberFormat('tr-TR', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(value);
  }
}

export function fmtNum(value, maximumFractionDigits = 3) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return '—';
  return Number(value).toLocaleString('tr-TR', { maximumFractionDigits });
}

export function fmtDate(s) {
  if (!s) return '—';
  const d = new Date(String(s).replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString('tr-TR');
}

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function StatusBadge({ meta }) {
  if (!meta) return null;
  return <span className={`badge ${meta.cls}`}>{meta.label}</span>;
}

// Harita sayfalarının (RouteMap, Kamulastirma, Saha) ortak kullandığı dinamik Leaflet yükleyicisi
let leafletPromise = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    js.onload = () => resolve(window.L);
    js.onerror = () => {
      leafletPromise = null;
      reject(new Error('Harita kütüphanesi yüklenemedi (internet gerekli).'));
    };
    document.head.appendChild(js);
  });
  return leafletPromise;
}

const PROJECT_KEY = 'ptyp_project_id';
const PROJECTS_CACHE_KEY = 'ptyp_projects_cache';
const WORKSPACE_KEY = 'ptyp_workspace';

export function isRenewableProject(p) {
  const t = String(p?.type || '').toLowerCase();
  return t === 'ges' || t === 'res';
}

export function getActiveWorkspace() {
  try {
    return localStorage.getItem(WORKSPACE_KEY) === 'ges_res' ? 'ges_res' : 'enh';
  } catch {
    return 'enh';
  }
}

export function setActiveWorkspace(ws) {
  const clean = ws === 'ges_res' ? 'ges_res' : 'enh';
  try {
    localStorage.setItem(WORKSPACE_KEY, clean);
  } catch {
    /* yok say */
  }
  window.dispatchEvent(new CustomEvent('ptyp:workspace', { detail: clean }));
  return clean;
}

export function useWorkspace() {
  const [ws, setWs] = useState(() => getActiveWorkspace());
  useEffect(() => {
    const onChange = (e) => {
      setWs(e?.detail === 'ges_res' ? 'ges_res' : getActiveWorkspace());
    };
    window.addEventListener('ptyp:workspace', onChange);
    return () => window.removeEventListener('ptyp:workspace', onChange);
  }, []);
  return [ws, setActiveWorkspace];
}

function filterProjectsByScope(list, scope, workspace) {
  const arr = Array.isArray(list) ? list : [];
  if (scope === 'all') return arr;
  const target = scope === 'auto' ? workspace : scope;
  if (target === 'ges_res') return arr.filter(isRenewableProject);
  return arr.filter((p) => !isRenewableProject(p));
}

function loadCachedProjects() {
  try {
    const raw = localStorage.getItem(PROJECTS_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedProjects(list) {
  try {
    if (Array.isArray(list)) localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify(list));
  } catch {
    /* localStorage kapalıysa sessiz geç */
  }
}

// Tüm proje bazlı sayfalar arasında seçili projeyi korur (çalışma alanına göre filtrelenir)
export function useProjects(preferredId = null, scope = 'auto') {
  const [workspace] = useWorkspace();
  const [allProjects, setAllProjects] = useState(() => loadCachedProjects());
  const projects = filterProjectsByScope(allProjects, scope, workspace);

  const [projectId, setProjectIdState] = useState(() => {
    const pref = preferredId != null ? Number(preferredId) : NaN;
    if (Number.isInteger(pref) && pref > 0) return pref;
    try {
      const saved = Number(localStorage.getItem(PROJECT_KEY));
      const initial = filterProjectsByScope(loadCachedProjects(), scope, getActiveWorkspace());
      if (Number.isInteger(saved) && saved > 0 && initial.some((x) => x.id === saved)) return saved;
      return initial[0]?.id ?? null;
    } catch {
      return null;
    }
  });

  function setProjectId(idOrFn) {
    setProjectIdState((prev) => {
      const raw = typeof idOrFn === 'function' ? idOrFn(prev) : idOrFn;
      const next = raw == null || raw === '' ? null : Number(raw);
      try {
        if (next != null && Number.isFinite(next)) localStorage.setItem(PROJECT_KEY, String(next));
        else localStorage.removeItem(PROJECT_KEY);
      } catch {
        /* localStorage kapalıysa sessiz geç */
      }
      return next;
    });
  }

  useEffect(() => {
    setProjectId((prev) => {
      const pref = preferredId != null ? Number(preferredId) : null;
      if (pref && projects.some((x) => x.id === pref)) return pref;
      if (prev && projects.some((x) => x.id === prev)) return prev;
      return projects[0]?.id ?? null;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, allProjects.length]);

  async function reloadProjects() {
    try {
      const p = await api.get('/api/projects');
      setAllProjects(p);
      saveCachedProjects(p);
      const scoped = filterProjectsByScope(p, scope, getActiveWorkspace());
      setProjectId((prev) => {
        const pref = preferredId != null ? Number(preferredId) : null;
        if (pref && scoped.some((x) => x.id === pref)) return pref;
        if (prev && scoped.some((x) => x.id === prev)) return prev;
        return scoped[0]?.id ?? null;
      });
      return scoped;
    } catch (err) {
      const cached = loadCachedProjects();
      if (cached.length > 0) {
        setAllProjects(cached);
        const scoped = filterProjectsByScope(cached, scope, getActiveWorkspace());
        setProjectId((prev) => {
          const pref = preferredId != null ? Number(preferredId) : null;
          if (pref && scoped.some((x) => x.id === pref)) return pref;
          if (prev && scoped.some((x) => x.id === prev)) return prev;
          return scoped[0]?.id ?? null;
        });
        return scoped;
      }
      throw err;
    }
  }

  useEffect(() => {
    reloadProjects().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { projects, allProjects, projectId, setProjectId, reloadProjects };
}

export function ProjectBar({ projects, projectId, onChange, formatOption, children }) {
  return (
    <div className="project-bar">
      <span className="project-bar-label">Proje</span>
      <select value={projectId ?? ''} onChange={(e) => onChange(Number(e.target.value))}>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {formatOption ? formatOption(p) : p.name}
          </option>
        ))}
      </select>
      {children}
    </div>
  );
}

// Test/şeffaflık: belgenin hangi yöntemle okunduğunu açıklar
export function okumaBilgisi(d) {
  if (!d) return '';
  const yontem =
    {
      excel: 'Excel dosyası (hücre okuma)',
      'pdf-text': 'PDF metin katmanı',
      'pdf-ocr': 'PDF taranmış OCR (RapidOCR)',
      'tiff-ocr': 'TIFF OCR (RapidOCR)',
    }[d.source] || `Kaynak: ${d.source}`;
  let s = yontem;
  if (d.utm_zone_used) s += ` · Koordinat: UTM zone ${d.utm_zone_used} → WGS84 dönüşümü`;
  if (d.tm3_cm_used) s += ` · Koordinat: ITRF-96 3°TM (CM ${d.tm3_cm_used}) → WGS84 dönüşümü`;
  const pages = d.ocr?.pages || [];
  if (pages.length) {
    const cells = pages.flatMap((p) => p.rows.flat());
    const ai = cells.filter((c) => c.fallback === 'ollama').length;
    s += ` · ${pages.length} sayfa, ${cells.length} hücre`;
    if (ai > 0) s += ` · AI (ptyp-ai) ${ai} hücre düzeltti`;
  }
  const unc = d.ocr?.uncertain?.length || 0;
  if (unc > 0) s += ` · ${unc} satır düşük güven`;
  return s;
}

const DEFAULT_SECTOR_OPTIONS = [
  { id: 'enh', name: 'TEİAŞ ENH (154 / 380 kV)' },
  { id: 'edas', name: 'EDAŞ / TEDAŞ Dağıtım (OG/AG · Köşk · Yeraltı)' },
  { id: 'ges', name: 'GES — Güneş Enerjisi Santrali EPC' },
  { id: 'res', name: 'RES — Rüzgar Enerjisi Santrali EPC' },
  { id: 'tm', name: 'Trafo Merkezi (TM)' },
];

let _cachedSectorOptions = null;

export function useSectorOptions() {
  const [options, setOptions] = useState(_cachedSectorOptions || DEFAULT_SECTOR_OPTIONS);

  useEffect(() => {
    if (_cachedSectorOptions) return;
    let alive = true;
    api
      .get('/api/ledger/sector-templates')
      .then((res) => {
        if (!alive || !Array.isArray(res?.templates) || !res.templates.length) return;
        const mapped = res.templates.map((t) => ({ id: t.id, name: t.name }));
        _cachedSectorOptions = mapped;
        setOptions(mapped);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return { options, defaultSector: options[0]?.id || 'enh' };
}
