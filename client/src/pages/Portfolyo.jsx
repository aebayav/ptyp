import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '../api';
import Modal from '../components/Modal';
import { fmtMoney, fmtDate, useProjects } from '../utils';

const TYPE_LABELS = {
  enh: 'ENH (TEİAŞ)',
  tm: 'Trafo Merkezi',
  trafo: 'Trafo Merkezi',
  edas: 'EDAŞ / TEDAŞ',
  ges: 'GES (Güneş)',
  res: 'RES (Rüzgar)',
};
const EMPTY_PROJ = { name: '', type: 'enh', capacity: '', employer: '', contract_no: '', start_date: '', end_date: '' };

// Portföy genel bakış: tüm projeler tek tabloda — ilerleme, saha, hakediş ve uyarılar.
// Satır sıralaması sunucudan gelir (uyarı çok → ilerleme yüksek).
export default function Portfolyo() {
  const { setProjectId, reload: reloadProjects } = useProjects();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_PROJ);
  const [formErr, setFormErr] = useState(null);
  const [saving, setSaving] = useState(false);

  async function submitNewProject(e) {
    e.preventDefault();
    setSaving(true);
    setFormErr(null);
    try {
      const created = await api.post('/api/projects', form);
      setNewOpen(false);
      setForm(EMPTY_PROJ);
      if (created?.id) setProjectId(created.id);
      if (reloadProjects) reloadProjects();
      await load();
    } catch (err) {
      setFormErr(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function load() {
    try {
      setError(null);
      setLoading(true);
      const d = await api.get('/api/overview/portfolio');
      setData(d);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  if (error) {
    return (
      <div>
        <div className="page-head">
          <h1>Portföy</h1>
        </div>
        <div className="error-banner">
          <span>Veriler yüklenemedi: {error}</span>
          <button className="btn btn-sm" onClick={load}>Tekrar dene</button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div>
        <div className="page-head"><h1>Portföy</h1></div>
        <div className="card">
          <div className="empty">{loading ? 'Yükleniyor…' : 'Veri bulunamadı'}</div>
        </div>
      </div>
    );
  }

  const { projects, totals } = data;

  const goProject = (id) => () => setProjectId(id);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Portföy</h1>
          <p className="sub">Tüm projelerin ilerleme, hakediş ve uyarı durumu</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={load} disabled={loading}>
            {loading ? 'Yenileniyor…' : 'Yenile'}
          </button>
          <button
            className="btn btn-primary"
            onClick={() => {
              setForm(EMPTY_PROJ);
              setFormErr(null);
              setNewOpen(true);
            }}
          >
            <Plus size={16} strokeWidth={1.5} />
            <span>Yeni proje</span>
          </button>
        </div>
      </div>

      <div className="grid-cards">
        <div className="stat-card">
          <div className="stat-label">Toplam proje</div>
          <div className="stat-value">{totals.project_count}</div>
        </div>
        <div className="stat-card accent">
          <div className="stat-label">Firma ilerlemesi</div>
          <div className="stat-value">%{totals.firm_progress ?? 0}</div>
        </div>
        <div className={`stat-card ${totals.projects_with_warnings > 0 ? 'warn' : ''}`}>
          <div className="stat-label">Uyarılı proje</div>
          <div className="stat-value">{totals.projects_with_warnings}</div>
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="card">
          <div className="empty">
            <div>Henüz proje yok.</div>
            <div style={{ marginTop: 10 }}>
              <Link to="/is-takibi" className="btn btn-accent">İş Takibi'nden yeni proje oluşturun</Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Proje</th>
                <th style={{ width: 150 }}>İlerleme</th>
                <th style={{ width: 150 }}>Saha</th>
                <th style={{ width: 130 }}>Hakediş</th>
                <th>Uyarılar</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{p.name}</div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {[TYPE_LABELS[p.type] || 'ENH', p.capacity, p.employer].filter(Boolean).join(' · ')}
                    </div>
                    {p.end_date ? (
                      <div className="muted" style={{ fontSize: 12 }}>Bitiş: {fmtDate(p.end_date)}</div>
                    ) : null}
                  </td>
                  <td>
                    <Link
                      to="/is-takibi"
                      onClick={goProject(p.id)}
                      style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
                    >
                      <div className="mono" style={{ fontWeight: 500 }}>%{p.progress.toFixed(1)}</div>
                      <div className="progress-track mini" style={{ marginTop: 4 }}>
                        <div className="progress-fill" style={{ width: `${p.progress}%` }} />
                      </div>
                    </Link>
                  </td>
                  <td>
                    {p.saha_poles > 0 ? (
                      <Link
                        to="/saha"
                        onClick={goProject(p.id)}
                        style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
                      >
                        <div className="mono" style={{ fontWeight: 500 }}>%{p.saha_progress.toFixed(1)}</div>
                        <div className="progress-track mini" style={{ marginTop: 4 }}>
                          <div className="progress-fill" style={{ width: `${p.saha_progress}%` }} />
                        </div>
                        <div className="muted mono" style={{ fontSize: 12, marginTop: 2 }}>{p.saha_poles} direk</div>
                      </Link>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    {(p.payments.draft > 0 || p.payments.submitted > 0 || p.payments.approved > 0) ? (
                      <Link
                        to="/hakedisler"
                        onClick={goProject(p.id)}
                        style={{ textDecoration: 'none', color: 'inherit' }}
                      >
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {p.payments.draft > 0 && <span className="badge badge-amber mono">{p.payments.draft}T</span>}
                          {p.payments.submitted > 0 && <span className="badge badge-blue mono">{p.payments.submitted}O</span>}
                          {p.payments.approved > 0 && <span className="badge badge-green mono">{p.payments.approved}A</span>}
                        </div>
                        <div className="muted mono" style={{ fontSize: 12, marginTop: 4 }}>{fmtMoney(p.payments.total_amount)}</div>
                      </Link>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    {p.warning_count === 0 ? (
                      <span className="badge badge-green">Temiz</span>
                    ) : (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {p.warnings.late_tasks > 0 && (
                          <Link to="/is-takibi" onClick={goProject(p.id)}>
                            <span className="badge badge-red">{p.warnings.late_tasks} gecikme</span>
                          </Link>
                        )}
                        {p.warnings.unpermitted_parcels > 0 && (
                          <Link to="/kamulastirma" onClick={goProject(p.id)}>
                            <span className="badge badge-red">{p.warnings.unpermitted_parcels} izinsiz</span>
                          </Link>
                        )}
                        {p.warnings.expiring_certs > 0 && (
                          <Link to="/isg" onClick={goProject(p.id)}>
                            <span className="badge badge-amber">{p.warnings.expiring_certs} sertifika</span>
                          </Link>
                        )}
                        {p.warnings.open_requests > 0 && (
                          <Link to="/depo" onClick={goProject(p.id)}>
                            <span className="badge badge-amber">{p.warnings.open_requests} talep</span>
                          </Link>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {newOpen && (
        <Modal title="Yeni Proje (Şantiye)" onClose={() => setNewOpen(false)}>
          <form onSubmit={submitNewProject}>
            {formErr && <div className="form-error">{formErr}</div>}
            <div className="field">
              <label>Proje Adı *</label>
              <input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                required
                autoFocus
                placeholder="örn: 154 kV Ankara – Polatlı ENH"
              />
            </div>
            <div className="form-row">
              <div className="field">
                <label>Proje / Sektör Şablonu</label>
                <select value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>
                  <option value="enh">TEİAŞ ENH (154 / 380 kV)</option>
                  <option value="edas">EDAŞ / TEDAŞ Dağıtım (OG/AG · Köşk · Yeraltı)</option>
                  <option value="ges">GES — Güneş Enerjisi Santrali EPC</option>
                  <option value="res">RES — Rüzgar Enerjisi Santrali EPC</option>
                  <option value="tm">Trafo Merkezi (TM)</option>
                </select>
              </div>
              <div className="field">
                <label>Kapasite / Gerilim</label>
                <input
                  value={form.capacity}
                  onChange={(e) => setForm((f) => ({ ...f, capacity: e.target.value }))}
                  placeholder="örn: 154 kV · 1272 MCM"
                />
              </div>
            </div>
            <div className="form-row">
              <div className="field">
                <label>İdare / İşveren</label>
                <input
                  value={form.employer}
                  onChange={(e) => setForm((f) => ({ ...f, employer: e.target.value }))}
                  placeholder="örn: TEİAŞ"
                />
              </div>
              <div className="field">
                <label>Sözleşme No</label>
                <input
                  value={form.contract_no}
                  onChange={(e) => setForm((f) => ({ ...f, contract_no: e.target.value }))}
                  placeholder="örn: 2026/154-05"
                />
              </div>
            </div>
            <div className="form-row">
              <div className="field">
                <label>Başlangıç Tarihi</label>
                <input
                  type="date"
                  value={form.start_date}
                  onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))}
                />
              </div>
              <div className="field">
                <label>Bitiş Tarihi</label>
                <input
                  type="date"
                  value={form.end_date}
                  onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))}
                />
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setNewOpen(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-accent" disabled={saving}>
                {saving ? 'Kaydediliyor…' : 'Proje Oluştur'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
