import { useEffect, useState } from 'react';
import { api } from '../api';
import Modal from './Modal';

const EMPTY = { name: '', tax_office: '', tax_number: '', address: '', phone: '', email: '' };

// Alıcı firma (faturalarda alıcı olarak görünen) bilgileri
export default function CompanyProfileModal({ onClose, onSaved }) {
  const [form, setForm] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const p = await api.get('/api/company-profile');
        if (alive) setForm({ ...EMPTY, ...p });
      } catch (e) {
        if (alive) setError(e.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  function set(field) {
    return (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  }

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = await api.put('/api/company-profile', form);
      onSaved(saved);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Alıcı firma bilgileri" onClose={onClose}>
      {loading ? (
        <div className="empty">Yükleniyor…</div>
      ) : (
        <form onSubmit={submit}>
          {error && <div className="form-error">{error}</div>}
          <div className="field">
            <label>Unvan *</label>
            <input value={form.name} onChange={set('name')} required autoFocus />
          </div>
          <div className="form-row">
            <div className="field">
              <label>Vergi dairesi</label>
              <input value={form.tax_office} onChange={set('tax_office')} />
            </div>
            <div className="field">
              <label>Vergi no *</label>
              <input value={form.tax_number} onChange={set('tax_number')} required />
            </div>
          </div>
          <div className="field">
            <label>Adres</label>
            <input value={form.address} onChange={set('address')} />
          </div>
          <div className="form-row">
            <div className="field">
              <label>Telefon</label>
              <input value={form.phone} onChange={set('phone')} />
            </div>
            <div className="field">
              <label>E-posta</label>
              <input type="email" value={form.email} onChange={set('email')} />
            </div>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>Vazgeç</button>
            <button type="submit" className="btn btn-accent" disabled={saving}>
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
