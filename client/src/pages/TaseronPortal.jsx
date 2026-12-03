import { useEffect, useState } from 'react';
import { api } from '../api';
import Modal from '../components/Modal';
import { fmtDate, fmtMoney } from '../utils';
import { PaymentDetail } from './Taseronlar';

const STATUS = { draft: ['Hazırlanıyor', 'badge-amber'], approved: ['Onaylandı', 'badge-blue'], paid: ['Ödendi', 'badge-green'] };

// Taşeron kullanıcısının kendi sözleşme ve hakedişleri (salt okunur).
export default function TaseronPortal() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [detail, setDetail] = useState(null);

  useEffect(() => {
    api.get('/api/subcontractors/me').then(setData).catch((e) => setError(e.message));
  }, []);

  async function open(p) {
    try {
      setDetail(await api.get(`/api/subcontractors/me/payments/${p.id}`));
    } catch (e) {
      setError(e.message);
    }
  }

  if (error) return <div className="error-banner"><span>{error}</span></div>;
  if (!data) return <div className="empty">Yükleniyor…</div>;
  const pendingOf = (id) => data.pending.find((p) => p.contract_id === id);
  const totals = data.payments.reduce(
    (t, p) => {
      if (p.status !== 'draft') t.approved += Number(p.net_amount);
      if (p.status === 'paid') t.paid += Number(p.net_amount);
      return t;
    },
    { approved: 0, paid: 0 }
  );

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{data.firm?.name || 'Taşeron'}</h1>
          <p className="sub">Sözleşmeleriniz ve hakedişleriniz</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="quote-stats">
          <div>Onaylanan net <strong>{fmtMoney(totals.approved)}</strong></div>
          <div>Ödenen <strong>{fmtMoney(totals.paid)}</strong></div>
          <div>Ödeme bekleyen <strong>{fmtMoney(totals.approved - totals.paid)}</strong></div>
          <div>Hakedişe girmemiş imalat <strong>{fmtMoney(data.pending.reduce((s, p) => s + p.gross_amount, 0))}</strong></div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <strong style={{ display: 'block', marginBottom: 10 }}>Sözleşmeler</strong>
        {data.contracts.length === 0 ? (
          <div className="muted" style={{ fontSize: 12.5 }}>Tanımlı sözleşme yok.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Proje</th>
                  <th>Sözleşme</th>
                  <th className="num">Teminat</th>
                  <th className="num">Bekleyen imalat</th>
                </tr>
              </thead>
              <tbody>
                {data.contracts.map((c) => {
                  const pe = pendingOf(c.id);
                  return (
                    <tr key={c.id}>
                      <td>{c.project_name}</td>
                      <td>{c.title || '—'}{!c.active && <span className="muted"> · kapandı</span>}</td>
                      <td className="num">%{Number(c.retention_pct)}</td>
                      <td className="num">{pe ? `${fmtMoney(pe.gross_amount)} (${pe.item_count} kalem)` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <strong style={{ display: 'block', marginBottom: 10 }}>Hakedişler</strong>
        {data.payments.length === 0 ? (
          <div className="muted" style={{ fontSize: 12.5 }}>Henüz hakediş yok.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Hakediş</th>
                  <th>Proje</th>
                  <th>Dönem</th>
                  <th className="num">Net</th>
                  <th>Durum</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => {
                  const [label, cls] = STATUS[p.status] || [p.status, 'badge-gray'];
                  return (
                    <tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => open(p)}>
                      <td><strong>{p.period_label}</strong></td>
                      <td>{p.project_name}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(p.from_date)} – {fmtDate(p.to_date)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{fmtMoney(p.net_amount)}</td>
                      <td><span className={`badge ${cls}`}>{label}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {detail && (
        <Modal title={`${detail.period_label} · ${detail.project_name}`} onClose={() => setDetail(null)}>
          <PaymentDetail payment={detail} excelPath={`/api/subcontractors/me/payments/${detail.id}/excel`} />
        </Modal>
      )}
    </div>
  );
}
