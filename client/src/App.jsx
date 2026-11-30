import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Briefcase,
  Building2,
  Calculator,
  ChevronDown,
  ClipboardList,
  Compass,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  FolderPlus,
  HardHat,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Map,
  MapPin,
  Menu,
  Moon,
  Package,
  Receipt,
  Scale,
  Search,
  Sun,
  TrendingUp,
  Users as UsersIcon,
  Warehouse,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './AuthContext';
import { api } from './api';
import Modal from './components/Modal';
import Dashboard from './pages/Dashboard';
import Portfolyo from './pages/Portfolyo';
import Projects from './pages/Projects';
import Materials from './pages/Materials';
import Suppliers from './pages/Suppliers';
import Quotes from './pages/Quotes';
import Users from './pages/Users';
import WorkTracking from './pages/WorkTracking';
import Login from './pages/Login';
import SupplierMaterials from './pages/SupplierMaterials';
import SupplierQuotes from './pages/SupplierQuotes';
import QuoteUpload from './pages/QuoteUpload';
import ProgressPayments from './pages/ProgressPayments';
import DailyReports from './pages/DailyReports';
import DocumentKmz from './pages/DocumentKmz';
import Kesif from './pages/Kesif';
import Saha from './pages/Saha';
import Kamulastirma from './pages/Kamulastirma';
import Depo from './pages/Depo';
import Planlama from './pages/Planlama';
import FiyatFarki from './pages/FiyatFarki';
import Isg from './pages/Isg';
import Dokumanlar from './pages/Dokumanlar';

const OWNER_DOMAINS = [
  {
    id: 'genel',
    label: 'Genel',
    icon: LayoutDashboard,
    items: [
      { to: '/', label: 'Genel bakış', icon: LayoutDashboard, end: true },
      { to: '/portfoy', label: 'Portföy', icon: Briefcase },
      { to: '/projeler', label: 'Projeler', icon: FolderPlus },
    ],
  },
  {
    id: 'saha',
    label: 'Saha',
    icon: MapPin,
    items: [
      { to: '/saha', label: 'Saha ve direkler', icon: MapPin },
      { to: '/is-takibi', label: 'İş takibi ve güzergah', icon: Activity },
      { to: '/planlama', label: 'Plan ve gerçekleşme', icon: TrendingUp },
      { to: '/gunluk-raporlar', label: 'Günlük raporlar', icon: ClipboardList },
      { to: '/isg', label: 'İSG', icon: HardHat },
    ],
  },
  {
    id: 'maliyet',
    label: 'Maliyet',
    icon: Receipt,
    items: [
      { to: '/kesif', label: 'Keşif', icon: Calculator },
      { to: '/hakedisler', label: 'Hakediş yönetimi', icon: Receipt },
      { to: '/fiyat-farki', label: 'Fiyat farkı', icon: Scale },
      { to: '/kamulastirma', label: 'Kamulaştırma', icon: Map },
    ],
  },
  {
    id: 'tedarik',
    label: 'Tedarik',
    icon: Package,
    items: [
      { to: '/malzemeler', label: 'Malzeme listesi', icon: Package },
      { to: '/depo', label: 'Depo ve stok', icon: Warehouse },
      { to: '/saticilar', label: 'Satıcılar', icon: Building2 },
      { to: '/teklifler', label: 'Teklif karşılaştırma', icon: FileSpreadsheet },
    ],
  },
  {
    id: 'yonetim',
    label: 'Yönetim',
    icon: FolderOpen,
    items: [
      { to: '/belge-kmz', label: 'Belge → KMZ', icon: Compass },
      { to: '/dokumanlar', label: 'Dokümanlar', icon: FolderOpen },
      { to: '/kullanicilar', label: 'Kullanıcılar', icon: UsersIcon },
    ],
  },
];

const FIELD_ITEMS = [
  { to: '/saha', label: 'Saha ve direk takibi', icon: MapPin },
  { to: '/gunluk-raporlar', label: 'Günlük raporlar', icon: ClipboardList },
  { to: '/isg', label: 'İSG ve toolbox', icon: HardHat },
];

