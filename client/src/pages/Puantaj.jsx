import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Save, Trash2, UserCheck } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { fmtMoney, fmtNum, ProjectBar, today, useProjects } from '../utils';
import Modal from '../components/Modal';

const ATT_OPTIONS = [
  { key: 'tam', label: 'Tam gün' },
  { key: 'yarim', label: 'Yarım gün' },
  { key: 'izin', label: 'İzinli' },
  { key: 'rapor', label: 'Raporlu' },
  { key: 'devamsiz', label: 'Devamsız' },
];

export default function Puantaj() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const { projects, projectId, setProjectId } = useProjects();

  const [workDate, setWorkDate] = useState(today());
  const [data, setData] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [blockedList, setBlockedList] = useState([]);
  const [msg, setMsg] = useState(null);

  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    full_name: '',
    role_title: '',
    team_name: '',
    tc_or_sicil: '',
    phone: '',
    daily_wage: '',
    overtime_hourly_rate: '',
  });

  async function load(pid = projectId, dt = workDate) {
    if (!pid) {
      setData(null);
      return;
    }
    setLoading(true);
    setErr(null);
    setBlockedList([]);
    try {
      const res = await api.get(`/api/personnel?project_id=${pid}&date=${dt}&month=${dt.slice(0, 7)}`);
      setData(res);
      const map = {};
      for (const w of res.workers || []) {
        map[w.id] = {
          status: w.day_attendance?.status || (w.cert_status?.blocked ? 'izin' : 'tam'),
          overtime_hours: w.day_attendance?.overtime_hours ?? 0,
          notes: w.day_attendance?.notes || '',
        };
      }
      setDrafts(map);
    } catch (e) {
      setErr(e.message || 'Puantaj yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(projectId, workDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, workDate]);

  async function handleAddWorker(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post('/api/personnel', { ...form, project_id: projectId });
      setAddOpen(false);
      setForm({ full_name: '', role_title: '', team_name: '', tc_or_sicil: '', phone: '', daily_wage: '', overtime_hourly_rate: '' });
      setMsg('Personel eklendi.');
      await load(projectId, workDate);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAttendance(allowOverride = false) {
    setBusy(true);
    setErr(null);
    setMsg(null);
    setBlockedList([]);
    try {
      const entries = (data?.workers || [])
        .filter((w) => w.status === 'aktif')
        .map((w) => ({
          person_id: w.id,
          status: drafts[w.id]?.status || 'tam',
          overtime_hours: Number(drafts[w.id]?.overtime_hours || 0),
          notes: drafts[w.id]?.notes || '',
        }));
      const res = await api.post('/api/personnel/attendance/bulk', {
        project_id: projectId,
        work_date: workDate,
        entries,
        allow_expired_override: allowOverride,
      });
      setMsg(`${res.saved} personel için ${workDate} puantajı kaydedildi.`);
      await load(projectId, workDate);
    } catch (ex) {
      setErr(ex.message);
      if (Array.isArray(ex.data?.blocked_workers)) {
        setBlockedList(ex.data.blocked_workers);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteWorker(id) {
    if (!window.confirm('Personel ve puantaj geçmişi silinsin mi?')) return;
    setBusy(true);
    try {
      await api.del(`/api/personnel/${id}`);
      await load(projectId, workDate);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  const s = data?.summary || { worker_count: 0, active_count: 0, man_days: 0, overtime_hours: 0, month_cost: 0, expired_cert_workers: 0 };
  const workers = data?.workers || [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <UserCheck size={20} />
            <span>Personel Puantajı</span>
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {projectId && workers.length > 0 && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => handleSaveAttendance(false)}>
              <Save size={15} /> Günlük Puantajı Kaydet
            </button>
          )}
          {isOwner && projectId && (
            <button type="button" className="btn" onClick={() => setAddOpen(true)}>
              <Plus size={16} /> Personel Ekle
            </button>
          )}
        </div>
      </div>

      <ProjectBar projects={projects} projectId={projectId} onChange={setProjectId}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <span className="muted">Tarih:</span>
          <input type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
        </label>
      </ProjectBar>

      {err && (
        <div className="form-error" style={{ marginBottom: 12 }}>
          <div>{err}</div>
          {blockedList.length > 0 && (
            <ul style={{ margin: '6px 0 8px 18px', fontSize: 12 }}>
              {blockedList.map((b) => (
                <li key={b.person_id}><strong>{b.full_name}</strong> — {b.warning}</li>
              ))}
            </ul>
          )}
          {blockedList.length > 0 && isOwner && (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleSaveAttendance(true)}>
              İş Sahibi Yetkisiyle Zorla Kaydet
            </button>
          )}
        </div>
      )}
      {msg && <div className="notice-banner" style={{ marginBottom: 12 }}>{msg}</div>}

      <div className="grid-cards" style={{ marginBottom: 16 }}>
        <div className="stat-card">
          <div className="stat-label">Aktif personel</div>
          <div className="stat-value">{s.active_count}</div>
          <div className="stat-meta">Toplam {s.worker_count} kayıtlı</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Aylık adam-gün</div>
          <div className="stat-value">{fmtNum(s.man_days, 1)}</div>
          <div className="stat-meta">Fazla mesai: {fmtNum(s.overtime_hours, 1)} saat</div>
        </div>
        <div className="stat-card accent">
          <div className="stat-label">Aylık işçilik maliyeti</div>
          <div className="stat-value">{fmtMoney(s.month_cost)}</div>
          <div className="stat-meta">{workDate.slice(0, 7)} dönemi</div>
        </div>
        <div className={`stat-card ${s.expired_cert_workers > 0 ? 'warn' : ''}`}>
          <div className="stat-label">İSG belge kilidi</div>
          <div className="stat-value">{s.expired_cert_workers}</div>
          <div className="stat-meta">{s.expired_cert_workers > 0 ? 'Süresi dolmuş belge var' : 'Tüm belgeler geçerli'}</div>
        </div>
      </div>

      {!projectId ? (
        <div className="card">Lütfen bir proje seçin.</div>
      ) : loading && !data ? (
        <div className="card">Yükleniyor…</div>
      ) : workers.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 28 }}>
          Bu projede henüz şantiye personeli tanımlanmamış.
        </div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Personel / Görev</th>
                  <th>Ekip</th>
                  <th>İSG Sertifika Durumu</th>
                  <th>Günlük Durum</th>
                  <th>Mesai (saat)</th>
                  <th>Aylık Adam-Gün</th>
                  <th>Aylık Tutar</th>
                  {isOwner && <th />}
                </tr>
              </thead>
              <tbody>
                {workers.map((w) => {
                  const d = drafts[w.id] || { status: 'tam', overtime_hours: 0, notes: '' };
                  const cert = w.cert_status;
                  return (
                    <tr key={w.id}>
                      <td>
                        <strong>{w.full_name}</strong>
                        <div className="muted" style={{ fontSize: 11 }}>{w.role_title || '—'} · {fmtMoney(w.daily_wage)}/gün</div>
                      </td>
                      <td>{w.team_name || '—'}</td>
                      <td>
                        {cert?.blocked ? (
                          <span className="badge badge-red" title={cert.warningText} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <AlertTriangle size={12} /> Belge süresi dolmuş
                          </span>
                        ) : cert?.expiringSoon?.length > 0 ? (
                          <span className="badge badge-amber" title={cert.warningText}>Yaklaşan bitiş</span>
                        ) : (
                          <span className="badge badge-green" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <CheckCircle2 size={12} /> Uygun
                          </span>
                        )}
                      </td>
                      <td>
                        <select
                          value={d.status}
                          onChange={(e) => setDrafts({ ...drafts, [w.id]: { ...d, status: e.target.value } })}
                        >
                          {ATT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                        </select>
                      </td>
                      <td>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          style={{ width: 72 }}
                          value={d.overtime_hours}
                          onChange={(e) => setDrafts({ ...drafts, [w.id]: { ...d, overtime_hours: Number(e.target.value) } })}
                        />
                      </td>
                      <td>{fmtNum(w.month_summary?.man_days, 1)}</td>
                      <td><strong>{fmtMoney(w.month_summary?.total_cost)}</strong></td>
                      {isOwner && (
                        <td style={{ textAlign: 'right' }}>
                          <button type="button" className="btn btn-sm" onClick={() => handleDeleteWorker(w.id)} disabled={busy}>
                            <Trash2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {addOpen && (
        <Modal title="Yeni Şantiye Personeli" onClose={() => setAddOpen(false)}>
          <form onSubmit={handleAddWorker}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Ad Soyad *</label>
                <input required placeholder="İSG sertifikasındaki adla aynı yazın" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
              </div>
              <div className="field">
                <label>Görevi / Unvanı</label>
                <input placeholder="Montaj Ustası / Elektrikçi" value={form.role_title} onChange={(e) => setForm({ ...form, role_title: e.target.value })} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Ekip</label>
                <input placeholder="Montaj Ekip 1" value={form.team_name} onChange={(e) => setForm({ ...form, team_name: e.target.value })} />
              </div>
              <div className="field">
                <label>Günlük Yevmiye (TRY)</label>
                <input type="number" step="0.01" value={form.daily_wage} onChange={(e) => setForm({ ...form, daily_wage: e.target.value })} />
              </div>
              <div className="field">
                <label>Mesai Saatlik (TRY)</label>
                <input type="number" step="0.01" placeholder="Boşsa 1.5x" value={form.overtime_hourly_rate} onChange={(e) => setForm({ ...form, overtime_hourly_rate: e.target.value })} />
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setAddOpen(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>Kaydet</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
