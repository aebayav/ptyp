import { useEffect, useRef, useState } from 'react';
import { api } from '../api';

const SUGGESTIONS = [
  'Bu ay kaç direk dikildi?',
  'Hangi açıklıklarda kamulaştırma eksik?',
  'Gecikmiş malzeme talepleri neler?',
  'Son hafta sahada hangi sorunlar yaşandı?',
];

async function copy(text, setMsg) {
  try {
    await navigator.clipboard.writeText(text);
    setMsg('Kopyalandı.');
  } catch {
    setMsg('Kopyalanamadı; metni seçip kopyalayın.');
  }
  setTimeout(() => setMsg(null), 2000);
}

export default function Asistan() {
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState(null);
  const [facts, setFacts] = useState(null);
  const [error, setError] = useState(null);
  const [question, setQuestion] = useState('');
  const [chat, setChat] = useState([]); // { q, a, error }
  const [asking, setAsking] = useState(false);
  const [weekly, setWeekly] = useState(null);
  const [polishing, setPolishing] = useState(false);
  const [showFacts, setShowFacts] = useState(false);
  const [copyMsg, setCopyMsg] = useState(null);
  const [showRaw, setShowRaw] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    api
      .get('/api/projects')
      .then((p) => {
        setProjects(p);
        if (p.length) setProjectId(p[0].id);
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (projectId == null) return;
    setFacts(null);
    setWeekly(null);
    setChat([]);
    setError(null);
    Promise.all([api.get(`/api/assistant/${projectId}/facts`), api.get(`/api/assistant/${projectId}/weekly`)])
      .then(([f, w]) => {
        setFacts(f);
        setWeekly(w);
      })
      .catch((e) => setError(e.message));
  }, [projectId]);

  async function ask(q) {
    const text = String(q ?? question).trim();
    if (!text || asking) return;
    setAsking(true);
    setQuestion('');
    setChat((c) => [...c, { q: text, a: null }]);
    try {
      const r = await api.post(`/api/assistant/${projectId}/ask`, { question: text });
      setChat((c) => c.map((m, i) => (i === c.length - 1 ? { ...m, a: r.answer } : m)));
    } catch (e) {
      setChat((c) => c.map((m, i) => (i === c.length - 1 ? { ...m, error: e.message } : m)));
    } finally {
      setAsking(false);
      inputRef.current?.focus();
    }
  }

  async function polish() {
    setPolishing(true);
    try {
      setWeekly(await api.get(`/api/assistant/${projectId}/weekly?polish=1`));
      setShowRaw(false);
    } catch (e) {
      setWeekly((w) => ({ ...w, polishError: e.message }));
    } finally {
      setPolishing(false);
    }
  }

  const f = facts?.facts;
  const weeklyText = (!showRaw && weekly?.polished) || weekly?.text || '';

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Asistan</h1>
          <p className="sub">
            Proje verisi hakkında soru sorun · cevaplar sunucudaki yerel modelden gelir, veri dışarı çıkmaz
          </p>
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

      {error && <div className="error-banner"><span>{error}</span></div>}

      {f && (
        <div className="grid-cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
          <div className="stat-card">
            <div className="stat-label">Genel ilerleme</div>
            <div className="stat-value">%{f.poles.progress_pct.toLocaleString('tr-TR')}</div>
            <div className="stat-meta">{f.poles.total} direk</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Bu ay montajı biten</div>
            <div className="stat-value">{f.month.erected_poles}</div>
            <div className="stat-meta">son 7 gün: {f.week.erected_poles}</div>
          </div>
          <div className={`stat-card${f.parcels.missing.length ? ' warn' : ''}`}>
            <div className="stat-label">İzni eksik açıklık</div>
            <div className="stat-value">{f.parcels.missing.length}</div>
            <div className="stat-meta">{f.parcels.total} parsel</div>
          </div>
          <div className={`stat-card${f.requests.overdue.length ? ' warn' : ''}`}>
            <div className="stat-label">Gecikmiş talep</div>
            <div className="stat-value">{f.requests.overdue.length}</div>
            <div className="stat-meta">{f.requests.open} açık talep</div>
          </div>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <div className="chart-header">
          <h2 style={{ margin: 0, fontSize: 15 }}>Soru sor</h2>
          {facts && !facts.model && <span className="badge badge-gray">Model kapalı (ASSISTANT_MODEL)</span>}
        </div>

        {chat.length === 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0' }}>
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="btn btn-sm" disabled={!facts || asking} onClick={() => ask(s)}>
                {s}
              </button>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, margin: '10px 0' }} aria-live="polite">
          {chat.map((m, i) => (
            <div key={i}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{m.q}</div>
              {m.error ? (
                <div className="form-error">{m.error}</div>
              ) : m.a == null ? (
                <div className="muted">Cevap hazırlanıyor… (yerel model ilk soruda biraz bekletebilir)</div>
              ) : (
                <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.55, background: 'var(--soft-bg)', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px' }}>
                  {m.a}
                </div>
              )}
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask();
          }}
          style={{ display: 'flex', gap: 8 }}
        >
          <input
            ref={inputRef}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Örn. D-40 ile D-50 arasında hangi direkler bitti?"
            maxLength={500}
            style={{ flex: 1, minWidth: 0 }}
            disabled={!facts}
          />
          <button type="submit" className="btn btn-accent" disabled={!facts || asking || !question.trim()}>
            {asking ? 'Soruluyor…' : 'Sor'}
          </button>
        </form>
        <div style={{ marginTop: 10 }}>
          <button type="button" className="btn btn-sm" onClick={() => setShowFacts((v) => !v)} disabled={!facts}>
            {showFacts ? 'Kaynak veriyi gizle' : 'Asistanın gördüğü veri'}
          </button>
          {showFacts && facts && (
            <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, marginTop: 8, maxHeight: 360, overflow: 'auto', background: 'var(--soft-bg)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
              {facts.text}
            </pre>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="chart-header">
          <h2 style={{ margin: 0, fontSize: 15 }}>Haftalık özet</h2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {copyMsg && <span className="muted" style={{ fontSize: 12 }}>{copyMsg}</span>}
            <button type="button" className="btn btn-sm" disabled={!weeklyText} onClick={() => copy(weeklyText, setCopyMsg)}>
              Kopyala
            </button>
            {weekly?.polished && (
              <button type="button" className="btn btn-sm" onClick={() => setShowRaw((v) => !v)}>
                {showRaw ? 'Rapor dili' : 'Ham özet'}
              </button>
            )}
            {facts?.model && (
              <button type="button" className="btn btn-sm" disabled={!weekly || polishing} onClick={polish}>
                {polishing ? 'Yazılıyor…' : weekly?.polished ? 'Yeniden yaz' : 'Rapor diliyle yaz'}
              </button>
            )}
          </div>
        </div>
        {weekly?.polishError && <div className="form-error" style={{ marginTop: 8 }}>{weekly.polishError}</div>}
        {weekly ? (
          <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.55, marginTop: 8 }}>{weeklyText}</div>
        ) : (
          !error && <div className="empty">Yükleniyor…</div>
        )}
      </div>
    </div>
  );
}
