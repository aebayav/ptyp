import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, apiUrl, getToken, isNetworkOrOfflineError } from '../api';
import { useAuth } from '../AuthContext';
import Modal from '../components/Modal';
import { loadLeaflet, useProjects } from '../utils';
import {
  STAGE_CHECKLISTS,
  cacheProjectRequests,
  cacheProjectSahaData,
  deserializeFileFromIndexedDb,
  enqueueOfflineSubmission,
  findNearestPole,
  formatDistanceMeters,
  formatFlagMessage,
  getCachedProjectRequests,
  getCachedProjectSahaData,
  listOfflineSubmissions,
  markOfflineSubmissionError,
  patchCachedPoleStatus,
  processFieldPhotoClient,
  removeOfflineSubmission,
} from '../saha-mobile-utils';

// Oturumlu fotoğraf: token ile fetch → blob URL (img etiketi Authorization gönderemez)
function PhotoImg({ url, className = 'photo-thumb', onClick }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let alive = true;
    let objectUrl = null;
    (async () => {
      try {
        const res = await fetch(apiUrl(url), { headers: { Authorization: 'Bearer ' + getToken() } });
        if (!res.ok) return;
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (alive) setSrc(objectUrl);
        else URL.revokeObjectURL(objectUrl); // bileşen çoktan unmount olduysa hemen bırak
      } catch {
        /* sessiz */
      }
    })();
    return () => {
      alive = false;
      // URL değişince / unmount'ta blob URL'i bırak — bellek sızıntısı olmasın
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (src) URL.revokeObjectURL(src);
    };
  }, [url]);
  if (!src) return <span className={`${className} photo-loading`}>…</span>;
  return <img src={src} className={className} alt="" onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined} />;
}

const DECISION_BADGE = {
  auto_approved: { label: 'Otomatik Onay', cls: 'badge-green', color: '#16a34a' },
  manual_approved: { label: 'Onaylı', cls: 'badge-green', color: '#15803d' },
  needs_review: { label: 'İncelemede', cls: 'badge-amber', color: '#d97706' },
  rejected: { label: 'Reddedildi', cls: 'badge-red', color: '#dc2626' },
  manual_rejected: { label: 'Reddedildi', cls: 'badge-red', color: '#b91c1c' },
};

const PLATE_BADGE = {
  match: { label: 'Levha doğrulandı', cls: 'badge-green' },
  mismatch: { label: 'Levha uyuşmuyor', cls: 'badge-red' },
  uncertain: { label: 'Levha belirsiz', cls: 'badge-amber' },
  unreadable: { label: 'Levha okunamadı', cls: 'badge-gray' },
};

// Fotoğraftaki direk numara levhası ile yüklendiği direğin karşılaştırması
function PlateCheck({ plate }) {
  if (!plate || plate.status === 'not_applicable') return null;
  const b = PLATE_BADGE[plate.status] || PLATE_BADGE.unreadable;
  const num = (n) => (n == null ? '—' : n);
  return (
    <div style={{ borderTop: '1px solid var(--border)', marginTop: 8, paddingTop: 8 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 4 }}>
        <strong style={{ marginRight: 4 }}>Direk numarası</strong>
        <span className={`badge ${b.cls}`}>{b.label}</span>
        {plate.confidence > 0 && <span className="badge badge-gray mono">%{plate.confidence}</span>}
      </div>
      <div>
        Levhada okunan: <strong className="mono">{num(plate.read_number)}</strong> · Beklenen:{' '}
        <strong className="mono">{num(plate.expected_number)}</strong>
        {plate.matched_pole_name && (
          <>
            {' '}· Fotoğraf <strong>{plate.matched_pole_name}</strong> direğine ait olabilir
          </>
        )}
      </div>
      {plate.texts?.length > 0 && (
        <div className="muted" style={{ marginTop: 2 }}>
          Okunan yazı: {plate.texts.join(' · ')}
        </div>
      )}
    </div>
  );
}

