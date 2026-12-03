import { useEffect, useState } from 'react';
import { Fuel, Plus, Trash2, Truck, Wrench } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { fmtDate, fmtMoney, fmtNum, ProjectBar, today, useProjects } from '../utils';
import Modal from '../components/Modal';

const CATEGORIES = [
  { key: 'vinc', label: 'Vinç' },
  { key: 'ekskavator', label: 'Ekskavatör / Kepçe' },
  { key: 'kazik', label: 'Kazık Çakma Makinesi' },
  { key: 'mikser', label: 'Beton Mikseri / Pompa' },
  { key: 'arac', label: '4x4 Pikap / Araç' },
  { key: 'jenerator', label: 'Jeneratör' },
  { key: 'diger', label: 'Diğer' },
];

const CAT_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label]));

export default function MakineParki() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const { projects, projectId, setProjectId } = useProjects();

  const [data, setData] = useState(null);
  const [tab, setTab] = useState('equipment'); // equipment | logs
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const [addEqOpen, setAddEqOpen] = useState(false);
  const [eqForm, setEqForm] = useState({
    code: '',
    name: '',
    category: 'vinc',
    plate_or_serial: '',
    ownership: 'kiralik',
    vendor_name: '',
    daily_rate: '',
    hourly_rate: '',
    notes: '',
  });

  const [addLogOpen, setAddLogOpen] = useState(false);
  const [logForm, setLogForm] = useState({
    equipment_id: '',
    log_date: today(),
    hours_worked: 8,
    fuel_liters: 0,
    fuel_cost: 0,
    maintenance_cost: 0,
    operator_name: '',
    notes: '',
  });

  async function load(pid = projectId) {
    if (!pid) {
      setData(null);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await api.get(`/api/fleet?project_id=${pid}`);
      setData(res);
      if (res.equipment?.length && !logForm.equipment_id) {
        setLogForm((f) => ({ ...f, equipment_id: String(res.equipment[0].id) }));
      }
    } catch (e) {
      setErr(e.message || 'Makine parkı yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleAddEq(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post('/api/fleet', { ...eqForm, project_id: projectId });
      setAddEqOpen(false);
      setEqForm({ code: '', name: '', category: 'vinc', plate_or_serial: '', ownership: 'kiralik', vendor_name: '', daily_rate: '', hourly_rate: '', notes: '' });
      setMsg('Makine şantiye parkına eklendi.');
      await load(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddLog(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post('/api/fleet/logs', {
        ...logForm,
        equipment_id: Number(logForm.equipment_id),
      });
      setAddLogOpen(false);
      setMsg('Günlük çalışma ve yakıt kaydı eklendi (Maliyet & Kârlılık ekranına otomatik yansır).');
      await load(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteEq(id) {
    if (!window.confirm('Makine ve bağlı tüm günlük kayıtları silinsin mi?')) return;
    setBusy(true);
    try {
      await api.del(`/api/fleet/${id}`);
      await load(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteLog(id) {
    if (!window.confirm('Bu günlük kayıt silinsin mi?')) return;
    setBusy(true);
    try {
      await api.del(`/api/fleet/logs/${id}`);
      await load(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  const s = data?.summary || {
    equipment_count: 0,
    active_count: 0,
    rental_count: 0,
    total_hours: 0,
    total_fuel_liters: 0,
    total_cost: 0,
    total_rental_cost: 0,
    total_fuel_cost: 0,
    total_maintenance_cost: 0,
  };
  const equipment = data?.equipment || [];
  const logs = data?.logs || [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Truck size={20} />
            <span>Makine & Ekipman Parkı</span>
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {projectId && equipment.length > 0 && (
            <button type="button" className="btn" onClick={() => setAddLogOpen(true)}>
              <Fuel size={15} /> Günlük Saat / Yakıt Gir
            </button>
          )}
          {isOwner && projectId && (
            <button type="button" className="btn btn-primary" onClick={() => setAddEqOpen(true)}>
              <Plus size={16} /> Yeni Makine
            </button>
          )}
        </div>
      </div>

      <ProjectBar projects={projects} projectId={projectId} onChange={setProjectId}>
        <div style={{ display: 'inline-flex', gap: 6 }}>
          <button type="button" className={`btn btn-sm ${tab === 'equipment' ? 'btn-primary' : ''}`} onClick={() => setTab('equipment')}>
            Makine Listesi ({equipment.length})
          </button>
          <button type="button" className={`btn btn-sm ${tab === 'logs' ? 'btn-primary' : ''}`} onClick={() => setTab('logs')}>
            Günlük Kayıtlar ({logs.length})
          </button>
        </div>
      </ProjectBar>

      {err && <div className="form-error" style={{ marginBottom: 12 }}>{err}</div>}
      {msg && <div className="notice-banner" style={{ marginBottom: 12 }}>{msg}</div>}

      <div className="grid-cards" style={{ marginBottom: 16 }}>
        <div className="stat-card">
          <div className="stat-label">Toplam makine</div>
          <div className="stat-value">{s.equipment_count}</div>
          <div className="stat-meta">{s.active_count} aktif · {s.rental_count} kiralık</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Toplam çalışma</div>
          <div className="stat-value">{fmtNum(s.total_hours, 1)} sa</div>
          <div className="stat-meta">Kira: {fmtMoney(s.total_rental_cost)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Yakıt tüketimi</div>
          <div className="stat-value">{fmtNum(s.total_fuel_liters, 0)} L</div>
          <div className="stat-meta">Yakıt tutarı: {fmtMoney(s.total_fuel_cost)}</div>
        </div>
        <div className="stat-card accent">
          <div className="stat-label">Toplam ekipman gideri</div>
          <div className="stat-value">{fmtMoney(s.total_cost)}</div>
          <div className="stat-meta">Bakım: {fmtMoney(s.total_maintenance_cost)}</div>
        </div>
      </div>

      {!projectId ? (
        <div className="card">Lütfen bir proje seçin.</div>
      ) : loading && !data ? (
        <div className="card">Yükleniyor…</div>
      ) : tab === 'equipment' ? (
        <div className="card">
          {equipment.length === 0 ? (
            <div className="muted" style={{ textAlign: 'center', padding: 24 }}>Bu projede kayıtlı makine/araç yok.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Kod</th>
                    <th>Makine / Araç</th>
                    <th>Kategori</th>
                    <th>Mülkiyet</th>
                    <th>Plaka / Seri</th>
                    <th>Tarife</th>
                    <th>Toplam Saat</th>
                    <th>Toplam Maliyet</th>
                    {isOwner && <th />}
                  </tr>
                </thead>
                <tbody>
                  {equipment.map((e) => (
                    <tr key={e.id}>
                      <td><code>{e.code}</code></td>
                      <td>
                        <strong>{e.name}</strong>
                        {e.vendor_name && <div className="muted" style={{ fontSize: 11 }}>{e.vendor_name}</div>}
                      </td>
                      <td>{CAT_LABEL[e.category] || e.category}</td>
                      <td>
                        <span className={`badge ${e.ownership === 'kiralik' ? 'badge-amber' : 'badge-green'}`}>
                          {e.ownership === 'kiralik' ? 'Kiralık' : 'Özmal'}
                        </span>
                      </td>
                      <td>{e.plate_or_serial || '—'}</td>
                      <td>
                        {Number(e.hourly_rate) > 0
                          ? `${fmtMoney(e.hourly_rate)}/sa`
                          : Number(e.daily_rate) > 0
                            ? `${fmtMoney(e.daily_rate)}/gün`
                            : '—'}
                      </td>
                      <td>{fmtNum(e.total_hours, 1)} sa</td>
                      <td><strong>{fmtMoney(e.total_cost)}</strong></td>
                      {isOwner && (
                        <td style={{ textAlign: 'right' }}>
                          <button type="button" className="btn btn-sm" onClick={() => handleDeleteEq(e.id)} disabled={busy}>
                            <Trash2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="card">
          {logs.length === 0 ? (
            <div className="muted" style={{ textAlign: 'center', padding: 24 }}>Henüz günlük çalışma veya yakıt kaydı yok.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Tarih</th>
                    <th>Makine</th>
                    <th>Operatör</th>
                    <th>Saat</th>
                    <th>Yakıt (L)</th>
                    <th>Kira</th>
                    <th>Yakıt / Bakım</th>
                    <th>Toplam</th>
                    {isOwner && <th />}
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td>{fmtDate(l.log_date)}</td>
                      <td><strong>{l.equipment_code}</strong> · {l.equipment_name}</td>
                      <td>{l.operator_name || '—'}</td>
                      <td>{fmtNum(l.hours_worked, 1)}</td>
                      <td>{fmtNum(l.fuel_liters, 0)}</td>
                      <td>{fmtMoney(l.rental_cost)}</td>
                      <td>{fmtMoney(Number(l.fuel_cost) + Number(l.maintenance_cost))}</td>
                      <td><strong>{fmtMoney(l.total_cost)}</strong></td>
                      {isOwner && (
                        <td style={{ textAlign: 'right' }}>
                          <button type="button" className="btn btn-sm" onClick={() => handleDeleteLog(l.id)} disabled={busy}>
                            <Trash2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {addEqOpen && (
        <Modal title="Yeni Makine / Araç Ekle" onClose={() => setAddEqOpen(false)}>
          <form onSubmit={handleAddEq}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
              <div className="field">
                <label>Kod *</label>
                <input required placeholder="VINC-01" value={eqForm.code} onChange={(e) => setEqForm({ ...eqForm, code: e.target.value })} />
              </div>
              <div className="field">
                <label>Makine / Araç Adı *</label>
                <input required placeholder="100 Ton Mobil Vinç" value={eqForm.name} onChange={(e) => setEqForm({ ...eqForm, name: e.target.value })} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Kategori</label>
                <select value={eqForm.category} onChange={(e) => setEqForm({ ...eqForm, category: e.target.value })}>
                  {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Mülkiyet</label>
                <select value={eqForm.ownership} onChange={(e) => setEqForm({ ...eqForm, ownership: e.target.value })}>
                  <option value="kiralik">Kiralık</option>
                  <option value="ozmal">Özmal</option>
                </select>
              </div>
              <div className="field">
                <label>Plaka / Seri No</label>
                <input value={eqForm.plate_or_serial} onChange={(e) => setEqForm({ ...eqForm, plate_or_serial: e.target.value })} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Kiralayan Firma</label>
                <input value={eqForm.vendor_name} onChange={(e) => setEqForm({ ...eqForm, vendor_name: e.target.value })} />
              </div>
              <div className="field">
                <label>Günlük Kira (TRY)</label>
                <input type="number" step="0.01" value={eqForm.daily_rate} onChange={(e) => setEqForm({ ...eqForm, daily_rate: e.target.value })} />
              </div>
              <div className="field">
                <label>Saatlik Kira (TRY)</label>
                <input type="number" step="0.01" value={eqForm.hourly_rate} onChange={(e) => setEqForm({ ...eqForm, hourly_rate: e.target.value })} />
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setAddEqOpen(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>Kaydet</button>
            </div>
          </form>
        </Modal>
      )}

      {addLogOpen && (
        <Modal title="Günlük Makine Çalışma & Yakıt Kaydı" onClose={() => setAddLogOpen(false)}>
          <form onSubmit={handleAddLog}>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Makine *</label>
                <select required value={logForm.equipment_id} onChange={(e) => setLogForm({ ...logForm, equipment_id: e.target.value })}>
                  <option value="">Seçin…</option>
                  {equipment.map((e) => <option key={e.id} value={e.id}>{e.code} — {e.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Tarih *</label>
                <input type="date" required value={logForm.log_date} onChange={(e) => setLogForm({ ...logForm, log_date: e.target.value })} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Çalışma (saat)</label>
                <input type="number" step="0.5" value={logForm.hours_worked} onChange={(e) => setLogForm({ ...logForm, hours_worked: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Yakıt (litre)</label>
                <input type="number" step="1" value={logForm.fuel_liters} onChange={(e) => setLogForm({ ...logForm, fuel_liters: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Yakıt Tutarı (TRY)</label>
                <input type="number" step="0.01" value={logForm.fuel_cost} onChange={(e) => setLogForm({ ...logForm, fuel_cost: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Bakım / Arıza (TRY)</label>
                <input type="number" step="0.01" value={logForm.maintenance_cost} onChange={(e) => setLogForm({ ...logForm, maintenance_cost: Number(e.target.value) })} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
              <div className="field">
                <label>Operatör</label>
                <input value={logForm.operator_name} onChange={(e) => setLogForm({ ...logForm, operator_name: e.target.value })} />
              </div>
              <div className="field">
                <label>Not</label>
                <input value={logForm.notes} onChange={(e) => setLogForm({ ...logForm, notes: e.target.value })} />
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setAddLogOpen(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Wrench size={14} /> Kaydet
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
