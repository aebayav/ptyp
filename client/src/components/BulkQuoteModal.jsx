import { useState } from 'react';
import { api } from '../api';
import { CURRENCIES } from '../utils';
import Modal from './Modal';

// Seçilen malzemelere tek seferde teklif verir (POST /api/quotes/bulk)
export default function BulkQuoteModal({ materials, myQuotes, onCancel, onSaved }) {
  // Sunucu en son GÜNCELLENEN teklifi günceller (updated_at DESC, id DESC); ön doldurma da onu kullanır
  const newer = (a, b) => {
    const ta = new Date(a.updated_at).getTime() || 0;
    const tb = new Date(b.updated_at).getTime() || 0;
    return ta !== tb ? ta > tb : a.id > b.id;
  };
  const existing = (id) =>
    myQuotes.filter((q) => q.material_id === id).reduce((best, q) => (!best || newer(q, best) ? q : best), null);
  const [rows, setRows] = useState(() =>
    Object.fromEntries(
      materials.map((m) => {
        const q = existing(m.id);
        return [
          m.id,
          {
            price: q && q.price != null ? String(q.price) : '',
            delivery_days: q && q.delivery_days != null ? String(q.delivery_days) : '',
          },
        ];
      })
    )
  );
  const first = materials.map((m) => existing(m.id)).find(Boolean);
  const [currency, setCurrency] = useState(first?.currency || 'TRY');
  const [validity, setValidity] = useState(first?.validity_date ? String(first.validity_date).slice(0, 10) : '');
  const [notes, setNotes] = useState(first?.notes || '');
  const [error, setError] = useState(null);
  const [rowErrors, setRowErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const setRow = (id, f) => (e) => setRows((s) => ({ ...s, [id]: { ...s[id], [f]: e.target.value } }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setRowErrors({});
    try {
      const res = await api.post('/api/quotes/bulk', {
        currency,
        validity_date: validity,
        notes,
        items: materials.map((m) => ({
          material_id: m.id,
          price: Number(rows[m.id].price),
          delivery_days: rows[m.id].delivery_days === '' ? null : Number(rows[m.id].delivery_days),
        })),
      });
      onSaved(Array.isArray(res?.quotes) ? res.quotes.length : materials.length);
    } catch (err) {
      setError(err.message);
      const list = err.data?.row_errors;
      if (Array.isArray(list)) {
        setRowErrors(Object.fromEntries(list.map((r) => [r.material_id, r.error])));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Toplu teklif (${materials.length} malzeme)`} onClose={onCancel}>
      <form onSubmit={submit}>
        {error && <div className="form-error">{error}</div>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Malzeme</th>
                <th className="num">Miktar</th>
                <th>Birim fiyat *</th>
                <th>Teslim (gün)</th>
              </tr>
            </thead>
            <tbody>
              {materials.map((m) => (
                <tr key={m.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{m.name}</div>
                    <div className="muted" style={{ fontSize: 11.5 }}>{m.code}</div>
                    {rowErrors[m.id] && (
                      <div style={{ color: 'var(--red)', fontSize: 12 }} role="alert">{rowErrors[m.id]}</div>
                    )}
                  </td>
                  <td className="num">{m.quantity} {m.unit}</td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      required
                      value={rows[m.id].price}
                      onChange={setRow(m.id, 'price')}
                      aria-label={`${m.name} birim fiyat`}
                      style={{ width: 110 }}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      value={rows[m.id].delivery_days}
                      onChange={setRow(m.id, 'delivery_days')}
                      aria-label={`${m.name} teslim günü`}
                      style={{ width: 80 }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="form-row" style={{ marginTop: 12 }}>
          <div className="field">
            <label>Para birimi</label>
            <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c === 'TRY' ? '₺ TRY' : c === 'USD' ? '$ USD' : '€ EUR'}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Geçerlilik tarihi</label>
            <input type="date" value={validity} onChange={(e) => setValidity(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label>Not</label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ödeme koşulu, nakliye dahil mi, iskonto vb." />
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onCancel}>Vazgeç</button>
          <button type="submit" className="btn btn-accent" disabled={busy}>
            {busy ? 'Gönderiliyor…' : 'Teklifleri Gönder'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
