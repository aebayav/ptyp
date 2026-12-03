import { useEffect, useState } from 'react';
import { api, apiDownload } from '../api';
import { fmtDate } from '../utils';

// Hakediş defteri zincir başının RFC 3161 zaman damgaları (dış kanıt).
export default function LedgerAnchorsCard({ projectId }) {
  const [data, setData] = useState({ enabled: false, items: [] });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [verify, setVerify] = useState({}); // id → sonuç
  const [howto, setHowto] = useState(null);

  async function load() {
    try {
      setData(await api.get(`/api/ledger/${projectId}/anchors`));
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  useEffect(() => {
    setVerify({});
    setHowto(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function anchorNow() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.post(`/api/ledger/${projectId}/anchors`, {});
      setMsg({ type: 'ok', text: `Defter damgalandı (${r.anchor.entry_count} kayıt).` });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
      load();
    }
  }

  async function runVerify(a) {
    setVerify((v) => ({ ...v, [a.id]: { loading: true } }));
    try {
      const r = await api.get(`/api/ledger/${projectId}/anchors/${a.id}/verify`);
      setVerify((v) => ({ ...v, [a.id]: r }));
    } catch (e) {
      setVerify((v) => ({ ...v, [a.id]: { error: e.message } }));
    }
  }

  async function download(a) {
    try {
      const base = `ptyp-defter-p${a.project_id}-${a.anchor_date}-${a.id}`;
      await apiDownload(`/api/ledger/${projectId}/anchors/${a.id}/files/tsr`, `${base}.tsr`);
      await apiDownload(`/api/ledger/${projectId}/anchors/${a.id}/files/txt`, `${base}.txt`);
      const h = await api.get(`/api/ledger/${projectId}/anchors/${a.id}/files/howto`);
      setHowto(h.instructions);
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <strong>Defter Zaman Damgaları (Dış Kanıt)</strong>
        <button type="button" className="btn btn-sm" onClick={anchorNow} disabled={busy || !data.enabled}>
          {busy ? 'Damgalanıyor…' : 'Şimdi Damgala'}
        </button>
      </div>
      <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
        {data.enabled ? (
          <>
            Defterin son kaydının özeti her gece{data.anchor_hour >= 0 ? ` ${String(data.anchor_hour).padStart(2, '0')}:00'dan sonra` : ''} bağımsız
            bir zaman damgası sunucusuna ({data.tsa_url}) damgalatılır ve owner'lara e-postayla gönderilir. Damgalanmış
            bir kayıt sonradan değiştirilirse doğrulama bunu gösterir.
          </>
        ) : (
          'Zaman damgası kapalı (LEDGER_TSA_URL tanımlı değil).'
        )}
      </p>
      {msg && (
        <div className={msg.type === 'err' ? 'error-banner' : 'notice-banner'} style={{ marginBottom: 10 }}>
          <span>{msg.text}</span>
        </div>
      )}
      {data.items.length === 0 ? (
        <div className="muted" style={{ fontSize: 12.5 }}>Henüz damga yok.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tarih</th>
                <th className="num">Kayıt</th>
                <th>Zincir Başı</th>
                <th>Durum</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((a) => {
                const v = verify[a.id];
                return (
                  <tr key={a.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {fmtDate(a.anchor_date)}
                      {a.tsa_gen_time && (
                        <div className="muted" style={{ fontSize: 11 }}>{new Date(a.tsa_gen_time).toLocaleString('tr-TR')}</div>
                      )}
                    </td>
                    <td className="num">{a.entry_count}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>#{a.head_entry_id} · {a.head_hash.slice(0, 12)}</td>
                    <td>
                      {a.error ? (
                        <span className="badge badge-red" title={a.error}>Başarısız</span>
                      ) : (
                        <span className="badge badge-green">Damgalı{a.emailed_at ? ' · e-postalandı' : ''}</span>
                      )}
                      {a.error && <div style={{ fontSize: 11.5, color: '#b91c1c', maxWidth: 320 }}>{a.error}</div>}
                      {v?.loading && <div className="muted" style={{ fontSize: 11.5 }}>Doğrulanıyor…</div>}
                      {v?.error && <div style={{ fontSize: 11.5, color: '#b91c1c' }}>{v.error}</div>}
                      {v?.checks && (
                        <div style={{ fontSize: 11.5, marginTop: 4 }}>
                          <strong style={{ color: v.valid ? '#15803d' : '#b91c1c' }}>
                            {v.valid ? 'Defter damgayla uyumlu' : 'UYUMSUZ — kayıtlar değişmiş olabilir'}
                          </strong>
                          {v.checks.map((c) => (
                            <div key={c.label} style={{ color: c.ok ? 'var(--text-secondary)' : '#b91c1c' }}>
                              {c.ok ? '✓' : '✗'} {c.label}
                              {!c.ok && c.detail ? ` (${c.detail})` : ''}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {!a.error && (
                        <>
                          <button type="button" className="btn btn-sm" onClick={() => runVerify(a)}>Doğrula</button>{' '}
                          <button type="button" className="btn btn-sm" onClick={() => download(a)}>İndir</button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {howto && (
        <pre style={{ marginTop: 10, fontSize: 11.5, whiteSpace: 'pre-wrap', background: 'var(--bg-subtle, #f4f4f5)', padding: 10, borderRadius: 6 }}>
          {howto}
        </pre>
      )}
    </div>
  );
}
