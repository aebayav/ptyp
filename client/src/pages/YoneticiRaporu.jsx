import { useEffect, useState } from 'react';
import { FileBarChart2, Mail, Printer, Send } from 'lucide-react';
import { api } from '../api';
import { fmtDate, fmtMoney, fmtNum, ProjectBar, useProjects } from '../utils';
import Modal from '../components/Modal';

export default function YoneticiRaporu() {
  const { projects, projectId, setProjectId } = useProjects();
  const [period, setPeriod] = useState('weekly');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const [mailOpen, setMailOpen] = useState(false);
  const [mailTo, setMailTo] = useState('');

  async function load(pid = projectId, per = period) {
    if (!pid) {
      setReport(null);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await api.get(`/api/reports/executive?project_id=${pid}&period=${per}`);
      setReport(res);
    } catch (e) {
      setErr(e.message || 'Yönetici raporu oluşturulamadı.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(projectId, period);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, period]);

  async function handleSendTelegram() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.post('/api/reports/executive/send', { project_id: projectId, period, channel: 'telegram' });
      setMsg('Yönetici özeti Telegram kanalına gönderildi.');
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSendEmail(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.post('/api/reports/executive/send', { project_id: projectId, period, channel: 'email', to: mailTo });
      setMailOpen(false);
      setMailTo('');
      setMsg('Yönetici özeti e-posta olarak gönderildi.');
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div className="page-head no-print">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileBarChart2 size={20} />
            <span>Yönetici Raporu</span>
          </h1>
        </div>
        {report && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Printer size={15} /> PDF / Yazdır
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setMailOpen(true)}>
              <Mail size={15} /> E-posta Gönder
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || !report.channels?.telegram_enabled}
              title={report.channels?.telegram_enabled ? 'Telegram kanalına özet gönder' : 'TELEGRAM_BOT_TOKEN ve TELEGRAM_CHAT_ID tanımlı değil'}
              onClick={handleSendTelegram}
            >
              <Send size={15} /> Telegram
            </button>
          </div>
        )}
      </div>

      <div className="no-print">
        <ProjectBar projects={projects} projectId={projectId} onChange={setProjectId}>
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="weekly">Son 7 Gün (Haftalık)</option>
            <option value="monthly">Son 30 Gün (Aylık)</option>
          </select>
        </ProjectBar>
      </div>

      {err && <div className="form-error no-print" style={{ marginBottom: 12 }}>{err}</div>}
      {msg && <div className="notice-banner no-print" style={{ marginBottom: 12 }}>{msg}</div>}

      {!projectId ? (
        <div className="card">Lütfen bir proje seçin.</div>
      ) : loading && !report ? (
        <div className="card">Rapor hazırlanıyor…</div>
      ) : report ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h2 style={{ margin: '0 0 4px' }}>{report.project.name}</h2>
                <div className="muted" style={{ fontSize: 13 }}>
                  {report.project.sector_name} · {report.period.label}
                  {report.project.employer ? ` · İşveren: ${report.project.employer}` : ''}
                </div>
              </div>
              <div style={{ textAlign: 'right', fontSize: 12 }} className="muted">
                <div>Rapor tarihi: {fmtDate(report.generated_at)}</div>
                {report.project.contract_no && <div>Sözleşme: {report.project.contract_no}</div>}
              </div>
            </div>
          </div>

          <div className="grid-cards">
            <div className="stat-card accent">
              <div className="stat-label">Fiziki ilerleme</div>
              <div className="stat-value">%{report.progress.pct}</div>
              <div className="stat-meter" aria-hidden="true">
                <div className="stat-meter-fill" style={{ width: `${report.progress.pct}%` }} />
              </div>
              <div className="stat-meta">{report.progress.completed}/{report.progress.total} {report.progress.asset_plural}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Toplam hakediş</div>
              <div className="stat-value">{fmtMoney(report.finance.earned)}</div>
              <div className="stat-meta">Bu dönem: {fmtMoney(report.finance.period_earned)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Toplam maliyet & marj</div>
              <div className="stat-value">{fmtMoney(report.finance.actual_cost)}</div>
              <div className="stat-meta">Net marj: {fmtMoney(report.finance.margin)}</div>
            </div>
            <div className={`stat-card ${report.isg.expired_certs > 0 || report.isg.kaza > 0 ? 'warn' : ''}`}>
              <div className="stat-label">İSG durumu</div>
              <div className="stat-value">{report.isg.kaza} kaza</div>
              <div className="stat-meta">{report.isg.ramak_kala} ramak kala · {report.isg.expired_certs} süresi dolmuş belge</div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Makine Parkı (Dönem)</h3>
              <div>Çalışma süresi: <strong>{fmtNum(report.fleet.hours, 1)} saat</strong></div>
              <div>Yakıt tüketimi: <strong>{fmtNum(report.fleet.fuel_liters, 0)} litre</strong></div>
              <div>Dönem maliyeti: <strong>{fmtMoney(report.fleet.total_cost)}</strong></div>
            </div>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Personel Puantajı (Dönem)</h3>
              <div>Toplam adam-gün: <strong>{fmtNum(report.personnel.man_days, 1)}</strong></div>
              <div>Fazla mesai: <strong>{fmtNum(report.personnel.overtime_hours, 1)} saat</strong></div>
              <div>Dönem işçilik gideri: <strong>{fmtMoney(report.personnel.total_cost)}</strong></div>
            </div>
          </div>

          {report.finance.categories?.length > 0 && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Maliyet Dağılımı</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Kategori</th>
                      <th>Bütçe</th>
                      <th>Gerçekleşen</th>
                      <th>Kalan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.finance.categories.map((c) => (
                      <tr key={c.key}>
                        <td><strong>{c.label}</strong></td>
                        <td>{fmtMoney(c.budget)}</td>
                        <td>{fmtMoney(c.actual)}</td>
                        <td>{fmtMoney(c.remaining)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {report.late_tasks?.length > 0 && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Geciken Görevler ({report.late_tasks.length})</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Görev</th>
                      <th>Planlanan Bitiş</th>
                      <th>İlerleme</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.late_tasks.map((t) => (
                      <tr key={t.id}>
                        <td>{t.title}</td>
                        <td>{fmtDate(t.planned_end)}</td>
                        <td>%{t.progress}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {mailOpen && (
        <Modal title="Yönetici Raporunu E-posta ile Gönder" onClose={() => setMailOpen(false)}>
          <form onSubmit={handleSendEmail}>
            <div className="field">
              <label>Alıcı E-posta *</label>
              <input type="email" required placeholder="yonetici@firma.com" value={mailTo} onChange={(e) => setMailTo(e.target.value)} autoFocus />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setMailOpen(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>Gönder</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
