import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import Modal from '../components/Modal';
import { fmtDate, fmtMoney } from '../utils';

const todayIso = () => new Date().toISOString().slice(0, 10);
const EMPTY_COST = { cost_date: todayIso(), category: 'malzeme', description: '', vendor: '', document_no: '', amount: '' };
const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const compact = (v) =>
  Math.abs(v) >= 1e6 ? `${(v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} mn` : Math.abs(v) >= 1e3 ? `${Math.round(v / 1e3)} bin` : String(Math.round(v));

const W = 760;
const H = 260;
const PAD = { l: 64, r: 92, t: 16, b: 32 };

// Kümülatif gelir ve gider (aylık). İki seri, tek eksen; üzerine gelince ay detayı.
function CostChart({ series }) {
  const [hover, setHover] = useState(null);
  const chart = useMemo(() => {
    if (series.length === 0) return null;
    const raw = Math.max(1, ...series.map((s) => Math.max(s.cum_earned, s.cum_cost)));
    // Okunur eksen: üst sınırı 1-2-2,5-5 × 10^k'ye yuvarla
    const mag = 10 ** Math.floor(Math.log10(raw));
    const max = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((v) => v >= raw);
    const n = series.length;
    const x = (i) => PAD.l + (n === 1 ? (W - PAD.l - PAD.r) / 2 : (i * (W - PAD.l - PAD.r)) / (n - 1));
    const y = (v) => H - PAD.b - (Math.max(0, v) / max) * (H - PAD.t - PAD.b);
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
    return {
      x,
      y,
      ticks,
      earned: series.map((s, i) => `${x(i)},${y(s.cum_earned)}`).join(' '),
      cost: series.map((s, i) => `${x(i)},${y(s.cum_cost)}`).join(' '),
      step: n > 1 ? (W - PAD.l - PAD.r) / (n - 1) : W,
    };
  }, [series]);
  if (!chart) return <div className="empty">Henüz gelir veya gider kaydı yok.</div>;
  const last = series[series.length - 1];
  const labelEvery = Math.ceil(series.length / 8);
  const h = hover != null ? series[hover] : null;
  // Uç etiketleri çakışmasın
  let ye = chart.y(last.cum_earned) + 4;
  let yc = chart.y(last.cum_cost) + 4;
  if (Math.abs(ye - yc) < 14) {
    if (ye <= yc) yc = ye + 14;
    else ye = yc + 14;
  }

  return (
    <div style={{ position: 'relative' }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label="Kümülatif gelir ve gider grafiği"
        onMouseLeave={() => setHover(null)}
      >
        {chart.ticks.map((v, i) => (
          <g key={i}>
            <line x1={PAD.l} x2={W - PAD.r} y1={chart.y(v)} y2={chart.y(v)} stroke="var(--row-border)" strokeDasharray={i === 0 ? undefined : '3 4'} />
            <text x={PAD.l - 8} y={chart.y(v) + 4} textAnchor="end" fontSize={11} fontFamily="var(--font-mono)" fill="var(--muted)">
              {compact(v)}
            </text>
          </g>
        ))}
        {series.map((s, i) =>
          i % labelEvery === 0 || i === series.length - 1 ? (
            <text key={s.month} x={chart.x(i)} y={H - 10} textAnchor="middle" fontSize={11} fontFamily="var(--font-mono)" fill="var(--muted)">
              {monthLabel(s.month)}
            </text>
          ) : null
        )}
        {h && <line x1={chart.x(hover)} x2={chart.x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="var(--border-strong)" />}
        <polyline points={chart.earned} fill="none" stroke="var(--chart-revenue)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <polyline points={chart.cost} fill="none" stroke="var(--chart-cost)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {h &&
          [
            [h.cum_earned, 'var(--chart-revenue)'],
            [h.cum_cost, 'var(--chart-cost)'],
          ].map(([v, col], k) => (
            <circle key={k} cx={chart.x(hover)} cy={chart.y(v)} r={4} fill={col} stroke="var(--card)" strokeWidth={2} />
          ))}
        <text x={W - PAD.r + 8} y={ye} fontSize={11.5} fill="var(--text-secondary)">Gelir</text>
        <text x={W - PAD.r + 8} y={yc} fontSize={11.5} fill="var(--text-secondary)">Gider</text>
        {series.map((s, i) => (
          <rect
            key={s.month}
            x={chart.x(i) - chart.step / 2}
            y={PAD.t}
            width={chart.step}
            height={H - PAD.t - PAD.b}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onTouchStart={() => setHover(i)}
          />
        ))}
      </svg>
      {h && (
        <div
          className="chart-tip"
          style={{
            left: `${(chart.x(hover) / W) * 100}%`,
            top: 8,
            transform: chart.x(hover) > W / 2 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)',
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 4 }}>{monthLabel(h.month)}</div>
          <div className="tip-row"><span className="chart-swatch revenue" /> Gelir {fmtMoney(h.cum_earned)} <span className="muted">(+{fmtMoney(h.earned)})</span></div>
          <div className="tip-row"><span className="chart-swatch cost" /> Gider {fmtMoney(h.cum_cost)} <span className="muted">(+{fmtMoney(h.cost)})</span></div>
        </div>
      )}
    </div>
  );
}

export default function Maliyet() {
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [costModal, setCostModal] = useState(null);
  const [settingsModal, setSettingsModal] = useState(null);
  const [showTable, setShowTable] = useState(false);
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get('/api/projects')
      .then((p) => {
        setProjects(p);
        if (p.length) setProjectId(p[0].id);
      })
      .catch((e) => setError(e.message));
  }, []);

  async function load() {
    if (projectId == null) return;
    try {
      setError(null);
      setData(await api.get(`/api/costs/${projectId}`));
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const catLabel = useMemo(() => Object.fromEntries((data?.categories_meta || []).map((c) => [c.key, c.label])), [data]);

  async function save(fn, close) {
    setSaving(true);
    setFormError(null);
    try {
      await fn();
      close();
      await load();
    } catch (e) {
      setFormError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function removeCost(c) {
    if (!window.confirm(`"${c.description}" gideri silinsin mi?`)) return;
    try {
      await api.del(`/api/costs/${projectId}/costs/${c.id}`);
      await load();
    } catch (e) {
      setError(e.message);
    }
  }

  const s = data?.summary;
  const neg = (v) => (v != null && v < 0 ? { color: 'var(--red)' } : undefined);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Maliyet ve kârlılık</h1>
          <p className="sub">Gelir (hakediş) karşısında gider, bütçe ve tamamlanma tahmini · tutarlar KDV hariç</p>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            className="btn"
            disabled={!data}
            onClick={() => {
              setFormError(null);
              setSettingsModal({
                contract_amount: data.settings.contract_amount ?? '',
                budgets: Object.fromEntries(data.categories_meta.map((c) => [c.key, data.settings.budgets[c.key] ?? ''])),
              });
            }}
          >
            Sözleşme ve bütçe
          </button>
          <button className="btn btn-accent" disabled={!data} onClick={() => { setFormError(null); setCostModal({ form: EMPTY_COST }); }}>
            + Gider
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
        <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Proje</span>
        <select value={projectId ?? ''} onChange={(e) => setProjectId(Number(e.target.value))}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>

      {error && <div className="error-banner"><span>{error}</span></div>}
      {!data ? (
        !error && <div className="empty">Yükleniyor…</div>
      ) : (
        <>
          <div className="grid-cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
            <div className="stat-card">
              <div className="stat-label">Sözleşme bedeli</div>
              <div className="stat-value">{s.contract_amount != null ? compact(s.contract_amount) : '—'}</div>
              <div className="stat-meta">
                {s.contract_source === 'kesif' ? 'Keşif toplamından' : s.contract_source === 'contract' ? fmtMoney(s.contract_amount) : 'Girilmedi'}
              </div>
            </div>
            <div className="stat-card accent">
              <div className="stat-label">Gerçekleşen gelir</div>
              <div className="stat-value">{compact(s.earned)}</div>
              {s.progress_pct != null && (
                <div className="stat-meter" aria-hidden="true">
                  <div className="stat-meter-fill" style={{ width: `${s.progress_pct}%` }} />
                </div>
              )}
              <div className="stat-meta">
                {s.progress_pct != null ? `%${s.progress_pct} · ` : ''}
                {s.earned_source === 'payments' ? 'aylık hakedişlerden' : 'günlük defterden'}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Gerçekleşen gider</div>
              <div className="stat-value">{compact(s.actual_cost)}</div>
              <div className="stat-meta">{s.budget_total > 0 ? `Bütçe ${compact(s.budget_total)}` : 'Bütçe girilmedi'}</div>
            </div>
            <div className={`stat-card ${s.margin < 0 ? 'warn' : ''}`}>
              <div className="stat-label">Brüt kâr (bugüne kadar)</div>
              <div className="stat-value" style={neg(s.margin)}>{compact(s.margin)}</div>
              <div className="stat-meta">{s.margin_pct != null ? `Marj %${s.margin_pct}` : '—'}</div>
            </div>
            <div className={`stat-card ${s.forecast_margin != null && s.forecast_margin < 0 ? 'warn' : ''}`}>
              <div className="stat-label">Tahmini kâr (iş bitiminde)</div>
              <div className="stat-value" style={neg(s.forecast_margin)}>{s.forecast_margin != null ? compact(s.forecast_margin) : '—'}</div>
              <div className="stat-meta">
                {s.forecast_cost == null
                  ? 'Bütçe veya ilerleme gerekli'
                  : `Maliyet ${compact(s.forecast_cost)} · ${s.forecast_basis === 'trend' ? 'gerçekleşen eğilimden' : 'bütçeden'}`}
                {s.forecast_margin_pct != null && ` · %${s.forecast_margin_pct}`}
              </div>
            </div>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <div className="chart-header">
              <h3>Kümülatif gelir ve gider</h3>
              <div className="chart-legend">
                <span className="chart-legend-item"><span className="chart-swatch revenue" /><span>Gelir</span></span>
                <span className="chart-legend-item"><span className="chart-swatch cost" /><span>Gider</span></span>
                <button type="button" className="btn btn-sm" onClick={() => setShowTable((v) => !v)}>
                  {showTable ? 'Grafik' : 'Tablo'}
                </button>
              </div>
            </div>
            {showTable ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Ay</th>
                      <th className="num">Gelir</th>
                      <th className="num">Gider</th>
                      <th className="num">Kümülatif gelir</th>
                      <th className="num">Kümülatif gider</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.series.map((r) => (
                      <tr key={r.month}>
                        <td>{monthLabel(r.month)}</td>
                        <td className="num">{fmtMoney(r.earned)}</td>
                        <td className="num">{fmtMoney(r.cost)}</td>
                        <td className="num">{fmtMoney(r.cum_earned)}</td>
                        <td className="num">{fmtMoney(r.cum_cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <CostChart series={data.series} />
            )}
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <h3>Bütçe karşısında gider</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Kategori</th>
                    <th className="num">Bütçe</th>
                    <th className="num">Gerçekleşen</th>
                    <th className="num">Kalan</th>
                    <th style={{ width: '24%' }}>Kullanım</th>
                  </tr>
                </thead>
                <tbody>
                  {data.categories.map((c) => (
                    <tr key={c.key}>
                      <td>{c.label}</td>
                      <td className="num">{c.budget ? fmtMoney(c.budget) : <span className="muted">—</span>}</td>
                      <td className="num">{fmtMoney(c.actual)}</td>
                      <td className="num" style={c.budget && c.remaining < 0 ? { color: 'var(--red)' } : undefined}>
                        {c.budget ? fmtMoney(c.remaining) : <span className="muted">—</span>}
                      </td>
                      <td>
                        {c.used_pct != null ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div className="stat-meter" style={{ flex: 1, marginTop: 0 }}>
                              <div
                                className="stat-meter-fill"
                                style={{ width: `${Math.min(100, c.used_pct)}%`, background: c.used_pct > 100 ? 'var(--red)' : undefined }}
                              />
                            </div>
                            <span className="mono" style={{ fontSize: 12, minWidth: 48, textAlign: 'right' }}>%{c.used_pct}</span>
                          </div>
                        ) : (
                          <span className="muted" style={{ fontSize: 12 }}>Bütçe yok</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h3>Giderler</h3>
            {data.costs.length === 0 ? (
              <div className="empty">Henüz gider yok. Onaylanan taşeron hakedişleri burada otomatik görünür.</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Tarih</th>
                      <th>Kategori</th>
                      <th>Açıklama</th>
                      <th>Firma / Belge</th>
                      <th className="num">Tutar</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.costs.map((c) => (
                      <tr key={c.id}>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(c.cost_date)}</td>
                        <td>{catLabel[c.category] || c.category}</td>
                        <td>
                          {c.description}
                          {c.source === 'subcontractor_payment' && <span className="badge badge-gray" style={{ marginLeft: 6 }}>otomatik</span>}
                        </td>
                        <td style={{ fontSize: 12.5 }}>{[c.vendor, c.document_no].filter(Boolean).join(' · ') || <span className="muted">—</span>}</td>
                        <td className="num" style={{ fontWeight: 600 }}>{fmtMoney(c.amount)}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {c.source === 'manual' && (
                            <>
                              <button className="btn btn-sm" onClick={() => { setFormError(null); setCostModal({ item: c, form: { ...c } }); }}>
                                Düzenle
                              </button>{' '}
                              <button className="btn btn-sm btn-danger" onClick={() => removeCost(c)}>Sil</button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {costModal && (
        <Modal title={costModal.item ? 'Gideri Düzenle' : 'Yeni Gider'} onClose={() => setCostModal(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = costModal.form;
              save(
                () => (costModal.item ? api.put(`/api/costs/${projectId}/costs/${costModal.item.id}`, f) : api.post(`/api/costs/${projectId}/costs`, f)),
                () => setCostModal(null)
              );
            }}
          >
            {formError && <div className="form-error">{formError}</div>}
            {(() => {
              const f = costModal.form;
              const set = (k) => (e) => setCostModal((m) => ({ ...m, form: { ...m.form, [k]: e.target.value } }));
              return (
                <>
                  <div className="form-row">
                    <div className="field">
                      <label>Tarih *</label>
                      <input type="date" value={f.cost_date} onChange={set('cost_date')} required />
                    </div>
                    <div className="field">
                      <label>Kategori *</label>
                      <select value={f.category} onChange={set('category')}>
                        {data.categories_meta.map((c) => (
                          <option key={c.key} value={c.key}>{c.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="field">
                    <label>Açıklama *</label>
                    <input value={f.description} onChange={set('description')} required placeholder="Örn: C30 hazır beton 24 m³" />
                  </div>
                  <div className="form-row">
                    <div className="field">
                      <label>Firma</label>
                      <input value={f.vendor} onChange={set('vendor')} />
                    </div>
                    <div className="field">
                      <label>Fatura / belge no</label>
                      <input value={f.document_no} onChange={set('document_no')} />
                    </div>
                  </div>
                  <div className="field">
                    <label>Tutar (TL, KDV hariç) *</label>
                    <input type="number" step="0.01" value={f.amount} onChange={set('amount')} required />
                  </div>
                  {f.category === 'taseron' && (
                    <p className="muted" style={{ fontSize: 12 }}>Taşeronlar sayfasında onaylanan hakedişler zaten otomatik eklenir; burada yalnızca onların dışındaki taşeron giderlerini girin.</p>
                  )}
                </>
              );
            })()}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setCostModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-accent" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </form>
        </Modal>
      )}

      {settingsModal && (
        <Modal title="Sözleşme bedeli ve bütçe" onClose={() => setSettingsModal(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save(() => api.put(`/api/costs/${projectId}/settings`, settingsModal), () => setSettingsModal(null));
            }}
          >
            {formError && <div className="form-error">{formError}</div>}
            <div className="field">
              <label>Sözleşme bedeli (TL, KDV hariç)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={settingsModal.contract_amount}
                placeholder="Boşsa keşif toplamı kullanılır"
                onChange={(e) => setSettingsModal((m) => ({ ...m, contract_amount: e.target.value }))}
              />
            </div>
            <div className="form-row" style={{ flexWrap: 'wrap' }}>
              {data.categories_meta.map((c) => (
                <div className="field" key={c.key} style={{ minWidth: 180 }}>
                  <label>{c.label} bütçesi</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={settingsModal.budgets[c.key]}
                    onChange={(e) => setSettingsModal((m) => ({ ...m, budgets: { ...m.budgets, [c.key]: e.target.value } }))}
                  />
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setSettingsModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-accent" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
