import { useEffect, useState } from 'react';
import { api } from '../api';
import Modal from '../components/Modal';

const EMPTY_FORM = {
  username: '',
  display_name: '',
  password: '',
  role: 'supplier',
  supplier_id: '',
  subcontractor_id: '',
  project_ids: [],
  email: '',
  notify_email: true,
};

export default function Users() {
  const [items, setItems] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [subs, setSubs] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null); // {mode:'new'|'edit', item?}
  const [resetModal, setResetModal] = useState(null); // user
  const [resetPassword, setResetPassword] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [mailStatus, setMailStatus] = useState(null);
  const [mailMsg, setMailMsg] = useState(null);

  async function load() {
    try {
      setError(null);
      const [u, s] = await Promise.all([api.get('/api/users'), api.get('/api/suppliers')]);
      setItems(u);
      setSuppliers(s);
      api.get('/api/subcontractors').then(setSubs).catch(() => {});
      api.get('/api/projects').then(setProjects).catch(() => {});
      api.get('/api/notifications/email-status').then(setMailStatus).catch(() => {});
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
      username: item.username,
      display_name: item.display_name,
      password: '',
      role: item.role,
      supplier_id: item.supplier_id == null ? '' : String(item.supplier_id),
      subcontractor_id: item.subcontractor_id == null ? '' : String(item.subcontractor_id),
      email: item.email || '',
      notify_email: item.notify_email !== false,
      project_ids: [],
    });
    setFormError(null);
    setModal({ mode: 'edit', item });
    if (item.role === 'inspector') {
      api
        .get(`/api/inspection/inspectors/${item.id}/projects`)
        .then((ids) => setForm((f) => ({ ...f, project_ids: ids })))
        .catch(() => {});
    }
  }

  function set(field) {
    return (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  }

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    const payload = {
      ...form,
      supplier_id: form.role === 'supplier' ? form.supplier_id : '',
      subcontractor_id: form.role === 'subcontractor' ? form.subcontractor_id : '',
    };
    try {
      const saved = modal.mode === 'new' ? await api.post('/api/users', payload) : await api.put(`/api/users/${modal.item.id}`, payload);
      if (form.role === 'inspector') {
        await api.put(`/api/inspection/inspectors/${saved.id}/projects`, { project_ids: form.project_ids });
      }
      setModal(null);
      await load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove(item) {
    const ok = window.confirm(`"${item.username}" kullanıcısı silinecek. Emin misiniz?`);
    if (!ok) return;
    try {
      await api.del(`/api/users/${item.id}`);
      await load();
    } catch (e) {
      alert('Silme başarısız: ' + e.message);
    }
  }

  async function sendTestEmail() {
    setMailMsg(null);
    try {
      const r = await api.post('/api/notifications/test-email', {});
      setMailMsg({ ok: true, text: `Deneme e-postası gönderildi: ${r.to}` });
    } catch (e) {
      setMailMsg({ ok: false, text: e.message });
    }
  }

  async function submitReset(e) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await api.post(`/api/users/${resetModal.id}/reset-password`, { password: resetPassword });
      setResetModal(null);
      setResetPassword('');
      alert('Şifre sıfırlandı.');
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Kullanıcılar</h1>
          <p className="sub">Kullanıcı hesapları ve roller</p>
        </div>
        <button className="btn btn-accent" onClick={openNew}>+ Yeni Kullanıcı</button>
      </div>

      {mailStatus && (
        <div className="card" style={{ padding: '12px 16px', marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong>E-posta bildirimleri</strong>
          {mailStatus.enabled ? (
            <span className="badge badge-green">Açık</span>
          ) : (
            <span className="badge badge-gray">Kapalı (sunucuda SMTP ayarı yok)</span>
          )}
          {mailStatus.enabled && (
            <span className="muted" style={{ fontSize: 13 }}>
              Günlük özet {mailStatus.recipients} yöneticiye gider
              {mailStatus.last_digest ? ` · son gönderim ${mailStatus.last_digest.split('-').reverse().join('.')}` : ''}
            </span>
          )}
          {mailStatus.enabled && (
            <button className="btn btn-sm" onClick={sendTestEmail} style={{ marginLeft: 'auto' }}>
              Bana deneme e-postası gönder
            </button>
          )}
          {mailMsg && (
            <span style={{ flexBasis: '100%', fontSize: 13, color: mailMsg.ok ? 'var(--green)' : 'var(--red)' }}>{mailMsg.text}</span>
          )}
        </div>
      )}

      {error && (
        <div className="error-banner">
          <span>Liste yüklenemedi: {error}</span>
          <button className="btn btn-sm" onClick={load}>Tekrar dene</button>
        </div>
      )}

      {loading ? (
        <div className="empty">Yükleniyor…</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Kullanıcı Adı</th>
                <th>Ad Soyad</th>
                <th>Rol</th>
                <th>E-posta</th>
                <th>Bağlı Firma</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((u) => (
                <tr key={u.id}>
                  <td style={{ fontWeight: 600 }}>{u.username}</td>
                  <td>{u.display_name || <span className="muted">—</span>}</td>
                  <td>
                    {u.role === 'owner' ? (
                      <span className="badge badge-blue">İş Sahibi</span>
                    ) : u.role === 'field' ? (
                      <span className="badge badge-green">Saha Ekibi</span>
                    ) : u.role === 'subcontractor' ? (
                      <span className="badge badge-gray">Taşeron</span>
                    ) : u.role === 'inspector' ? (
                      <span className="badge badge-blue">İşveren / Kontrol</span>
                    ) : (
                      <span className="badge badge-amber">Satıcı</span>
                    )}
                  </td>
                  <td>
                    {u.email ? (
                      <span title={u.notify_email ? 'Günlük özet açık' : 'Günlük özet kapalı'}>
                        {u.email}
                        {u.role === 'owner' && !u.notify_email && <span className="muted"> (özet kapalı)</span>}
                      </span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>{u.supplier_name || u.subcontractor_name || <span className="muted">—</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'inline-flex', gap: 6 }}>
                      <button className="btn btn-sm" title="Düzenle" onClick={() => openEdit(u)}>Düzenle</button>
                      <button className="btn btn-sm" title="Şifre Sıfırla" onClick={() => { setResetModal(u); setResetPassword(''); setFormError(null); }}>Şifre Sıfırla</button>
                      <button className="btn btn-sm btn-danger" title="Sil" onClick={() => remove(u)}>Sil</button>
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
          title={modal.mode === 'new' ? 'Yeni Kullanıcı' : `Kullanıcı Düzenle — ${modal.item.username}`}
          onClose={() => setModal(null)}
        >
          <form onSubmit={submit}>
            {formError && <div className="form-error">{formError}</div>}
            <div className="form-row">
              <div className="field">
                <label>Kullanıcı Adı *</label>
                <input value={form.username} onChange={set('username')} required autoFocus placeholder="örn: demir-enerji" />
              </div>
              <div className="field">
                <label>Ad Soyad</label>
                <input value={form.display_name} onChange={set('display_name')} placeholder="örn: Mehmet Demir" />
              </div>
            </div>
            <div className="form-row">
              <div className="field">
                <label>E-posta</label>
                <input type="email" value={form.email} onChange={set('email')} placeholder="örn: mehmet@firma.com" />
              </div>
              {form.role === 'owner' && (
                <div className="field" style={{ justifyContent: 'flex-end' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={form.notify_email}
                      onChange={(e) => setForm((f) => ({ ...f, notify_email: e.target.checked }))}
                    />
                    Günlük bildirim özetini e-postayla al
                  </label>
                </div>
              )}
            </div>
            <div className="field">
              <label>Şifre {modal.mode === 'edit' && <span className="muted">(boş bırakılırsa değişmez)</span>}</label>
              <input
                type="password"
                value={form.password}
                onChange={set('password')}
                required={modal.mode === 'new'}
                placeholder={modal.mode === 'new' ? 'En az 6 karakter' : 'Yeni şifre (opsiyonel)'}
              />
            </div>
            <div className="form-row">
              <div className="field">
                <label>Rol</label>
                <select value={form.role} onChange={set('role')}>
                  <option value="owner">İş Sahibi (tam yetki)</option>
                  <option value="supplier">Satıcı (sadece teklif)</option>
                  <option value="field">Saha Ekibi (saha modülü)</option>
                  <option value="subcontractor">Taşeron (kendi hakedişleri)</option>
                  <option value="inspector">İşveren / Kontrol mühendisi (onay)</option>
                </select>
              </div>
              {form.role === 'subcontractor' && (
                <div className="field">
                  <label>Bağlı Taşeron Firması *</label>
                  <select value={form.subcontractor_id} onChange={set('subcontractor_id')} required>
                    <option value="">Taşeron seçin…</option>
                    {subs.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              )}
              {form.role === 'supplier' && (
                <div className="field">
                  <label>Bağlı Satıcı Firması *</label>
                  <select value={form.supplier_id} onChange={set('supplier_id')} required>
                    <option value="">Satıcı seçin…</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {form.role === 'inspector' && (
              <div className="field">
                <label>Görebileceği projeler</label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {projects.map((p) => (
                    <label key={p.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={form.project_ids.includes(p.id)}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            project_ids: e.target.checked ? [...f.project_ids, p.id] : f.project_ids.filter((x) => x !== p.id),
                          }))
                        }
                      />
                      {p.name}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {form.role === 'supplier' && suppliers.length === 0 && (
              <div className="form-error">
                Henüz satıcı kaydı yok. Önce <strong>Satıcılar</strong> sayfasından firmayı ekleyin.
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-accent" disabled={saving}>
                {saving ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {resetModal && (
        <Modal title={`Şifre Sıfırla — ${resetModal.username}`} onClose={() => setResetModal(null)}>
          <form onSubmit={submitReset}>
            {formError && <div className="form-error">{formError}</div>}
            <div className="field">
              <label>Yeni Şifre</label>
              <input
                type="password"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                required
                minLength={6}
                autoFocus
                placeholder="En az 6 karakter"
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setResetModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-accent" disabled={saving}>
                {saving ? 'Kaydediliyor…' : 'Sıfırla'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