const SUPPLIER_ITEMS = [
  { to: '/malzemeler', label: 'Açık malzemeler', icon: Package },
  { to: '/tekliflerim', label: 'Tekliflerim', icon: FileText },
];

export function PtypMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3L6.5 21M12 3L17.5 21M5 9.5H19M7 14.5H17" />
      </svg>
    </span>
  );
}

function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('ptyp_theme') || 'light';
    } catch {
      return 'light';
    }
  });
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('ptyp_theme', theme);
    } catch {
      /* yok say */
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))];
}

function getInitials(name) {
  const parts = String(name || 'U').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

function matchPath(pathname, item) {
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(item.to + '/');
}

function CommandPalette({ open, onClose, items }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    if (!q) return items;
    return items.filter(
      (it) =>
        it.label.toLocaleLowerCase('tr-TR').includes(q) ||
        it.group.toLocaleLowerCase('tr-TR').includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  function selectItem(it) {
    if (!it) return;
    navigate(it.to);
    onClose();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      selectItem(filtered[activeIdx]);
    }
  }

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cmd-modal" role="dialog" aria-modal="true" aria-label="Hızlı geçiş">
        <div className="cmd-input-row">
          <Search size={16} strokeWidth={1.75} className="cmd-search-ico" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Sayfa veya modül ara…"
            aria-label="Sayfa veya modül ara"
          />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div className="cmd-list">
          {filtered.length === 0 ? (
            <div className="cmd-empty">Eşleşen sayfa bulunamadı</div>
          ) : (
            filtered.map((it, idx) => {
              const Icon = it.icon;
              return (
                <button
                  key={it.to}
                  type="button"
                  className={`cmd-item ${idx === activeIdx ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => selectItem(it)}
                >
                  <span className="cmd-item-left">
                    <Icon size={16} strokeWidth={1.6} />
                    <span>{it.label}</span>
                  </span>
                  <span className="cmd-item-group">{it.group}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function AppNavigation({ menuOpen, setMenuOpen, installPrompt, onInstallApp }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isOwner = user.role === 'owner';
  const isField = user.role === 'field';
  const [theme, toggleTheme] = useTheme();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState(null);
  const [pwBusy, setPwBusy] = useState(false);
  const userMenuRef = useRef(null);

  const activeDomain = useMemo(() => {
    if (!isOwner) return null;
    return (
      OWNER_DOMAINS.find((d) => d.items.some((it) => matchPath(location.pathname, it))) ||
      OWNER_DOMAINS[0]
    );
  }, [isOwner, location.pathname]);

  const flatItems = useMemo(() => {
    if (isOwner) {
      return OWNER_DOMAINS.flatMap((d) => d.items.map((it) => ({ ...it, group: d.label })));
    }
    if (isField) {
      return FIELD_ITEMS.map((it) => ({ ...it, group: 'Saha operasyon' }));
    }
    return SUPPLIER_ITEMS.map((it) => ({ ...it, group: 'Tedarikçi portalı' }));
  }, [isOwner, isField]);

  useEffect(() => {
    setMenuOpen(false);
    setUserMenuOpen(false);
  }, [location.pathname, setMenuOpen]);

  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!userMenuOpen) return;
    function onDocClick(e) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setUserMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [userMenuOpen]);

  async function submitPw(e) {
    e.preventDefault();
    setPwBusy(true);
    setPwMsg(null);
    try {
      await api.post('/api/auth/change-password', { old_password: oldPw, new_password: newPw });
      setPwOpen(false);
      setOldPw('');
      setNewPw('');
    } catch (err) {
      setPwMsg(err.message);
    } finally {
      setPwBusy(false);
    }
  }

  const displayName = user.display_name || user.username;
  const roleLabel = isOwner ? 'İş sahibi' : isField ? 'Saha ekibi' : 'Satıcı';
  const homePath = isOwner ? '/' : isField ? '/saha' : '/malzemeler';

  return (
    <>
      <header className="app-header">
        <div className="app-topbar-inner">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Menüyü aç veya kapat"
            >
              {menuOpen ? <X size={18} strokeWidth={1.75} /> : <Menu size={18} strokeWidth={1.75} />}
            </button>
            <Link to={homePath} className="topbar-brand">
              <PtypMark />
              <span className="topbar-wordmark">PTYP</span>
            </Link>
          </div>

          <nav className="topbar-nav" aria-label="Ana navigasyon">
            {isOwner ? (
              <div className="domain-switch">
                {OWNER_DOMAINS.map((domain) => {
                  const Icon = domain.icon;
                  const isActive = activeDomain?.id === domain.id;
                  return (
                    <button
                      key={domain.id}
                      type="button"
                      className={`domain-btn ${isActive ? 'active' : ''}`}
                      onClick={() => navigate(domain.items[0].to)}
                    >
                      <Icon size={15} strokeWidth={1.75} />
                      <span>{domain.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="domain-switch">
                {(isField ? FIELD_ITEMS : SUPPLIER_ITEMS).map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) => `domain-btn ${isActive ? 'active' : ''}`}
                    >
                      <Icon size={15} strokeWidth={1.75} />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            )}
          </nav>

          <div className="topbar-right">
            <button
              type="button"
              className="cmd-trigger"
              onClick={() => setCmdOpen(true)}
              title="Hızlı geçiş (Ctrl+K)"
            >
              <Search size={15} strokeWidth={1.75} />
              <span className="cmd-trigger-text">Hızlı geçiş</span>
              <kbd className="kbd">Ctrl K</kbd>
            </button>

            <button
              type="button"
              className="topbar-icon-btn"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Açık tema' : 'Koyu tema'}
              aria-label={theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
            >
              {theme === 'dark' ? <Sun size={16} strokeWidth={1.75} /> : <Moon size={16} strokeWidth={1.75} />}
            </button>

            <div className="user-menu-wrap" ref={userMenuRef}>
              <button
                type="button"
                className={`user-trigger ${userMenuOpen ? 'open' : ''}`}
                onClick={() => setUserMenuOpen((v) => !v)}
                aria-expanded={userMenuOpen}
              >
                <span className="user-avatar">
                  {getInitials(displayName)}
                  <span className="user-avatar-dot status-dot ok" />
                </span>
                <span className="user-trigger-name">{displayName}</span>
                <ChevronDown size={14} strokeWidth={1.75} className="user-chevron" />
              </button>

              {userMenuOpen && (
                <div className="user-popover" role="menu">
                  <div className="user-popover-head">
                    <div className="user-popover-name">{displayName}</div>
                    <div className="user-popover-role">{roleLabel}</div>
                  </div>
                  <div className="user-popover-list">
                    {installPrompt && (
                      <button
                        type="button"
                        className="user-popover-item"
                        onClick={() => {
                          setUserMenuOpen(false);
                          onInstallApp();
                        }}
                      >
                        <Download size={15} strokeWidth={1.75} />
                        <span>Masaüstüne kur</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="user-popover-item"
                      onClick={() => {
                        setUserMenuOpen(false);
                        setOldPw('');
                        setNewPw('');
                        setPwMsg(null);
                        setPwOpen(true);
                      }}
                    >
                      <KeyRound size={15} strokeWidth={1.75} />
                      <span>Şifre değiştir</span>
                    </button>
                    <button
                      type="button"
                      className="user-popover-item danger"
                      onClick={() => {
                        setUserMenuOpen(false);
                        logout();
                        navigate('/login');
                      }}
                    >
                      <LogOut size={15} strokeWidth={1.75} />
                      <span>Çıkış yap</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {isOwner && activeDomain && (
          <div className="app-subnav">
            <nav className="app-subnav-inner" aria-label={`${activeDomain.label} alt menü`}>
              {activeDomain.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => `subnav-link ${isActive ? 'active' : ''}`}
                  >
                    <Icon size={15} strokeWidth={1.75} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>
        )}
      </header>

      {menuOpen && <div className="drawer-backdrop" onClick={() => setMenuOpen(false)} />}

      <aside className={`mobile-drawer ${menuOpen ? 'open' : ''}`} aria-label="Mobil menü">
        <div className="drawer-head">
          <div className="topbar-brand">
            <PtypMark />
            <div>
              <div className="topbar-wordmark">PTYP</div>
              <div className="drawer-sub">{roleLabel}</div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setMenuOpen(false)}
            aria-label="Menüyü kapat"
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        <nav className="drawer-nav">
          {isOwner ? (
            OWNER_DOMAINS.map((domain) => (
              <div key={domain.id} className="drawer-group">
                <div className="drawer-group-title">{domain.label}</div>
                {domain.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) => `drawer-link ${isActive ? 'active' : ''}`}
                    >
                      <Icon size={16} strokeWidth={1.6} />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            ))
          ) : (
            <div className="drawer-group">
              <div className="drawer-group-title">{isField ? 'Saha operasyon' : 'Tedarikçi portalı'}</div>
              {(isField ? FIELD_ITEMS : SUPPLIER_ITEMS).map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) => `drawer-link ${isActive ? 'active' : ''}`}
                  >
                    <Icon size={16} strokeWidth={1.6} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          )}
        </nav>

        <div className="drawer-foot">
          <div className="drawer-user">
            <span className="user-avatar">{getInitials(displayName)}</span>
            <div>
              <div className="drawer-user-name">{displayName}</div>
              <div className="drawer-user-role">{roleLabel}</div>
            </div>
          </div>
          <div className="drawer-foot-actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setMenuOpen(false);
                setOldPw('');
                setNewPw('');
                setPwMsg(null);
                setPwOpen(true);
              }}
            >
              <KeyRound size={14} strokeWidth={1.75} />
              <span>Şifre</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setMenuOpen(false);
                logout();
                navigate('/login');
              }}
            >
              <LogOut size={14} strokeWidth={1.75} />
              <span>Çıkış</span>
            </button>
          </div>
        </div>
      </aside>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} items={flatItems} />

      {pwOpen && (
        <Modal title="Şifre değiştir" onClose={() => setPwOpen(false)}>
          <form onSubmit={submitPw}>
            {pwMsg && <div className="form-error">{pwMsg}</div>}
            <div className="field">
              <label>Mevcut şifre *</label>
              <input
                type="password"
                value={oldPw}
                onChange={(e) => setOldPw(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="field">
              <label>Yeni şifre (en az 6 karakter) *</label>
              <input
                type="password"
                minLength={6}
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                required
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setPwOpen(false)}>
                Vazgeç
              </button>
              <button type="submit" className="btn btn-primary" disabled={pwBusy}>
                {pwBusy ? 'Kaydediliyor…' : 'Güncelle'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

function Shell() {
  const { user, ready } = useAuth();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [installPrompt, setInstallPrompt] = useState(null);
  const [demoMode, setDemoMode] = useState(false);

  useEffect(() => {
    api
      .get('/api/auth/mode')
      .then((m) => setDemoMode(Boolean(m?.demo_mode)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function handleInstallApp() {
    if (!installPrompt) return;
    installPrompt.prompt();
    try {
      await installPrompt.userChoice;
    } catch {
      /* yok say */
    }
    setInstallPrompt(null);
  }

  if (!ready) return <div className="loading-screen">Yükleniyor…</div>;

  const isLogin = location.pathname === '/login';
  const isPublic = location.pathname === '/teklif-yukle';
  const loc = location.pathname + location.search;
  if (!user && !isLogin && !isPublic) {
    try {
      if (loc !== '/login') sessionStorage.setItem('ptyp_after_login', loc);
    } catch {
      /* yok say */
    }
    return <Navigate to="/login" replace />;
  }
  if (user && (isLogin || isPublic)) {
    let after = null;
    try {
      after = sessionStorage.getItem('ptyp_after_login');
      sessionStorage.removeItem('ptyp_after_login');
    } catch {
      /* yok say */
    }
    const target =
      after && after !== '/login'
        ? after
        : user.role === 'owner'
          ? '/'
          : user.role === 'field'
            ? '/saha'
            : '/malzemeler';
    return <Navigate to={target} replace />;
  }

  return (
    <div className={isLogin || isPublic ? 'layout-login' : 'layout'}>
      {!isLogin && !isPublic && (
        <AppNavigation
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          installPrompt={installPrompt}
          onInstallApp={handleInstallApp}
        />
      )}
      <main className={isLogin || isPublic ? 'main-login' : 'main'}>
        {demoMode && !isLogin && !isPublic && (
          <div className="notice-banner" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="status-dot amber" />
            <span>
              <strong>Demo ortamı</strong> — örnek verilerle inceliyorsunuz; burada yapılan işlemler canlı sistemi etkilemez
            </span>
          </div>
        )}
        {!isOnline && !isLogin && !isPublic && (
          <div className="notice-banner" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="status-dot amber" />
            <span>Çevrimdışı mod — önbellekteki veriler gösteriliyor</span>
          </div>
        )}
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/teklif-yukle" element={<QuoteUpload />} />
          {user && user.role === 'owner' ? (
            <>
              <Route path="/" element={<Dashboard />} />
              <Route path="/portfoy" element={<Portfolyo />} />
              <Route path="/projeler" element={<Projects />} />
              <Route path="/malzemeler" element={<Materials />} />
              <Route path="/saticilar" element={<Suppliers />} />
              <Route path="/teklifler" element={<Quotes />} />
              <Route path="/is-takibi" element={<WorkTracking />} />
              <Route path="/guzergah" element={<Navigate to="/is-takibi" replace />} />
              <Route path="/kamulastirma" element={<Kamulastirma />} />
              <Route path="/planlama" element={<Planlama />} />
              <Route path="/depo" element={<Depo />} />
              <Route path="/hakedisler" element={<ProgressPayments />} />
              <Route path="/fiyat-farki" element={<FiyatFarki />} />
              <Route path="/kesif" element={<Kesif />} />
              <Route path="/saha" element={<Saha />} />
              <Route path="/saha/direk/:proje/:direk" element={<Saha />} />
              <Route path="/gunluk-raporlar" element={<DailyReports />} />
              <Route path="/isg" element={<Isg />} />
              <Route path="/dokumanlar" element={<Dokumanlar />} />
              <Route path="/belge-kmz" element={<DocumentKmz />} />
              <Route path="/kullanicilar" element={<Users />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </>
          ) : user && user.role === 'field' ? (
            <>
              <Route path="/saha" element={<Saha />} />
              <Route path="/saha/direk/:proje/:direk" element={<Saha />} />
              <Route path="/gunluk-raporlar" element={<DailyReports />} />
              <Route path="/isg" element={<Isg />} />
              <Route path="*" element={<Navigate to="/saha" replace />} />
            </>
          ) : (
            <>
              <Route path="/" element={<Navigate to="/malzemeler" replace />} />
              <Route path="/malzemeler" element={<SupplierMaterials />} />
              <Route path="/tekliflerim" element={<SupplierQuotes />} />
              <Route path="*" element={<Navigate to="/malzemeler" replace />} />
            </>
          )}
        </Routes>
      </main>
      {!isLogin && !isPublic && user && (user.role === 'field' || user.role === 'owner') && (
        <nav className="mobile-bottom-nav" aria-label="Mobil hızlı menü">
          {user.role === 'owner' && (
            <NavLink to="/" end className={({ isActive }) => (isActive ? 'mb-item active' : 'mb-item')}>
              <LayoutDashboard size={18} strokeWidth={1.6} />
              <span>Özet</span>
            </NavLink>
          )}
          <NavLink to="/saha" className={({ isActive }) => (isActive ? 'mb-item active' : 'mb-item')}>
            <MapPin size={18} strokeWidth={1.6} />
            <span>Saha</span>
          </NavLink>
          <NavLink to="/gunluk-raporlar" className={({ isActive }) => (isActive ? 'mb-item active' : 'mb-item')}>
            <ClipboardList size={18} strokeWidth={1.6} />
            <span>Günlük</span>
          </NavLink>
          <NavLink to="/isg" className={({ isActive }) => (isActive ? 'mb-item active' : 'mb-item')}>
            <HardHat size={18} strokeWidth={1.6} />
            <span>İSG</span>
          </NavLink>
          {user.role === 'owner' && (
            <NavLink to="/hakedisler" className={({ isActive }) => (isActive ? 'mb-item active' : 'mb-item')}>
              <Receipt size={18} strokeWidth={1.6} />
              <span>Hakediş</span>
            </NavLink>
          )}
          <button
            type="button"
            className={`mb-item ${menuOpen ? 'active' : ''}`}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <Menu size={18} strokeWidth={1.6} />
            <span>Menü</span>
          </button>
        </nav>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}
