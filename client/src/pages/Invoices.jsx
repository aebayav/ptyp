import { useEffect, useState } from 'react';
import { api, apiDownload } from '../api';
import { fmtMoney, fmtDate, StatusBadge, INVOICE_STATUS } from '../utils';
import Modal from '../components/Modal';
import InvoiceView from '../components/InvoiceView';
import CompanyProfileModal from '../components/CompanyProfileModal';

// Yönetici görünümü: satıcı faturaları (proforma; e-Fatura değildir). Yönetici yalnızca kabul/ret eder.
export default function Invoices() {
  const [invoices, setInvoices] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [status, setStatus] = useState('submitted');
  const [supplierId, setSupplierId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [profileMissing, setProfileMissing] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState(null);

  async function load() {
    try {
      setError(null);
      const qs = new URLSearchParams();
      if (status) qs.set('status', status);
      if (supplierId) qs.set('supplier_id', supplierId);
      const q = qs.toString();
      setInvoices(await api.get(`/api/invoices${q ? `?${q}` : ''}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function loadProfile() {
    try {
      const p = await api.get('/api/company-profile');
      setProfileMissing(!String(p.name || '').trim() || !String(p.tax_number || '').trim());
    } catch {
      /* banner yalnızca profil okunabilirse gösterilir */
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, supplierId]);

  useEffect(() => {
    loadProfile();
    api.get('/api/suppliers').then(setSuppliers).catch(() => {});
  }, []);

  async function openInvoice(inv) {
    try {
      const d = await api.get(`/api/invoices/${inv.id}`);
      setRejecting(false);
      setReason('');
      setModalError(null);
      setDetail(d);
    } catch (e) {
      alert('Fatura açılamadı: ' + e.message);
    }
  }

  function closeDetail() {
    setDetail(null);
    setRejecting(false);
  }

  async function pdf(inv) {
    try {
      await apiDownload(`/api/invoices/${inv.id}/pdf`, `fatura-${inv.invoice_no}.pdf`);
    } catch (e) {
      alert('PDF indirilemedi: ' + e.message);
    }
  }

  async function accept() {
    setBusy(true);
    setModalError(null);
    try {
      await api.post(`/api/invoices/${detail.id}/accept`, {});
      setNotice(`${detail.invoice_no} numaralı fatura kabul edildi.`);
      closeDetail();
      await load();
    } catch (e) {
      setModalError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    setBusy(true);
    setModalError(null);
    try {
      await api.post(`/api/invoices/${detail.id}/reject`, { reason: reason.trim() });
      setNotice(`${detail.invoice_no} numaralı fatura reddedildi.`);
      closeDetail();
      await load();
    } catch (e) {
      setModalError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Faturalar</h1>
          <p className="sub">Satıcı faturaları · Bu belgeler e-Fatura değildir.</p>
        </div>
      </div>

      {profileMissing && (
        <div className="error-banner">
          <span>Alıcı firma bilgileri eksik; satıcılar fatura gönderemez.</span>
          <button className="btn btn-sm" onClick={() => setProfileOpen(true)}>Düzenle</button>
        </div>
      )}
      {notice && <div className="notice-banner">{notice}</div>}
      {error && (
        <div className="error-banner">
          <span>Liste yüklenemedi: {error}</span>
          <button className="btn btn-sm" onClick={load}>Tekrar dene</button>
        </div>
      )}

      <div className="toolbar">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Durum">
          <option value="">Tüm durumlar</option>
          {Object.entries(INVOICE_STATUS).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
        <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} aria-label="Satıcı">
          <option value="">Tüm satıcılar</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        <button className="btn" onClick={() => setProfileOpen(true)}>Alıcı firma bilgileri</button>
        <span className="muted" style={{ alignSelf: 'center', fontSize: 12.5 }}>{invoices.length} kayıt</span>
      </div>

      {loading ? (
        <div className="empty">Yükleniyor…</div>
      ) : invoices.length === 0 ? (
        <div className="empty">Bu filtreyle fatura yok.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Satıcı</th>
                <th>Fatura no</th>
                <th>Tarih</th>
                <th className="num">Tutar</th>
                <th>Durum</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td style={{ fontWeight: 600 }}>{inv.supplier_name}</td>
                  <td>{inv.invoice_no}</td>
                  <td className="muted">{fmtDate(inv.invoice_date)}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{fmtMoney(inv.total, inv.currency)}</td>
                  <td><StatusBadge meta={INVOICE_STATUS[inv.status]} /></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-sm" onClick={() => openInvoice(inv)}>Görüntüle</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detail && (
        <Modal title={`Fatura ${detail.invoice_no} — ${detail.supplier_name}`} onClose={closeDetail}>
          <p className="muted" style={{ marginTop: 0 }}>Bu belge e-Fatura değildir.</p>
          {modalError && <div className="form-error">{modalError}</div>}
          <InvoiceView invoice={detail} showParties>
            {rejecting && (
              <div className="field" style={{ marginTop: 12 }}>
                <label>Ret gerekçesi *</label>
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => pdf(detail)}>PDF</button>
              <button type="button" className="btn" onClick={closeDetail}>Kapat</button>
              {detail.status === 'submitted' && !rejecting && (
                <>
                  <button type="button" className="btn btn-danger" onClick={() => setRejecting(true)}>Reddet</button>
                  <button type="button" className="btn btn-accent" onClick={accept} disabled={busy}>Kabul et</button>
                </>
              )}
              {detail.status === 'submitted' && rejecting && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={reject}
                  disabled={busy || !reason.trim()}
                >
                  {busy ? 'Gönderiliyor…' : 'Reddi gönder'}
                </button>
              )}
            </div>
          </InvoiceView>
        </Modal>
      )}

      {profileOpen && (
        <CompanyProfileModal
          onClose={() => setProfileOpen(false)}
          onSaved={() => {
            setProfileOpen(false);
            loadProfile();
          }}
        />
      )}
    </div>
  );
}