export default function Saha() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isOwner = user?.role === 'owner';
  const [params] = useSearchParams();
  const pathParams = useParams(); // /saha/direk/:proje/:direk
  const qProje = params.get('proje') ?? pathParams.proje;
  const focusIdx = params.get('direk') ?? pathParams.direk;
  const { projects, projectId, setProjectId } = useProjects(qProje);

  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [filter, setFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [flashIdx, setFlashIdx] = useState(null);
  const [tab, setTab] = useState('poles'); // poles | pool | requests

  // Mobil GPS & En Yakın Direk durumu (açık koordinat dışarı gönderilmez, cihazda tutulur)
  const [gpsState, setGpsState] = useState({
    loading: false,
    lat: null,
    lon: null,
    accuracy: null,
    error: null,
    updatedAt: null,
  });

  // Çevrimdışı kuyruk (IndexedDB)
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [offlineQueue, setOfflineQueue] = useState([]);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [showOfflineModal, setShowOfflineModal] = useState(false);

  // Kanıtlı Fotoğraf & Aşama Gönderim Modalı
  const [capturePole, setCapturePole] = useState(null);
  const [captureStage, setCaptureStage] = useState('foundation');
  const [captureNote, setCaptureNote] = useState('');
  const [captureChecklist, setCaptureChecklist] = useState([]);
  const [processedPhotos, setProcessedPhotos] = useState([]);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [submittingCapture, setSubmittingCapture] = useState(false);
  const [lastDecisionResult, setLastDecisionResult] = useState(null);
  const [listeningVoice, setListeningVoice] = useState(false);

  // Fotoğraf & Kanıt Karnesi İnceleme Modalı
  const [inspectPhoto, setInspectPhoto] = useState(null); // { photo, pole }
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState(null);
  const [vlmBusy, setVlmBusy] = useState(false);
  const [reviewNoteInput, setReviewNoteInput] = useState('');

  // Hakediş Havuzu (hakedis_pool)
  const [poolData, setPoolData] = useState({ items: [], summary: null });
  const [poolFilter, setPoolFilter] = useState('all');
  const [poolBusy, setPoolBusy] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);

  // Malzeme Talepleri
  const [requests, setRequests] = useState([]);

  // Kilitli Aşama, TEİAŞ Direk Tertibatı & Master Key Fail-Safe
  const [ledgerPolesByIdx, setLedgerPolesByIdx] = useState({});
  const [sectorTpl, setSectorTpl] = useState(null);
  const [advancingIdx, setAdvancingIdx] = useState(null);
  const [specModal, setSpecModal] = useState(null); // { pole, spec }
  const [specSaving, setSpecSaving] = useState(false);
  const [teiasCatalog, setTeiasCatalog] = useState({ series: [], towers: [], soil_labels: {} });

  useEffect(() => {
    api
      .get('/api/ledger/teias-catalog')
      .then((c) => {
        if (c && Array.isArray(c.towers)) setTeiasCatalog(c);
      })
      .catch(() => {});
  }, []);

  function calcTeiasWeightClient(spec) {
    const clean = String(spec?.tower_type || '').toUpperCase().replace(/[+-]\d+.*$/, '').trim();
    const row = (teiasCatalog.towers || []).find((t) => t.code.toUpperCase() === clean);
    if (!row) return null;
    const exts = Object.keys(row.body_weights_kg).map(Number).sort((a, b) => a - b);
    const targetExt = Number(spec.body_ext_m || 0);
    let bestExt = exts[0];
    for (const e of exts) {
      if (Math.abs(e - targetExt) < Math.abs(bestExt - targetExt)) bestExt = e;
    }
    const bodyKg = row.body_weights_kg[bestExt] || 0;
    const legTable =
      bestExt >= 21 && row.leg_weights_kg.extra
        ? row.leg_weights_kg.extra
        : bestExt >= 12 && row.leg_weights_kg.tall
          ? row.leg_weights_kg.tall
          : row.leg_weights_kg.standard;
    const nums = (String(spec.leg_ext || '').match(/\d+/g) || []).map((n) => Math.max(0, Math.min(9, Number(n))));
    while (nums.length < 4) nums.push(0);
    const legsKg = nums.slice(0, 4).reduce((s, l) => s + (l > 0 ? legTable[l] || 0 : 0), 0);
    const soilKey = spec.soil_class || 'normal_zemin';
    const stubOne =
      row.stub_weights_kg[soilKey] ??
      row.stub_weights_kg.normal_zemin ??
      row.stub_weights_kg.radye ??
      row.stub_weights_kg.iyi_zemin ??
      0;
    const stubsKg = stubOne * 4;
    return {
      row,
      exts,
      matchedExt: bestExt,
      bodyKg,
      legsKg,
      stubsKg,
      totalKg: bodyKg + legsKg + stubsKg,
      weakWarn: soilKey === 'zayif_zemin' && row.weak_soil_allowed === false,
    };
  }

  function applyTeiasTowerSelection(towerCode) {
    const row = (teiasCatalog.towers || []).find((t) => t.code === towerCode);
    if (!row) return;
    setSpecModal((m) => {
      if (!m) return m;
      const next = {
        ...m.spec,
        tower_type: row.code,
        voltage_kv: row.voltage_kv,
        circuit_type: row.circuit_type,
        structure_type: 'lattice_steel',
        pole_function: row.usage.pole_function,
        conductor_type: row.conductor_type,
        bundle_count: row.bundle_count,
        soil_class: row.series === 'CPA' ? 'radye' : m.spec.soil_class || 'normal_zemin',
        insulator_arrangement:
          row.usage.pole_function === 'tasiyici' ? 'tek_aski' : 'cift_gergi',
        has_jumper: row.usage.pole_function !== 'tasiyici',
      };
      const calc = calcTeiasWeightClient(next);
      if (calc) {
        next.body_ext_m = calc.matchedExt;
        next.steel_kg = calc.totalKg;
      }
      return { ...m, spec: next };
    });
  }
  const [overrideModal, setOverrideModal] = useState(null); // { pole, lastLock }
  const [overrideKey, setOverrideKey] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [overrideErr, setOverrideErr] = useState(null);
  const [erectionModalIdx, setErectionModalIdx] = useState(null);
  const [erectionNote, setErectionNote] = useState('');
  const [reqForm, setReqForm] = useState({ item_name: '', qty: '1', unit: 'adet', pole_ref: '', needed_by: '', note: '' });

  const mapDivRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layerRef = useRef(null);
  const cameraInputRef = useRef(null);

  // Çevrimdışı / çevrimiçi dinleyicisi ve Service Worker Background Sync mesajı
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onSwMessage = (ev) => {
      if (ev.data?.type === 'PTYP_SYNC_NOW') {
        setIsOnline(true);
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, []);

  // Şebeke geri geldiğinde bekleyen çevrimdışı kayıtları arka planda otomatik gönder
  useEffect(() => {
    if (!isOnline || offlineQueue.length === 0 || syncingOffline) return;
    // Mobil ağlarda online olayı geldikten hemen sonra DNS/TLS için kısa bekleme
    const t = setTimeout(() => {
      syncOfflineQueueNow(true);
    }, 1800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  async function refreshOfflineQueue() {
    if (projectId == null) return;
    const list = await listOfflineSubmissions(projectId);
    setOfflineQueue(list);
  }

  async function loadLedgerPoles(pid = projectId) {
    if (pid == null) return;
    try {
      const res = await api.get(`/api/ledger/${pid}/poles`);
      const map = {};
      for (const lp of res?.poles || []) {
        map[Number(lp.idx)] = lp;
      }
      setLedgerPolesByIdx(map);
      setSectorTpl(res?.sector_template || null);
    } catch {
      /* çevrimdışıyken mevcut durum korunur */
    }
  }

  async function advancePoleStage(lp, customNote = '') {
    if (!lp || !lp.can_advance || !lp.next_stage) return;
    const tl = Number(lp.next_stage_amount || 0).toLocaleString('tr-TR', { maximumFractionDigits: 0 });
    const assetName = sectorTpl?.asset_label || 'Direk';
    const ok = window.confirm(
      `${lp.name} (${assetName}) — "${lp.next_stage_label}" aşaması kilitlenecek ve bugünün değiştirilemez hakediş defterine yaklaşık ${tl} TL olarak işlenecektir.\n\nOnaylıyor musunuz?`
    );
    if (!ok) return;
    setAdvancingIdx(lp.idx);
    try {
      const res = await api.post(`/api/ledger/${projectId}/poles/${lp.idx}/advance`, { note: customNote });
      const added = Number(res?.added_amount || 0).toLocaleString('tr-TR', { maximumFractionDigits: 0 });
      setErectionNote('');
      await load();
      setMsg({
        type: 'ok',
        text: `${lp.name} — "${res.stage_label}" kilitlendi ve bugünün hakediş defterine ${added} TL olarak yazıldı.`,
      });
    } catch (e) {
      setMsg({ type: 'err', text: e.message || 'Aşama kilitlenemedi.' });
    } finally {
      setAdvancingIdx(null);
    }
  }

  async function submitPoleSpec(e) {
    e.preventDefault();
    if (!specModal) return;
    setSpecSaving(true);
    try {
      await api.put(`/api/ledger/${projectId}/specs/${specModal.pole.idx}`, specModal.spec);
      setSpecModal(null);
      await loadLedgerPoles();
      setMsg({ type: 'ok', text: `${specModal.pole.name} TEİAŞ tertibat bilgileri kaydedildi.` });
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    } finally {
      setSpecSaving(false);
    }
  }

  async function submitMasterOverride(e) {
    e.preventDefault();
    if (!overrideModal) return;
    setOverrideBusy(true);
    setOverrideErr(null);
    try {
      await api.post(`/api/ledger/${projectId}/master-override`, {
        action: 'revert_stage',
        pole_idx: overrideModal.pole.idx,
        master_key: overrideKey,
        reason: overrideReason,
      });
      setOverrideModal(null);
      setOverrideKey('');
      setOverrideReason('');
      await load();
      setMsg({
        type: 'ok',
        text: `${overrideModal.pole.name} son kilitli aşaması Master Key ile geri alındı ve deftere ters kayıt işlendi.`,
      });
    } catch (err) {
      setOverrideErr(err.message || 'Master Key doğrulaması başarısız.');
    } finally {
      setOverrideBusy(false);
    }
  }

  async function load() {
    if (projectId == null) return;
    setBusy(true);
    setMsg(null);
    try {
      const d = await api.get(`/api/saha/${projectId}`);
      setData(d);
      await cacheProjectSahaData(projectId, d);
      await loadLedgerPoles(projectId);
      if (focusIdx != null) setFilter('all');
    } catch (e) {
      // Şebeke yoksa IndexedDB önbelleğinden yükle
      const cached = await getCachedProjectSahaData(projectId);
      if (cached?.data) {
        setData(cached.data);
        setMsg({
          type: 'ok',
          text: `Çevrimdışı mod: Proje verileri cihaz önbelleğinden yüklendi (${new Date(cached.cachedAt).toLocaleTimeString('tr-TR')}).`,
        });
      } else {
        setData(null);
        setMsg({ type: 'err', text: e.message });
      }
    } finally {
      setBusy(false);
      refreshOfflineQueue();
    }
  }

  async function loadPool() {
    if (projectId == null) return;
    setPoolBusy(true);
    try {
      const d = await api.get(`/api/saha/${projectId}/hakedis-pool`);
      setPoolData(d);
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setPoolBusy(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    if (tab === 'pool') loadPool();
    if (tab === 'requests') loadRequests();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, projectId]);

  // QR/bağlantı ile gelen direğe odaklan
  useEffect(() => {
    if (!data || focusIdx == null) return;
    const el = document.getElementById(`pole-row-${focusIdx}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setFlashIdx(Number(focusIdx));
      const t = setTimeout(() => setFlashIdx(null), 2600);
      return () => clearTimeout(t);
    }
  }, [data, focusIdx]);

  // Harita: tile + güzergah çizgisi + durum renkli direkler
  useEffect(() => {
    if (!data || !mapDivRef.current || tab !== 'poles') return;
    (async () => {
      const L = await loadLeaflet();
      // Sekme değişimi harita <div>'ini yeniden oluşturur; eski harita kopuk DOM düğümüne
      // bağlıysa kaldırıp yeni düğüme kur (RouteMap ile aynı desen — yoksa boş harita kalır)
      if (mapInstanceRef.current && mapInstanceRef.current.getContainer() !== mapDivRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
        layerRef.current = null;
      }
      if (!mapInstanceRef.current) {
        const map = L.map(mapDivRef.current, {});
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
          attribution: 'Tiles © Esri',
          maxZoom: 19,
        }).addTo(map);
        layerRef.current = L.layerGroup().addTo(map);
        mapInstanceRef.current = map;
      }
      const map = mapInstanceRef.current;
      const layer = layerRef.current;
      layer.clearLayers();
      const pts = data.poles
        .filter((p) => filter === 'all' || p.status === filter)
        .map((p) => [p.lat, p.lon]);
      if (pts.length > 1) {
        L.polyline(pts, { color: '#64748b', weight: 2.5, dashArray: '4 5' }).addTo(layer);
      }
      // Kamulaştırma / izinsiz veya başvuruda olan açıklıkları haritada kırmızı/turuncu vurgula
      const poleByIdx = new Map(data.poles.map((p) => [Number(p.idx), p]));
      for (const par of data.parcels || []) {
        const st = String(par.easement_status || '').toLowerCase();
        if (st !== 'izinsiz' && st !== 'basvuruda') continue;
        const a = poleByIdx.get(Number(par.pole_from_idx));
        const b = poleByIdx.get(Number(par.pole_to_idx));
        if (!a || !b) continue;
        const line = L.polyline(
          [
            [a.lat, a.lon],
            [b.lat, b.lon],
          ],
          {
            color: st === 'izinsiz' ? '#dc2626' : '#d97706',
            weight: 5,
            opacity: 0.9,
            dashArray: st === 'izinsiz' ? '6 4' : '4 4',
          }
        ).addTo(layer);
        line.bindPopup(
          `<b>${st === 'izinsiz' ? 'İzinsiz Parsel Engeli' : 'İzin Başvuruda'}</b>` +
            `<br>${a.name} → ${b.name}` +
            (par.parcel_no ? `<br>Parsel: <b>${par.parcel_no}</b>` : '') +
            (par.owner_name ? `<br>Malik: ${par.owner_name}` : '')
        );
      }
      for (const p of data.poles) {
        if (filter !== 'all' && p.status !== filter) continue;
        const st = data.statuses[p.status] || data.statuses.none;
        const blk = p.parcel_blocker;
        const m = L.circleMarker([p.lat, p.lon], {
          radius: blk ? 9.5 : 8,
          color: blk ? (blk.severity === 'izinsiz' ? '#dc2626' : '#d97706') : '#ffffff',
          weight: blk ? 2.5 : 1.5,
          fillColor: st.color,
          fillOpacity: 0.95,
        }).addTo(layer);
        m.bindPopup(
          `<b>${p.name}</b><br>${p.tower_type || '—'}` +
            (p.station_text ? ` · ${p.station_text}` : '') +
            `<br>Durum: ${st.label}` +
            (blk ? `<br><span style="color:${blk.severity === 'izinsiz' ? '#dc2626' : '#d97706'};font-weight:700">${blk.summary_text}</span>` : '')
        );
      }
      if (pts.length > 0) map.fitBounds(L.latLngBounds(pts.map((x) => [x[0], x[1]])).pad(0.15));
    })();
  }, [data, filter, tab]);

  // Cihaz GPS konumunu al (En Yakın Direk bulucu için)
  function locateNearestPole(autoOpenModal = false) {
    if (!navigator.geolocation) {
      setGpsState((s) => ({ ...s, error: 'Cihazınızda konum servisi desteklenmiyor.' }));
      return;
    }
    setGpsState((s) => ({ ...s, loading: true, error: null }));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        setGpsState({
          loading: false,
          lat: latitude,
          lon: longitude,
          accuracy: Math.round(accuracy || 0),
          error: null,
          updatedAt: new Date(),
        });
        if (data?.poles?.length) {
          const match = findNearestPole(latitude, longitude, data.poles);
          if (match?.nearestPole) {
            const np = match.nearestPole;
            const el = document.getElementById(`pole-row-${np.idx}`);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setFlashIdx(np.idx);
            setTimeout(() => setFlashIdx(null), 2600);
            if (autoOpenModal) {
              openCaptureModal(np, latitude, longitude);
            }
          }
        }
      },
      (err) => {
        setGpsState((s) => ({
          ...s,
          loading: false,
          error: 'Konum alınamadı: ' + (err.message || 'İzin verilmedi'),
        }));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  }

  const nearestMatch =
    gpsState.lat != null && gpsState.lon != null && data?.poles?.length
      ? findNearestPole(gpsState.lat, gpsState.lon, data.poles, capturePole?.idx)
      : null;

  // Önizleme URL'lerini serbest bırakarak fotoğraf listesini sıfırla (blob URL sızıntısı olmasın)
  function clearProcessedPhotos() {
    setProcessedPhotos((prev) => {
      for (const p of prev) {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
      }
      return [];
    });
  }

  function removeProcessedPhoto(idx) {
    setProcessedPhotos((prev) => {
      const removed = prev[idx];
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  }

  function openCaptureModal(pole, overrideLat = null, overrideLon = null) {
    // Varsayılan olarak bir sonraki mantıklı aşamayı öner
    const order = ['excavation', 'foundation', 'erection', 'fittings', 'stringing', 'completed'];
    const curIdx = order.indexOf(pole.status);
    const nextStage = curIdx >= 0 && curIdx < order.length - 1 ? order[curIdx + 1] : pole.status === 'none' ? 'excavation' : pole.status;

    setCapturePole(pole);
    setCaptureStage(nextStage);
    setCaptureNote(pole.note || '');
    setCaptureChecklist([]);
    clearProcessedPhotos();
    setLastDecisionResult(null);

    // Eğer henüz GPS alınmadıysa sessizce arka planda konum iste
    if (overrideLat == null && gpsState.lat == null && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGpsState({
            loading: false,
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy || 0),
            error: null,
            updatedAt: new Date(),
          });
        },
        () => {},
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 20000 }
      );
    }
  }

  async function handleCameraFilesSelected(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length || !capturePole) return;
    setProcessingPhoto(true);
    try {
      const distM =
        gpsState.lat != null && gpsState.lon != null
          ? findNearestPole(gpsState.lat, gpsState.lon, data?.poles || [], capturePole.idx)?.selectedDistanceM
          : null;
      const stageLabel = data?.statuses?.[captureStage]?.label || captureStage;
      const out = [];
      for (const f of files.slice(0, 4)) {
        const proc = await processFieldPhotoClient(f, {
          projectName: data?.project_name || 'PTYP',
          poleName: capturePole.name,
          towerType: capturePole.tower_type || '',
          stageLabel,
          distanceM: distM,
        });
        out.push(proc);
      }
      setProcessedPhotos((prev) => [...prev, ...out].slice(0, 6));
    } catch (err) {
      setMsg({ type: 'err', text: 'Fotoğraf işlenemedi: ' + (err.message || 'hata') });
    } finally {
      setProcessingPhoto(false);
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  }

  function startVoiceNote() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Tarayıcınız sesli not (Web Speech API) özelliğini desteklemiyor.');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'tr-TR';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setListeningVoice(true);
    rec.onresult = (ev) => {
      const txt = ev.results?.[0]?.[0]?.transcript || '';
      if (txt) {
        setCaptureNote((prev) => (prev ? `${prev} ${txt}` : txt));
      }
    };
    rec.onerror = () => setListeningVoice(false);
    rec.onend = () => setListeningVoice(false);
    rec.start();
  }

  async function submitGuidedCapture(e) {
    e.preventDefault();
    if (!capturePole) return;
    if (processedPhotos.length === 0) {
      setSubmittingCapture(true);
      try {
        await saveStatus(capturePole.idx, captureStage, captureNote);
        setCapturePole(null);
      } finally {
        setSubmittingCapture(false);
      }
      return;
    }
    setSubmittingCapture(true);
    setLastDecisionResult(null);

    const distM =
      gpsState.lat != null && gpsState.lon != null
        ? findNearestPole(gpsState.lat, gpsState.lon, data?.poles || [], capturePole.idx)?.selectedDistanceM
        : null;

    const fd = new FormData();
    fd.append('pole_idx', String(capturePole.idx));
    fd.append('stage', captureStage);
    fd.append('note', captureNote);
    fd.append('caption', `${capturePole.name} — ${data?.statuses?.[captureStage]?.label || captureStage}`);
    fd.append('checklist', JSON.stringify(captureChecklist));
    if (gpsState.lat != null && gpsState.lon != null) {
      fd.append('capture_lat', String(gpsState.lat));
      fd.append('capture_lon', String(gpsState.lon));
    }
    if (distM != null) {
      fd.append('gps_distance_m', String(distM));
    }
    for (const p of processedPhotos) {
      fd.append('photos', p.file);
    }

    try {
      if (!navigator.onLine) {
        throw new Error('OFFLINE_MODE');
      }
      const res = await api.upload(`/api/saha/${projectId}/photos`, fd);
      setLastDecisionResult(res);
      await load();
      if (tab === 'pool') await loadPool();
      clearProcessedPhotos();
    } catch (err) {
      // Şebeke hatası veya çevrimdışı durumdaysa IndexedDB kuyruğuna kaydet
      if (isNetworkOrOfflineError(err)) {
        try {
          const stLabel = data?.statuses?.[captureStage]?.label || captureStage;
          await enqueueOfflineSubmission({
            kind: 'photo',
            projectId,
            poleIdx: capturePole.idx,
            poleName: capturePole.name,
            stage: captureStage,
            stageLabel: stLabel,
            note: captureNote,
            checklist: captureChecklist,
            captureLat: gpsState.lat,
            captureLon: gpsState.lon,
            gpsDistanceM: distM,
            files: processedPhotos.map((p) => p.file),
          });
          await patchCachedPoleStatus(projectId, capturePole.idx, captureStage, stLabel, captureNote);
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  poles: prev.poles.map((p) =>
                    p.idx === capturePole.idx ? { ...p, status: captureStage, status_label: stLabel, note: captureNote } : p
                  ),
                }
              : prev
          );
          await refreshOfflineQueue();
          setCapturePole(null);
          clearProcessedPhotos();
          setMsg({
            type: 'ok',
            text: `Çevrimdışı: ${capturePole.name} fotoğrafı kuyruğa kaydedildi. İnternet geldiğinde otomatik gönderilecek.`,
          });
        } catch (qErr) {
          setMsg({
            type: 'err',
            text: 'Çevrimdışı kuyruğa kaydedilemedi (cihaz depolama izni/alanı kontrol edin): ' + (qErr.message || 'hata'),
          });
        }
      } else {
        setMsg({ type: 'err', text: 'Gönderim başarısız: ' + (err.message || 'hata') });
      }
    } finally {
      setSubmittingCapture(false);
    }
  }

  async function syncOfflineQueueNow(isAuto = false) {
    if (syncingOffline) return;
    const freshQueue = await listOfflineSubmissions(projectId);
    if (freshQueue.length === 0) {
      setOfflineQueue([]);
      return;
    }
    setSyncingOffline(true);
    let okCount = 0;
    let failCount = 0;
    let lastErrText = '';
    try {
      for (const item of freshQueue) {
        try {
          const kind = item.kind || 'photo';
          if (kind === 'status') {
            await api.put(`/api/saha/${item.projectId}/status`, {
              pole_idx: item.poleIdx,
              status: item.status || 'none',
              note: item.note ?? '',
            });
          } else if (kind === 'request') {
            await api.post(`/api/saha/${item.projectId}/requests`, item.requestPayload || {});
          } else {
            const fd = new FormData();
            fd.append('pole_idx', String(item.poleIdx));
            fd.append('stage', item.stage || '');
            fd.append('note', item.note || '');
            fd.append('caption', `${item.poleName} — ${item.stageLabel || ''}`);
            fd.append('checklist', JSON.stringify(item.checklist || []));
            if (item.captureLat != null && item.captureLon != null) {
              fd.append('capture_lat', String(item.captureLat));
              fd.append('capture_lon', String(item.captureLon));
            }
            if (item.gpsDistanceM != null) {
              fd.append('gps_distance_m', String(item.gpsDistanceM));
            }
            let attached = 0;
            const rawFiles = item.files || [];
            for (let i = 0; i < rawFiles.length; i++) {
              const fileObj = deserializeFileFromIndexedDb(rawFiles[i], i);
              if (fileObj) {
                fd.append('photos', fileObj, fileObj.name || `saha_${i + 1}.jpg`);
                attached++;
              }
            }
            if (attached === 0) {
              throw new Error('Fotoğraf verisi cihaz önbelleğinde bulunamadı; lütfen kuyruktan silip yeniden çekin.');
            }
            await api.upload(`/api/saha/${item.projectId}/photos`, fd);
          }
          await removeOfflineSubmission(item.id);
          okCount++;
        } catch (itemErr) {
          failCount++;
          lastErrText = itemErr.message || 'Gönderim hatası';
          await markOfflineSubmissionError(item.id, lastErrText);
          if (isNetworkOrOfflineError(itemErr)) break;
        }
      }
      await refreshOfflineQueue();
      if (okCount > 0) {
        await load();
        if (tab === 'pool') await loadPool();
        if (tab === 'requests') await loadRequests();
      }
      if (failCount === 0 && okCount > 0) {
        setShowOfflineModal(false);
        setMsg({
          type: 'ok',
          text: `${isAuto ? 'Otomatik senkronizasyon: ' : ''}Çevrimdışı kuyruktaki ${okCount} kayıt başarıyla sunucuya aktarıldı.`,
        });
      } else if (failCount > 0 && (!isAuto || okCount > 0)) {
        setMsg({
          type: 'err',
          text: `Senkronizasyon: ${okCount} tamamlandı, ${failCount} kayıt hata verdi (${lastErrText}).`,
        });
      }
    } finally {
      setSyncingOffline(false);
    }
  }

  async function saveStatus(idx, status, note) {
    const poleLabel = pName(idx);
    const stLabel = statuses[status]?.label || status;
    try {
      if (!navigator.onLine) throw new Error('OFFLINE_MODE');
      const d = await api.put(`/api/saha/${projectId}/status`, {
        pole_idx: idx,
        status,
        note: note ?? '',
      });
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          poles: prev.poles.map((p) => (p.idx === idx ? { ...p, status: d.status, status_label: d.status_label, note: d.note } : p)),
        };
      });
      await patchCachedPoleStatus(projectId, idx, d.status, d.status_label, d.note);
      setMsg({ type: 'ok', text: `${poleLabel} güncellendi.` });
    } catch (e) {
      if (isNetworkOrOfflineError(e)) {
        await enqueueOfflineSubmission({
          kind: 'status',
          projectId,
          poleIdx: idx,
          poleName: poleLabel,
          status,
          stageLabel: stLabel,
          note: note ?? '',
        });
        setData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            poles: prev.poles.map((p) => (p.idx === idx ? { ...p, status, status_label: stLabel, note: note ?? '' } : p)),
          };
        });
        await patchCachedPoleStatus(projectId, idx, status, stLabel, note ?? '');
        await refreshOfflineQueue();
        setMsg({
          type: 'ok',
          text: `Çevrimdışı: ${poleLabel} durumu (${stLabel}) kuyruğa kaydedildi; şebeke geldiğinde gönderilecek.`,
        });
      } else {
        setMsg({ type: 'err', text: e.message });
      }
    }
  }

  function pName(idx) {
    return data?.poles.find((p) => p.idx === idx)?.name || `D-${idx}`;
  }

  async function deletePhoto(photoId) {
    if (!window.confirm('Fotoğraf silinsin mi?')) return;
    try {
      await api.del(`/api/saha/photos/${photoId}`);
      if (inspectPhoto?.photo?.id === photoId) setInspectPhoto(null);
      await load();
      if (tab === 'pool') await loadPool();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  async function handleReviewPhoto(photoId, action) {
    setReviewBusy(true);
    setReviewError(null);
    try {
      await api.put(`/api/saha/photos/${photoId}/review`, {
        action,
        review_note: reviewNoteInput,
      });
      setInspectPhoto(null);
      setReviewNoteInput('');
      await load();
      if (tab === 'pool') await loadPool();
      setMsg({
        type: 'ok',
        text: action === 'approve' ? 'Fotoğraf onaylandı ve Hakediş Havuzuna eklendi.' : 'Fotoğraf reddedildi.',
      });
    } catch (e) {
      setReviewError(e.message || 'İşlem başarısız oldu.');
      setMsg({ type: 'err', text: e.message });
    } finally {
      setReviewBusy(false);
    }
  }

  async function handlePoolStatusChange(poolId, newStatus) {
    try {
      await api.put(`/api/saha/hakedis-pool/${poolId}`, { status: newStatus });
      await loadPool();
      await load();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  async function handleTransferPoolToHakedis() {
    if (!window.confirm('Hakediş havuzundaki tüm ONAYLI (Hazır) direk imalatları Hakediş Yönetimi dönemine aktarılacak. Onaylıyor musunuz?')) {
      return;
    }
    setTransferBusy(true);
    try {
      const res = await api.post(`/api/saha/${projectId}/hakedis-pool/transfer`, {});
      await loadPool();
      await load();
      setMsg({
        type: 'ok',
        text: `${res.transferred_count} adet doğrulanmış direk imalatı "${res.payment?.period_label}" dönemine aktarıldı.`,
      });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setTransferBusy(false);
    }
  }

  async function openQr() {
    if (projectId == null) return;
    try {
      const res = await fetch(apiUrl(`/api/saha/${projectId}/qr`), {
        headers: { Authorization: 'Bearer ' + getToken() },
      });
      if (!res.ok) throw new Error('QR sayfası üretilemedi.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      // Yeni sekme belgeyi yükledikten sonra blob URL'i serbest bırak (sızıntı olmasın)
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  async function loadRequests() {
    if (projectId == null) return;
    try {
      const list = await api.get(`/api/saha/${projectId}/requests`);
      setRequests(list);
      await cacheProjectRequests(projectId, list);
    } catch (e) {
      const cached = await getCachedProjectRequests(projectId);
      if (cached) {
        setRequests(cached);
      } else {
        setMsg({ type: 'err', text: e.message });
      }
    }
  }

  async function submitRequest(e) {
    e.preventDefault();
    if (!reqForm.item_name.trim()) {
      setMsg({ type: 'err', text: 'Malzeme adı zorunludur.' });
      return;
    }
    try {
      if (!navigator.onLine) throw new Error('OFFLINE_MODE');
      await api.post(`/api/saha/${projectId}/requests`, reqForm);
      setReqForm({ item_name: '', qty: '1', unit: 'adet', pole_ref: '', needed_by: '', note: '' });
      await loadRequests();
      setMsg({ type: 'ok', text: 'Talep iletildi.' });
    } catch (err) {
      if (isNetworkOrOfflineError(err)) {
        await enqueueOfflineSubmission({
          kind: 'request',
          projectId,
          poleName: reqForm.pole_ref || 'Saha',
          itemName: reqForm.item_name.trim(),
          qty: reqForm.qty,
          unit: reqForm.unit,
          requestPayload: { ...reqForm },
        });
        const optimisticReq = {
          id: `offline-${Date.now()}`,
          item_name: reqForm.item_name.trim(),
          qty: reqForm.qty,
          unit: reqForm.unit,
          pole_ref: reqForm.pole_ref,
          needed_by: reqForm.needed_by,
          note: reqForm.note,
          status: 'open',
          requested_by_name: (user?.display_name || user?.username || 'Saha') + ' (Çevrimdışı)',
        };
        const nextReqs = [optimisticReq, ...requests];
        setRequests(nextReqs);
        await cacheProjectRequests(projectId, nextReqs);
        setReqForm({ item_name: '', qty: '1', unit: 'adet', pole_ref: '', needed_by: '', note: '' });
        await refreshOfflineQueue();
        setMsg({
          type: 'ok',
          text: `Çevrimdışı: "${optimisticReq.item_name}" malzeme talebi kuyruğa alındı; internet geldiğinde iletilecek.`,
        });
      } else {
        setMsg({ type: 'err', text: err.message });
      }
    }
  }

  async function setReqStatus(id, status) {
    try {
      await api.put(`/api/saha/requests/${id}/status`, { status });
      await loadRequests();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  const summary = data?.summary;
  const statuses = data?.statuses || {};
  const poolCounts = data?.pool_summary || { ready: 0, pending_review: 0, transferred: 0, rejected: 0 };
  const openCount = requests.filter((r) => r.status === 'open').length;

  const filteredPoles = (data?.poles || []).filter((p) => {
    if (filter !== 'all' && p.status !== filter) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      return (
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.tower_type || '').toLowerCase().includes(q) ||
        String(p.station_text || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const checklistConfig = STAGE_CHECKLISTS[captureStage] || STAGE_CHECKLISTS.foundation;

  return (
    <div>
      <div className="page-head" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0 }}>Saha</h1>
            <span
              className={`badge ${isOnline ? 'badge-green' : 'badge-amber'}`}
              style={{ fontSize: 11 }}
            >
              {isOnline ? 'Çevrimiçi' : 'Çevrimdışı'}
            </span>
          </div>
          <p className="sub">Direk ilerleme ve saha takibi</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn btn-primary"
            onClick={() => locateNearestPole(false)}
            disabled={projectId == null || gpsState.loading}
          >
            {gpsState.loading ? 'Aranıyor…' : 'En Yakın Direk'}
          </button>
          <button className="btn" onClick={openQr} disabled={projectId == null} title="Direk QR kartlarını yazdırmak için">
            QR Çıktısı
          </button>
        </div>
      </div>

      {/* Mobil GPS Kartı — En Yakın Direk */}
      {(nearestMatch?.nearestPole || gpsState.error) && (
        <div
          className="card"
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderLeft: nearestMatch?.nearestDistanceM <= 60 ? '4px solid #16a34a' : '4px solid #f5a623',
            background: 'var(--bg-soft, #f8fafc)',
          }}
        >
          {gpsState.error ? (
            <div style={{ color: '#dc2626', fontSize: 13 }}>{gpsState.error}</div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>
                  En Yakın Direk
                </div>
                <div style={{ fontSize: 14.5, fontWeight: 700, marginTop: 2 }}>
                  {nearestMatch.nearestPole.name}{' '}
                  <span className="muted" style={{ fontWeight: 500, fontSize: 12.5 }}>
                    ({nearestMatch.nearestPole.tower_type || 'Standart'}
                    {nearestMatch.nearestPole.pole_function ? ` · ${nearestMatch.nearestPole.pole_function}` : ''})
                  </span>
                  {' — '}
                  <span style={{ color: nearestMatch.nearestDistanceM <= 55 ? '#16a34a' : '#d97706' }}>
                    {formatDistanceMeters(nearestMatch.nearestDistanceM)}
                  </span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    const el = document.getElementById(`pole-row-${nearestMatch.nearestPole.idx}`);
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    setFlashIdx(nearestMatch.nearestPole.idx);
                  }}
                >
                  Göster
                </button>
                <button
                  className="btn btn-sm btn-accent"
                  onClick={() => openCaptureModal(nearestMatch.nearestPole)}
                >
                  Fotoğraf / Durum
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Çevrimdışı Senkronizasyon Kuyruğu Uyarısı */}
      {offlineQueue.length > 0 && (
        <div
          className="notice-banner"
          style={{
            marginBottom: 14,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div>
            <b>Bekleyen {offlineQueue.length} çevrimdışı kayıt</b>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-sm"
              type="button"
              onClick={() => setShowOfflineModal(true)}
            >
              Kuyruk ({offlineQueue.length})
            </button>
            <button
              className="btn btn-sm btn-primary"
              type="button"
              onClick={() => syncOfflineQueueNow(false)}
              disabled={!isOnline || syncingOffline}
            >
              {syncingOffline ? 'Gönderiliyor…' : 'Şimdi Gönder'}
            </button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
        <select value={projectId ?? ''} onChange={(e) => setProjectId(Number(e.target.value))}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {summary && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
            <div className="progress-track mini" style={{ width: 110 }}>
              <div className="progress-fill" style={{ width: `${summary.progress}%` }} />
            </div>
            <span style={{ fontWeight: 700, fontSize: 12.5 }}>%{summary.progress}</span>
            <span className="muted" style={{ fontSize: 12 }}>
              ({summary.pole_count} direk)
            </span>
          </div>
        )}
      </div>

      {msg && (
        <div className={msg.type === 'ok' ? 'notice-banner' : 'form-error'} style={{ marginBottom: 12 }}>
          {msg.text}
        </div>
      )}

      {data && (
        <>
          <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
            <button className={`tab-chip ${tab === 'poles' ? 'on' : ''}`} onClick={() => setTab('poles')}>
              Direkler ({data.poles.length})
            </button>
            <button className={`tab-chip ${tab === 'pool' ? 'on' : ''}`} onClick={() => setTab('pool')}>
              Hakediş Havuzu
              {poolCounts.ready + poolCounts.pending_review > 0
                ? ` (${poolCounts.ready + poolCounts.pending_review})`
                : ''}
            </button>
            <button className={`tab-chip ${tab === 'requests' ? 'on' : ''}`} onClick={() => setTab('requests')}>
              Malzeme Talebi{openCount > 0 ? ` (${openCount})` : ''}
            </button>
          </div>

          {tab === 'poles' && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  style={{ minWidth: 160 }}
                >
                  <option value="all">Tüm Durumlar ({data.poles.length})</option>
                  {summary.status_counts.map((s) => (
                    <option key={s.status} value={s.status}>
                      {s.label} ({s.count})
                    </option>
                  ))}
                </select>
                <input
                  type="search"
                  placeholder="Direk ara (örn: D-47, PE1)…"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  style={{ flex: '1 1 180px', padding: '7px 10px', fontSize: 13 }}
                />
              </div>

              {/* Kanton Bazlı Çalışılabilir Cephe Özeti — Daraltılabilir */}
              {data.canton_readiness?.cantons?.length > 0 && (
                <details className="card" style={{ marginBottom: 12, padding: '8px 12px' }}>
                  <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <span>Kanton &amp; Kamulaştırma Durumu</span>
                    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                      <span className="badge badge-green">
                        Açık Cephe: {data.canton_readiness.summary.open_canton_count}/{data.canton_readiness.summary.total_cantons}
                      </span>
                      {data.canton_readiness.summary.blocked_canton_count > 0 && (
                        <span className="badge badge-red">
                          Blokeli: {data.canton_readiness.summary.blocked_canton_count}
                        </span>
                      )}
                    </span>
                  </summary>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                    {data.canton_readiness.cantons.map((c) => {
                      const borderCol =
                        c.readiness_status === 'blocked'
                          ? 'var(--red)'
                          : c.readiness_status === 'pending_permit'
                            ? 'var(--amber)'
                            : c.readiness_status === 'ready_for_stringing' || c.readiness_status === 'completed'
                              ? 'var(--green)'
                              : 'var(--blue)';
                      return (
                        <button
                          key={c.index}
                          type="button"
                          className="btn btn-sm"
                          style={{
                            borderLeft: `4px solid ${borderCol}`,
                            fontSize: 11.5,
                            padding: '4px 8px',
                            textAlign: 'left',
                          }}
                          onClick={() => {
                            if (c.fromIdx != null) {
                              setFilter('all');
                              setTimeout(() => {
                                const el = document.getElementById(`pole-row-${c.fromIdx}`);
                                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                setFlashIdx(c.fromIdx);
                              }, 60);
                            }
                          }}
                        >
                          <b>K{c.index}</b> ({c.fromLabel}→{c.toLabel}) · {c.readiness_label}
                        </button>
                      );
                    })}
                  </div>
                </details>
              )}

              <div className="card" style={{ marginBottom: 12, padding: 8 }}>
                <div ref={mapDivRef} className="saha-map" />
              </div>

              <div className="card pole-list-card">
                {filteredPoles.map((p) => {
                  const st = statuses[p.status] || statuses.none;
                  const lp = ledgerPolesByIdx[Number(p.idx)];
                  const metaParts = [
                    lp?.spec?.voltage_kv || null,
                    lp?.spec?.tower_type || p.tower_type,
                    p.pole_function,
                    lp?.spec?.soil_class ? `Zemin: ${lp.spec.soil_class}` : null,
                    p.station_text ? `${p.station_text}` : null,
                  ].filter(Boolean);
                  return (
                    <div key={p.idx} id={`pole-row-${p.idx}`} className={`pole-row ${flashIdx === p.idx ? 'flash' : ''}`}>
                      <div className="pole-row-main">
                        <div className="pole-info">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <b style={{ fontSize: 15 }}>{p.name}</b>
                            <span className="pole-status-badge">
                              <span className="status-dot" style={{ background: st.color }} aria-hidden="true" />
                              <span>{st.label}</span>
                            </span>
                            {metaParts.length > 0 && (
                              <span className="muted" style={{ fontSize: 12.5 }}>
                                {metaParts.join(' · ')}
                              </span>
                            )}
                            {p.parcel_blocker && (
                              <span
                                className={`badge ${p.parcel_blocker.severity === 'izinsiz' ? 'badge-red' : 'badge-amber'}`}
                              >
                                {p.parcel_blocker.summary_text}
                              </span>
                            )}
                          </div>
                          {lp?.last_lock && (
                            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                              Kilitleyen: <strong>{lp.last_lock.locked_by_name}</strong> ·{' '}
                              {new Date(lp.last_lock.locked_at).toLocaleString('tr-TR', {
                                day: '2-digit',
                                month: '2-digit',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          )}
                          {lp && !lp.can_advance && lp.next_stage && lp.block_reason && (
                            <div className="pole-lock-warn">
                              Kilitli ({lp.next_stage_label}): {lp.block_reason}
                            </div>
                          )}
                          {lp?.erection_sub && (lp.next_stage === 'erection' || (lp.erection_sub.progress_pct > 0 && lp.erection_sub.progress_pct < 100)) && (
                            <div style={{ marginTop: 6, maxWidth: 420 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                                <span className="muted">Montaj alt aşamaları (5 adım)</span>
                                <strong className="mono">%{lp.erection_sub.progress_pct}</strong>
                              </div>
                              <div className="progress-track mini">
                                <div className="progress-fill" style={{ width: `${lp.erection_sub.progress_pct}%` }} />
                              </div>
                            </div>
                          )}
                          {p.note && (
                            <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                              {p.note}
                            </div>
                          )}
                        </div>

                        <div className="pole-actions">
                          {lp?.next_stage ? (
                            <button
                              type="button"
                              className={lp.can_advance ? 'btn btn-soft-accent' : 'btn'}
                              disabled={!lp.can_advance || advancingIdx === p.idx}
                              title={lp.can_advance ? `${lp.next_stage_label} aşamasını kilitle ve günlük hakedişe işle` : lp.block_reason || 'Kilitli'}
                              onClick={() => advancePoleStage(lp)}
                            >
                              {advancingIdx === p.idx
                                ? 'Kilitleniyor…'
                                : lp.can_advance
                                  ? `${lp.next_stage_label} kilitle`
                                  : `${lp.next_stage_label} (kilitli)`}
                            </button>
                          ) : (
                            <span className="badge badge-green">Tüm aşamalar kilitli</span>
                          )}
                          {lp?.erection_sub && (lp.next_stage === 'erection' || lp.erection_sub.progress_pct > 0) && (
                            <button
                              type="button"
                              className="btn"
                              onClick={() => {
                                setErectionNote('');
                                setErectionModalIdx(p.idx);
                              }}
                            >
                              Montaj (%{lp.erection_sub.progress_pct})
                            </button>
                          )}
                          {lp?.spec && (
                            <button
                              type="button"
                              className="btn"
                              onClick={() => setSpecModal({ pole: p, spec: { ...lp.spec } })}
                            >
                              Tertibat
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn"
                            onClick={() => openCaptureModal(p)}
                          >
                            {p.photos.length > 0 ? `Kanıt (${p.photos.length})` : 'Kanıt ekle'}
                          </button>
                          {isOwner && lp?.last_lock && (
                            <button
                              type="button"
                              className="btn btn-danger-soft"
                              title="Ana kullanıcı fail-safe: Master Key ile son aşamayı geri al"
                              onClick={() => {
                                setOverrideErr(null);
                                setOverrideKey('');
                                setOverrideReason('');
                                setOverrideModal({ pole: p, lastLock: lp.last_lock });
                              }}
                            >
                              Master Key
                            </button>
                          )}
                        </div>
                      </div>

                      {p.photos.length > 0 && (
                        <div className="pole-photos">
                          {p.photos.map((ph) => {
                            const dbadge = DECISION_BADGE[ph.decision_status] || DECISION_BADGE.auto_approved;
                            const isRej = ph.decision_status === 'rejected' || ph.decision_status === 'manual_rejected';
                            const plateMismatch = ph.scorecard?.plate?.status === 'mismatch';
                            const shortLbl = isRej
                              ? 'Red'
                              : ph.decision_status === 'needs_review'
                                ? plateMismatch
                                  ? 'Levha'
                                  : 'İncele'
                                : 'Onay';
                            return (
                              <span
                                key={ph.id}
                                className="photo-wrap"
                                style={{
                                  border: `2px solid ${dbadge.color}`,
                                  borderRadius: 6,
                                  overflow: 'hidden',
                                  opacity: isRej ? 0.72 : 1,
                                }}
                              >
                                <PhotoImg
                                  url={ph.url}
                                  onClick={() => {
                                    setReviewError(null);
                                    setInspectPhoto({ photo: ph, pole: p });
                                    setReviewNoteInput(ph.review_note || '');
                                  }}
                                />
                                <span
                                  style={{
                                    position: 'absolute',
                                    left: 0,
                                    right: 0,
                                    bottom: 0,
                                    background: dbadge.color,
                                    color: '#fff',
                                    fontSize: 10,
                                    fontWeight: 700,
                                    textAlign: 'center',
                                    padding: '1px 3px',
                                    pointerEvents: 'none',
                                  }}
                                >
                                  {shortLbl}
                                </span>
                                <button
                                  className="photo-del"
                                  title="Fotoğrafı Sil"
                                  onClick={() => deletePhoto(ph.id)}
                                >
                                  ×
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
                {filteredPoles.length === 0 && (
                  <div className="empty">
                    Gösterilecek direk bulunamadı.
                  </div>
                )}
              </div>
            </>
          )}

          {/* TAB 2: DOĞRULAMA & OTOMATİK HAKEDİŞ HAVUZU */}
          {tab === 'pool' && (
            <>
              {poolData.summary && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                    gap: 10,
                    marginBottom: 14,
                  }}
                >
                  <div className="card" style={{ padding: '10px 14px', borderLeft: '4px solid #16a34a' }}>
                    <div className="muted" style={{ fontSize: 11, fontWeight: 700 }}>ONAYLI</div>
                    <div style={{ fontSize: 19, fontWeight: 800, marginTop: 2 }}>{poolData.summary.ready_count}</div>
                  </div>
                  <div className="card" style={{ padding: '10px 14px', borderLeft: '4px solid #d97706' }}>
                    <div className="muted" style={{ fontSize: 11, fontWeight: 700 }}>İNCELEMEDE</div>
                    <div style={{ fontSize: 19, fontWeight: 800, marginTop: 2 }}>{poolData.summary.pending_review_count}</div>
                  </div>
                  <div className="card" style={{ padding: '10px 14px', borderLeft: '4px solid #2563eb' }}>
                    <div className="muted" style={{ fontSize: 11, fontWeight: 700 }}>HAZIR METRAJ</div>
                    <div style={{ fontSize: 15, fontWeight: 800, marginTop: 2 }}>
                      {poolData.summary.ready_steel_kg.toLocaleString('tr-TR')} kg
                    </div>
                  </div>
                  <div className="card" style={{ padding: '10px 14px', borderLeft: '4px solid #64748b' }}>
                    <div className="muted" style={{ fontSize: 11, fontWeight: 700 }}>AKTARILAN</div>
                    <div style={{ fontSize: 19, fontWeight: 800, marginTop: 2 }}>{poolData.summary.transferred_count}</div>
                  </div>
                </div>
              )}

              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
                  <h3 style={{ margin: 0 }}>Hakediş Havuzu</h3>
                  {isOwner && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        className="btn"
                        onClick={() => navigate('/hakedisler')}
                      >
                        Hakedişler →
                      </button>
                      <button
                        className="btn btn-primary"
                        disabled={!poolData.summary?.ready_count || transferBusy}
                        onClick={handleTransferPoolToHakedis}
                      >
                        {transferBusy
                          ? 'Aktarılıyor…'
                          : `Hakedişe Aktar (${poolData.summary?.ready_count || 0})`}
                      </button>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                  {[
                    { key: 'all', label: `Tümü (${poolData.items.length})` },
                    { key: 'pending_review', label: `İnceleme (${poolData.summary?.pending_review_count || 0})` },
                    { key: 'ready', label: `Hazır (${poolData.summary?.ready_count || 0})` },
                    { key: 'transferred', label: `Aktarılan (${poolData.summary?.transferred_count || 0})` },
                    { key: 'rejected', label: `Red (${poolData.summary?.rejected_count || 0})` },
                  ].map((f) => (
                    <button
                      key={f.key}
                      className={`tab-chip ${poolFilter === f.key ? 'on' : ''}`}
                      onClick={() => setPoolFilter(f.key)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {poolBusy ? (
                  <div className="empty">Yükleniyor…</div>
                ) : poolData.items.length === 0 ? (
                  <div className="empty">Henüz kayıt yok.</div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Fotoğraf</th>
                          <th>Direk</th>
                          <th>Aşama</th>
                          <th>İmalat Kalemi</th>
                          <th className="num">Miktar</th>
                          <th>Sapma</th>
                          <th>Puan</th>
                          <th>Durum</th>
                          {isOwner && <th>İşlem</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {poolData.items
                          .filter((it) => poolFilter === 'all' || it.status === poolFilter)
                          .map((it) => {
                            const poleObj = data.poles.find((p) => p.idx === it.pole_idx) || {
                              idx: it.pole_idx,
                              name: it.pole_name,
                              tower_type: it.tower_type,
                            };
                            return (
                              <tr key={it.id}>
                                <td>
                                  {it.photo_url ? (
                                    <PhotoImg
                                      url={it.photo_url}
                                      onClick={() =>
                                        setInspectPhoto({
                                          photo: {
                                            id: it.evidence_photo_id,
                                            url: it.photo_url,
                                            decision_status: it.photo_decision_status || 'auto_approved',
                                            decision_score: it.decision_score,
                                            gps_distance_m: it.gps_distance_m,
                                            nearest_pole_name: it.nearest_pole_name,
                                            scorecard: it.photo_scorecard || {},
                                            review_note: it.review_note || '',
                                            stage_label: it.stage_label,
                                          },
                                          pole: poleObj,
                                        })
                                      }
                                    />
                                  ) : (
                                    <span className="muted">—</span>
                                  )}
                                </td>
                                <td>
                                  <b>{it.pole_name}</b>
                                  <div className="muted" style={{ fontSize: 11.5 }}>
                                    {it.tower_type || 'Standart'}
                                    {it.pole_function ? ` (${it.pole_function})` : ''}
                                  </div>
                                </td>
                                <td>
                                  <span
                                    className="badge"
                                    style={{ background: it.stage_color, color: '#fff' }}
                                  >
                                    {it.stage_label}
                                  </span>
                                </td>
                                <td>
                                  <div>{it.item_name}</div>
                                </td>
                                <td className="num" style={{ fontWeight: 700 }}>
                                  {Number(it.qty).toLocaleString('tr-TR')} {it.unit}
                                </td>
                                <td>
                                  {it.gps_distance_m != null ? (
                                    <span
                                      style={{
                                        color: it.gps_distance_m <= 55 ? '#16a34a' : '#d97706',
                                        fontWeight: 600,
                                        fontSize: 12.5,
                                      }}
                                    >
                                      {formatDistanceMeters(it.gps_distance_m)}
                                    </span>
                                  ) : (
                                    <span className="muted" style={{ fontSize: 11.5 }}>Ofis</span>
                                  )}
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() =>
                                      it.evidence_photo_id &&
                                      setInspectPhoto({
                                        photo: {
                                          id: it.evidence_photo_id,
                                          url: it.photo_url,
                                          decision_status: it.photo_decision_status || 'auto_approved',
                                          decision_score: it.decision_score,
                                          gps_distance_m: it.gps_distance_m,
                                          nearest_pole_name: it.nearest_pole_name,
                                          scorecard: it.photo_scorecard || {},
                                          review_note: it.review_note || '',
                                          stage_label: it.stage_label,
                                        },
                                        pole: poleObj,
                                      })
                                    }
                                    style={{ fontWeight: 700 }}
                                  >
                                    {it.decision_score}/100
                                  </button>
                                </td>
                                <td>
                                  {it.status === 'ready' && <span className="badge badge-green">Hazır</span>}
                                  {it.status === 'pending_review' && <span className="badge badge-amber">İncelemede</span>}
                                  {it.status === 'transferred' && (
                                    <span className="badge badge-blue">
                                      Aktarıldı ({it.payment_period_label || `#${it.payment_period_no}`})
                                    </span>
                                  )}
                                  {it.status === 'rejected' && <span className="badge badge-red">Reddedildi</span>}
                                </td>
                                {isOwner && (
                                  <td style={{ whiteSpace: 'nowrap' }}>
                                    {it.status !== 'transferred' && (
                                      <div style={{ display: 'flex', gap: 4 }}>
                                        {it.status !== 'ready' && (
                                          <button
                                            className="btn btn-sm btn-success"
                                            onClick={() => handlePoolStatusChange(it.id, 'ready')}
                                          >
                                            Onayla
                                          </button>
                                        )}
                                        {it.status !== 'rejected' && (
                                          <button
                                            className="btn btn-sm btn-danger"
                                            onClick={() => handlePoolStatusChange(it.id, 'rejected')}
                                          >
                                            Red
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'requests' && (
            <>
              <div className="card" style={{ marginBottom: 14 }}>
                <h3 style={{ marginTop: 0 }}>Malzeme Talebi Gönder</h3>
                <form onSubmit={submitRequest} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                  <div className="field" style={{ flex: '2 1 220px', marginBottom: 0 }}>
                    <label>Malzeme *</label>
                    <input
                      value={reqForm.item_name}
                      onChange={(e) => setReqForm((f) => ({ ...f, item_name: e.target.value }))}
                      placeholder="örn: PB1 tipi beton direk"
                    />
                  </div>
                  <div className="field" style={{ flex: '0 1 90px', marginBottom: 0 }}>
                    <label>Miktar</label>
                    <input
                      type="number"
                      step="any"
                      value={reqForm.qty}
                      onChange={(e) => setReqForm((f) => ({ ...f, qty: e.target.value }))}
                    />
                  </div>
                  <div className="field" style={{ flex: '0 1 110px', marginBottom: 0 }}>
                    <label>Birim</label>
                    <select value={reqForm.unit} onChange={(e) => setReqForm((f) => ({ ...f, unit: e.target.value }))}>
                      {['adet', 'm', 'kg', 'ton', 'takım', 'torba', 'm3'].map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field" style={{ flex: '1 1 140px', marginBottom: 0 }}>
                    <label>Direk / Kesim</label>
                    <input
                      value={reqForm.pole_ref}
                      onChange={(e) => setReqForm((f) => ({ ...f, pole_ref: e.target.value }))}
                      placeholder="örn: D-14..D-20"
                    />
                  </div>
                  <div className="field" style={{ flex: '0 1 140px', marginBottom: 0 }}>
                    <label>Gerekli Tarih</label>
                    <input
                      type="date"
                      value={reqForm.needed_by}
                      onChange={(e) => setReqForm((f) => ({ ...f, needed_by: e.target.value }))}
                    />
                  </div>
                  <button className="btn btn-accent" type="submit">
                    Gönder
                  </button>
                </form>
              </div>

              <div className="card">
                <h3 style={{ marginTop: 0 }}>Talepler</h3>
                {requests.length === 0 ? (
                  <div className="empty">Henüz talep yok.</div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Malzeme</th>
                          <th className="num">Miktar</th>
                          <th>Direk / Kesim</th>
                          <th>Gerekli</th>
                          <th>İsteyen</th>
                          <th>Durum</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {requests.map((r) => (
                          <tr key={r.id}>
                            <td>
                              <b>{r.item_name}</b>
                              {r.note && <div className="muted" style={{ fontSize: 11.5 }}>{r.note}</div>}
                            </td>
                            <td className="num">
                              {r.qty} {r.unit}
                            </td>
                            <td>{r.pole_ref || '—'}</td>
                            <td className="muted">{r.needed_by || '—'}</td>
                            <td className="muted">{r.requested_by_name || '—'}</td>
                            <td>
                              {r.status === 'open' ? (
                                <span className="badge badge-amber">Bekliyor</span>
                              ) : r.status === 'fulfilled' ? (
                                <span className="badge badge-green">Karşılandı</span>
                              ) : (
                                <span className="badge badge-gray">İptal</span>
                              )}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {r.status === 'open' && isOwner && (
                                <button className="btn btn-sm btn-success" onClick={() => setReqStatus(r.id, 'fulfilled')}>
                                  Karşılandı
                                </button>
                              )}
                              {r.status === 'open' && (
                                <button className="btn btn-sm btn-danger" onClick={() => setReqStatus(r.id, 'cancelled')}>
                                  İptal
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}

      {/* MODAL 1: SAHA FOTOĞRAFI & DURUM GÜNCELLEME */}
      {capturePole && (
        <Modal
          title={`${capturePole.name} — Durum & Fotoğraf`}
          onClose={() => setCapturePole(null)}
        >
          <form onSubmit={submitGuidedCapture}>
            {capturePole.parcel_blocker && (
              <div
                className={capturePole.parcel_blocker.severity === 'izinsiz' ? 'form-error' : 'notice-banner'}
                style={{ marginBottom: 10, fontSize: 12.5 }}
              >
                <b>Kamulaştırma Uyarısı:</b> {capturePole.parcel_blocker.summary_text}
              </div>
            )}
            <div
              style={{
                background: 'var(--bg-soft, #f1f5f9)',
                padding: '8px 12px',
                borderRadius: 8,
                marginBottom: 12,
                fontSize: 12.5,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 6,
              }}
            >
              <span>
                <b>{capturePole.name}</b> ({capturePole.tower_type || 'Standart'})
              </span>
              {nearestMatch?.selectedDistanceM != null ? (
                <span
                  style={{
                    color: nearestMatch.wrongPoleWarning
                      ? '#dc2626'
                      : nearestMatch.selectedDistanceM <= 60
                        ? '#16a34a'
                        : '#d97706',
                    fontWeight: 700,
                  }}
                >
                  Mesafe: {formatDistanceMeters(nearestMatch.selectedDistanceM)}
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => locateNearestPole(false)}
                  disabled={gpsState.loading}
                >
                  {gpsState.loading ? 'Alınıyor…' : 'Konum Al'}
                </button>
              )}
            </div>

            <div className="field">
              <label>İmalat Aşaması</label>
              <select
                value={captureStage}
                onChange={(e) => {
                  setCaptureStage(e.target.value);
                  setCaptureChecklist([]);
                }}
              >
                {Object.entries(statuses).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label} (%{v.progress})
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label>Fotoğraf (Opsiyonel)</label>
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                multiple
                style={{ display: 'none' }}
                onChange={handleCameraFilesSelected}
              />
              <button
                type="button"
                className="btn btn-accent"
                onClick={() => cameraInputRef.current?.click()}
                disabled={processingPhoto}
              >
                {processingPhoto ? 'İşleniyor…' : 'Fotoğraf Çek / Seç'}
              </button>

              {processedPhotos.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8, marginTop: 10 }}>
                  {processedPhotos.map((pp, idx) => (
                    <div
                      key={idx}
                      style={{
                        border: '1px solid #cbd5e1',
                        borderRadius: 8,
                        overflow: 'hidden',
                        background: '#0f172a',
                        color: '#fff',
                        position: 'relative',
                      }}
                    >
                      <img
                        src={pp.previewUrl}
                        alt=""
                        style={{ width: '100%', height: 90, objectFit: 'cover', display: 'block' }}
                      />
                      <button
                        type="button"
                        onClick={() => removeProcessedPhoto(idx)}
                        style={{
                          position: 'absolute',
                          top: 4,
                          right: 4,
                          background: 'rgba(0,0,0,0.7)',
                          color: '#fff',
                          border: 'none',
                          borderRadius: '50%',
                          width: 22,
                          height: 22,
                          cursor: 'pointer',
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ marginBottom: 0 }}>Saha Notu</label>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={startVoiceNote}
                  disabled={listeningVoice}
                >
                  {listeningVoice ? 'Dinleniyor…' : 'Sesle Yaz'}
                </button>
              </div>
              <input
                value={captureNote}
                onChange={(e) => setCaptureNote(e.target.value)}
                placeholder="Örn: Beton dökümü tamamlandı…"
                style={{ marginTop: 4 }}
              />
            </div>

            {lastDecisionResult?.decision && (
              <div
                style={{
                  border: `2px solid ${DECISION_BADGE[lastDecisionResult.decision.decision_status]?.color || '#16a34a'}`,
                  borderRadius: 8,
                  padding: 10,
                  marginBottom: 12,
                  background: 'var(--bg-soft, #f8fafc)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
                  <b style={{ fontSize: 13.5 }}>
                    {DECISION_BADGE[lastDecisionResult.decision.decision_status]?.label}
                  </b>
                  <span style={{ fontWeight: 700, fontSize: 13.5 }}>
                    Puan: {lastDecisionResult.decision.decision_score} / 100
                  </span>
                </div>
                {lastDecisionResult.decision.flags?.length > 0 && (
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12, color: '#b91c1c' }}>
                    {lastDecisionResult.decision.flags.map((f, i) => (
                      <li key={i}>{formatFlagMessage(f)}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setCapturePole(null)}>
                Kapat
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submittingCapture}
              >
                {submittingCapture
                  ? 'Kaydediliyor…'
                  : processedPhotos.length > 0
                    ? `Fotoğraflı Kaydet (${processedPhotos.length})`
                    : 'Durumu Kaydet'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL 2: FOTOĞRAF DETAY İNCELEME */}
      {inspectPhoto && (
        <Modal
          title={`${inspectPhoto.pole?.name || ''} — ${inspectPhoto.photo?.stage_label || 'Saha Fotoğrafı'}`}
          onClose={() => setInspectPhoto(null)}
        >
          <div>
            <div style={{ textAlign: 'center', background: '#0f172a', borderRadius: 8, padding: 8, marginBottom: 12 }}>
              <PhotoImg url={inspectPhoto.photo.url} className="photo-inspect-full" />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              <span className={`badge ${DECISION_BADGE[inspectPhoto.photo.decision_status]?.cls || 'badge-green'}`}>
                {DECISION_BADGE[inspectPhoto.photo.decision_status]?.label || inspectPhoto.photo.decision_status}
              </span>
              <span style={{ fontWeight: 700, fontSize: 14 }}>
                Puan: {inspectPhoto.photo.decision_score} / 100
                {inspectPhoto.photo.gps_distance_m != null ? ` · ${formatDistanceMeters(inspectPhoto.photo.gps_distance_m)}` : ''}
              </span>
            </div>

            {inspectPhoto.photo.scorecard?.flags?.length > 0 && (
              <div className="form-error" style={{ marginBottom: 10, fontSize: 12 }}>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {inspectPhoto.photo.scorecard.flags.map((f, i) => (
                    <li key={i}>{formatFlagMessage(f)}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* VLM Görsel Direk Türü & Fonksiyon Analizi */}
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: '10px 12px',
                marginBottom: 12,
                background: 'var(--soft-bg)',
                fontSize: 12.5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <strong>Görsel direk analizi</strong>
                {isOwner && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={vlmBusy}
                    onClick={async () => {
                      setVlmBusy(true);
                      try {
                        const res = await api.post(`/api/saha/photos/${inspectPhoto.photo.id}/analyze-vlm`, {});
                        setInspectPhoto((prev) =>
                          prev
                            ? {
                                ...prev,
                                photo: {
                                  ...prev.photo,
                                  decision_score: res.decision_score,
                                  decision_status: res.decision_status,
                                  scorecard: res.scorecard,
                                },
                              }
                            : prev
                        );
                        await load();
                        if (tab === 'pool') await loadPool();
                      } catch (err) {
                        setMsg({ type: 'err', text: err.message });
                      } finally {
                        setVlmBusy(false);
                      }
                    }}
                  >
                    {vlmBusy ? 'Analiz ediliyor…' : inspectPhoto.photo.scorecard?.vlm ? 'Yeniden analiz et' : 'Analiz et'}
                  </button>
                )}
              </div>
              {inspectPhoto.photo.scorecard?.vlm ? (() => {
                const v = inspectPhoto.photo.scorecard.vlm;
                const sLbl = {
                  lattice_steel: 'Kafes çelik',
                  concrete: 'Beton',
                  monopole: 'Poligonal çelik',
                  portal: 'Portal',
                  wood: 'Ağaç',
                  excavation_only: 'Kazı / Temel',
                  unknown: 'Belirsiz',
                }[v.structure_type] || v.structure_type;
                const fLbl = {
                  tasiyici: 'Taşıyıcı',
                  durdurucu: 'Durdurucu',
                  kose_durdurucu: 'Köşe durdurucu',
                  nihayet: 'Nihayet',
                  bransman: 'Branşman',
                  portal: 'Portal',
                  unknown: 'Belirsiz',
                }[v.pole_function] || v.pole_function;
                const iLbl = {
                  vertical: 'Dikey askı',
                  horizontal: 'Yatay gergi',
                  both: 'Karma',
                  none: 'Yok',
                }[v.insulator_orientation] || v.insulator_orientation;
                return (
                  <div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                      <span className="badge badge-blue">{sLbl}</span>
                      <span className="badge badge-amber">{fLbl}</span>
                      <span className="badge badge-gray">İzolatör: {iLbl}</span>
                      {v.has_jumpers && <span className="badge badge-gray">Jumper var</span>}
                      <span className="badge badge-gray mono">%{v.confidence}</span>
                    </div>
                    {v.summary && <div className="muted">{v.summary}</div>}
                  </div>
                );
              })() : (
                <div className="muted">Arka planda görsel direk tipi analizi bekleniyor.</div>
              )}
              <PlateCheck plate={inspectPhoto.photo.scorecard?.plate} />
            </div>

            {inspectPhoto.photo.review_note && (
              <div
                style={{
                  marginBottom: 10,
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: 'var(--soft-bg)',
                  border: '1px solid var(--border)',
                  fontSize: 12.5,
                }}
              >
                <strong>İnceleme notu:</strong> {inspectPhoto.photo.review_note}
              </div>
            )}

            {isOwner && (
              <div style={{ borderTop: '1px solid var(--border, #dbe2ea)', paddingTop: 10, marginTop: 10 }}>
                {reviewError && <div className="form-error" style={{ marginBottom: 8 }}>{reviewError}</div>}
                <div className="field">
                  <label>İnceleme Notu</label>
                  <input
                    value={reviewNoteInput}
                    onChange={(e) => setReviewNoteInput(e.target.value)}
                    placeholder="Onay veya red gerekçesi…"
                  />
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={reviewBusy}
                    onClick={() => deletePhoto(inspectPhoto.photo.id)}
                  >
                    Fotoğrafı Sil
                  </button>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={reviewBusy}
                      onClick={() => handleReviewPhoto(inspectPhoto.photo.id, 'reject')}
                    >
                      {reviewBusy ? 'İşleniyor…' : 'Reddet'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-success"
                      disabled={reviewBusy}
                      onClick={() => handleReviewPhoto(inspectPhoto.photo.id, 'approve')}
                    >
                      {reviewBusy ? 'İşleniyor…' : 'Onayla'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* MODAL 3: ÇEVRİMDIŞI KUYRUK YÖNETİMİ */}
      {showOfflineModal && (
        <Modal
          title={`Çevrimdışı Kuyruk (${offlineQueue.length})`}
          onClose={() => setShowOfflineModal(false)}
        >
          <div>
            {offlineQueue.length === 0 ? (
              <div className="empty">Bekleyen çevrimdışı kayıt yok.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 360, overflowY: 'auto', marginBottom: 12 }}>
                {offlineQueue.map((item) => {
                  const kind = item.kind || 'photo';
                  const kindBadge =
                    kind === 'status'
                      ? { label: 'Durum', cls: 'badge-blue' }
                      : kind === 'request'
                        ? { label: 'Talep', cls: 'badge-amber' }
                        : { label: `Fotoğraf (${item.files?.length || 1})`, cls: 'badge-green' };
                  return (
                    <div
                      key={item.id}
                      style={{
                        border: item.lastError ? '1px solid #dc2626' : '1px solid var(--border, #dbe2ea)',
                        borderRadius: 8,
                        padding: '8px 12px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                          <span className={`badge ${kindBadge.cls}`} style={{ fontSize: 11 }}>
                            {kindBadge.label}
                          </span>
                          <b>{item.poleName || `D-${item.poleIdx}`}</b>
                          {item.stageLabel && <span className="muted">· {item.stageLabel}</span>}
                          {kind === 'request' && (
                            <span>
                              · <b>{item.itemName}</b> ({item.qty} {item.unit})
                            </span>
                          )}
                        </div>
                        {item.lastError && (
                          <div style={{ color: '#dc2626', fontSize: 11.5, marginTop: 2, fontWeight: 600 }}>
                            Hata: {item.lastError}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={async () => {
                          await removeOfflineSubmission(item.id);
                          await refreshOfflineQueue();
                        }}
                      >
                        Sil
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setShowOfflineModal(false)}>
                Kapat
              </button>
              {offlineQueue.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!isOnline || syncingOffline}
                  onClick={() => syncOfflineQueueNow(false)}
                >
                  {syncingOffline ? 'Gönderiliyor…' : isOnline ? 'Tümünü Gönder' : 'Şebeke Bekleniyor'}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* MODAL 4: DETAYLI TEİAŞ DİREK TERTİBATI */}
      {specModal && (() => {
        const teiasCalc = calcTeiasWeightClient(specModal.spec);
        return (
        <Modal
          title={`TEİAŞ Direk Tertibatı — ${specModal.pole.name}`}
          onClose={() => setSpecModal(null)}
        >
          <form onSubmit={submitPoleSpec}>
            {teiasCatalog.towers.length > 0 && (
              <div
                style={{
                  marginBottom: 12,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--soft-bg)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="field" style={{ marginBottom: teiasCalc ? 8 : 0 }}>
                  <label>Resmi TEİAŞ Direk Kataloğu (PA1 · 2FA1 · CPA · 3PA1 · 2PA1)</label>
                  <select
                    disabled={!isOwner}
                    value={teiasCalc?.row?.code || ''}
                    onChange={(e) => applyTeiasTowerSelection(e.target.value)}
                  >
                    <option value="">Katalogdan resmi TEİAŞ direk tipi seçin…</option>
                    {teiasCatalog.series.map((ser) => (
                      <optgroup key={ser.id} label={`${ser.name} (Onay: ${ser.approved_date})`}>
                        {teiasCatalog.towers
                          .filter((t) => t.series === ser.id)
                          .map((t) => (
                            <option key={t.code} value={t.code}>
                              {t.label}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                {teiasCalc && (
                  <div style={{ fontSize: 12, display: 'grid', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                      <span>
                        <strong>{teiasCalc.row.usage.role_tr}</strong> · Maks. Açı: <b>{teiasCalc.row.usage.max_angle_grad} Grad</b> · Ruling: {teiasCalc.row.usage.ruling_span_m} m
                      </span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                        Onaylı Ağırlık: {teiasCalc.totalKg.toLocaleString('tr-TR')} kg
                      </span>
                    </div>
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      Gövde ({teiasCalc.matchedExt >= 0 ? `+${teiasCalc.matchedExt}` : teiasCalc.matchedExt}m):{' '}
                      {teiasCalc.bodyKg.toLocaleString('tr-TR')} kg + 4 Ayak: {teiasCalc.legsKg.toLocaleString('tr-TR')} kg + 4×Stub:{' '}
                      {teiasCalc.stubsKg.toLocaleString('tr-TR')} kg · Ağırlık Menzili (Buz II/III/IV):{' '}
                      {teiasCalc.row.usage.weight_span_m.II}/{teiasCalc.row.usage.weight_span_m.III}/{teiasCalc.row.usage.weight_span_m.IV} m
                    </div>
                    {teiasCalc.weakWarn && (
                      <div style={{ color: '#dc2626', fontWeight: 600, fontSize: 11.5 }}>
                        Uyarı: {teiasCalc.row.code} direğinde TEİAŞ standardına göre zayıf zemin temeli uygulanmaz.
                      </div>
                    )}
                    {isOwner && Number(specModal.spec.steel_kg) !== teiasCalc.totalKg && (
                      <div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            setSpecModal((m) => ({
                              ...m,
                              spec: { ...m.spec, steel_kg: teiasCalc.totalKg, body_ext_m: teiasCalc.matchedExt },
                            }))
                          }
                        >
                          Onaylı Ağırlığı Uygula ({teiasCalc.totalKg.toLocaleString('tr-TR')} kg)
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="form-row">
              <div className="field">
                <label>Gerilim</label>
                <select
                  disabled={!isOwner}
                  value={specModal.spec.voltage_kv}
                  onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, voltage_kv: e.target.value } }))}
                >
                  <option value="154 kV">154 kV</option>
                  <option value="380 kV">380 kV</option>
                  <option value="34.5 kV">34.5 kV</option>
                </select>
              </div>
              <div className="field">
                <label>Devre Tipi</label>
                <select
                  disabled={!isOwner}
                  value={specModal.spec.circuit_type}
                  onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, circuit_type: e.target.value } }))}
                >
                  <option value="tek_devre">Tek Devre (3 Faz)</option>
                  <option value="cift_devre">Çift Devre (6 Faz)</option>
                </select>
              </div>
            </div>

            <div className="form-row">
              <div className="field">
                <label>Direk Tipi (PA/PB/KD/N/2FN…)</label>
                <input
                  disabled={!isOwner}
                  value={specModal.spec.tower_type}
                  onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, tower_type: e.target.value } }))}
                />
              </div>
              <div className="field">
                <label>Direk Fonksiyonu</label>
                <select
                  disabled={!isOwner}
                  value={specModal.spec.pole_function}
                  onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, pole_function: e.target.value } }))}
                >
                  <option value="tasiyici">Taşıyıcı</option>
                  <option value="durdurucu">Durdurucu</option>
                  <option value="kose_durdurucu">Köşe Durdurucu</option>
                  <option value="nihayet">Nihayet</option>
                  <option value="bransman">Branşman</option>
                  <option value="portal">Portal</option>
                </select>
              </div>
            </div>

            <div className="form-row">
              <div className="field">
                <label>Gövde Yapısı</label>
                <select
                  disabled={!isOwner}
                  value={specModal.spec.structure_type}
                  onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, structure_type: e.target.value } }))}
                >
                  <option value="lattice_steel">Kafes Çelik</option>
                  <option value="concrete">Beton</option>
                  <option value="monopole">Poligonal Çelik</option>
                  <option value="portal">Portal</option>
                </select>
              </div>
              <div className="field">
                <label>Gövde Uzatması (m) / Bacaklar</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    disabled={!isOwner}
                    type="number"
                    step="0.5"
                    style={{ width: 80 }}
                    value={specModal.spec.body_ext_m}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, body_ext_m: Number(e.target.value) } }))}
                  />
                  <input
                    disabled={!isOwner}
                    value={specModal.spec.leg_ext}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, leg_ext: e.target.value } }))}
                    placeholder="A:0 / B:+1.5 / C:0 / D:0"
                  />
                </div>
              </div>
            </div>

            <div className="form-row">
              <div className="field">
                <label>TEİAŞ Zemin / Temel Sınıfı</label>
                <select
                  disabled={!isOwner}
                  value={specModal.spec.soil_class}
                  onChange={(e) => {
                    const soil = e.target.value;
                    setSpecModal((m) => {
                      const next = { ...m.spec, soil_class: soil };
                      const c = calcTeiasWeightClient(next);
                      if (c) next.steel_kg = c.totalKg;
                      return { ...m, spec: next };
                    });
                  }}
                >
                  <option value="iyi_zemin">İyi Zemin</option>
                  <option value="normal_zemin">Normal Zemin</option>
                  <option value="zayif_zemin">Zayıf Zemin</option>
                  <option value="kaya_zemin">Kaya Zemin (Kırıcılı)</option>
                  <option value="mikro_kazik">Mikro Kazık Temeli</option>
                  <option value="radye">Radye Temel (CPA Serisi)</option>
                </select>
              </div>
              <div className="field">
                <label>Temel Tipi</label>
                <select
                  disabled={!isOwner}
                  value={specModal.spec.foundation_type}
                  onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, foundation_type: e.target.value } }))}
                >
                  <option value="pabuclu">Pabuçlu / V-Blok</option>
                  <option value="blok_beton">Blok Beton</option>
                  <option value="radye">Radye Temel</option>
                  <option value="kazikli">Mikro Kazık / Fore Kazık</option>
                  <option value="ankrajli">Kaya Ankrajlı</option>
                </select>
              </div>
            </div>

            <div className="form-row">
              <div className="field">
                <label>Kazı (m³) · Beton (m³)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    disabled={!isOwner}
                    type="number"
                    step="0.1"
                    value={specModal.spec.excavation_m3}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, excavation_m3: Number(e.target.value) } }))}
                  />
                  <input
                    disabled={!isOwner}
                    type="number"
                    step="0.1"
                    value={specModal.spec.concrete_m3}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, concrete_m3: Number(e.target.value) } }))}
                  />
                </div>
              </div>
              <div className="field">
                <label>Temel Demiri (kg) · Direk Çeliği (kg)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    disabled={!isOwner}
                    type="number"
                    value={specModal.spec.rebar_kg}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, rebar_kg: Number(e.target.value) } }))}
                  />
                  <input
                    disabled={!isOwner}
                    type="number"
                    value={specModal.spec.steel_kg}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, steel_kg: Number(e.target.value) } }))}
                  />
                </div>
              </div>
            </div>

            <div className="form-row">
              <div className="field">
                <label>İzolatör Tertibatı &amp; Takım Adedi</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <select
                    disabled={!isOwner}
                    value={specModal.spec.insulator_arrangement}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, insulator_arrangement: e.target.value } }))}
                  >
                    <option value="tek_aski">Tek Askı</option>
                    <option value="cift_aski">Çift Askı</option>
                    <option value="tek_gergi">Tek Gergi</option>
                    <option value="cift_gergi">Çift Gergi</option>
                  </select>
                  <input
                    disabled={!isOwner}
                    type="number"
                    style={{ width: 72 }}
                    value={specModal.spec.insulator_count}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, insulator_count: Number(e.target.value) } }))}
                  />
                </div>
              </div>
              <div className="field">
                <label>İletken &amp; Açıklık (m) &amp; Demet</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    disabled={!isOwner}
                    value={specModal.spec.conductor_type}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, conductor_type: e.target.value } }))}
                  />
                  <input
                    disabled={!isOwner}
                    type="number"
                    style={{ width: 78 }}
                    value={specModal.spec.span_m}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, span_m: Number(e.target.value) } }))}
                    title="Açıklık (m)"
                  />
                  <input
                    disabled={!isOwner}
                    type="number"
                    min={1}
                    max={4}
                    style={{ width: 54 }}
                    value={specModal.spec.bundle_count}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, bundle_count: Number(e.target.value) } }))}
                    title="Demet sayısı"
                  />
                </div>
              </div>
            </div>

            <div className="form-row">
              <div className="field">
                <label>Hırdavat Takımı / OPGW</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    disabled={!isOwner}
                    value={specModal.spec.hardware_set}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, hardware_set: e.target.value } }))}
                  />
                  <input
                    disabled={!isOwner}
                    style={{ width: 140 }}
                    value={specModal.spec.opgw_type}
                    onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, opgw_type: e.target.value } }))}
                  />
                </div>
              </div>
              <div className="field">
                <label>Topraklama &amp; Aksesuarlar</label>
                <input
                  disabled={!isOwner}
                  value={specModal.spec.accessories}
                  onChange={(e) => setSpecModal((m) => ({ ...m, spec: { ...m.spec, accessories: e.target.value } }))}
                  placeholder="İkaz Küresi, Kuşkonmaz, Levha…"
                />
              </div>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setSpecModal(null)}>Kapat</button>
              {isOwner && (
                <button type="submit" className="btn btn-accent" disabled={specSaving}>
                  {specSaving ? 'Kaydediliyor…' : 'Tertibatı Kaydet'}
                </button>
              )}
            </div>
          </form>
        </Modal>
        );
      })()}

      {/* MODAL 5: ANA KULLANICI MASTER KEY FAIL-SAFE GERİ ALMA */}
      {overrideModal && (
        <Modal
          title={`Master Key Müdahale — ${overrideModal.pole.name}`}
          onClose={() => setOverrideModal(null)}
        >
          <form onSubmit={submitMasterOverride}>
            <div className="notice-banner" style={{ marginBottom: 12, fontSize: 12.5 }}>
              Son kilitli aşama (<strong>{overrideModal.lastLock.stage}</strong> · kilitleyen:{' '}
              <strong>{overrideModal.lastLock.locked_by_name}</strong>) geri alınacak ve günlük hakediş
              defterine silinmeden <strong>eksi ters kayıt</strong> işlenecektir.
            </div>
            {overrideErr && <div className="form-error">{overrideErr}</div>}
            <div className="field">
              <label>Master Key *</label>
              <input
                type="password"
                value={overrideKey}
                onChange={(e) => setOverrideKey(e.target.value)}
                required
                autoFocus
                placeholder="Ana kullanıcı Master Key şifresi"
              />
            </div>
            <div className="field">
              <label>Müdahale Gerekçesi (Denetim izine yazılır) *</label>
              <input
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                required
                minLength={5}
                placeholder="Örn: Yanlış direk işaretlendi, düzeltme kaydı açılıyor"
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setOverrideModal(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-danger" disabled={overrideBusy}>
                {overrideBusy ? 'İşleniyor…' : 'Master Key ile Geri Al'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL 6: MONTAJ 5 ALT AŞAMA DETAYI */}
      {erectionModalIdx != null && ledgerPolesByIdx[erectionModalIdx] && (() => {
        const lp = ledgerPolesByIdx[erectionModalIdx];
        const er = lp.erection_sub;
        const steelTon = (Number(lp.spec?.steel_kg || 0) / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 3 });
        return (
          <Modal
            title={`${sectorTpl?.stage_labels?.erection || 'Direk Montaj'} Detayı — ${lp.name} (%${er.progress_pct})`}
            onClose={() => setErectionModalIdx(null)}
          >
            <div style={{ marginBottom: 12, fontSize: 12.5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                <span>
                  Tip: <strong>{lp.spec?.tower_type}</strong> ({lp.spec?.voltage_kv}) · Onaylı Çelik:{' '}
                  <strong>{steelTon} ton</strong>
                </span>
                <span className={`badge ${er.is_complete ? 'badge-green' : 'badge-amber'}`}>
                  {er.is_complete ? 'Montaj %100 Kilitli' : `İlerleme %${er.progress_pct}`}
                </span>
              </div>
              <div className="progress-track mini">
                <div className="progress-fill" style={{ width: `${er.progress_pct}%` }} />
              </div>
            </div>

            <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
              {(er.steps || []).map((st, idx) => {
                const isNext = !st.done && er.next_sub?.key === st.key;
                const stepTon = ((Number(lp.spec?.steel_kg || 0) / 1000) * (st.weight_pct / 100)).toLocaleString('tr-TR', {
                  maximumFractionDigits: 3,
                });
                return (
                  <div
                    key={st.key}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: `1px solid ${st.done ? 'var(--green)' : isNext ? 'var(--accent)' : 'var(--border)'}`,
                      background: st.done ? 'var(--best-bg)' : 'var(--soft-bg)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div>
                        <strong>
                          {idx + 1}. {st.label} (%{st.weight_pct})
                        </strong>
                        <div className="muted" style={{ fontSize: 11.5 }}>{st.desc}</div>
                      </div>
                      <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                        <div>{stepTon} ton</div>
                        <div className="muted">{Number(st.amount || 0).toLocaleString('tr-TR', { maximumFractionDigits: 0 })} TL</div>
                      </div>
                    </div>
                    {st.done && st.lock && (
                      <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
                        Kilitli · <strong>{st.lock.locked_by_name}</strong> ·{' '}
                        {new Date(st.lock.locked_at).toLocaleString('tr-TR')}
                        {st.lock.note ? ` · Not: ${st.lock.note}` : ''}
                      </div>
                    )}
                    {isNext && (
                      <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <input
                          style={{ flex: 1, minWidth: 180 }}
                          value={erectionNote}
                          onChange={(e) => setErectionNote(e.target.value)}
                          placeholder="Ekip / vinç / tork anahtarı notu (opsiyonel)…"
                        />
                        <button
                          type="button"
                          className="btn btn-sm btn-soft-accent"
                          disabled={!lp.can_advance || advancingIdx === lp.idx}
                          onClick={() => advancePoleStage(lp, erectionNote)}
                        >
                          {advancingIdx === lp.idx ? 'Kilitleniyor…' : `Adım ${idx + 1} Kilitle`}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {!lp.can_advance && lp.next_stage === 'erection' && lp.block_reason && (
              <div className="form-error" style={{ marginBottom: 10, fontSize: 12 }}>
                {lp.block_reason}
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setErectionModalIdx(null)}>
                Kapat
              </button>
            </div>
          </Modal>
        );
      })()}

      {!data && !busy && (
        <div className="empty">Bu projede gösterilecek veri yok.</div>
      )}
    </div>
  );
}
