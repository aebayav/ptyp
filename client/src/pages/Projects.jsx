import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import Modal from '../components/Modal';
import { fmtDate, useProjects } from '../utils';

const TYPE_LABELS = {
  enh: 'ENH (TEİAŞ)',
  tm: 'Trafo Merkezi',
  trafo: 'Trafo Merkezi',
  edas: 'EDAŞ / TEDAŞ',
  ges: 'GES (Güneş)',
  res: 'RES (Rüzgar)',
};

const EMPTY_FORM = {
  name: '',
  type: 'enh',
  capacity: '',
  employer: '',
  contract_no: '',
  start_date: '',
  end_date: '',
};

export default function Projects() {
  const { setProjectId, reload: reloadGlobalProjects } = useProjects();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null); // { mode: 'new' | 'edit', item? }
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      setError(null);
      setLoading(true);
      const list = await api.get('/api/projects');
      setItems(Array.isArray(list) ? list : []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function openNew() {
    setForm(EMPTY_FORM);
    setFormError(null);
    setModal({ mode: 'new' });
  }

  function openEdit(item) {
    setForm({
      name: item.name || '',
      type: item.type || 'enh',
      capacity: item.capacity || '',
      employer: item.employer || '',
      contract_no: item.contract_no || '',
      start_date: item.start_date || '',
      end_date: item.end_date || '',
    });
    setFormError(null);
    setModal({ mode: 'edit', item });
  }

  function setField(key) {
    return (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  }

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      if (modal.mode === 'new') {
        const created = await api.post('/api/projects', form);
        if (created?.id) setProjectId(created.id);
      } else {
        await api.put(`/api/projects/${modal.item.id}`, form);
      }
      setModal(null);
      if (reloadGlobalProjects) reloadGlobalProjects();
      await load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove(item) {
    const ok = window.confirm(
      `"${item.name}" projesi ve bağlı tüm direk, iş grubu, görev kayıtları silinecek. Emin misiniz?`
    );
    if (!ok) return;
    try {
      await api.del(`/api/projects/${item.id}`);
      if (reloadGlobalProjects) reloadGlobalProjects();
      await load();
    } catch (err) {
      alert('Silme başarısız: ' + err.message);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Projeler</h1>
          <p className="sub">Yeni proje ekle, mevcut şantiyeleri düzenle veya yönet</p>
        </div>
        <button className="btn btn-accent" onClick={openNew}>
          + Yeni Proje
        </button>
      </div>

      {error && (
        <div className="error-banner">
          <span>Projeler yüklenemedi: {error}</span>
          <button className="btn btn-sm" onClick={load}>Tekrar dene</button>
        </div>
      )}

      {loading ? (
        <div className="empty">Yükleniyor…</div>
      ) : items.length === 0 ? (
        <div className="card">
          <div className="empty">
            <div>Henüz kayıtlı proje yok.</div>
            <div style={{ marginTop: 10 }}>
              <button className="btn btn-accent" onClick={openNew}>+ İlk Projeyi Oluştur</button>
            </div>
          </div>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Proje Adı</th>
                <th>Tip</th>
                <th>İdare / İşveren</th>
                <th>Sözleşme</th>
                <th>Tarih</th>
                <th>Kapsam</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{p.name}</div>
                    {p.capacity && <div className="muted" style={{ fontSize: 12 }}>{p.capacity}</div>}
                  </td>
                  <td>
                    <span className="badge badge-blue">{TYPE_LABELS[p.type] || 'ENH'}</span>
                  </td>
                  <td>{p.employer || <span className="muted">—</span>}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}>
                    {p.contract_no || <span className="muted">—</span>}
                  </td>
                  <td style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                    {p.start_date || p.end_date ? (
                      <>
                        {p.start_date ? fmtDate(p.start_date) : '—'} → {p.end_date ? fmtDate(p.end_date) : '—'}
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                    {p.pole_count ?? 0} direk · {p.group_count ?? 0} grup
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'inline-flex', gap: 6 }}>
                      <Link to="/is-takibi" className="btn btn-sm" onClick={() => setProjectId(p.id)}>
                        Aç
                      </Link>
                      <button className="btn btn-sm" onClick={() => openEdit(p)}>
                        Düzenle
                      </button>
                      {items.length > 1 && (
                        <button className="btn btn-sm btn-danger" onClick={() => remove(p)}>
                          Sil
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <Modal
          title={modal.mode === 'new' ? 'Yeni Proje (Şantiye)' : `Proje Düzenle — ${modal.item.name}`}
          onClose={() => setModal(null)}
        >
          <form onSubmit={submit}>
            {formError && <div className="form-error">{formError}</div>}
            <div className="field">
              <label>Proje Adı *</label>
              <input
                value={form.name}
                onChange={setField('name')}
                required
                autoFocus
                placeholder="örn: 154 kV Ankara – Polatlı ENH"
              />
            </div>
            <div className="form-row">
              <div className="field">
                <label>Proje / Sektör Şablonu</label>
                <select value={form.type} onChange={setField('type')}>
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
                  onChange={setField('capacity')}
                  placeholder="örn: 154 kV · 1272 MCM"
                />
              </div>
            </div>
            <div className="form-row">
              <div className="field">
                <label>İdare / İşveren</label>
                <input
                  value={form.employer}
                  onChange={setField('employer')}
                  placeholder="örn: TEİAŞ"
                />
              </div>
              <div className="field">
                <label>Sözleşme No</label>
                <input
                  value={form.contract_no}
                  onChange={setField('contract_no')}
                  placeholder="örn: 2026/154-05"
                />
              </div>
            </div>
            <div className="form-row">
              <div className="field">
                <label>Başlangıç Tarihi</label>
                <input type="date" value={form.start_date} onChange={setField('start_date')} />
              </div>
              <div className="field">
                <label>Bitiş Tarihi</label>
                <input type="date" value={form.end_date} onChange={setField('end_date')} />
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModal(null)}>
                Vazgeç
              </button>
              <button type="submit" className="btn btn-accent" disabled={saving}>
                {saving ? 'Kaydediliyor…' : modal.mode === 'new' ? 'Proje Oluştur' : 'Kaydet'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
