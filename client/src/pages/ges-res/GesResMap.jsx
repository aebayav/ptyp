import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Crosshair, MapPin } from 'lucide-react';
import { api } from '../../api';
import { fmtNum, loadLeaflet, ProjectBar, useProjects } from '../../utils';

const STAGE_COLORS = {
  pending: '#6b7280',
  excavation: '#d97706',
  foundation: '#ca8a04',
  erection: '#2563eb',
  fittings: '#7c3aed',
  stringing: '#0891b2',
  completed: '#059669',
};

export default function GesResMap() {
  const [searchParams] = useSearchParams();
  const { projects, projectId, setProjectId } = useProjects(searchParams.get('project'), 'ges_res');
  const [payload, setPayload] = useState(null);
  const [placingUnitId, setPlacingUnitId] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const mapHostRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const placingRef = useRef(null);
  placingRef.current = placingUnitId;

  async function load(pid = projectId) {
    if (!pid) {
      setPayload(null);
      return;
    }
    setErr(null);
    try {
      const res = await api.get(`/api/ges-res/projects/${pid}/units`);
      setPayload(res);
    } catch (e) {
      setErr(e.message || 'Santral üniteleri yüklenemedi.');
    }
  }

  useEffect(() => {
    load(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    let alive = true;
    loadLeaflet()
      .then((L) => {
        if (!alive || !mapHostRef.current || mapRef.current) return;
        const map = L.map(mapHostRef.current).setView([39.0, 35.2], 6);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap',
          maxZoom: 19,
        }).addTo(map);
        layerRef.current = L.layerGroup().addTo(map);
        map.on('click', async (ev) => {
          const uid = placingRef.current;
          if (!uid) return;
          try {
            await api.put(`/api/ges-res/units/${uid}`, {
              lat: Number(ev.latlng.lat.toFixed(6)),
              lng: Number(ev.latlng.lng.toFixed(6)),
            });
            setPlacingUnitId(null);
            setMsg('Ünite konumu haritadan kaydedildi.');
            await load(projectId);
          } catch (ex) {
            setErr(ex.message);
          }
        });
        mapRef.current = map;
      })
      .catch((e) => setErr(e.message));

    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!L || !map || !layer) return;
    layer.clearLayers();

    const units = payload?.units || [];
    const tpl = payload?.template;
    const bounds = [];

    for (const u of units) {
      if (u.lat == null || u.lng == null) continue;
      const color = STAGE_COLORS[u.current_stage] || STAGE_COLORS.pending;
      const marker = L.circleMarker([u.lat, u.lng], {
        radius: 9,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.92,
      });
      const stLabel = u.current_stage === 'pending' ? 'Başlamadı' : (tpl?.stage_labels?.[u.current_stage] || u.current_stage);
      marker.bindPopup(
        `<strong>${u.code}</strong> · ${u.name}<br/>` +
        `Bölge: ${u.zone || '—'} · ${fmtNum(u.capacity_mw, 2)} MW<br/>` +
        `Durum: <strong>${stLabel}</strong> (Montaj %${u.erection_pct})`
      );
      marker.addTo(layer);
      bounds.push([u.lat, u.lng]);
    }
    if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }
  }, [payload]);

  const units = payload?.units || [];
  const tpl = payload?.template;
  const located = units.filter((u) => u.lat != null && u.lng != null).length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <MapPin size={20} color="#059669" />
            <span>Santral Yerleşim Haritası</span>
          </h1>
          <p className="muted">
            {tpl ? `${tpl.name} · ${located}/${units.length} ${tpl.asset_plural} haritada konumlu` : 'Santral seçin'}
          </p>
        </div>
        {projectId && (
          <Link to={`/ges-res/saha?project=${projectId}`} className="btn">
            Saha & Ünitelere Dön
          </Link>
        )}
      </div>

      <ProjectBar projects={projects} projectId={projectId} onChange={setProjectId} />

      {err && <div className="form-error" style={{ marginBottom: 10 }}>{err}</div>}
      {msg && <div className="notice-banner" style={{ marginBottom: 10 }}>{msg}</div>}
      {placingUnitId && (
        <div className="notice-banner" style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Haritada konum atamak için santral sahasına tıklayın…</span>
          <button type="button" className="btn btn-sm" onClick={() => setPlacingUnitId(null)}>İptal</button>
        </div>
      )}

      <div className="ges-res-split">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '70vh', overflowY: 'auto' }}>
          <strong>Ünite Konumları ({units.length})</strong>
          {units.length === 0 ? (
            <div className="muted" style={{ fontSize: 13 }}>Bu santralde henüz ünite yok.</div>
          ) : (
            units.map((u) => {
              const hasCoord = u.lat != null && u.lng != null;
              const isPlacing = placingUnitId === u.id;
              return (
                <div key={u.id} className={`ges-res-unit-item ${isPlacing ? 'active' : ''}`} style={{ cursor: 'default' }}>
                  <div>
                    <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: '50%',
                          background: STAGE_COLORS[u.current_stage] || STAGE_COLORS.pending,
                          display: 'inline-block',
                        }}
                      />
                      {u.code}
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {hasCoord ? `${Number(u.lat).toFixed(5)}, ${Number(u.lng).toFixed(5)}` : 'Konum atanmadı'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${isPlacing ? 'btn-primary' : ''}`}
                    onClick={() => setPlacingUnitId(isPlacing ? null : u.id)}
                  >
                    <Crosshair size={13} /> {hasCoord ? 'Taşı' : 'Konumla'}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="card" style={{ padding: 0, overflow: 'hidden', minHeight: '70vh' }}>
          <div ref={mapHostRef} style={{ width: '100%', height: '70vh' }} />
        </div>
      </div>
    </div>
  );
}
