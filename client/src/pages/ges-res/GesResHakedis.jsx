import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, FileSpreadsheet, KeyRound, Lock, Receipt, Save, ShieldCheck } from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../AuthContext';
import { fmtDate, fmtMoney, fmtNum, ProjectBar, useProjects } from '../../utils';
import Modal from '../../components/Modal';

export default function GesResHakedis() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [searchParams] = useSearchParams();
  const { projects, projectId, setProjectId } = useProjects(searchParams.get('project'), 'ges_res');

  const [tab, setTab] = useState('ledger'); // ledger | prices | payments
  const [ledgerData, setLedgerData] = useState(null);
  const [priceData, setPriceData] = useState(null);
  const [priceRows, setPriceRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  const [mkOpen, setMkOpen] = useState(false);
  const [mkForm, setMkForm] = useState({ current_password: '', new_master_key: '' });
  const [monthInput, setMonthInput] = useState(() => new Date().toISOString().slice(0, 7));

  async function loadAll(pid = projectId) {
    if (!pid) {
      setLedgerData(null);
      setPriceData(null);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const [lRes, pRes] = await Promise.all([
        api.get(`/api/ges-res/projects/${pid}/ledger`),
        api.get(`/api/ges-res/projects/${pid}/prices`),
      ]);
      setLedgerData(lRes);
      setPriceData(pRes);
      setPriceRows(pRes.prices || []);
    } catch (e) {
      setErr(e.message || 'Hakediş verileri yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleSavePrices(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.put(`/api/ges-res/projects/${projectId}/prices`, { prices: priceRows });
      setMsg('Sözleşme birim fiyat cetveli güncellendi.');
      await loadAll(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSealDay(workDate) {
    if (!window.confirm(`${workDate} tarihli günlük hakediş defteri mühürlensin mi?`)) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.post(`/api/ledger/${projectId}/daily/${workDate}/seal`, {});
      setMsg(`${workDate} günü mühürlendi.`);
      await loadAll(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateMonthly(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await api.post(`/api/ledger/${projectId}/generate-monthly-payment`, {
        period_month: monthInput,
      });
      setMsg(`Aylık hakediş #${res?.payment?.payment_no || ''} oluşturuldu.`);
      setTab('payments');
      await loadAll(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSetMasterKey(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post('/api/ledger/master-key/set', mkForm);
      setMkOpen(false);
      setMkForm({ current_password: '', new_master_key: '' });
      setMsg('Master Key başarıyla tanımlandı.');
      await loadAll(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  const chain = ledgerData?.chain;
  const summary = ledgerData?.summary || { grand_total: 0, unbilled_total: 0, entry_count: 0 };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Receipt size={20} color="#059669" />
            <span>GES / RES Hakediş & Birim Fiyat</span>
          </h1>
          <p className="muted">
            {priceData?.title || 'GES / RES EPC Birim Fiyat Cetveli, SHA-256 hash-zincirli günlük defter ve aylık hakediş oluşturma.'}
          </p>
        </div>
        {isOwner && (
          <button type="button" className="btn" onClick={() => setMkOpen(true)}>
            <KeyRound size={15} />
            <span>{ledgerData?.master_key_configured ? 'Master Key Güncelle' : 'Master Key Tanımla'}</span>
          </button>
        )}
      </div>

      <ProjectBar projects={projects} projectId={projectId} onChange={setProjectId}>
        <div style={{ display: 'inline-flex', gap: 6 }}>
          <button type="button" className={`btn btn-sm ${tab === 'ledger' ? 'btn-primary' : ''}`} onClick={() => setTab('ledger')}>
            Günlük Defter
          </button>
          <button type="button" className={`btn btn-sm ${tab === 'prices' ? 'btn-primary' : ''}`} onClick={() => setTab('prices')}>
            Birim Fiyatlar
          </button>
          <button type="button" className={`btn btn-sm ${tab === 'payments' ? 'btn-primary' : ''}`} onClick={() => setTab('payments')}>
            Aylık Hakediş ({ledgerData?.payments?.length || 0})
          </button>
        </div>
      </ProjectBar>

      {err && <div className="form-error" style={{ marginBottom: 12 }}>{err}</div>}
      {msg && <div className="notice-banner" style={{ marginBottom: 12 }}>{msg}</div>}

      {!projectId ? (
        <div className="card">Lütfen bir GES veya RES santral projesi seçin.</div>
      ) : loading && !ledgerData ? (
        <div className="card">Yükleniyor…</div>
      ) : (
        <>
          <div className="kpi-grid" style={{ marginBottom: 14 }}>
            <div className="kpi-card">
              <div className="kpi-label">Toplam Defter Tutarı</div>
              <div className="kpi-value">{fmtMoney(summary.grand_total)}</div>
              <div className="kpi-sub">{summary.entry_count} kayıt</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Hakedişe Bağlanmamış</div>
              <div className="kpi-value">{fmtMoney(summary.unbilled_total)}</div>
              <div className="kpi-sub">Aylık hakedişe hazır tutar</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">SHA-256 Zincir Bütünlüğü</div>
              <div className="kpi-value" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={20} color={chain?.valid ? '#059669' : '#dc2626'} />
                <span>{chain?.valid ? 'Doğrulandı' : 'Bozuk!'}</span>
              </div>
              <div className="kpi-sub">
                {chain?.valid ? `${chain.checked_count} satır · ${chain.head_hash.slice(0, 12)}…` : chain?.reason}
              </div>
            </div>
          </div>

          {tab === 'ledger' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card">
                <h3 style={{ marginTop: 0 }}>Günlük Özet & Mühürleme</h3>
                {(ledgerData?.daily_summary || []).length === 0 ? (
                  <div className="muted">Henüz günlük hakediş kaydı oluşmamış. Santral Saha ekranından aşama kilitleyince otomatik yazılır.</div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Tarih</th>
                          <th>Satır</th>
                          <th>Toplam Tutar</th>
                          <th>Durum</th>
                          <th style={{ textAlign: 'right' }}>İşlem</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledgerData.daily_summary.map((d) => (
                          <tr key={d.work_date}>
                            <td><strong>{fmtDate(d.work_date)}</strong></td>
                            <td>{d.entry_count}</td>
                            <td><strong>{fmtMoney(d.total_amount)}</strong></td>
                            <td>
                              {d.day_sealed ? (
                                <span className="badge badge-green"><CheckCircle2 size={12} /> Mühürlü</span>
                              ) : (
                                <span className="badge badge-amber">Açık</span>
                              )}
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              {isOwner && !d.day_sealed && (
                                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleSealDay(d.work_date)}>
                                  <Lock size={13} /> Günü Mühürle
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="card">
                <h3 style={{ marginTop: 0 }}>Detay Defter Kayıtları</h3>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Tarih</th>
                        <th>Ünite</th>
                        <th>Poz</th>
                        <th>İmalat Kalemi</th>
                        <th>Miktar</th>
                        <th>Birim Fiyat</th>
                        <th>Tutar</th>
                        <th>Hash</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(ledgerData?.entries || []).map((r) => (
                        <tr key={r.id}>
                          <td>{fmtDate(r.work_date)}</td>
                          <td><strong>{r.pole_name}</strong></td>
                          <td><code>{r.poz_code}</code></td>
                          <td>{r.item_name}</td>
                          <td>{fmtNum(r.qty, 3)} {r.unit}</td>
                          <td>{fmtMoney(r.unit_price)}</td>
                          <td style={{ fontWeight: 600, color: r.total_amount < 0 ? '#dc2626' : undefined }}>
                            {fmtMoney(r.total_amount)}
                          </td>
                          <td><code style={{ fontSize: 11 }}>{String(r.entry_hash || '').slice(0, 10)}</code></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'prices' && (
            <form className="card" onSubmit={handleSavePrices}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>{priceData?.title || 'Birim Fiyat Cetveli'}</h3>
                {isOwner && (
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                    <Save size={14} /> Fiyatları Kaydet
                  </button>
                )}
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Poz Kodu</th>
                      <th>Aşama</th>
                      <th>Kalem Açıklaması</th>
                      <th>Birim</th>
                      <th>Birim Fiyat (TRY)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {priceRows.map((p, idx) => (
                      <tr key={p.poz_code}>
                        <td><code>{p.poz_code}</code></td>
                        <td>{priceData?.stage_labels?.[p.stage] || p.stage}</td>
                        <td>{p.item_name}</td>
                        <td>{p.unit}</td>
                        <td>
                          <input
                            type="number"
                            step="0.01"
                            disabled={!isOwner}
                            value={p.unit_price}
                            onChange={(e) => {
                              const next = [...priceRows];
                              next[idx] = { ...next[idx], unit_price: Number(e.target.value) };
                              setPriceRows(next);
                            }}
                            style={{ width: 130 }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </form>
          )}

          {tab === 'payments' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {isOwner && (
                <form className="card" onSubmit={handleGenerateMonthly} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                  <div className="field" style={{ margin: 0 }}>
                    <label>Dönem (YYYY-AA)</label>
                    <input type="month" value={monthInput} onChange={(e) => setMonthInput(e.target.value)} required />
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    <FileSpreadsheet size={15} /> Defterden Aylık Hakediş Oluştur
                  </button>
                </form>
              )}

              <div className="card">
                <h3 style={{ marginTop: 0 }}>Oluşturulan Aylık Hakedişler</h3>
                {(ledgerData?.payments || []).length === 0 ? (
                  <div className="muted">Henüz aylık hakediş oluşturulmadı.</div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>No</th>
                          <th>Dönem</th>
                          <th>Durum</th>
                          <th>Notlar</th>
                          <th>Tarih</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledgerData.payments.map((pay) => (
                          <tr key={pay.id}>
                            <td><strong>#{pay.payment_no}</strong></td>
                            <td>{pay.period_start} – {pay.period_end}</td>
                            <td><span className="badge badge-blue">{pay.status}</span></td>
                            <td>{pay.notes || '—'}</td>
                            <td>{fmtDate(pay.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {mkOpen && (
        <Modal title="Master Key Tanımla / Güncelle" onClose={() => setMkOpen(false)}>
          <form onSubmit={handleSetMasterKey}>
            <div className="field">
              <label>Giriş Şifreniz *</label>
              <input
                type="password"
                required
                value={mkForm.current_password}
                onChange={(e) => setMkForm({ ...mkForm, current_password: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Yeni Master Key (en az 6 karakter) *</label>
              <input
                type="password"
                minLength={6}
                required
                value={mkForm.new_master_key}
                onChange={(e) => setMkForm({ ...mkForm, new_master_key: e.target.value })}
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setMkOpen(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>Kaydet</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
