// Uygulama içi bildirim merkezi: zil + açılır panel. 2 dakikada bir yenilenir.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, RefreshCw, X } from 'lucide-react';
import { api } from '../api';

const POLL_MS = 2 * 60 * 1000;
const SEVERITY = {
  critical: { label: 'Kritik', cls: 'badge-red' },
  warning: { label: 'Uyarı', cls: 'badge-amber' },
  info: { label: 'Bilgi', cls: 'badge-blue' },
};

export default function NotificationBell({ className = 'topbar-icon-btn', showLabel = false, canRefresh = false }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ items: [], unread: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const panelRef = useRef(null);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      setData(await api.get('/api/notifications'));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    load();
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    const onDoc = (e) => panelRef.current && !panelRef.current.contains(e.target) && setOpen(false);
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDoc);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDoc);
    };
  }, [open, load]);

  async function openItem(n) {
    if (!n.read) api.post(`/api/notifications/${n.id}/read`, {}).catch(() => {});
    setOpen(false);
    setData((d) => ({
      items: d.items.map((x) => (x.id === n.id ? { ...x, read: true } : x)),
      unread: Math.max(0, d.unread - (n.read ? 0 : 1)),
    }));
    if (n.link) navigate(n.link);
  }

  async function markAll() {
    await api.post('/api/notifications/read-all', {}).catch(() => {});
    load();
  }

  async function refresh() {
    setBusy(true);
    try {
      await api.post('/api/notifications/refresh', {});
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const label = data.unread ? `Bildirimler (${data.unread} okunmamış)` : 'Bildirimler';

  return (
    <>
      <button
        type="button"
        className={`${className} notif-bell-btn`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Bell size={16} strokeWidth={1.75} aria-hidden="true" />
        {showLabel && <span className="sidebar-cmd-text">Bildirimler</span>}
        {data.unread > 0 && <span className="notif-count">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>

      {open && (
        <div className="notif-panel" ref={panelRef} role="dialog" aria-label="Bildirimler">
          <div className="notif-panel-head">
            <strong>Bildirimler</strong>
            <div className="notif-panel-actions">
              {canRefresh && (
                <button type="button" className="btn btn-sm" onClick={refresh} disabled={busy} title="Kuralları şimdi yeniden değerlendir">
                  <RefreshCw size={14} strokeWidth={1.75} className={busy ? 'spin' : ''} />
                </button>
              )}
              {data.unread > 0 && (
                <button type="button" className="btn btn-sm" onClick={markAll} title="Tümünü okundu say">
                  <CheckCheck size={14} strokeWidth={1.75} />
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setOpen(false)} aria-label="Kapat">
                <X size={14} strokeWidth={1.75} />
              </button>
            </div>
          </div>
          {error && <div className="notif-empty">{error}</div>}
          {!error && data.items.length === 0 && <div className="notif-empty">Açık uyarı yok. Her şey yolunda görünüyor.</div>}
          <ul className="notif-list">
            {data.items.map((n) => {
              const sev = SEVERITY[n.severity] || SEVERITY.info;
              return (
                <li key={n.id}>
                  <button type="button" className={`notif-item ${n.read ? '' : 'unread'}`} onClick={() => openItem(n)}>
                    <span className={`badge ${sev.cls}`}>{sev.label}</span>
                    <span className="notif-text">
                      <span className="notif-title">{n.title}</span>
                      <span className="notif-body">{n.body}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
