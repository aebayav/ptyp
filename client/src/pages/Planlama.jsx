import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { fmtDate, useProjects, ProjectBar } from '../utils';

const W = 820;
const H = 300;
const PAD = { l: 48, r: 16, t: 20, b: 32 };

export default function Planlama() {
  const { projects, projectId, setProjectId } = useProjects();
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const [aiStart, setAiStart] = useState('');
  const [aiEnd, setAiEnd] = useState('');
  const [aiPreview, setAiPreview] = useState(null);

  function loadPlanning(pid = projectId) {
    if (pid == null) return Promise.resolve();
    setLoading(true);
    return api
      .get(`/api/planning?project_id=${pid}`)
      .then(setData)
      .catch((e) => setMsg({ type: 'err', text: e.message }))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    if (projectId == null) return;
    setAiPreview(null);
    loadPlanning(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleAiPreview() {
    if (projectId == null) return;
    setAiBusy(true);
    setMsg(null);
    try {
      const res = await api.post('/api/workgroups/ai-preview', {
        project_id: projectId,
        instructions: aiNote,
        start_date: aiStart || null,
        end_date: aiEnd || null,
      });
      setAiPreview(res);
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setAiBusy(false);
    }
  }

  async function handleAiApply() {
    if (projectId == null || !aiPreview) return;
    if (
      data?.groups?.length > 0 &&
      !window.confirm('Mevcut iş grupları ve görevler AI planıyla değiştirilecek. Onaylıyor musunuz?')
    ) {
      return;
    }
    setAiBusy(true);
    setMsg(null);
    try {
      const res = await api.post('/api/workgroups/ai-apply', {
        project_id: projectId,
        replace_existing: true,
        summary: aiPreview.summary,
        resolved_dates: aiPreview.resolved_dates,
        groups: aiPreview.groups,
        tasks: aiPreview.tasks,
      });
      setAiPreview(null);
      setAiOpen(false);
      await loadPlanning(projectId);
      setMsg({
        type: 'ok',
        text: `AI iş planı uygulandı (${res.created_groups} iş grubu, ${res.created_tasks} görev) ve S-eğrisi güncellendi.`,
      });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setAiBusy(false);
    }
  }

  async function handleQuickGenerate() {
    if (projectId == null) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.post('/api/workgroups/auto-generate', {
        project_id: projectId,
        mode: 'hybrid',
        replace_existing: true,
      });
      await loadPlanning(projectId);
      setMsg({
        type: 'ok',
        text: `Otomatik iş planı oluşturuldu (${res.created_groups} iş grubu, ${res.created_tasks} görev) ve S-eğrisi güncellendi`,
      });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncSaha() {
    if (projectId == null) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.post('/api/workgroups/sync-saha', { project_id: projectId });
      await loadPlanning(projectId);
      setMsg({
        type: 'ok',
        text:
          res.updated > 0
            ? `${res.updated} iş grubunun ilerlemesi saha direk durumlarından güncellendi`
            : 'Tüm iş grupları güncel saha ilerlemesiyle uyumlu',
      });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  const chart = useMemo(() => {
    if (!data?.curve?.dates?.length) return null;
    const { dates, planned, actual } = data.curve;
    const n = dates.length;
    const x = (i) => PAD.l + ((W - PAD.l - PAD.r) * i) / Math.max(1, n - 1);
    const y = (v) => PAD.t + ((H - PAD.t - PAD.b) * (100 - v)) / 100;
    const pts = (arr) => arr.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const actualArea = `${x(0).toFixed(1)},${y(0).toFixed(1)} ${pts(actual)} ${x(n - 1).toFixed(1)},${y(0).toFixed(1)}`;
    const todayIdx = dates.indexOf(data.summary.today);
    return { x, y, plannedPts: pts(planned), actualPts: pts(actual), actualArea, todayIdx, dates, planned, actual };
  }, [data]);

  const gantt = useMemo(() => {
    if (!data?.groups?.length) return null;
    if (!data?.groups?.length || !data?.summary) return null;
    const groups = data.groups.filter((g) => g.planned_start);
    if (!groups.length) return null;
    const min = groups.map((g) => g.planned_start).sort()[0];
    const max = [...groups.map((g) => g.planned_end || data.summary.today), data.summary.today].sort().pop();
    const total = Math.max(1, (new Date(max) - new Date(min)) / 86400000);
    const pos = (d) => ((new Date(d) - new Date(min)) / 86400000 / total) * 100;
    const todayPos = pos(data.summary.today);
    return { groups, min, max, pos, todayPos };
  }, [data]);

  if (!data || !data.summary) {
    return (
      <div>
        <div className="page-head">
          <div>
            <h1>Plan ve gerçekleşme</h1>
            <p className="sub">Ağırlıklı ilerlemeden otomatik S-eğrisi ve gecikme uyarısı</p>
          </div>
        </div>
        <ProjectBar projects={projects} projectId={projectId} onChange={setProjectId} />
        {msg ? (
          <div className={msg.type === 'ok' ? 'notice-banner' : 'form-error'}>
            {msg.text}
          </div>
        ) : (
          <div className="card">
            <div className="empty">{loading ? 'Yükleniyor…' : 'Plan verisi bulunamadı'}</div>
          </div>
        )}
      </div>
    );
  }

  const s = data.summary;
  const actualPct = Math.min(100, Math.max(0, Number(s.actual_pct ?? 0)));

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Plan ve gerçekleşme</h1>
          <p className="sub">Ağırlıklı ilerlemeden otomatik S-eğrisi ve gecikme uyarısı</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn btn-primary"
            onClick={() => setAiOpen((v) => !v)}
            disabled={busy || aiBusy}
          >
            {aiOpen ? 'AI panelini kapat' : 'AI ile planla'}
          </button>
          <button className="btn" onClick={handleSyncSaha} disabled={busy || aiBusy}>
            Sahadan güncelle
          </button>
          <Link to="/is-takibi" className="btn">
            İş takibinde düzenle
          </Link>
        </div>
      </div>

      <ProjectBar projects={projects} projectId={projectId} onChange={setProjectId} />

      {msg && (
        <div className={msg.type === 'ok' ? 'notice-banner' : 'form-error'}>
          {msg.text}
        </div>
      )}

      {aiOpen && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <div>
              <h3 style={{ margin: 0 }}>AI İş Planlama</h3>
              <div className="muted" style={{ fontSize: 12.5 }}>
                Proje DTL, direk, kamulaştırma ve kısıtlarınıza göre faz ve görev taslağı üretir. Onaylamadan veritabanına yazmaz.
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, marginBottom: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span className="muted">Başlangıç (isteğe bağlı)</span>
              <input type="date" value={aiStart} onChange={(e) => setAiStart(e.target.value)} disabled={aiBusy} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span className="muted">Bitiş (isteğe bağlı)</span>
              <input type="date" value={aiEnd} onChange={(e) => setAiEnd(e.target.value)} disabled={aiBusy} />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, marginBottom: 10 }}>
            <span className="muted">Özel Notlar / Kısıtlar (isteğe bağlı)</span>
            <textarea
              rows={2}
              value={aiNote}
              onChange={(e) => setAiNote(e.target.value)}
              disabled={aiBusy}
              placeholder="Örn: 2 montaj ekibiyle çalışacağız, Ocak-Şubat kış şartları nedeniyle kazı yavaş, 12-18 arası karayolu geçiş izni geç çıkacak..."
            />
          </label>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={handleAiPreview} disabled={aiBusy}>
              {aiBusy ? 'AI plan hazırlıyor…' : aiPreview ? 'Yeniden önizle' : 'AI önizleme oluştur'}
            </button>
            {aiPreview && (
              <button className="btn btn-accent" onClick={handleAiApply} disabled={aiBusy}>
                Onayla ve planı kaydet
              </button>
            )}
            <button className="btn" onClick={() => { setAiPreview(null); setAiOpen(false); }} disabled={aiBusy}>
              Vazgeç
            </button>
          </div>

          {aiPreview && (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--row-border)' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 8 }}>
                <span className="badge badge-blue">{aiPreview.model}</span>
                <span className="badge badge-gray">
                  {aiPreview.groups.length} faz · {aiPreview.tasks.length} görev
                </span>
                <span className="badge badge-gray">
                  {fmtDate(aiPreview.resolved_dates.start_date)} → {fmtDate(aiPreview.resolved_dates.end_date)}
                </span>
                {aiPreview.usage?.credits?.charged && (
                  <span className="badge badge-gray">Maliyet: {aiPreview.usage.credits.charged} CR</span>
                )}
              </div>
              {aiPreview.summary && (
                <div className="muted" style={{ fontSize: 13, marginBottom: 10, lineHeight: 1.55 }}>
                  {aiPreview.summary}
                </div>
              )}
              <div className="table-wrap" style={{ maxHeight: 280 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Kod</th>
                      <th>İş Grubu (Faz)</th>
                      <th className="num">Ağırlık</th>
                      <th>Takvim</th>
                      <th className="num">Görev</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aiPreview.groups.map((g) => {
                      const gTasks = aiPreview.tasks.filter((t) => t.group_code === g.code);
                      return (
                        <tr key={g.code}>
                          <td><code>{g.code}</code></td>
                          <td>
                            <div style={{ fontWeight: 500 }}>{g.name}</div>
                            {g.notes && <div className="muted" style={{ fontSize: 12 }}>{g.notes}</div>}
                          </td>
                          <td className="num">%{g.weight}</td>
                          <td style={{ whiteSpace: 'nowrap', fontSize: 12.5 }}>
                            {fmtDate(g.planned_start)} – {fmtDate(g.planned_end)}
                          </td>
                          <td className="num">{gTasks.length}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {aiPreview.tasks.length > 0 && (
                <details style={{ marginTop: 10 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 500 }}>
                    Önerilen görevleri incele ({aiPreview.tasks.length} görev)
                  </summary>
                  <div className="table-wrap" style={{ marginTop: 8, maxHeight: 260 }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Faz</th>
                          <th>Görev</th>
                          <th>Termin</th>
                          <th>Öncelik</th>
                        </tr>
                      </thead>
                      <tbody>
                        {aiPreview.tasks.map((t, idx) => (
                          <tr key={idx}>
                            <td><code>{t.group_code}</code></td>
                            <td>
                              <div>{t.title}</div>
                              {t.description && <div className="muted" style={{ fontSize: 12 }}>{t.description}</div>}
                            </td>
                            <td style={{ whiteSpace: 'nowrap', fontSize: 12.5 }}>{fmtDate(t.due_date)}</td>
                            <td>{t.priority === 'high' ? 'Yüksek' : t.priority === 'low' ? 'Düşük' : 'Normal'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      )}

      {data.groups.length === 0 ? (
        <div className="card">
          <div className="empty">
            <div>Bu projede henüz ağırlıklı iş grubu veya takvim tanımlanmamış</div>
            <div style={{ marginTop: 12, display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button className="btn btn-primary" onClick={() => setAiOpen(true)} disabled={busy || aiBusy}>
                AI ile planla
              </button>
              <button className="btn" onClick={handleQuickGenerate} disabled={busy || aiBusy}>
                {busy ? 'Oluşturuluyor…' : 'Hızlı şablon plan oluştur'}
              </button>
              <Link to="/is-takibi" className="btn">
                İş takibi sayfasına git
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="grid-cards">
            <div className="stat-card accent">
              <div className="stat-label">Gerçekleşen</div>
              <div className="stat-value">%{s.actual_pct}</div>
              <div className="stat-meter" aria-hidden="true">
                <div className="stat-meter-fill" style={{ width: `${actualPct}%` }} />
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Planlanan (bugün)</div>
              <div className="stat-value">%{s.planned_pct}</div>
            </div>
            <div className={`stat-card ${s.behind_pct > 0 ? 'warn' : ''}`}>
              <div className="stat-label">Sapma</div>
              <div className="stat-value" style={{ color: s.behind_pct > 0 ? 'var(--red)' : undefined }}>
                {s.behind_pct > 0 ? `−%${s.behind_pct}` : 'Zamanında'}
              </div>
            </div>
            <div className={`stat-card ${s.late_groups > 0 ? 'warn' : ''}`}>
              <div className="stat-label">Geciken iş grubu</div>
              <div className="stat-value">{s.late_groups}</div>
            </div>
          </div>

          {chart && (
            <div className="card">
              <div className="chart-header">
                <h3>S-eğrisi</h3>
                <div className="chart-legend">
                  <span className="chart-legend-item">
                    <span className="chart-swatch dashed" />
                    <span>Planlanan</span>
                  </span>
                  <span className="chart-legend-item">
                    <span className="chart-swatch actual" />
                    <span>Gerçekleşen</span>
                  </span>
                </div>
              </div>
              <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
                {[0, 25, 50, 75, 100].map((v) => (
                  <g key={v}>
                    <line
                      x1={PAD.l}
                      x2={W - PAD.r}
                      y1={chart.y(v)}
                      y2={chart.y(v)}
                      stroke="var(--row-border)"
                      strokeDasharray={v === 0 ? undefined : '3 4'}
                    />
                    <text
                      x={PAD.l - 10}
                      y={chart.y(v) + 4}
                      textAnchor="end"
                      fontSize={11}
                      fontFamily="var(--font-mono)"
                      fill="var(--muted)"
                    >
                      %{v}
                    </text>
                  </g>
                ))}
                {chart.todayIdx >= 0 && (
                  <g>
                    <line
                      x1={chart.x(chart.todayIdx)}
                      x2={chart.x(chart.todayIdx)}
                      y1={PAD.t}
                      y2={H - PAD.b}
                      stroke="var(--red)"
                      strokeWidth={1.2}
                      strokeDasharray="4 4"
                    />
                    <text
                      x={chart.x(chart.todayIdx)}
                      y={H - 10}
                      textAnchor="middle"
                      fontSize={11}
                      fontFamily="var(--font-mono)"
                      fill="var(--red)"
                    >
                      Bugün
                    </text>
                  </g>
                )}
                <polygon points={chart.actualArea} fill="var(--accent-soft)" />
                <polyline
                  points={chart.plannedPts}
                  fill="none"
                  stroke="var(--muted)"
                  strokeWidth={1.75}
                  strokeDasharray="5 4"
                />
                <polyline
                  points={chart.actualPts}
                  fill="none"
                  stroke="var(--accent-fill)"
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <text x={PAD.l} y={H - 10} fontSize={11} fontFamily="var(--font-mono)" fill="var(--muted)">
                  {fmtDate(chart.dates[0])}
                </text>
                <text x={W - PAD.r} y={H - 10} textAnchor="end" fontSize={11} fontFamily="var(--font-mono)" fill="var(--muted)">
                  {fmtDate(chart.dates[chart.dates.length - 1])}
                </text>
              </svg>
            </div>
          )}

          {gantt && (
            <div className="card" style={{ marginTop: 16 }}>
              <h3>Gantt zaman çizelgesi</h3>
              <div className="table-wrap" style={{ border: 'none' }}>
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: 140 }}>Grup</th>
                      <th style={{ width: '58%' }}>Zaman çizelgesi</th>
                      <th className="num">İlerleme</th>
                      <th>Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gantt.groups.map((g) => (
                      <tr key={g.id}>
                        <td style={{ fontWeight: 500 }}>
                          <span className="mono">{g.code}</span>
                          <div className="muted" style={{ fontSize: 12, fontWeight: 400 }}>
                            {g.name}
                          </div>
                        </td>
                        <td>
                          <div style={{ position: 'relative', height: 24, background: 'var(--soft-bg)', borderRadius: 6 }}>
                            <div
                              style={{
                                position: 'absolute',
                                top: 4,
                                height: 16,
                                left: `${gantt.pos(g.planned_start)}%`,
                                width: `${Math.max(3, gantt.pos(g.planned_end || s.today) - gantt.pos(g.planned_start))}%`,
                                background: g.late ? 'var(--error-bg)' : 'var(--accent-soft)',
                                borderRadius: 4,
                                border: `1px solid ${g.late ? 'var(--red)' : 'var(--accent-fill)'}`,
                              }}
                            />
                            <div
                              style={{
                                position: 'absolute',
                                top: 6,
                                height: 12,
                                left: `${gantt.pos(g.planned_start)}%`,
                                width: `${Math.max(0, ((gantt.pos(g.planned_end || s.today) - gantt.pos(g.planned_start)) * Math.min(100, g.progress)) / 100)}%`,
                                background: g.late ? 'var(--red)' : 'var(--accent-fill)',
                                borderRadius: 3,
                              }}
                            />
                            {gantt.todayPos >= 0 && (
                              <div
                                style={{
                                  position: 'absolute',
                                  top: 0,
                                  bottom: 0,
                                  left: `${gantt.todayPos}%`,
                                  width: 1.5,
                                  background: 'var(--red)',
                                  opacity: 0.7,
                                }}
                              />
                            )}
                          </div>
                        </td>
                        <td className="num">%{g.progress}</td>
                        <td>
                          {g.late ? (
                            <span className="badge badge-red">Gecikiyor · {g.delay_days} gün</span>
                          ) : g.progress >= 100 ? (
                            <span className="badge badge-green">Tamam</span>
                          ) : (
                            <span className="badge badge-blue">Sürüyor</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {s.late_groups > 0 && (
            <div className="form-error" style={{ marginTop: 16 }}>
              {s.late_groups} iş grubu planının gerisinde:{' '}
              {data.groups
                .filter((g) => g.late)
                .sort((a, b) => b.behind_pct - a.behind_pct)
                .slice(0, 3)
                .map((g) => `${g.code} (−%${g.behind_pct})`)
                .join(' · ')}
            </div>
          )}
        </>
      )}
    </div>
  );
}
