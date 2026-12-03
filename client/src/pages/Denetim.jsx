import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import Modal from '../components/Modal';
import { fmtDate, fmtMoney } from '../utils';

const STATUS = {
  pending: ['Onay bekliyor', 'badge-gray'],
  approved: ['Onaylandı', 'badge-green'],
  objected: ['İtiraz', 'badge-red'],
  changed: ['Karar sonrası değişti', 'badge-amber'],
};
const PAY_STATUS = { submitted: 'Sunuldu', approved: 'Onaylı', paid: 'Ödendi' };

function StatusBadge({ item }) {
  const [label, cls] = STATUS[item.status] || STATUS.pending;
  return (
    <span className={`badge ${cls}`} title={item.decision?.comment || undefined}>
      {label}
    </span>
  );
}

function DecisionNote({ item }) {
  if (!item.decision) return null;
  const d = item.decision;
  return (
    <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
      {d.decision === 'approved' ? 'Onaylayan' : 'İtiraz eden'}: {d.user_name} · {new Date(d.created_at).toLocaleString('tr-TR')}
      {d.comment && <div style={{ color: d.decision === 'objected' ? '#b91c1c' : undefined }}>“{d.comment}”</div>}
      {d.stale && <div style={{ color: 'var(--amber)' }}>Kayıt bu karardan sonra değişti; yeniden değerlendirilmeli.</div>}
    </div>
  );
}

