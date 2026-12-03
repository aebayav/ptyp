import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, MapPin, Plus, Receipt, Sun, Wind, Zap } from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../AuthContext';
import { fmtMoney, fmtNum } from '../../utils';
import Modal from '../../components/Modal';

export default function GesResOverview() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: '',
    type: 'ges',
    capacity: '',
    employer: '',
    contract_no: '',
    start_date: '',
    end_date: '',
  });

  async function load() {
    setLoading(true);
    setErr(null);
    try {
      const res = await api.get('/api/ges-res/overview');
      setData(res);
    } catch (e) {
      setErr(e.message || 'GES/RES özeti yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post('/api/ges-res/projects', form);
      setCreateOpen(false);
      setForm({ name: '', type: 'ges', capacity: '', employer: '', contract_no: '', start_date: '', end_date: '' });
      await load();
    } catch (ex) {
      setErr(ex.message || 'Santral projesi oluşturulamadı.');
    } finally {
      setBusy(false);
    }
  }

  const s = data?.summary || {
    project_count: 0,
    ges_count: 0,
    res_count: 0,
    total_units: 0,
    completed_units: 0,
    progress_pct: 0,
    total_mw: 0,
    total_ledger: 0,
    checks_total: 0,
    checks_passed: 0,
    commissioning_pct: 0,
  };
  const projects = data?.projects || [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sun size={22} color="#f59e0b" />
            <span>GES / RES EPC Modülü</span>
          </h1>
          <p className="muted">
            Güneş (Blok / İnvertör / Panel) ve Rüzgar (Türbin / WTG) santral projeleri için bağımsız saha, harita, hakediş ve devreye alma yönetimi.
          </p>
        </div>
        {isOwner && (
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            <Plus size={16} />
            <span>Yeni Santral Projesi</span>
          </button>
        )}
      </div>

      {err && <div className="form-error" style={{ marginBottom: 14 }}>{err}</div>}

      <div className="kpi-grid" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <div className="kpi-label">Santral Projeleri</div>
          <div className="kpi-value">{s.project_count}</div>
          <div className="kpi-sub">{s.ges_count} GES · {s.res_count} RES</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Tanımlı Kurulu Güç</div>
          <div className="kpi-value">{fmtNum(s.total_mw, 2)} MW</div>
          <div className="kpi-sub">{s.total_units} ünite ({s.completed_units} tamamlandı)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Genel İlerleme</div>
          <div className="kpi-value">%{s.progress_pct}</div>
          <div className="kpi-sub">Kabul testleri: %{s.commissioning_pct} ({s.checks_passed}/{s.checks_total})</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Toplam Günlük Hakediş</div>
          <div className="kpi-value">{fmtMoney(s.total_ledger)}</div>
          <div className="kpi-sub">SHA-256 hash-zincirli defter</div>
        </div>
      </div>

      {loading ? (
        <div className="card">Yükleniyor…</div>
      ) : projects.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 36 }}>
          <Zap size={32} style={{ opacity: 0.4, marginBottom: 8 }} />
          <h3>Henüz GES veya RES santral projesi yok</h3>
          <p className="muted" style={{ marginBottom: 16 }}>
            İlk güneş veya rüzgar santrali projenizi oluşturup blok / türbin ünitelerini tanımlayabilirsiniz.
          </p>
          {isOwner && (
            <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={16} />
              <span>İlk Santral Projesini Oluştur</span>
            </button>
          )}
        </div>
      ) : (
        <div className="ges-res-grid">
          {projects.map((p) => {
            const isGes = p.type === 'ges';
            return (
              <div key={p.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span className={`badge ${isGes ? 'badge-amber' : 'badge-blue'}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {isGes ? <Sun size={12} /> : <Wind size={12} />}
                        {isGes ? 'GES EPC' : 'RES EPC'}
                      </span>
                      {p.capacity && <span className="badge badge-gray">{p.capacity}</span>}
                    </div>
                    <h3 style={{ margin: 0 }}>{p.name}</h3>
                    {p.employer && <div className="muted" style={{ fontSize: 12 }}>{p.employer}</div>}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 700, fontSize: 18 }}>%{p.progress_pct}</div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {p.completed_units}/{p.unit_count} {p.template?.asset_plural || 'ünite'}
                    </div>
                  </div>
                </div>

                <div style={{ height: 6, borderRadius: 999, background: 'var(--border)', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${p.progress_pct}%`,
                      height: '100%',
                      background: isGes ? '#f59e0b' : '#0ea5e9',
                      transition: 'width 0.25s ease',
                    }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 13 }}>
                  <div>
                    <span className="muted">Ünite Gücü:</span> <strong>{fmtNum(p.units_mw, 2)} MW</strong>
                  </div>
                  <div>
                    <span className="muted">Hakediş:</span> <strong>{fmtMoney(p.ledger_total)}</strong>
                  </div>
                  <div>
                    <span className="muted">Test/Kabul:</span>{' '}
                    <strong>{p.checks_passed}/{p.checks_total}</strong>
                  </div>
                  <div>
                    <span className="muted">Sözleşme:</span> <strong>{p.contract_no || '—'}</strong>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 'auto', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                  <Link to={`/ges-res/saha?project=${p.id}`} className="btn btn-sm">
                    <Zap size={14} /> Saha & Üniteler
                  </Link>
                  <Link to={`/ges-res/harita?project=${p.id}`} className="btn btn-sm">
                    <MapPin size={14} /> Harita
                  </Link>
                  {isOwner && (
                    <Link to={`/ges-res/hakedis?project=${p.id}`} className="btn btn-sm">
                      <Receipt size={14} /> Hakediş
                    </Link>
                  )}
                  <Link to={`/ges-res/devreye-alma?project=${p.id}`} className="btn btn-sm">
                    <CheckCircle2 size={14} /> Test & Kabul
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {createOpen && (
        <Modal title="Yeni GES / RES Santral Projesi" onClose={() => setCreateOpen(false)}>
          <form onSubmit={handleCreate}>
            <div className="field">
              <label>Santral Tipi *</label>
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                <option value="ges">GES — Güneş Enerjisi Santrali EPC</option>
                <option value="res">RES — Rüzgar Enerjisi Santrali EPC</option>
              </select>
            </div>
            <div className="field">
              <label>Santral / Proje Adı *</label>
              <input
                required
                placeholder={form.type === 'ges' ? 'Örn. Karapınar 50 MWp GES EPC' : 'Örn. Bergama 42 MWm RES EPC'}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Kurulu Güç (MWp / MWm)</label>
                <input
                  placeholder={form.type === 'ges' ? '50 MWp / 42 MWe' : '42 MWm (10 x 4.2 MW)'}
                  value={form.capacity}
                  onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Yatırımcı / İşveren</label>
                <input
                  placeholder="İşveren firma"
                  value={form.employer}
                  onChange={(e) => setForm({ ...form, employer: e.target.value })}
                />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Sözleşme No</label>
                <input value={form.contract_no} onChange={(e) => setForm({ ...form, contract_no: e.target.value })} />
              </div>
              <div className="field">
                <label>Başlangıç</label>
                <input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
              </div>
              <div className="field">
                <label>Bitiş</label>
                <input type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Oluşturuluyor…' : 'Santrali Oluştur'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
