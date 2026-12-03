// Proje konumu için önümüzdeki günlerin rüzgar tahmini ve montaj riski (Open-Meteo).
import { useEffect, useState } from 'react';
import { Wind } from 'lucide-react';
import { api } from '../api';
import { fmtDate } from '../utils';

export const RISK = {
  ok: { label: 'Uygun', cls: 'badge-green' },
  caution: { label: 'Dikkat', cls: 'badge-amber' },
  stop: { label: 'Montaj yok', cls: 'badge-red' },
};

const WEATHER_TR = { acik: 'Açık', bulutlu: 'Bulutlu', yagmurlu: 'Yağmurlu', firtina: 'Fırtına', kar: 'Kar', sisli: 'Sisli' };
const DAY_TR = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

export default function WindForecast({ projectId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (projectId == null) return;
    let alive = true;
    setData(null);
    setError(null);
    api
      .get(`/api/weather/forecast?project_id=${projectId}&days=5`)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [projectId]);

  if (projectId == null) return null;

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <Wind size={16} strokeWidth={1.75} aria-hidden="true" />
        <h3 style={{ margin: 0 }}>Montaj rüzgar tahmini</h3>
        {data && (
          <span className="muted" style={{ fontSize: 12, marginLeft: 'auto' }}>
            Dikkat ≥ {data.thresholds.caution_ms} m/s · Montaj yok ≥ {data.thresholds.stop_ms} m/s (hamle ×1,5)
          </span>
        )}
      </div>
      {error && <div className="muted" style={{ fontSize: 13 }}>{error}</div>}
      {!error && !data && <div className="muted" style={{ fontSize: 13 }}>Yükleniyor…</div>}
      {data && (
        <div className="wind-days">
          {data.days.map((d) => {
            const risk = RISK[d.wind_risk] || RISK.ok;
            return (
              <div key={d.date} className={`wind-day risk-${d.wind_risk}`}>
                <div className="wind-day-date">
                  {DAY_TR[new Date(`${d.date}T12:00:00`).getDay()]} {fmtDate(d.date).slice(0, 5)}
                </div>
                <div className="wind-day-val">
                  {d.wind_max_ms ?? '—'} <small>m/s</small>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  Hamle {d.gust_max_ms ?? '—'} · {WEATHER_TR[d.weather] || ''}
                  {d.precipitation_mm > 0 ? ` · ${d.precipitation_mm} mm` : ''}
                </div>
                <span className={`badge ${risk.cls}`}>{risk.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