// İşveren / kontrol mühendisi: mühürlü günlük defter ve aylık hakediş onayı.
// Owner aynı ekranı salt okunur görür (kararları izler).
export default function Denetim() {
  const { user } = useAuth();
  const canDecide = user?.role === 'inspector';
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState(null);
  const [tab, setTab] = useState('days');
  const [days, setDays] = useState([]);
  const [payments, setPayments] = useState([]);
  const [openDay, setOpenDay] = useState(null);
  const [payDetail, setPayDetail] = useState(null);
  const [decision, setDecision] = useState(null); // { type, ref, label, value }
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get('/api/inspection/projects')
      .then((p) => {
        setProjects(p);
        if (p.length) setProjectId(p[0].id);
      })
      .catch((e) => setError(e.message));
  }, []);

  async function load() {
    if (projectId == null) return;
    try {
      setError(null);
      const [d, p] = await Promise.all([
        api.get(`/api/inspection/${projectId}/days`),
        api.get(`/api/inspection/${projectId}/payments`),
      ]);
      setDays(d);
      setPayments(p);
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function submitDecision(e) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const path =
        decision.type === 'day'
          ? `/api/inspection/${projectId}/days/${decision.ref}/decision`
          : `/api/inspection/${projectId}/payments/${decision.ref}/decision`;
      await api.post(path, { decision: decision.value, comment });
      setDecision(null);
      await load();
      if (payDetail && decision.type === 'payment') {
        setPayDetail(await api.get(`/api/inspection/${projectId}/payments/${payDetail.id}`));
      }
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function ask(type, ref, label, value) {
    setComment('');
    setFormError(null);
    setDecision({ type, ref, label, value });
  }

  function DecisionButtons({ type, refId, label, item, disabled }) {
    if (!canDecide) return null;
    return (
      <span style={{ display: 'inline-flex', gap: 6 }}>
        <button
          type="button"
          className="btn btn-sm btn-accent"
          disabled={disabled || item.status === 'approved'}
          onClick={(e) => { e.stopPropagation(); ask(type, refId, label, 'approved'); }}
        >
          Onayla
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={disabled}
          onClick={(e) => { e.stopPropagation(); ask(type, refId, label, 'objected'); }}
        >
          İtiraz
        </button>
      </span>
    );
  }

  const counts = (list) => list.reduce((c, x) => ({ ...c, [x.status]: (c[x.status] || 0) + 1 }), {});
  const dc = counts(days.filter((d) => d.sealed));
  const pc = counts(payments);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{canDecide ? 'Hakediş onayı' : 'İşveren onayları'}</h1>
          <p className="sub">
            {canDecide
              ? 'Mühürlü günlük hakediş defteri ve aylık hakedişleri inceleyin, onaylayın veya gerekçeyle itiraz edin'
              : 'İşveren / kontrol mühendisinin günlük defter ve aylık hakediş kararları'}
          </p>
        </div>
      </div>

      {projects.length === 0 && !error ? (
        <div className="card"><div className="empty">Size atanmış proje yok. Yükleniciden proje yetkisi isteyin.</div></div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
            <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Proje</span>
            <select value={projectId ?? ''} onChange={(e) => setProjectId(Number(e.target.value))}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          <div className="grid-cards">
            <div className="stat-card">
              <div className="stat-label">Onay bekleyen gün</div>
              <div className="stat-value">{(dc.pending || 0) + (dc.changed || 0)}</div>
            </div>
            <div className={`stat-card ${dc.objected ? 'warn' : ''}`}>
              <div className="stat-label">İtirazlı gün</div>
              <div className="stat-value">{dc.objected || 0}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Onay bekleyen hakediş</div>
              <div className="stat-value">{(pc.pending || 0) + (pc.changed || 0)}</div>
            </div>
            <div className={`stat-card ${pc.objected ? 'warn' : ''}`}>
              <div className="stat-label">İtirazlı hakediş</div>
              <div className="stat-value">{pc.objected || 0}</div>
            </div>
          </div>

          <div className="tabs" style={{ marginBottom: 14 }}>
            <button className={tab === 'days' ? 'active' : ''} onClick={() => setTab('days')}>Günlük defter ({days.length})</button>
            <button className={tab === 'payments' ? 'active' : ''} onClick={() => setTab('payments')}>Aylık hakedişler ({payments.length})</button>
          </div>

          {error && <div className="error-banner"><span>{error}</span></div>}

          {tab === 'days' &&
            (days.length === 0 ? (
              <div className="card"><div className="empty">Defterde kayıt yok.</div></div>
            ) : (
              days.map((d) => (
                <div key={d.work_date} className="card" style={{ marginBottom: 12 }}>
                  <div
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap', cursor: 'pointer' }}
                    onClick={() => setOpenDay(openDay === d.work_date ? null : d.work_date)}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 14.5 }}>{fmtDate(d.work_date)}</strong>
                        {d.sealed ? <StatusBadge item={d} /> : <span className="badge badge-gray">Mühürlenmedi</span>}
                        <span className="muted" style={{ fontSize: 12 }}>{d.entries.length} kalem</span>
                      </div>
                      <DecisionNote item={d} />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <strong style={{ fontFamily: 'var(--font-mono)' }}>{fmtMoney(d.day_total)}</strong>
                      <DecisionButtons type="day" refId={d.work_date} label={`${fmtDate(d.work_date)} günü`} item={d} disabled={!d.sealed} />
                    </div>
                  </div>
                  {openDay === d.work_date && (
                    <div className="table-wrap" style={{ marginTop: 10 }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Direk &amp; Aşama</th>
                            <th>Poz / Kalem</th>
                            <th className="num">Miktar</th>
                            <th className="num">Birim Fiyat</th>
                            <th className="num">Tutar</th>
                            <th>Kanıt</th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.entries.map((en) => (
                            <tr key={en.id}>
                              <td>
                                <strong>{en.pole_name}</strong>
                                <div className="muted" style={{ fontSize: 11.5 }}>{en.stage_label}</div>
                              </td>
                              <td>
                                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, whiteSpace: 'nowrap' }}>{en.poz_code}</div>
                                <div>{en.item_name}</div>
                                {en.entry_type === 'reversal' && <span className="badge badge-amber">Ters kayıt</span>}
                                {en.override_reason && <div style={{ fontSize: 11.5, color: '#b91c1c' }}>Gerekçe: {en.override_reason}</div>}
                              </td>
                              <td className="num">{en.qty.toLocaleString('tr-TR', { maximumFractionDigits: 3 })} {en.unit}</td>
                              <td className="num">{fmtMoney(en.unit_price)}</td>
                              <td className="num" style={{ fontWeight: 600, color: en.total_amount < 0 ? '#dc2626' : undefined }}>{fmtMoney(en.total_amount)}</td>
                              <td>
                                {en.evidence_photo_count > 0 ? (
                                  <span className="badge badge-green">Fotoğraf ({en.evidence_photo_count})</span>
                                ) : (
                                  <span className="badge badge-gray">Fotoğrafsız</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))
            ))}

          {tab === 'payments' && (
            <div className="card">
              {payments.length === 0 ? (
                <div className="empty">Onaya sunulmuş aylık hakediş yok.</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Hakediş</th>
                        <th className="num">Kalem</th>
                        <th className="num">Tutar</th>
                        <th>Durum</th>
                        <th>Onay</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {payments.map((p) => (
                        <tr
                          key={p.id}
                          style={{ cursor: 'pointer' }}
                          onClick={async () => setPayDetail(await api.get(`/api/inspection/${projectId}/payments/${p.id}`))}
                        >
                          <td><strong>{p.period_no}. {p.period_label}</strong></td>
                          <td className="num">{p.item_count}</td>
                          <td className="num" style={{ fontWeight: 600 }}>{fmtMoney(p.total_amount)}</td>
                          <td>{PAY_STATUS[p.payment_status] || p.payment_status}</td>
                          <td>
                            <StatusBadge item={p} />
                            <DecisionNote item={p} />
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <DecisionButtons type="payment" refId={p.id} label={p.period_label} item={p} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {payDetail && (
        <Modal title={`${payDetail.period_no}. ${payDetail.period_label}`} onClose={() => setPayDetail(null)}>
          <div style={{ marginBottom: 10 }}>
            <StatusBadge item={payDetail} />
            <DecisionNote item={payDetail} />
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Kalem</th>
                  <th className="num">Sözleşme</th>
                  <th className="num">Önceki</th>
                  <th className="num">Bu dönem</th>
                  <th className="num">Birim Fiyat</th>
                  <th className="num">Tutar</th>
                </tr>
              </thead>
              <tbody>
                {payDetail.items.map((i) => (
                  <tr key={i.id}>
                    <td>{i.item_name}</td>
                    <td className="num">{i.contract_qty} {i.unit}</td>
                    <td className="num">{i.previous_qty}</td>
                    <td className="num">{i.current_qty}</td>
                    <td className="num">{fmtMoney(i.unit_price)}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{fmtMoney(i.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="modal-actions">
            <DecisionButtons type="payment" refId={payDetail.id} label={payDetail.period_label} item={payDetail} />
          </div>
        </Modal>
      )}

      {decision && (
        <Modal title={`${decision.label} · ${decision.value === 'approved' ? 'Onay' : 'İtiraz'}`} onClose={() => setDecision(null)}>
          <form onSubmit={submitDecision}>
            {formError && <div className="form-error">{formError}</div>}
            <div className="field">
              <label>{decision.value === 'approved' ? 'Not (opsiyonel)' : 'İtiraz gerekçesi *'}</label>
              <textarea
                rows={3}
                value={comment}
                required={decision.value === 'objected'}
                onChange={(e) => setComment(e.target.value)}
                placeholder={decision.value === 'objected' ? 'Örn: D12 temel betonu sahada eksik, fotoğraf yok' : ''}
              />
            </div>
            <p className="muted" style={{ fontSize: 12 }}>
              Karar adınız ve saatle kaydedilir, silinemez. Kayıt sonradan değişirse karar "güncel değil" olarak işaretlenir.
            </p>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setDecision(null)}>Vazgeç</button>
              <button type="submit" className={`btn ${decision.value === 'approved' ? 'btn-accent' : 'btn-danger'}`} disabled={saving}>
                {saving ? 'Kaydediliyor…' : decision.value === 'approved' ? 'Onayla' : 'İtiraz et'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
