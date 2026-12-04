import { useEffect, useState } from 'react';
import { api } from '../api';

// Satıcı görünümü: firma bilgileri (firma adı salt okunur)
export default function SupplierProfile() {
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (f) => (e) => setForm((s) => ({ ...s, [f]: e.target.value }));

  async function load() {
    try {
      setError(null);
      setForm(await api.get('/api/suppliers/me'));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setSaveError(null);
    setNotice(null);
    try {
      const saved = await api.put('/api/suppliers/me', {
        phone: form.phone || '',
        email: form.email || '',
        address: form.address || '',
        tax_office: form.tax_office || '',
        tax_number: form.tax_number || '',
      });
      setForm(saved && saved.id ? saved : form);
      setNotice('Firma bilgileriniz kaydedildi.');
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const taxMissing = form && (!String(form.tax_office || '').trim() || !String(form.tax_number || '').trim());

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Firma bilgilerim</h1>
          <p className="sub">Faturalarınızda satıcı bilgisi olarak kullanılır</p>
        </div>
      </div>

      {error && (
        <div className="error-banner">
          <span>Bilgiler yüklenemedi: {error}</span>
          <button className="btn btn-sm" onClick={load}>Tekrar dene</button>
        </div>
      )}
      {notice && <div className="notice-banner">{notice}</div>}

      {loading ? (
        <div className="empty">Yükleniyor…</div>
      ) : form ? (
        <form onSubmit={submit} style={{ maxWidth: 640 }}>
          {taxMissing && (
            <div className="notice-banner">Fatura gönderebilmek için vergi dairesi ve vergi numaranızı girin.</div>
          )}
          {saveError && <div className="form-error">{saveError}</div>}
          <div className="field">
            <label>Firma adı</label>
            <input value={form.name || ''} readOnly disabled />
          </div>
          <div className="form-row">
            <div className="field">
              <label>Telefon</label>
              <input value={form.phone || ''} onChange={set('phone')} />
            </div>
            <div className="field">
              <label>E-posta</label>
              <input type="email" value={form.email || ''} onChange={set('email')} />
            </div>
          </div>
          <div className="field">
            <label>Adres</label>
            <textarea value={form.address || ''} onChange={set('address')} />
          </div>
          <div className="form-row">
            <div className="field">
              <label>Vergi dairesi</label>
              <input value={form.tax_office || ''} onChange={set('tax_office')} />
            </div>
            <div className="field">
              <label>Vergi no</label>
              <input value={form.tax_number || ''} onChange={set('tax_number')} inputMode="numeric" />
            </div>
          </div>
          <div className="modal-actions">
            <button type="submit" className="btn btn-accent" disabled={busy}>
              {busy ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
