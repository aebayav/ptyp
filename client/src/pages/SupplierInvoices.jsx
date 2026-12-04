import { useEffect, useState } from 'react';
import { api, apiDownload } from '../api';
import { fmtMoney, fmtDate, StatusBadge, INVOICE_STATUS } from '../utils';
import InvoiceEditor from '../components/InvoiceEditor';

// Satıcı görünümü: kendi faturaları (proforma; e-Fatura değildir)
export default function SupplierInvoices() {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [editor, setEditor] = useState(null); // { invoice?, invalidLines? }

  async function load() {
    try {
      setError(null);
      setInvoices(await api.get('/api/invoices'));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function openInvoice(inv, invalidLines) {
    try {
      const detail = await api.get(`/api/invoices/${inv.id}`);
      setEditor({ invoice: detail, invalidLines });
    } catch (e) {
      alert('Fatura açılamadı: ' + e.message);
    }
  }

  async function submitInvoice(inv) {
    if (!window.confirm(`${inv.invoice_no} numaralı fatura yöneticiye gönderilecek. Gönderildikten sonra düzenlenemez. Emin misiniz?`)) return;
    try {
      await api.post(`/api/invoices/${inv.id}/submit`, {});
      setNotice(`${inv.invoice_no} numaralı fatura gönderildi.`);
      await load();
    } catch (e) {
      if (Array.isArray(e.data?.invalid_lines) && e.data.invalid_lines.length > 0) {
        await openInvoice(inv, e.data.invalid_lines);
      } else {
        alert('Gönderim başarısız: ' + e.message);
      }
    }
  }

  async function removeInvoice(inv) {
    if (!window.confirm(`${inv.invoice_no} numaralı taslak fatura silinecek. Emin misiniz?`)) return;
    try {
      await api.del(`/api/invoices/${inv.id}`);
      await load();
    } catch (e) {
      alert('Silme başarısız: ' + e.message);
    }
  }

  async function cancelInvoice(inv) {
    if (!window.confirm(`${inv.invoice_no} numaralı fatura iptal edilecek. Emin misiniz?`)) return;
    try {
      await api.post(`/api/invoices/${inv.id}/cancel`, {});
      await load();
    } catch (e) {
      alert('İptal başarısız: ' + e.message);
    }
  }

  async function pdf(inv) {
    try {
      await apiDownload(`/api/invoices/${inv.id}/pdf`, `fatura-${inv.invoice_no}.pdf`);
    } catch (e) {
      alert('PDF indirilemedi: ' + e.message);
    }
  }

  function onSaved() {
    setEditor(null);
    setNotice('Fatura taslak olarak kaydedildi.');
    load();
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Faturalarım</h1>
          <p className="sub">Bu belge e-Fatura değildir.</p>
        </div>
        <button className="btn btn-accent" onClick={() => setEditor({})}>Yeni fatura</button>
      </div>

      {notice && <div className="notice-banner">{notice}</div>}

      {error && (
        <div className="error-banner">
          <span>Liste yüklenemedi: {error}</span>
          <button className="btn btn-sm" onClick={load}>Tekrar dene</button>
        </div>
      )}

      {loading ? (
        <div className="empty">Yükleniyor…</div>
      ) : invoices.length === 0 ? (
        <div className="empty">Henüz fatura oluşturmadınız.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fatura no</th>
                <th>Tarih</th>
                <th className="num">Kalem</th>
                <th className="num">Tutar</th>
                <th>Durum</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td style={{ fontWeight: 600 }}>{inv.invoice_no}</td>
                  <td className="muted">{fmtDate(inv.invoice_date)}</td>
                  <td className="num">{inv.line_count}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{fmtMoney(inv.total, inv.currency)}</td>
                  <td><StatusBadge meta={INVOICE_STATUS[inv.status]} /></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {inv.status === 'draft' ? (
                      <>
                        <button className="btn btn-sm" onClick={() => openInvoice(inv)}>Düzenle</button>{' '}
                        <button className="btn btn-sm btn-accent" onClick={() => submitInvoice(inv)}>Gönder</button>{' '}
                        <button className="btn btn-sm btn-danger" onClick={() => removeInvoice(inv)}>Sil</button>{' '}
                        <button className="btn btn-sm" onClick={() => pdf(inv)}>PDF</button>
                      </>
                    ) : (
                      <>
                        <button className="btn btn-sm" onClick={() => openInvoice(inv)}>Görüntüle</button>
                        {inv.status === 'rejected' && (
                          <>{' '}<button className="btn btn-sm btn-danger" onClick={() => cancelInvoice(inv)}>İptal et</button></>
                        )}
                        {inv.status !== 'cancelled' && (
                          <>{' '}<button className="btn btn-sm" onClick={() => pdf(inv)}>PDF</button></>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editor && (
        <InvoiceEditor
          invoice={editor.invoice}
          invalidLines={editor.invalidLines}
          onCancel={() => setEditor(null)}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}
