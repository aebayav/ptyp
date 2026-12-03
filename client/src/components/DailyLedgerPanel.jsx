import { useEffect, useState } from 'react';
import { api } from '../api';
import { fmtDate, fmtMoney } from '../utils';
import LedgerAnchorsCard from './LedgerAnchorsCard';

export default function DailyLedgerPanel({ projectId, activeTab, onMonthlyGenerated }) {
  const [daily, setDaily] = useState({ days: [], summary: { total_amount: 0, unbilled_amount: 0, day_count: 0, entry_count: 0 } });
  const [prices, setPrices] = useState([]);
  const [sectorTpl, setSectorTpl] = useState(null);
  const [audit, setAudit] = useState([]);
  const [mkStatus, setMkStatus] = useState({ configured: false, source: 'none' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  // Aylık hakediş oluşturma tarih aralığı
  const now = new Date();
  const [fromDate, setFromDate] = useState(
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
  );
  const [toDate, setToDate] = useState(now.toISOString().slice(0, 10));
  const [periodLabel, setPeriodLabel] = useState('');
  const [genBusy, setGenBusy] = useState(false);

  // Master Key tanımlama formu
  const [curPw, setCurPw] = useState('');
  const [newMk, setNewMk] = useState('');
  const [mkSaving, setMkSaving] = useState(false);

  async function loadAll() {
    if (projectId == null) return;
    setBusy(true);
    setMsg(null);
    try {
      if (activeTab === 'daily') {
        const d = await api.get(`/api/ledger/${projectId}/daily`);
        setDaily(d);
      } else if (activeTab === 'prices') {
        const p = await api.get(`/api/ledger/${projectId}/prices`);
        setPrices(p.items || []);
        setSectorTpl(p.sector_template || null);
      } else if (activeTab === 'master') {
        const [st, au] = await Promise.all([
          api.get('/api/ledger/master-key/status'),
          api.get(`/api/ledger/${projectId}/audit`),
        ]);
        setMkStatus(st);
        setAudit(au.items || []);
      }
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, activeTab]);

  async function sealDay(workDate) {
    if (!window.confirm(`${workDate} tarihli günlük hakediş defteri kalıcı olarak mühürlenecek. Emin misiniz?`)) return;
    try {
      await api.post(`/api/ledger/${projectId}/daily/${workDate}/seal`, {});
      setMsg({ type: 'ok', text: `${workDate} günü kalıcı olarak mühürlendi.` });
      await loadAll();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  async function generateMonthly(e) {
    e.preventDefault();
    setGenBusy(true);
    setMsg(null);
    try {
      const res = await api.post(`/api/ledger/${projectId}/generate-monthly`, {
        from_date: fromDate,
        to_date: toDate,
        period_label: periodLabel.trim() || undefined,
      });
      setPeriodLabel('');
      setMsg({
        type: 'ok',
        text: `${res.payment?.period_label} oluşturuldu (${res.ledger_count} günlük kayıt, ${res.item_count} TEİAŞ pozu aktarıldı).`,
      });
      await loadAll();
      if (onMonthlyGenerated && res.payment) onMonthlyGenerated(res.payment);
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    } finally {
      setGenBusy(false);
    }
  }

  async function savePrices() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.put(`/api/ledger/${projectId}/prices`, { items: prices });
      setPrices(res.items || prices);
      setMsg({ type: 'ok', text: 'TEİAŞ sözleşme birim fiyatları kaydedildi.' });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function saveMasterKey(e) {
    e.preventDefault();
    setMkSaving(true);
    setMsg(null);
    try {
      await api.post('/api/ledger/master-key/set', {
        current_password: curPw,
        new_master_key: newMk,
      });
      setCurPw('');
      setNewMk('');
      setMsg({ type: 'ok', text: 'Master Key başarıyla tanımlandı/güncellendi.' });
      await loadAll();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    } finally {
      setMkSaving(false);
    }
  }

  if (projectId == null) return null;

  return (
    <div>
      {msg && (
        <div
          className={msg.type === 'err' ? 'error-banner' : 'notice-banner'}
          style={{ marginBottom: 12 }}
        >
          <span>{msg.text}</span>
        </div>
      )}

      {/* TAB A: GÜNLÜK DEĞİŞTİRİLEMEZ HAKEDİŞ DEFTERİ */}
      {activeTab === 'daily' && (
        <>
          <div className="card" style={{ marginBottom: 14 }}>
            <div className="quote-stats" style={{ marginBottom: 12 }}>
              <div>Toplam Günlük İmalat <strong>{fmtMoney(daily.summary?.total_amount || 0)}</strong></div>
              <div>Ay Sonuna Hazır (Faturalanmamış) <strong>{fmtMoney(daily.summary?.unbilled_amount || 0)}</strong></div>
              <div>Kayıtlı Gün <strong>{daily.summary?.day_count || 0}</strong></div>
              <div>Defter Satırı <strong>{daily.summary?.entry_count || 0}</strong></div>
            </div>

            <form
              onSubmit={generateMonthly}
              style={{
                display: 'flex',
                gap: 8,
                flexWrap: 'wrap',
                alignItems: 'flex-end',
                borderTop: '1px solid var(--border)',
                paddingTop: 12,
              }}
            >
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Başlangıç
                </label>
                <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} required />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Bitiş
                </label>
                <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} required />
              </div>
              <div style={{ flex: 1, minWidth: 200 }}>
                <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Dönem Adı (Opsiyonel)
                </label>
                <input
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="Örn: Kasım 2026 Aylık Hakedişi"
                />
              </div>
              <button type="submit" className="btn btn-accent" disabled={genBusy}>
                {genBusy ? 'Oluşturuluyor…' : 'Tek Tıkla Aylık Hakediş Al'}
              </button>
            </form>
          </div>

          {busy ? (
            <div className="empty">Yükleniyor…</div>
          ) : daily.days.length === 0 ? (
            <div className="card">
              <div className="empty">
                Henüz günlük hakediş defterine işlenmiş kayıt yok. <strong>Saha</strong> sayfasında bir direğin sıradaki aşamasını kilitlediğinizde o günün tutarı otomatik buraya düşer.
              </div>
            </div>
          ) : (
            daily.days.map((day) => (
              <div key={day.work_date} className="card" style={{ marginBottom: 14 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 14.5 }}>{fmtDate(day.work_date)}</strong>
                    {day.day_sealed ? (
                      <span className="badge badge-green">
                        Mühürlü{day.sealed_by_name ? ` (${day.sealed_by_name})` : ''}
                      </span>
                    ) : (
                      <span className="badge badge-amber">Açık Gün</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>
                      {fmtMoney(day.day_total)}
                    </strong>
                    {!day.day_sealed && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => sealDay(day.work_date)}
                      >
                        Günü Mühürle
                      </button>
                    )}
                  </div>
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Direk &amp; Aşama</th>
                        <th>TEİAŞ Poz / Kalem</th>
                        <th className="num">Miktar</th>
                        <th className="num">Birim Fiyat</th>
                        <th className="num">Tutar</th>
                        <th>Kilitleyen</th>
                        <th>Kanıt / Durum</th>
                      </tr>
                    </thead>
                    <tbody>
                      {day.entries.map((en) => (
                        <tr key={en.id} style={en.entry_type === 'reversal' ? { opacity: 0.8 } : undefined}>
                          <td>
                            <strong>{en.pole_name}</strong>
                            <div className="muted" style={{ fontSize: 11.5 }}>{en.stage_label}</div>
                          </td>
                          <td>
                            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                              {en.poz_code}
                            </div>
                            <div>{en.item_name}</div>
                            {en.override_reason && (
                              <div style={{ fontSize: 11.5, color: '#b91c1c' }}>Gerekçe: {en.override_reason}</div>
                            )}
                          </td>
                          <td className="num" style={{ whiteSpace: 'nowrap' }}>
                            {Number(en.qty).toLocaleString('tr-TR', { maximumFractionDigits: 3 })} {en.unit}
                          </td>
                          <td className="num">{fmtMoney(en.unit_price)}</td>
                          <td
                            className="num"
                            style={{
                              fontWeight: 600,
                              color: en.total_amount < 0 ? '#dc2626' : undefined,
                            }}
                          >
                            {fmtMoney(en.total_amount)}
                          </td>
                          <td>
                            <div style={{ fontSize: 12.5 }}>{en.locked_by_name || '—'}</div>
                            <div className="muted" style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                              #{en.entry_hash?.slice(0, 8)}
                            </div>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                              {en.evidence_photo_count > 0 ? (
                                <span className="badge badge-green">Kanıtlı ({en.evidence_photo_count})</span>
                              ) : (
                                <span className="badge badge-gray">Fotoğrafsız</span>
                              )}
                              {en.payment_period_label && (
                                <span className="badge badge-blue">{en.payment_period_label}</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </>
      )}

      {/* TAB B: TEİAŞ BİRİM FİYAT CETVELİ */}
      {activeTab === 'prices' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
            <div>
              <strong>{sectorTpl?.price_table_title || 'Sözleşme Birim Fiyat Cetveli'}</strong>
              <div className="muted" style={{ fontSize: 12 }}>
                {sectorTpl?.name ? `${sectorTpl.name} şablonu · ` : ''}Sahada bir aşama kilitlendiğinde günlük hakediş tutarı bu birim fiyatlarla hesaplanır.
              </div>
            </div>
            <button type="button" className="btn btn-accent" onClick={savePrices} disabled={busy}>
              {busy ? 'Kaydediliyor…' : 'Birim Fiyatları Kaydet'}
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Poz Kodu</th>
                  <th>Kalem Adı</th>
                  <th>Birim</th>
                  <th style={{ width: 160 }}>Birim Fiyat (TL)</th>
                </tr>
              </thead>
              <tbody>
                {prices.map((p, idx) => (
                  <tr key={p.poz_code}>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}>{p.poz_code}</td>
                    <td>{p.item_name}</td>
                    <td>{p.unit}</td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={p.unit_price}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setPrices((prev) => prev.map((x, i) => (i === idx ? { ...x, unit_price: val } : x)));
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB C: MASTER KEY (FAIL-SAFE) & DENETİM İZİ */}
      {activeTab === 'master' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <strong>Ana Kullanıcı Fail-Safe Master Key</strong>
              <span className={`badge ${mkStatus.configured ? 'badge-green' : 'badge-amber'}`}>
                {mkStatus.configured ? 'Tanımlı' : 'Henüz Tanımlanmadı'}
              </span>
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
              Master Key yalnızca ana kullanıcı (İş Sahibi) rolüne aittir. Kilitli bir direk aşamasını geri almak veya
              mühürlü bir günü açmak gerektiğinde kullanılır; her müdahale silinmeden ters kayıt ve denetim iziyle saklanır.
            </p>
            <form onSubmit={saveMasterKey} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div style={{ minWidth: 200 }}>
                <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>Mevcut Giriş Şifreniz *</label>
                <input
                  type="password"
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                  required
                  placeholder="Giriş şifresi"
                />
              </div>
              <div style={{ minWidth: 220 }}>
                <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>Yeni Master Key (en az 6 karakter) *</label>
                <input
                  type="password"
                  value={newMk}
                  onChange={(e) => setNewMk(e.target.value)}
                  required
                  minLength={6}
                  placeholder="Güçlü Master Key"
                />
              </div>
              <button type="submit" className="btn btn-accent" disabled={mkSaving}>
                {mkSaving ? 'Kaydediliyor…' : mkStatus.configured ? 'Master Key Güncelle' : 'Master Key Tanımla'}
              </button>
            </form>
          </div>

          <LedgerAnchorsCard projectId={projectId} />

          <div className="card">
            <strong style={{ display: 'block', marginBottom: 10 }}>Master Key Müdahale Denetim İzi</strong>
            {audit.length === 0 ? (
              <div className="muted" style={{ fontSize: 12.5 }}>Henüz Master Key müdahalesi kaydedilmemiş.</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Tarih</th>
                      <th>Kullanıcı</th>
                      <th>İşlem</th>
                      <th>Hedef</th>
                      <th>Gerekçe</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.map((a) => (
                      <tr key={a.id}>
                        <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                          {new Date(a.created_at).toLocaleString('tr-TR')}
                        </td>
                        <td>{a.display_name || a.username}</td>
                        <td><span className="badge badge-amber">{a.action}</span></td>
                        <td>{a.target_ref}</td>
                        <td>{a.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
