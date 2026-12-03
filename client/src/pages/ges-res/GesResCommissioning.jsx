import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../AuthContext';
import { fmtDate, ProjectBar, useProjects } from '../../utils';
import Modal from '../../components/Modal';

const STATUS_META = {
  pending: { label: 'Bekliyor', cls: 'badge-gray' },
  in_progress: { label: 'Devam ediyor', cls: 'badge-amber' },
  passed: { label: 'Geçti', cls: 'badge-green' },
  failed: { label: 'Kaldı', cls: 'badge-red' },
  na: { label: 'Muaf', cls: 'badge-gray' },
};

const CAT_LABELS = {
  test: 'Saha Testi',
  commissioning: 'Devreye Alma',
  acceptance: 'Kabul',
};

export default function GesResCommissioning() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [searchParams] = useSearchParams();
  const { projects, projectId, setProjectId } = useProjects(searchParams.get('project'), 'ges_res');

  const [data, setData] = useState(null);
  const [unitFilter, setUnitFilter] = useState('all'); // all | plant | <unitId>
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const [addOpen, setAddOpen] = useState(false);
  const [newCheck, setNewCheck] = useState({ title: '', unit_id: '', category: 'test', check_code: '' });

  async function load(pid = projectId) {
    if (!pid) {
      setData(null);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await api.get(`/api/ges-res/projects/${pid}/commissioning`);
      setData(res);
      const map = {};
      for (const c of res.checks || []) {
        map[c.id] = { status: c.status, measured_value: c.measured_value || '', notes: c.notes || '' };
      }
      setDrafts(map);
    } catch (e) {
      setErr(e.message || 'Kontrol listesi yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const checks = data?.checks || [];
  const units = data?.units || [];

  const filtered = useMemo(() => {
    if (unitFilter === 'all') return checks;
    if (unitFilter === 'plant') return checks.filter((c) => c.unit_id == null);
    return checks.filter((c) => String(c.unit_id) === String(unitFilter));
  }, [checks, unitFilter]);

  const passedCount = checks.filter((c) => c.status === 'passed').length;
  const pct = checks.length > 0 ? Math.round((passedCount / checks.length) * 100) : 0;

  async function saveRow(checkId) {
    const d = drafts[checkId];
    if (!d) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.put(`/api/ges-res/commissioning/${checkId}`, d);
      setMsg('Kontrol sonucu kaydedildi.');
      await load(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/api/ges-res/projects/${projectId}/commissioning`, {
        title: newCheck.title,
        unit_id: newCheck.unit_id ? Number(newCheck.unit_id) : null,
        category: newCheck.category,
        check_code: newCheck.check_code,
      });
      setAddOpen(false);
      setNewCheck({ title: '', unit_id: '', category: 'test', check_code: '' });
      setMsg('Yeni kontrol kalemi eklendi.');
      await load(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(checkId) {
    if (!window.confirm('Bu kontrol kalemi silinsin mi?')) return;
    setBusy(true);
    try {
      await api.del(`/api/ges-res/commissioning/${checkId}`);
      await load(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={20} color="#059669" />
            <span>Test, Devreye Alma & Kabul</span>
          </h1>
          <p className="muted">
            GES (IV-Curve, Termal, İzolasyon, SCADA, PR, Geçici Kabul) ve RES (Beton 28g, Soğuk/Sıcak Komisyoning, 72 Saat Deneme, Bakanlık Kabulü) kontrol listeleri.
          </p>
        </div>
        {isOwner && projectId && (
          <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}>
            <Plus size={16} /> Özel Kontrol Ekle
          </button>
        )}
      </div>

      <ProjectBar projects={projects} projectId={projectId} onChange={setProjectId}>
        <select value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)}>
          <option value="all">Tümü ({checks.length})</option>
          <option value="plant">Santral Geneli</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>{u.code} · {u.name}</option>
          ))}
        </select>
        <span className="badge badge-green">Tamamlanma: %{pct} ({passedCount}/{checks.length})</span>
      </ProjectBar>

      {err && <div className="form-error" style={{ marginBottom: 12 }}>{err}</div>}
      {msg && <div className="notice-banner" style={{ marginBottom: 12 }}>{msg}</div>}

      {!projectId ? (
        <div className="card">Lütfen bir GES veya RES santral projesi seçin.</div>
      ) : loading && !data ? (
        <div className="card">Yükleniyor…</div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Kapsam</th>
                  <th>Kategori</th>
                  <th>Kontrol Kalemi</th>
                  <th>Durum</th>
                  <th>Ölçüm / Değer</th>
                  <th>Not</th>
                  <th>Son Kontrol</th>
                  <th style={{ textAlign: 'right' }}>Kaydet</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const d = drafts[c.id] || { status: c.status, measured_value: c.measured_value || '', notes: c.notes || '' };
                  return (
                    <tr key={c.id}>
                      <td>
                        <strong>{c.unit_code || 'Santral Geneli'}</strong>
                      </td>
                      <td><span className="badge badge-gray">{CAT_LABELS[c.category] || c.category}</span></td>
                      <td>
                        <div><strong>{c.title}</strong></div>
                        <div className="muted" style={{ fontSize: 11 }}><code>{c.check_code}</code></div>
                      </td>
                      <td>
                        <select
                          value={d.status}
                          onChange={(e) => setDrafts({ ...drafts, [c.id]: { ...d, status: e.target.value } })}
                        >
                          {Object.entries(STATUS_META).map(([k, v]) => (
                            <option key={k} value={k}>{v.label}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          placeholder="Örn. PR %82.4 / 0.8 Ω"
                          value={d.measured_value}
                          onChange={(e) => setDrafts({ ...drafts, [c.id]: { ...d, measured_value: e.target.value } })}
                          style={{ width: 150 }}
                        />
                      </td>
                      <td>
                        <input
                          placeholder="Not"
                          value={d.notes}
                          onChange={(e) => setDrafts({ ...drafts, [c.id]: { ...d, notes: e.target.value } })}
                          style={{ width: 150 }}
                        />
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {c.checked_at ? `${c.checked_by_name || ''} · ${fmtDate(c.checked_at)}` : '—'}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => saveRow(c.id)}>
                          <Save size={13} />
                        </button>{' '}
                        {isOwner && (
                          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleDelete(c.id)}>
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {addOpen && (
        <Modal title="Özel Test / Kabul Kalemi Ekle" onClose={() => setAddOpen(false)}>
          <form onSubmit={handleAdd}>
            <div className="field">
              <label>Kontrol Başlığı *</label>
              <input required value={newCheck.title} onChange={(e) => setNewCheck({ ...newCheck, title: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Kapsam</label>
                <select value={newCheck.unit_id} onChange={(e) => setNewCheck({ ...newCheck, unit_id: e.target.value })}>
                  <option value="">Santral Geneli</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>{u.code} · {u.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Kategori</label>
                <select value={newCheck.category} onChange={(e) => setNewCheck({ ...newCheck, category: e.target.value })}>
                  <option value="test">Saha Testi</option>
                  <option value="commissioning">Devreye Alma</option>
                  <option value="acceptance">Kabul</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label>Kod (isteğe bağlı)</label>
              <input placeholder="Örn. GES-DRONE-EL" value={newCheck.check_code} onChange={(e) => setNewCheck({ ...newCheck, check_code: e.target.value })} />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setAddOpen(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>Ekle</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
