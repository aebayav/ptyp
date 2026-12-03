import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Lock, Plus, RotateCcw, Save, Sun, Trash2, Wind } from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../AuthContext';
import { fmtNum, ProjectBar, today, useProjects } from '../../utils';
import Modal from '../../components/Modal';

const MAIN_STAGES = ['excavation', 'foundation', 'erection', 'fittings', 'stringing', 'completed'];

export default function GesResField() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [searchParams] = useSearchParams();
  const prefId = searchParams.get('project');
  const { projects, projectId, setProjectId } = useProjects(prefId, 'ges_res');

  const [payload, setPayload] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [specsDraft, setSpecsDraft] = useState({});
  const [metaDraft, setMetaDraft] = useState({ code: '', name: '', zone: '', capacity_mw: 0, lat: '', lng: '', notes: '' });
  const [workDate, setWorkDate] = useState(today());
  const [lockNote, setLockNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState({ prefix: 'BLK-', start: 1, count: 6, zone: 'Saha A', capacity_mw: 0.25 });

  const [revertModal, setRevertModal] = useState(null);
  const [masterKey, setMasterKey] = useState('');
  const [revertReason, setRevertReason] = useState('');

  async function loadUnits(pid = projectId) {
    if (!pid) {
      setPayload(null);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await api.get(`/api/ges-res/projects/${pid}/units`);
      setPayload(res);
      const isGes = res.project?.type === 'ges';
      setBulkForm((f) => ({
        ...f,
        prefix: isGes ? 'BLK-' : 'WTG-',
        capacity_mw: isGes ? 0.25 : 4.2,
      }));
      setSelectedId((prev) => {
        if (prev && res.units.some((u) => u.id === prev)) return prev;
        return res.units[0]?.id ?? null;
      });
    } catch (e) {
      setErr(e.message || 'Üniteler yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUnits(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const units = payload?.units || [];
  const tpl = payload?.template;
  const project = payload?.project;
  const isGes = project?.type === 'ges';

  const selectedUnit = useMemo(() => units.find((u) => u.id === selectedId) || null, [units, selectedId]);

  useEffect(() => {
    if (!selectedUnit) return;
    setSpecsDraft(selectedUnit.specs_json || {});
    setMetaDraft({
      code: selectedUnit.code || '',
      name: selectedUnit.name || '',
      zone: selectedUnit.zone || '',
      capacity_mw: selectedUnit.capacity_mw ?? 0,
      lat: selectedUnit.lat ?? '',
      lng: selectedUnit.lng ?? '',
      notes: selectedUnit.notes || '',
    });
  }, [selectedUnit]);

  const activeSet = useMemo(
    () => new Set((selectedUnit?.active_locks || []).map((l) => l.stage)),
    [selectedUnit]
  );

  async function handleBulkAdd(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/api/ges-res/projects/${projectId}/units`, { bulk: bulkForm });
      setBulkOpen(false);
      setMsg('Üniteler eklendi.');
      await loadUnits(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveUnit(e) {
    e.preventDefault();
    if (!selectedUnit) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.put(`/api/ges-res/units/${selectedUnit.id}`, {
        ...metaDraft,
        specs_json: specsDraft,
      });
      setMsg('Ünite bilgileri ve teknik metrajlar kaydedildi.');
      await loadUnits(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleLockStage(stageKey) {
    if (!selectedUnit) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.post(`/api/ges-res/units/${selectedUnit.id}/lock-stage`, {
        stage: stageKey,
        work_date: workDate,
        note: lockNote,
      });
      setLockNote('');
      setMsg('Aşama kilitlendi ve günlük hakediş defterine işlendi.');
      await loadUnits(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRevert(e) {
    e.preventDefault();
    if (!selectedUnit || !revertModal) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/api/ges-res/units/${selectedUnit.id}/revert-stage`, {
        stage: revertModal,
        master_key: masterKey,
        reason: revertReason,
      });
      setRevertModal(null);
      setMasterKey('');
      setRevertReason('');
      setMsg('Kilit geri alındı ve ters hakediş kaydı işlendi.');
      await loadUnits(projectId);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteUnit() {
    if (!selectedUnit || !window.confirm(`"${selectedUnit.code}" ünitesi silinsin mi?`)) return;
    setBusy(true);
    setErr(null);
    try {
      await api.del(`/api/ges-res/units/${selectedUnit.id}`);
      await loadUnits(projectId);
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
            {isGes ? <Sun size={20} color="#f59e0b" /> : <Wind size={20} color="#0ea5e9" />}
            <span>Santral Saha & Ünite Takibi</span>
          </h1>
          <p className="muted">
            {tpl ? `${tpl.name} · ${tpl.asset_label} bazlı teknik metraj, aşama kilitleme ve 5'li montaj alt aşamaları` : 'Bir GES veya RES santral projesi seçin.'}
          </p>
        </div>
        {isOwner && projectId && (
          <button type="button" className="btn btn-primary" onClick={() => setBulkOpen(true)}>
            <Plus size={16} />
            <span>{isGes ? 'Blok / İnvertör Ekle' : 'Türbin (WTG) Ekle'}</span>
          </button>
        )}
      </div>

      <ProjectBar projects={projects} projectId={projectId} onChange={setProjectId}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <span className="muted">İşlem Tarihi:</span>
          <input type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
        </label>
      </ProjectBar>

      {err && <div className="form-error" style={{ marginBottom: 12 }}>{err}</div>}
      {msg && <div className="notice-banner" style={{ marginBottom: 12 }}>{msg}</div>}

      {!projectId ? (
        <div className="card">Henüz bir GES veya RES santral projesi bulunmuyor. Önce Genel Bakış ekranından yeni santral oluşturun.</div>
      ) : loading && !payload ? (
        <div className="card">Üniteler yükleniyor…</div>
      ) : (
        <div className="ges-res-split">
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '72vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <strong>{tpl?.asset_label || 'Üniteler'} ({units.length})</strong>
              <span className="muted" style={{ fontSize: 12 }}>
                {units.filter((u) => u.current_stage === 'completed').length} tamamlandı
              </span>
            </div>
            {units.length === 0 ? (
              <div className="muted" style={{ padding: 16, textAlign: 'center' }}>
                Henüz ünite eklenmemiş. Sağ üstten toplu {isGes ? 'blok' : 'türbin'} oluşturabilirsiniz.
              </div>
            ) : (
              units.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className={`ges-res-unit-item ${u.id === selectedId ? 'active' : ''}`}
                  onClick={() => setSelectedId(u.id)}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>{u.code} <span className="muted" style={{ fontWeight: 400 }}>· {u.name}</span></div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {u.zone || 'Bölge yok'} · {fmtNum(u.capacity_mw, 2)} MW · Montaj %{u.erection_pct}
                    </div>
                  </div>
                  <span className={`badge ${u.current_stage === 'completed' ? 'badge-green' : u.current_stage === 'pending' ? 'badge-gray' : 'badge-blue'}`}>
                    {u.current_stage === 'pending' ? 'Başlamadı' : (tpl?.stage_labels?.[u.current_stage] || u.current_stage)}
                  </span>
                </button>
              ))
            )}
          </div>

          {selectedUnit ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <div>
                    <h2 style={{ margin: 0 }}>{selectedUnit.code} — {selectedUnit.name}</h2>
                    <div className="muted" style={{ fontSize: 12 }}>
                      Test/Kabul: {selectedUnit.checks_summary?.passed || 0}/{selectedUnit.checks_summary?.total || 0} geçti
                      {selectedUnit.checks_summary?.failed > 0 && (
                        <span className="badge badge-red" style={{ marginLeft: 8 }}>{selectedUnit.checks_summary.failed} başarısız test</span>
                      )}
                    </div>
                  </div>
                  {isOwner && (
                    <button type="button" className="btn btn-sm" onClick={handleDeleteUnit} disabled={busy} title="Üniteyi sil">
                      <Trash2 size={14} /> Sil
                    </button>
                  )}
                </div>

                <div style={{ marginBottom: 10 }}>
                  <input
                    placeholder="Kilit notu (isteğe bağlı, örn. ekip adı / hava durumu)"
                    value={lockNote}
                    onChange={(e) => setLockNote(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </div>

                <div className="ges-res-stage-bar">
                  {MAIN_STAGES.map((st) => {
                    const isErection = st === 'erection';
                    const isDone = isErection ? selectedUnit.erection_pct >= 100 : activeSet.has(st);
                    const label = tpl?.stage_labels?.[st] || st;
                    return (
                      <div key={st} className={`ges-res-stage-card ${isDone ? 'done' : ''}`}>
                        <div style={{ fontSize: 12, fontWeight: 600 }}>{label}</div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
                          {isDone ? (
                            <>
                              <span className="badge badge-green" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                <Check size={12} /> Kilitli
                              </span>
                              {isOwner && !isErection && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => setRevertModal(st)}
                                  title="Master Key ile geri al"
                                >
                                  <RotateCcw size={12} />
                                </button>
                              )}
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={busy}
                              onClick={() => handleLockStage(st)}
                            >
                              <Lock size={12} /> {isErection ? 'Tümünü Kilitle' : 'Kilitle'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {tpl?.erection_sub_stages && (
                  <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <strong>Montaj Alt Aşamaları (%{selectedUnit.erection_pct})</strong>
                      <span className="muted" style={{ fontSize: 12 }}>Serbest sırayla kilitlenebilir · toplam %100</span>
                    </div>
                    <div className="ges-res-stage-bar">
                      {tpl.erection_sub_stages.map((sub) => {
                        const done = activeSet.has(sub.key) || activeSet.has('erection');
                        return (
                          <div key={sub.key} className={`ges-res-stage-card ${done ? 'done' : ''}`}>
                            <div style={{ fontSize: 12, fontWeight: 600 }}>{sub.label} (%{sub.weight_pct})</div>
                            <div className="muted" style={{ fontSize: 11 }}>{sub.desc}</div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
                              {done ? (
                                <>
                                  <span className="badge badge-green">Kilitli</span>
                                  {isOwner && (
                                    <button type="button" className="btn btn-sm" onClick={() => setRevertModal(sub.key)}>
                                      <RotateCcw size={12} />
                                    </button>
                                  )}
                                </>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={busy}
                                  onClick={() => handleLockStage(sub.key)}
                                >
                                  <Lock size={12} /> Kilitle
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <form className="card" onSubmit={handleSaveUnit}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <h3 style={{ margin: 0 }}>{isGes ? 'GES Blok Teknik Metrajları' : 'RES Türbin (WTG) Teknik Metrajları'}</h3>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                    <Save size={14} /> Kaydet
                  </button>
                </div>

                <div className="ges-res-specs-grid" style={{ marginBottom: 12 }}>
                  <div className="field">
                    <label>Kod</label>
                    <input value={metaDraft.code} onChange={(e) => setMetaDraft({ ...metaDraft, code: e.target.value })} />
                  </div>
                  <div className="field">
                    <label>Ad</label>
                    <input value={metaDraft.name} onChange={(e) => setMetaDraft({ ...metaDraft, name: e.target.value })} />
                  </div>
                  <div className="field">
                    <label>Bölge / Parsel / Ring</label>
                    <input value={metaDraft.zone} onChange={(e) => setMetaDraft({ ...metaDraft, zone: e.target.value })} />
                  </div>
                  <div className="field">
                    <label>Kurulu Güç (MW)</label>
                    <input
                      type="number"
                      step="0.001"
                      value={metaDraft.capacity_mw}
                      onChange={(e) => setMetaDraft({ ...metaDraft, capacity_mw: Number(e.target.value) })}
                    />
                  </div>
                </div>

                {isGes ? (
                  <div className="ges-res-specs-grid">
                    <div className="field"><label>Tesviye / Kanal Kazısı (m³)</label><input type="number" step="0.1" value={specsDraft.grading_m3 ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, grading_m3: Number(e.target.value) })} /></div>
                    <div className="field"><label>Kazık / Temel (adet)</label><input type="number" value={specsDraft.pile_count ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, pile_count: Number(e.target.value) })} /></div>
                    <div className="field"><label>Masa / Tracker (adet)</label><input type="number" value={specsDraft.table_count ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, table_count: Number(e.target.value) })} /></div>
                    <div className="field"><label>PV Panel Sayısı (adet)</label><input type="number" value={specsDraft.panel_count ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, panel_count: Number(e.target.value) })} /></div>
                    <div className="field"><label>Panel Gücü (Wp)</label><input type="number" value={specsDraft.panel_wp ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, panel_wp: Number(e.target.value) })} /></div>
                    <div className="field"><label>Konstrüksiyon (ton)</label><input type="number" step="0.1" value={specsDraft.structure_ton ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, structure_ton: Number(e.target.value) })} /></div>
                    <div className="field"><label>İnvertör / Pano (takım)</label><input type="number" value={specsDraft.inverter_count ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, inverter_count: Number(e.target.value) })} /></div>
                    <div className="field"><label>DC Kablo (m)</label><input type="number" value={specsDraft.dc_cable_m ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, dc_cable_m: Number(e.target.value) })} /></div>
                    <div className="field"><label>AC Kablo (m)</label><input type="number" value={specsDraft.ac_cable_m ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, ac_cable_m: Number(e.target.value) })} /></div>
                  </div>
                ) : (
                  <div className="ges-res-specs-grid">
                    <div className="field"><label>Türbin Modeli</label><input value={specsDraft.turbine_model ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, turbine_model: e.target.value })} /></div>
                    <div className="field"><label>Platform & Temel Kazısı (m³)</label><input type="number" step="0.1" value={specsDraft.excavation_m3 ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, excavation_m3: Number(e.target.value) })} /></div>
                    <div className="field"><label>C35/45 Temel Betonu (m³)</label><input type="number" step="0.1" value={specsDraft.concrete_m3 ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, concrete_m3: Number(e.target.value) })} /></div>
                    <div className="field"><label>Temel Donatı Demiri (ton)</label><input type="number" step="0.1" value={specsDraft.rebar_ton ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, rebar_ton: Number(e.target.value) })} /></div>
                    <div className="field"><label>Kule & Türbin Çeliği (ton)</label><input type="number" step="0.1" value={specsDraft.steel_ton ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, steel_ton: Number(e.target.value) })} /></div>
                    <div className="field"><label>Kule Yüksekliği (m)</label><input type="number" value={specsDraft.hub_height_m ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, hub_height_m: Number(e.target.value) })} /></div>
                    <div className="field"><label>Rotor Çapı (m)</label><input type="number" value={specsDraft.rotor_diameter_m ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, rotor_diameter_m: Number(e.target.value) })} /></div>
                    <div className="field"><label>OG Hücre / Trafo (takım)</label><input type="number" value={specsDraft.mv_switchgear_count ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, mv_switchgear_count: Number(e.target.value) })} /></div>
                    <div className="field"><label>34.5 kV Ring Kablo (m)</label><input type="number" value={specsDraft.ring_cable_m ?? ''} onChange={(e) => setSpecsDraft({ ...specsDraft, ring_cable_m: Number(e.target.value) })} /></div>
                  </div>
                )}
              </form>
            </div>
          ) : (
            <div className="card">Detay görmek için soldan bir ünite seçin.</div>
          )}
        </div>
      )}

      {bulkOpen && (
        <Modal title={isGes ? 'Toplu GES Blok / İnvertör Ekle' : 'Toplu RES Türbin (WTG) Ekle'} onClose={() => setBulkOpen(false)}>
          <form onSubmit={handleBulkAdd}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Kod Ön Eki</label>
                <input required value={bulkForm.prefix} onChange={(e) => setBulkForm({ ...bulkForm, prefix: e.target.value })} />
              </div>
              <div className="field">
                <label>Başlangıç No</label>
                <input type="number" min={1} required value={bulkForm.start} onChange={(e) => setBulkForm({ ...bulkForm, start: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Adet</label>
                <input type="number" min={1} max={200} required value={bulkForm.count} onChange={(e) => setBulkForm({ ...bulkForm, count: Number(e.target.value) })} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Bölge / Parsel / Ring</label>
                <input value={bulkForm.zone} onChange={(e) => setBulkForm({ ...bulkForm, zone: e.target.value })} />
              </div>
              <div className="field">
                <label>Ünite Başına Güç (MW)</label>
                <input type="number" step="0.001" value={bulkForm.capacity_mw} onChange={(e) => setBulkForm({ ...bulkForm, capacity_mw: Number(e.target.value) })} />
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setBulkOpen(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Ekleniyor…' : 'Üniteleri Oluştur'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {revertModal && (
        <Modal title={`Aşama Kilidini Geri Al (${revertModal})`} onClose={() => setRevertModal(null)}>
          <form onSubmit={handleRevert}>
            <p className="muted" style={{ fontSize: 13 }}>
              Bu işlem ilgili kilidi pasife alır ve SHA-256 hash-zincirli günlük hakediş defterine negatif (ters) düzeltme satırı ekler.
            </p>
            <div className="field">
              <label>Master Key *</label>
              <input type="password" required value={masterKey} onChange={(e) => setMasterKey(e.target.value)} autoFocus />
            </div>
            <div className="field">
              <label>Geri Alma Gerekçesi *</label>
              <input required placeholder="Örn. Hatalı blok seçimi" value={revertReason} onChange={(e) => setRevertReason(e.target.value)} />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setRevertModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'İşleniyor…' : 'Kilidi Geri Al'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
