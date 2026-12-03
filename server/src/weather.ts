// Hava durumu: Open-Meteo (ücretsiz, anahtarsız) üzerinden proje konumunun günlük
// hava verisi ve montaj (direk dikimi / vinç) için rüzgar riski.
//
// - Konum: projenin direklerinin ağırlık merkezi (poles.lat/lon ortalaması).
// - Son ~3 ay ve önümüzdeki 15 gün: api.open-meteo.com/v1/forecast
//   Daha eski günler: archive-api.open-meteo.com/v1/archive (ERA5 yeniden analiz)
// - Sonuçlar `weather_cache` tablosunda saklanır; geçmiş günler bir daha çekilmez.
import { pool } from './db';
import { config } from './config';

export type WeatherKind = 'acik' | 'bulutlu' | 'yagmurlu' | 'firtina' | 'kar' | 'sisli';
export type WindRisk = 'ok' | 'caution' | 'stop';

export interface DailyWeather {
  date: string;
  weather: WeatherKind;
  weather_code: number;
  temp_max: number | null;
  temp_min: number | null;
  wind_max_ms: number | null;
  gust_max_ms: number | null;
  precipitation_mm: number | null;
  wind_risk: WindRisk;
}

/** WMO hava kodu → günlük rapordaki hava seçenekleri. */
export function wmoToWeather(code: number): WeatherKind {
  if (code >= 95) return 'firtina'; // gök gürültülü fırtına
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'kar';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'yagmurlu';
  if (code === 45 || code === 48) return 'sisli';
  if (code >= 2) return 'bulutlu';
  return 'acik';
}

/**
 * Montaj rüzgar riski. Varsayılan eşikler (m/s, 10 m yükseklik) direk dikimi ve
 * mobil vinç operasyonları için muhafazakâr saha uygulamasıdır; şirket prosedürüne göre
 * WIND_CAUTION_MS / WIND_STOP_MS ile değiştirilebilir. Hamle (gust) için eşik 1,5 katıdır.
 */
export function windRisk(windMax: number | null, gustMax: number | null): WindRisk {
  const { windCautionMs: caution, windStopMs: stop } = config;
  const w = windMax ?? 0;
  const g = gustMax ?? 0;
  if (w >= stop || g >= stop * 1.5) return 'stop';
  if (w >= caution || g >= caution * 1.5) return 'caution';
  return 'ok';
}

const DAILY_VARS = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'wind_speed_10m_max',
  'wind_gusts_10m_max',
  'precipitation_sum',
].join(',');

const round1 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

/** Open-Meteo `daily` yanıtını günlük kayıtlara çevirir. */
export function parseDaily(json: any): DailyWeather[] {
  const d = json?.daily;
  if (!d || !Array.isArray(d.time)) return [];
  return d.time.map((date: string, i: number) => {
    const code = Number(d.weather_code?.[i] ?? 0);
    const wind = round1(d.wind_speed_10m_max?.[i]);
    const gust = round1(d.wind_gusts_10m_max?.[i]);
    return {
      date,
      weather: wmoToWeather(code),
      weather_code: code,
      temp_max: round1(d.temperature_2m_max?.[i]),
      temp_min: round1(d.temperature_2m_min?.[i]),
      wind_max_ms: wind,
      gust_max_ms: gust,
      precipitation_mm: round1(d.precipitation_sum?.[i]),
      wind_risk: windRisk(wind, gust),
    };
  });
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const todayIstanbul = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date()
  );

/** Tarih aralığı için doğru uç: forecast son ~90 günü kapsar, öncesi archive. */
export function openMeteoUrl(lat: number, lon: number, start: string, end: string, today = todayIstanbul()): string {
  const archive = daysBetween(start, today) > 85;
  const base = archive ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
  const q = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    daily: DAILY_VARS,
    start_date: start,
    end_date: end,
    timezone: 'Europe/Istanbul',
    wind_speed_unit: 'ms',
  });
  return `${base}?${q}`;
}

export class WeatherError extends Error {
  status = 400;
}

// Tahminler için kısa süreli bellek önbelleği (bildirim motoru 15 dk'da bir sorar)
const memo = new Map<string, { at: number; data: DailyWeather[] }>();
const MEMO_TTL_MS = 60 * 60 * 1000;

async function fetchRange(lat: number, lon: number, start: string, end: string): Promise<DailyWeather[]> {
  const url = openMeteoUrl(lat, lon, start, end);
  const hit = memo.get(url);
  if (hit && Date.now() - hit.at < MEMO_TTL_MS) return hit.data;
  const data = await fetchRangeUncached(url);
  if (memo.size > 500) memo.clear();
  memo.set(url, { at: Date.now(), data });
  return data;
}

async function fetchRangeUncached(url: string): Promise<DailyWeather[]> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  const json: any = await res.json().catch(() => null);
  if (!res.ok || json?.error) {
    const e = new WeatherError(`Hava durumu alınamadı: ${json?.reason || `HTTP ${res.status}`}`);
    e.status = 502;
    throw e;
  }
  return parseDaily(json);
}

/** Projenin temsilî konumu (direklerin ağırlık merkezi). */
export async function projectLocation(projectId: number): Promise<{ lat: number; lon: number } | null> {
  const { rows } = await pool.query(
    'SELECT AVG(lat)::float AS lat, AVG(lon)::float AS lon FROM poles WHERE project_id = $1',
    [projectId]
  );
  const { lat, lon } = rows[0] || {};
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}

/**
 * Proje için tarih aralığındaki günlük hava. Geçmiş günler önbellekten, eksikler ve
 * bugün/gelecek (tahmin değişebilir) Open-Meteo'dan gelir.
 */
export async function projectWeather(projectId: number, start: string, end: string): Promise<DailyWeather[]> {
  if (daysBetween(start, end) < 0 || daysBetween(start, end) > 31) throw new WeatherError('Tarih aralığı 0–31 gün olmalı.');
  const loc = await projectLocation(projectId);
  if (!loc) throw new WeatherError('Projede konumlu direk yok; hava durumu için önce KMZ/DTL yükleyin.');

  const today = todayIstanbul();
  const cached = await pool.query(
    `SELECT data FROM weather_cache WHERE project_id = $1 AND day BETWEEN $2 AND $3 AND day < $4`,
    [projectId, start, end, today]
  );
  const byDate = new Map<string, DailyWeather>(cached.rows.map((r) => [r.data.date, r.data]));
  const expected = daysBetween(start, end) + 1;
  if (byDate.size < expected) {
    for (const day of await fetchRange(loc.lat, loc.lon, start, end)) {
      byDate.set(day.date, day);
      if (day.date < today) {
        await pool.query(
          `INSERT INTO weather_cache (project_id, day, data) VALUES ($1, $2, $3)
           ON CONFLICT (project_id, day) DO UPDATE SET data = EXCLUDED.data, fetched_at = now()`,
          [projectId, day.date, day]
        );
      }
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export { todayIstanbul };
