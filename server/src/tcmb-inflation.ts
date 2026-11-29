// TCMB resmi kamuya açık enflasyon tablolarından (API anahtarı gerektirmez)
// aylık TÜFE ve Yİ-ÜFE değişimlerini okuyup bileşik endeks serisi üretir.
// Pn = İn / İo oranı aylık değişimlerin bileşik çarpımıyla birebir aynıdır.

export const TCMB_TUFE_URL =
  'https://www.tcmb.gov.tr/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Istatistikler/Enflasyon+Verileri/Tuketici+Fiyatlari';

export const TCMB_UFE_URL =
  'https://www.tcmb.gov.tr/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Istatistikler/Enflasyon+Verileri/Uretici+Fiyatlari';

export interface TcmbRateRow {
  period: string; // YYYY-MM
  yearlyPct: number | null;
  monthlyPct: number;
}

export interface TcmbIndexRow {
  period: string; // YYYY-MM
  index_name: 'TUFE' | 'YI-UFE';
  value: number;
  monthlyPct: number;
  yearlyPct: number | null;
  notes: string;
}

function parseTrNumber(s: string): number | null {
  const clean = String(s || '')
    .replace(/&nbsp;/gi, '')
    .replace(/\s+/g, '')
    .replace(',', '.');
  if (!clean || clean === '-' || clean === '—') return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** TCMB HTML tablosundan (MM-YYYY → YYYY-MM) aylık ve yıllık % değişim satırlarını çıkarır. */
export function parseTcmbInflationHtml(html: string, kind: 'TUFE' | 'YI-UFE'): TcmbRateRow[] {
  const rows: TcmbRateRow[] = [];
  const seen = new Set<string>();
  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;

  while ((trMatch = trRegex.exec(html)) !== null) {
    const cells: string[] = [];
    const tdRegex = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi;
    let tdMatch: RegExpExecArray | null;
    while ((tdMatch = tdRegex.exec(trMatch[1])) !== null) {
      cells.push(stripTags(tdMatch[1]));
    }
    if (cells.length < 3) continue;
    const m = /^(\d{2})-(\d{4})$/.exec(cells[0]);
    if (!m) continue;
    const period = `${m[2]}-${m[1]}`;
    if (seen.has(period)) continue;

    let yearlyPct: number | null = null;
    let monthlyPct: number | null = null;

    if (kind === 'TUFE') {
      // [ '10-2026', '29.77', '2.58' ]
      yearlyPct = parseTrNumber(cells[1]);
      monthlyPct = parseTrNumber(cells[2]);
    } else {
      // [ '10-2026', ÜFE_yıllık, Yİ-ÜFE_yıllık, ÜFE_aylık, Yİ-ÜFE_aylık ]
      if (cells.length >= 5) {
        yearlyPct = parseTrNumber(cells[2]) ?? parseTrNumber(cells[1]);
        monthlyPct = parseTrNumber(cells[4]) ?? parseTrNumber(cells[3]);
      } else {
        yearlyPct = parseTrNumber(cells[1]);
        monthlyPct = parseTrNumber(cells[2]);
      }
    }

    if (monthlyPct === null) continue;
    seen.add(period);
    rows.push({ period, yearlyPct, monthlyPct });
  }

  // Kronolojik sırala (eskiden yeniye)
  rows.sort((a, b) => a.period.localeCompare(b.period));
  return rows;
}

/** Aylık % değişimlerden bileşik endeks serisi üretir (2003=100 bazına yakın başlangıçla). */
export function buildIndexSeries(rates: TcmbRateRow[], kind: 'TUFE' | 'YI-UFE'): TcmbIndexRow[] {
  if (rates.length === 0) return [];
  // 2004-12 resmi TÜİK TÜFE (2003=100) = 113.86; Yİ-ÜFE serisi 2003'ten başlar (100.00)
  let current = kind === 'TUFE' && rates[0].period.startsWith('2005-') ? 113.86 : 100.0;
  const out: TcmbIndexRow[] = [];

  for (const r of rates) {
    current = current * (1 + r.monthlyPct / 100);
    const val = Math.round(current * 100) / 100;
    const parts = [`TCMB · Aylık %${r.monthlyPct.toFixed(2)}`];
    if (r.yearlyPct != null) parts.push(`Yıllık %${r.yearlyPct.toFixed(2)}`);
    out.push({
      period: r.period,
      index_name: kind,
      value: val,
      monthlyPct: r.monthlyPct,
      yearlyPct: r.yearlyPct,
      notes: parts.join(' · '),
    });
  }
  return out;
}

/** TCMB kamuya açık sayfasından seçilen endeks serisini çeker. */
export async function fetchTcmbSeries(
  kind: 'TUFE' | 'YI-UFE',
  fetchImpl: typeof fetch = fetch
): Promise<TcmbIndexRow[]> {
  const url = kind === 'TUFE' ? TCMB_TUFE_URL : TCMB_UFE_URL;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const resp = await fetchImpl(url, {
      signal: ctrl.signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; PTYP/1.0)',
        accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!resp.ok) {
      throw new Error(`TCMB sayfası yanıt vermedi (HTTP ${resp.status}).`);
    }
    const html = await resp.text();
    const rates = parseTcmbInflationHtml(html, kind);
    if (rates.length === 0) {
      throw new Error('TCMB tablosundan enflasyon verisi ayrıştırılamadı.');
    }
    return buildIndexSeries(rates, kind);
  } finally {
    clearTimeout(timer);
  }
}
