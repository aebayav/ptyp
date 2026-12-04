import { useEffect, useState } from 'react';
import { api } from '../api';
import { fmtMoney, fmtNum, today, VAT_RATES } from '../utils';
import Modal from './Modal';
import InvoiceView, { Totals } from './InvoiceView';

// Taslak fatura oluşturma/düzenleme; taslak dışındaki faturalar salt okunur görüntülenir.
// invalidLines: gönderim reddinden gelen [{ quote_id, material_name, reason }] (isteğe bağlı)
export default function InvoiceEditor({ invoice, invalidLines, onCancel, onSaved }) {
  const readOnly = !!invoice && invoice.status !== 'draft';
  const [invoiceNo, setInvoiceNo] = useState(invoice?.invoice_no || '');
  const [invoiceDate, setInvoiceDate] = useState(invoice?.invoice_date || today());
  const [vatRate, setVatRate] = useState(invoice ? Number(invoice.vat_rate) : 20);
  const [notes, setNotes] = useState(invoice?.notes || '');
  const [billable, setBillable] = useState([]);
  const [selected, setSelected] = useState(() => (invoice ? invoice.lines.map((l) => l.quote_id) : []));
  const [loading, setLoading] = useState(!readOnly);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const invalid = invalidLines || invoice?.invalid_lines || [];
  const invalidMap = Object.fromEntries(invalid.map((l) => [l.quote_id, l.reason]));

  useEffect(() => {
    if (readOnly) return undefined;
    let alive = true;
    (async () => {
      try {
        const qs = invoice ? `?invoice_id=${invoice.id}` : '';
        const [rows, next] = await Promise.all([
          api.get(`/api/invoices/billable-quotes${qs}`),
          invoice ? Promise.resolve(null) : api.get('/api/invoices/next-number'),
        ]);
        if (!alive) return;
        setBillable(rows);
        // Artık faturalanamayan (seçili olmayan) teklifler listede yoktur; kayıtta çıkarılır
        setSelected((sel) => sel.filter((id) => rows.some((r) => r.quote_id === id)));
        if (next?.invoice_no) setInvoiceNo(next.invoice_no);
      } catch (e) {
        if (alive) setError(e.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const byId = (id) => billable.find((b) => b.quote_id === id);
  const lockCurrency = selected.map(byId).find(Boolean)?.currency || null;
  const chosen = selected.map(byId).filter(Boolean);
  const currency = readOnly ? invoice.currency : lockCurrency || invoice?.currency || 'TRY';

  // Yalnızca gösterim amaçlı önizleme; kaydedilen tutarları sunucu hesaplar
  const subtotal = readOnly ? Number(invoice.subtotal) : chosen.reduce((a, b) => a + Number(b.amount), 0);
  const vat = readOnly ? Number(invoice.vat_amount) : Math.round(subtotal * Number(vatRate)) / 100;
  const total = readOnly ? Number(invoice.total) : subtotal + vat;

  function toggle(id) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        invoice_no: invoiceNo,
        invoice_date: invoiceDate,
        vat_rate: Number(vatRate),
        notes,
        quote_ids: selected,
      };
      const saved = invoice
        ? await api.put(`/api/invoices/${invoice.id}`, body)
        : await api.post('/api/invoices', body);
      onSaved(saved);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const title = readOnly ? `Fatura ${invoice.invoice_no}` : invoice ? `Faturayı düzenle — ${invoice.invoice_no}` : 'Yeni fatura';

  return (
    <Modal title={title} onClose={onCancel}>
      <p className="muted" style={{ marginTop: 0 }}>Bu belge e-Fatura değildir.</p>
      {error && <div className="form-error">{error}</div>}

      {readOnly ? (
        <InvoiceView invoice={invoice}>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onCancel}>Kapat</button>
          </div>
        </InvoiceView>
      ) : (
        <form onSubmit={submit}>
          <div className="form-row">
            <div className="field">
              <label>Fatura no *</label>
              <input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} required />
            </div>
            <div className="field">
              <label>Fatura tarihi *</label>
              <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
            </div>
            <div className="field">
              <label>KDV oranı</label>
              <select value={vatRate} onChange={(e) => setVatRate(Number(e.target.value))}>
                {VAT_RATES.map((r) => (
                  <option key={r} value={r}>%{r}</option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <div className="empty">Yükleniyor…</div>
          ) : billable.length === 0 ? (
            <div className="empty">Faturalanabilecek seçilmiş teklifiniz yok.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 32 }}></th>
                    <th>Malzeme</th>
                    <th className="num">Miktar</th>
                    <th className="num">Birim fiyat</th>
                    <th className="num">Tutar</th>
                  </tr>
                </thead>
                <tbody>
                  {billable.map((b) => {
                    const checked = selected.includes(b.quote_id);
                    const mismatch = lockCurrency && b.currency !== lockCurrency;
                    const reason = invalidMap[b.quote_id];
                    return (
                      <tr key={b.quote_id} style={reason ? { background: 'var(--error-bg)' } : undefined}>
                        <td>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!!mismatch && !checked}
                            onChange={() => toggle(b.quote_id)}
                            aria-label={`${b.material_name} seç`}
                          />
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{b.material_name}</div>
                          <div className="muted" style={{ fontSize: 11.5 }}>{b.material_code}</div>
                          {mismatch && <div className="muted" style={{ fontSize: 12 }}>Farklı para birimi</div>}
                          {reason && <div style={{ color: 'var(--red)', fontSize: 12 }}>{reason}</div>}
                        </td>
                        <td className="num">{fmtNum(b.quantity)} {b.unit}</td>
                        <td className="num">{fmtMoney(b.price, b.currency)}</td>
                        <td className="num">{fmtMoney(b.amount, b.currency)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {invalid
            .filter((l) => !byId(l.quote_id))
            .map((l) => (
              <div key={l.quote_id} className="form-error">
                {l.material_name}: {l.reason} Bu kalem kaydedince faturadan çıkarılacak.
              </div>
            ))}

          <div className="field" style={{ marginTop: 12 }}>
            <label>Not</label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <Totals subtotal={subtotal} vat={vat} total={total} vatRate={vatRate} currency={currency} />

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onCancel}>Vazgeç</button>
            <button type="submit" className="btn btn-accent" disabled={busy || selected.length === 0}>
              {busy ? 'Kaydediliyor…' : 'Taslak olarak kaydet'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
