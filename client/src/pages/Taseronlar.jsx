import { useEffect, useMemo, useState } from 'react';
import { api, apiDownload } from '../api';
import Modal from '../components/Modal';
import { fmtDate, fmtMoney } from '../utils';

const EMPTY_FIRM = { name: '', tax_no: '', contact_name: '', phone: '', email: '', notes: '', active: true };
const EMPTY_CONTRACT = {
  subcontractor_id: '',
  title: '',
  stages: [],
  pole_from: '',
  pole_to: '',
  start_date: '',
  end_date: '',
  rate_pct: 100,
  retention_pct: 5,
  active: true,
  notes: '',
};
const STATUS = {
  draft: ['Taslak', 'badge-amber'],
  approved: ['Onaylandı', 'badge-blue'],
  paid: ['Ödendi', 'badge-green'],
};
const firstOfMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};
const todayIso = () => new Date().toISOString().slice(0, 10);

function StatusBadge({ status }) {
  const [label, cls] = STATUS[status] || [status, 'badge-gray'];
  return <span className={`badge ${cls}`}>{label}</span>;
}

export function PaymentDetail({ payment, excelPath }) {
  return (
    <div>
      <div className="quote-stats" style={{ marginBottom: 12 }}>
        <div>Dönem <strong>{fmtDate(payment.from_date)} – {fmtDate(payment.to_date)}</strong></div>
        <div>Brüt <strong>{fmtMoney(payment.gross_amount)}</strong></div>
        <div>Teminat (%{Number(payment.retention_pct)}) <strong>−{fmtMoney(payment.retention_amount)}</strong></div>
        {Number(payment.other_deductions) > 0 && (
          <div>Diğer kesinti <strong>−{fmtMoney(payment.other_deductions)}</strong></div>
        )}
        <div>Net <strong>{fmtMoney(payment.net_amount)}</strong></div>
      </div>
      {payment.deduction_note && <p className="muted" style={{ fontSize: 12.5 }}>Kesinti notu: {payment.deduction_note}</p>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Tarih</th>
              <th>Direk &amp; Aşama</th>
              <th>Poz</th>
              <th className="num">Miktar</th>
              <th className="num">Birim Fiyat</th>
              <th className="num">Tutar</th>
            </tr>
          </thead>
          <tbody>
            {payment.items.map((i) => (
              <tr key={i.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(i.work_date)}</td>
                <td>
                  <strong>{i.pole_name || `#${i.pole_idx}`}</strong>
                  <div className="muted" style={{ fontSize: 11.5 }}>{i.stage_label}</div>
                </td>
                <td>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, whiteSpace: 'nowrap' }}>{i.poz_code}</div>
                  <div style={{ fontSize: 12 }}>{i.item_name}</div>
                </td>
                <td className="num">{Number(i.qty).toLocaleString('tr-TR', { maximumFractionDigits: 3 })} {i.unit}</td>
                <td className="num">{fmtMoney(i.unit_price)}</td>
                <td className="num" style={{ fontWeight: 600, color: Number(i.amount) < 0 ? '#dc2626' : undefined }}>
                  {fmtMoney(i.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="modal-actions">
        <button
          type="button"
          className="btn"
          onClick={() => apiDownload(excelPath, `taseron-hakedis-${payment.contract_id}-${payment.period_no}.xlsx`)}
        >
          Excel indir
        </button>
      </div>
    </div>
  );
}

export default function Taseronlar() {
  const [tab, setTab] = useState('payments');
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState(null);
  const [firms, setFirms] = useState([]);
  const [contracts, setContracts] = useState([]);
  const [payments, setPayments] = useState([]);
  const [stages, setStages] = useState([]);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);

  const [firmModal, setFirmModal] = useState(null);
  const [contractModal, setContractModal] = useState(null);
  const [ratesModal, setRatesModal] = useState(null);
  const [newPayModal, setNewPayModal] = useState(null);
  const [detail, setDetail] = useState(null);
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [p, m] = await Promise.all([api.get('/api/projects'), api.get('/api/subcontractors/meta')]);
        setProjects(p);
        setStages(m.stages);
        if (p.length) setProjectId(p[0].id);
      } catch (e) {
        setError(e.message);
      }
    })();
  }, []);

  async function load() {
    if (projectId == null) return;
    try {
      setError(null);
      const [f, c, pay] = await Promise.all([
        api.get('/api/subcontractors'),
        api.get(`/api/subcontractors/contracts?project_id=${projectId}`),
        api.get(`/api/subcontractors/payments?project_id=${projectId}`),
      ]);
      setFirms(f);
      setContracts(c);
      setPayments(pay);
    } catch (e) {
      setError(e.message);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const stageLabel = useMemo(() => Object.fromEntries(stages.map((s) => [s.key, s.label])), [stages]);

  async function run(fn, okText) {
    setSaving(true);
    setFormError(null);
    try {
      await fn();
      if (okText) setMsg({ type: 'ok', text: okText });
      await load();
      return true;
    } catch (e) {
      setFormError(e.message);
      return false;
    } finally {
      setSaving(false);
    }
  }

  // ------------------------------------------------------------ firmalar
  async function saveFirm(e) {
    e.preventDefault();
    const f = firmModal.form;
    const ok = await run(() =>
      firmModal.item ? api.put(`/api/subcontractors/firms/${firmModal.item.id}`, f) : api.post('/api/subcontractors', f)
    );
    if (ok) setFirmModal(null);
  }
  async function removeFirm(f) {
    if (!window.confirm(`"${f.name}" silinsin mi?`)) return;
    try {
      await api.del(`/api/subcontractors/firms/${f.id}`);
      await load();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  // ------------------------------------------------------------ sözleşmeler
  async function saveContract(e) {
    e.preventDefault();
    const body = { ...contractModal.form, project_id: projectId };
    const ok = await run(() =>
      contractModal.item
        ? api.put(`/api/subcontractors/contracts/${contractModal.item.id}`, body)
        : api.post('/api/subcontractors/contracts', body)
    );
    if (ok) setContractModal(null);
  }
  async function removeContract(c) {
    if (!window.confirm(`"${c.title || c.subcontractor_name}" sözleşmesi silinsin mi?`)) return;
    try {
      await api.del(`/api/subcontractors/contracts/${c.id}`);
      await load();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }
  async function openRates(c) {
    setFormError(null);
    try {
      const r = await api.get(`/api/subcontractors/contracts/${c.id}/rates`);
      setRatesModal({ contract: c, items: r.items, rate_pct: r.rate_pct });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }
  async function saveRates(e) {
    e.preventDefault();
    const ok = await run(
      () => api.put(`/api/subcontractors/contracts/${ratesModal.contract.id}/rates`, { items: ratesModal.items }),
      'Taşeron birim fiyatları kaydedildi.'
    );
    if (ok) setRatesModal(null);
  }

  // ------------------------------------------------------------ hakedişler
  async function openNewPayment() {
    const c = contracts.find((x) => x.active) || contracts[0];
    if (!c) return;
    const m = { contract_id: c.id, from_date: firstOfMonth(), to_date: todayIso(), period_label: '', other_deductions: '', deduction_note: '' };
    setFormError(null);
    setNewPayModal({ form: m, preview: null });
    await refreshPreview(m);
  }
  async function refreshPreview(form) {
    try {
      const pv = await api.get(
        `/api/subcontractors/contracts/${form.contract_id}/preview?from_date=${form.from_date}&to_date=${form.to_date}`
      );
      setNewPayModal((m) => (m ? { ...m, preview: pv } : m));
      setFormError(null);
    } catch (e) {
      setNewPayModal((m) => (m ? { ...m, preview: null } : m));
      setFormError(e.message);
    }
  }
  function setPay(field) {
    return (e) => {
      const form = { ...newPayModal.form, [field]: e.target.value };
      setNewPayModal((m) => ({ ...m, form }));
      if (['contract_id', 'from_date', 'to_date'].includes(field) && form.from_date && form.to_date) refreshPreview(form);
    };
  }
  async function createPayment(e) {
    e.preventDefault();
    const f = newPayModal.form;
    let created = null;
    const ok = await run(async () => {
      created = await api.post(`/api/subcontractors/contracts/${f.contract_id}/payments`, f);
    }, 'Taşeron hakedişi taslak olarak oluşturuldu.');
    if (ok) {
      setNewPayModal(null);
      setDetail(created);
    }
  }
  async function openDetail(p) {
    try {
      setFormError(null);
      setDetail(await api.get(`/api/subcontractors/payments/${p.id}`));
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }
  async function advance(p, action) {
    const text = action === 'approve' ? 'onaylansın' : 'ödendi olarak işaretlensin';
    if (!window.confirm(`${p.period_label} ${text} mı?`)) return;
    let updated = null;
    const ok = await run(async () => {
      updated = await api.post(`/api/subcontractors/payments/${p.id}/${action}`, {});
    });
    if (ok) setDetail(updated);
  }
  async function removePayment(p) {
    if (!window.confirm(`${p.period_label} taslağı silinsin mi? Defter satırları yeniden hakedişe girebilir hale gelir.`)) return;
    const ok = await run(() => api.del(`/api/subcontractors/payments/${p.id}`), 'Taslak silindi.');
    if (ok) setDetail(null);
  }

  const firmOptions = firms.filter((f) => f.active || f.id === Number(contractModal?.form?.subcontractor_id));
  const pv = newPayModal?.preview;
  const otherDed = Number(newPayModal?.form.other_deductions) || 0;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Taşeronlar</h1>
          <p className="sub">Taşeron sözleşmeleri ve günlük defterden otomatik taşeron hakedişi</p>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          {tab === 'firms' && (
            <button className="btn btn-accent" onClick={() => { setFormError(null); setFirmModal({ form: EMPTY_FIRM }); }}>
              + Yeni Taşeron
            </button>
          )}
          {tab === 'contracts' && (
            <button
              className="btn btn-accent"
              disabled={!firms.length}
              onClick={() => { setFormError(null); setContractModal({ form: EMPTY_CONTRACT }); }}
            >
              + Yeni Sözleşme
            </button>
          )}
          {tab === 'payments' && (
            <button className="btn btn-accent" disabled={!contracts.length} onClick={openNewPayment}>
              + Taşeron Hakedişi
            </button>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
        <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Proje</span>
        <select value={projectId ?? ''} onChange={(e) => setProjectId(Number(e.target.value))}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>

      <div className="tabs" style={{ marginBottom: 14 }}>
        <button className={tab === 'payments' ? 'active' : ''} onClick={() => setTab('payments')}>
          Hakedişler ({payments.length})
        </button>
        <button className={tab === 'contracts' ? 'active' : ''} onClick={() => setTab('contracts')}>
          Sözleşmeler ({contracts.length})
        </button>
        <button className={tab === 'firms' ? 'active' : ''} onClick={() => setTab('firms')}>
          Firmalar ({firms.length})
        </button>
      </div>

      {error && <div className="error-banner"><span>{error}</span></div>}
      {msg && (
        <div className={msg.type === 'err' ? 'error-banner' : 'notice-banner'} style={{ marginBottom: 12 }}>
          <span>{msg.text}</span>
        </div>
      )}

      {tab === 'payments' && (
        <div className="card">
          {payments.length === 0 ? (
            <div className="empty">
              {contracts.length
                ? 'Henüz taşeron hakedişi yok. "+ Taşeron Hakedişi" ile mühürlü günlük defter kayıtlarından oluşturun.'
                : 'Önce Sözleşmeler sekmesinden bu proje için bir taşeron sözleşmesi tanımlayın.'}
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Hakediş</th>
                    <th>Taşeron</th>
                    <th>Dönem</th>
                    <th className="num">Kalem</th>
                    <th className="num">Brüt</th>
                    <th className="num">Net</th>
                    <th>Durum</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => openDetail(p)}>
                      <td><strong>{p.period_label}</strong></td>
                      <td>
                        {p.subcontractor_name}
                        {p.contract_title && <div className="muted" style={{ fontSize: 11.5 }}>{p.contract_title}</div>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(p.from_date)} – {fmtDate(p.to_date)}</td>
                      <td className="num">{p.item_count}</td>
                      <td className="num">{fmtMoney(p.gross_amount)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{fmtMoney(p.net_amount)}</td>
                      <td><StatusBadge status={p.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'contracts' && (
        <div className="card">
          {contracts.length === 0 ? (
            <div className="empty">
              {firms.length ? 'Bu projede taşeron sözleşmesi yok.' : 'Önce Firmalar sekmesinden bir taşeron ekleyin.'}
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Taşeron / Sözleşme</th>
                    <th>Kapsam</th>
                    <th className="num">Fiyat</th>
                    <th className="num">Onaylı Net</th>
                    <th className="num">Ödenen</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {contracts.map((c) => (
                    <tr key={c.id} style={c.active ? undefined : { opacity: 0.6 }}>
                      <td>
                        <strong>{c.subcontractor_name}</strong>
                        <div className="muted" style={{ fontSize: 11.5 }}>{c.title || '—'}{!c.active && ' · pasif'}</div>
                      </td>
                      <td style={{ fontSize: 12.5 }}>
                        {c.stages.length ? c.stages.map((s) => stageLabel[s] || s).join(', ') : 'Tüm aşamalar'}
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          {c.pole_from != null || c.pole_to != null
                            ? `Direk ${c.pole_from ?? 'baş'}–${c.pole_to ?? 'son'}`
                            : 'Tüm direkler'}
                          {(c.start_date || c.end_date) && ` · ${c.start_date ? fmtDate(c.start_date) : '…'} – ${c.end_date ? fmtDate(c.end_date) : '…'}`}
                        </div>
                      </td>
                      <td className="num" style={{ fontSize: 12.5 }}>
                        %{Number(c.rate_pct)}
                        {c.rate_count > 0 && <div className="muted" style={{ fontSize: 11 }}>{c.rate_count} özel fiyat</div>}
                        <div className="muted" style={{ fontSize: 11 }}>teminat %{Number(c.retention_pct)}</div>
                      </td>
                      <td className="num">{fmtMoney(c.approved_net)}</td>
                      <td className="num">{fmtMoney(c.paid_net)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn btn-sm" onClick={() => openRates(c)}>Birim fiyatlar</button>{' '}
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            setFormError(null);
                            setContractModal({
                              item: c,
                              form: {
                                ...EMPTY_CONTRACT,
                                ...c,
                                pole_from: c.pole_from ?? '',
                                pole_to: c.pole_to ?? '',
                                start_date: c.start_date || '',
                                end_date: c.end_date || '',
                                rate_pct: Number(c.rate_pct),
                                retention_pct: Number(c.retention_pct),
                              },
                            });
                          }}
                        >
                          Düzenle
                        </button>{' '}
                        <button className="btn btn-sm btn-danger" onClick={() => removeContract(c)}>Sil</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
            Taşeron hakedişine yalnızca <strong>mühürlü</strong> günlerin defter kayıtları girer. Bir defter satırı en fazla bir
            taşeron hakedişinde yer alır; Master Key ile geri alınan imalatın eksi fişi sonraki hakedişten düşülür.
          </p>
        </div>
      )}

      {tab === 'firms' && (
        <div className="card">
          {firms.length === 0 ? (
            <div className="empty">Henüz taşeron firması yok.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Firma</th>
                    <th>Yetkili</th>
                    <th>İletişim</th>
                    <th className="num">Sözleşme</th>
                    <th className="num">Kullanıcı</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {firms.map((f) => (
                    <tr key={f.id} style={f.active ? undefined : { opacity: 0.6 }}>
                      <td>
                        <strong>{f.name}</strong>
                        {f.tax_no && <div className="muted" style={{ fontSize: 11.5 }}>VKN {f.tax_no}</div>}
                      </td>
                      <td>{f.contact_name || <span className="muted">—</span>}</td>
                      <td style={{ fontSize: 12.5 }}>{[f.phone, f.email].filter(Boolean).join(' · ') || <span className="muted">—</span>}</td>
                      <td className="num">{f.contract_count}</td>
                      <td className="num">{f.user_count}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn btn-sm" onClick={() => { setFormError(null); setFirmModal({ item: f, form: { ...EMPTY_FIRM, ...f } }); }}>
                          Düzenle
                        </button>{' '}
                        <button className="btn btn-sm btn-danger" onClick={() => removeFirm(f)}>Sil</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
            Taşeronun kendi hakedişlerini görmesi için <strong>Kullanıcılar</strong> sayfasından "Taşeron" rolünde bir hesap açıp bu firmaya bağlayın.
          </p>
        </div>
      )}

      {firmModal && (
        <Modal title={firmModal.item ? 'Taşeronu Düzenle' : 'Yeni Taşeron'} onClose={() => setFirmModal(null)}>
          <form onSubmit={saveFirm}>
            {formError && <div className="form-error">{formError}</div>}
            {[
              ['name', 'Firma adı *'],
              ['tax_no', 'Vergi no'],
              ['contact_name', 'Yetkili'],
              ['phone', 'Telefon'],
              ['email', 'E-posta'],
            ].map(([k, label]) => (
              <div className="field" key={k}>
                <label>{label}</label>
                <input
                  value={firmModal.form[k]}
                  required={k === 'name'}
                  onChange={(e) => setFirmModal((m) => ({ ...m, form: { ...m.form, [k]: e.target.value } }))}
                />
              </div>
            ))}
            <div className="field">
              <label>Not</label>
              <textarea
                rows={2}
                value={firmModal.form.notes}
                onChange={(e) => setFirmModal((m) => ({ ...m, form: { ...m.form, notes: e.target.value } }))}
              />
            </div>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
              <input
                type="checkbox"
                checked={firmModal.form.active}
                onChange={(e) => setFirmModal((m) => ({ ...m, form: { ...m.form, active: e.target.checked } }))}
              />
              Aktif
            </label>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setFirmModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-accent" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </form>
        </Modal>
      )}

      {contractModal && (
        <Modal title={contractModal.item ? 'Sözleşmeyi Düzenle' : 'Yeni Taşeron Sözleşmesi'} onClose={() => setContractModal(null)}>
          <form onSubmit={saveContract}>
            {formError && <div className="form-error">{formError}</div>}
            {(() => {
              const f = contractModal.form;
              const setC = (k) => (e) => setContractModal((m) => ({ ...m, form: { ...m.form, [k]: e.target.value } }));
              const toggleStage = (key) =>
                setContractModal((m) => ({
                  ...m,
                  form: {
                    ...m.form,
                    stages: m.form.stages.includes(key) ? m.form.stages.filter((s) => s !== key) : [...m.form.stages, key],
                  },
                }));
              return (
                <>
                  <div className="form-row">
                    <div className="field">
                      <label>Taşeron *</label>
                      <select value={f.subcontractor_id} onChange={setC('subcontractor_id')} required>
                        <option value="">Seçin…</option>
                        {firmOptions.map((x) => (
                          <option key={x.id} value={x.id}>{x.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Sözleşme adı</label>
                      <input value={f.title} onChange={setC('title')} placeholder="Örn: Temel ve montaj işleri" />
                    </div>
                  </div>
                  <div className="field">
                    <label>Kapsadığı aşamalar (boş = tümü)</label>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      {stages.map((s) => (
                        <label key={s.key} style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 }}>
                          <input type="checkbox" checked={f.stages.includes(s.key)} onChange={() => toggleStage(s.key)} />
                          {s.label}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="field">
                      <label>Direk sırası (başlangıç)</label>
                      <input type="number" min={0} value={f.pole_from} onChange={setC('pole_from')} placeholder="Tümü" />
                    </div>
                    <div className="field">
                      <label>Direk sırası (bitiş)</label>
                      <input type="number" min={0} value={f.pole_to} onChange={setC('pole_to')} placeholder="Tümü" />
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="field">
                      <label>Sözleşme başlangıcı</label>
                      <input type="date" value={f.start_date} onChange={setC('start_date')} />
                    </div>
                    <div className="field">
                      <label>Sözleşme bitişi</label>
                      <input type="date" value={f.end_date} onChange={setC('end_date')} />
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="field">
                      <label>Fiyat oranı (% sözleşme birim fiyatı)</label>
                      <input type="number" step="0.01" min={0} value={f.rate_pct} onChange={setC('rate_pct')} required />
                    </div>
                    <div className="field">
                      <label>Teminat kesintisi (%)</label>
                      <input type="number" step="0.01" min={0} max={100} value={f.retention_pct} onChange={setC('retention_pct')} required />
                    </div>
                  </div>
                  <p className="muted" style={{ fontSize: 12 }}>
                    Poz bazında farklı fiyat gerekiyorsa kaydettikten sonra "Birim fiyatlar" ile girin; girilmeyen pozlar bu oranla hesaplanır.
                  </p>
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={f.active}
                      onChange={(e) => setContractModal((m) => ({ ...m, form: { ...m.form, active: e.target.checked } }))}
                    />
                    Aktif
                  </label>
                </>
              );
            })()}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setContractModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-accent" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </form>
        </Modal>
      )}

      {ratesModal && (
        <Modal title={`Birim Fiyatlar · ${ratesModal.contract.subcontractor_name}`} onClose={() => setRatesModal(null)}>
          <form onSubmit={saveRates}>
            {formError && <div className="form-error">{formError}</div>}
            <p className="muted" style={{ fontSize: 12.5 }}>
              Boş bırakılan pozlar sözleşme birim fiyatının %{ratesModal.rate_pct}'i ile hesaplanır.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Poz</th>
                    <th className="num">Sözleşme</th>
                    <th style={{ width: 140 }}>Taşeron (TL)</th>
                  </tr>
                </thead>
                <tbody>
                  {ratesModal.items.map((it, idx) => (
                    <tr key={it.poz_code}>
                      <td>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>{it.poz_code}</div>
                        <div style={{ fontSize: 12 }}>{it.item_name}</div>
                      </td>
                      <td className="num">{fmtMoney(it.contract_unit_price)}</td>
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          value={it.unit_price ?? ''}
                          placeholder={((it.contract_unit_price * ratesModal.rate_pct) / 100).toFixed(2)}
                          onChange={(e) =>
                            setRatesModal((m) => ({
                              ...m,
                              items: m.items.map((x, i) => (i === idx ? { ...x, unit_price: e.target.value } : x)),
                            }))
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setRatesModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-accent" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </form>
        </Modal>
      )}

      {newPayModal && (
        <Modal title="Yeni Taşeron Hakedişi" onClose={() => setNewPayModal(null)}>
          <form onSubmit={createPayment}>
            {formError && <div className="form-error">{formError}</div>}
            <div className="field">
              <label>Sözleşme</label>
              <select value={newPayModal.form.contract_id} onChange={setPay('contract_id')}>
                {contracts.filter((c) => c.active).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.subcontractor_name}{c.title ? ` · ${c.title}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-row">
              <div className="field">
                <label>Başlangıç</label>
                <input type="date" value={newPayModal.form.from_date} onChange={setPay('from_date')} required />
              </div>
              <div className="field">
                <label>Bitiş</label>
                <input type="date" value={newPayModal.form.to_date} onChange={setPay('to_date')} required />
              </div>
            </div>
            <div className="field">
              <label>Hakediş adı (opsiyonel)</label>
              <input value={newPayModal.form.period_label} onChange={setPay('period_label')} placeholder="Örn: Kasım 2026" />
            </div>
            <div className="form-row">
              <div className="field">
                <label>Diğer kesinti (TL)</label>
                <input type="number" step="0.01" min={0} value={newPayModal.form.other_deductions} onChange={setPay('other_deductions')} />
              </div>
              <div className="field">
                <label>Kesinti açıklaması</label>
                <input value={newPayModal.form.deduction_note} onChange={setPay('deduction_note')} placeholder="Örn: Yemek, avans" />
              </div>
            </div>
            {pv && (
              <div className="quote-stats" style={{ margin: '8px 0' }}>
                <div>Kalem <strong>{pv.items.length}</strong></div>
                <div>İşveren tutarı <strong>{fmtMoney(pv.contract_amount)}</strong></div>
                <div>Taşeron brüt <strong>{fmtMoney(pv.totals.gross_amount)}</strong></div>
                <div>Teminat <strong>−{fmtMoney(pv.totals.retention_amount)}</strong></div>
                <div>Net <strong>{fmtMoney(pv.totals.gross_amount - pv.totals.retention_amount - otherDed)}</strong></div>
              </div>
            )}
            {pv && pv.items.length === 0 && (
              <p className="muted" style={{ fontSize: 12.5 }}>Bu aralıkta sözleşme kapsamına giren, hakedişe girmemiş mühürlü kayıt yok.</p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setNewPayModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-accent" disabled={saving || !pv || pv.items.length === 0}>
                {saving ? 'Oluşturuluyor…' : 'Taslak Oluştur'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {detail && (
        <Modal title={`${detail.period_label} · ${detail.subcontractor_name}`} onClose={() => setDetail(null)}>
          {formError && <div className="form-error">{formError}</div>}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
            <StatusBadge status={detail.status} />
            {detail.status === 'draft' && (
              <>
                <button className="btn btn-sm btn-accent" disabled={saving} onClick={() => advance(detail, 'approve')}>Onayla</button>
                <button className="btn btn-sm btn-danger" disabled={saving} onClick={() => removePayment(detail)}>Taslağı sil</button>
              </>
            )}
            {detail.status === 'approved' && (
              <button className="btn btn-sm btn-accent" disabled={saving} onClick={() => advance(detail, 'pay')}>Ödendi işaretle</button>
            )}
          </div>
          <PaymentDetail payment={detail} excelPath={`/api/subcontractors/payments/${detail.id}/excel`} />
        </Modal>
      )}
    </div>
  );
}
