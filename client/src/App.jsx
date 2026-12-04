import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Handshake,
  PiggyBank,
  Sparkles,
  ShieldCheck,
  Briefcase,
  Building2,
  Calculator,
  CheckCircle2,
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
  MonitorX,
  Map,
  MapPin,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Scale,
  Search,
  Sun,
  TrendingUp,
  Truck,
  UserCheck,
  Users as UsersIcon,
  FileBarChart2,
  Warehouse,
  X,
  Zap,
} from 'lucide-react';
import { AuthProvider, useAuth } from './AuthContext';
import { api, setToken } from './api';
import { useSectorOptions, useWorkspace } from './utils';
import Modal from './components/Modal';
import NotificationBell from './components/NotificationBell';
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
import Invoices from './pages/Invoices';
import SupplierInvoices from './pages/SupplierInvoices';
import SupplierProfile from './pages/SupplierProfile';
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
import Taseronlar from './pages/Taseronlar';
import TaseronPortal from './pages/TaseronPortal';
import Maliyet from './pages/Maliyet';
import Denetim from './pages/Denetim';
import Asistan from './pages/Asistan';
import { useInstanceMode } from './instanceMode';
import GesResOverview from './pages/ges-res/GesResOverview';
import GesResField from './pages/ges-res/GesResField';
import GesResMap from './pages/ges-res/GesResMap';
import GesResHakedis from './pages/ges-res/GesResHakedis';
import GesResCommissioning from './pages/ges-res/GesResCommissioning';
import MakineParki from './pages/MakineParki';
import Puantaj from './pages/Puantaj';
import YoneticiRaporu from './pages/YoneticiRaporu';

const OWNER_GROUPS = [
  {
    id: 'genel',
    label: 'Genel',
    items: [
      { to: '/', label: 'Genel bakış', icon: LayoutDashboard, end: true },
      { to: '/portfoy', label: 'Portföy', icon: Briefcase },
      { to: '/projeler', label: 'Projeler', icon: FolderPlus },
      { to: '/yonetici-raporu', label: 'Yönetici raporu', icon: FileBarChart2 },
      { to: '/asistan', label: 'Asistan', icon: Sparkles },
    ],
  },
  {
    id: 'saha',
    label: 'Saha ve ilerleme',
    items: [
      { to: '/saha', label: 'Saha ve direkler', icon: MapPin },
      { to: '/is-takibi', label: 'İş takibi ve güzergah', icon: Activity },
      { to: '/planlama', label: 'Plan ve gerçekleşme', icon: TrendingUp },
      { to: '/gunluk-raporlar', label: 'Günlük raporlar', icon: ClipboardList },
      { to: '/puantaj', label: 'Personel puantajı', icon: UserCheck },
      { to: '/makine-parki', label: 'Makine parkı', icon: Truck },
      { to: '/isg', label: 'İSG', icon: HardHat },
    ],
  },
  {
    id: 'maliyet',
    label: 'Maliyet ve hakediş',
    items: [
      { to: '/kesif', label: 'Keşif', icon: Calculator },
      { to: '/hakedisler', label: 'Hakediş yönetimi', icon: Receipt },
      { to: '/taseronlar', label: 'Taşeronlar', icon: Handshake },
      { to: '/maliyet', label: 'Maliyet ve kârlılık', icon: PiggyBank },
      { to: '/denetim', label: 'İşveren onayları', icon: ShieldCheck },
      { to: '/fiyat-farki', label: 'Fiyat farkı', icon: Scale },
      { to: '/kamulastirma', label: 'Kamulaştırma', icon: Map },
    ],
  },
  {
    id: 'tedarik',
    label: 'Tedarik',
    items: [
      { to: '/malzemeler', label: 'Malzeme listesi', icon: Package },
      { to: '/depo', label: 'Depo ve stok', icon: Warehouse },
      { to: '/saticilar', label: 'Satıcılar', icon: Building2 },
      { to: '/teklifler', label: 'Teklif karşılaştırma', icon: FileSpreadsheet },
      { to: '/faturalar', label: 'Faturalar', icon: Receipt },
    ],
  },
  {
    id: 'yonetim',
    label: 'Yönetim',
    items: [
      { to: '/belge-kmz', label: 'Belge → KMZ', icon: Compass },
      { to: '/dokumanlar', label: 'Dokümanlar', icon: FolderOpen },
      { to: '/kullanicilar', label: 'Kullanıcılar', icon: UsersIcon },
    ],
  },
];

const FIELD_GROUPS = [
  {
    id: 'saha-op',
    label: 'Saha operasyon',
    items: [
      { to: '/saha', label: 'Saha ve direk takibi', icon: MapPin },
      { to: '/gunluk-raporlar', label: 'Günlük raporlar', icon: ClipboardList },
      { to: '/puantaj', label: 'Personel puantajı', icon: UserCheck },
      { to: '/makine-parki', label: 'Makine parkı', icon: Truck },
      { to: '/isg', label: 'İSG ve toolbox', icon: HardHat },
    ],
  },
];

const SUBCONTRACTOR_GROUPS = [
  {
    id: 'taseron',
    label: 'Taşeron portalı',
    items: [{ to: '/taseron', label: 'Hakedişlerim', icon: Receipt }],
  },
];

const INSPECTOR_GROUPS = [
  {
    id: 'denetim',
    label: 'İşveren portalı',
    items: [{ to: '/denetim', label: 'Hakediş onayı', icon: ShieldCheck }],
  },
];

const GES_RES_OWNER_GROUPS = [
  {
    id: 'ges-res-core',
    label: 'GES / RES EPC',
    items: [
      { to: '/ges-res', label: 'Santraller & özet', icon: Sun, end: true },
      { to: '/ges-res/saha', label: 'Santral saha & üniteler', icon: Zap },
      { to: '/ges-res/harita', label: 'Santral haritası', icon: MapPin },
      { to: '/ges-res/hakedis', label: 'Hakediş & birim fiyat', icon: Receipt },
      { to: '/ges-res/devreye-alma', label: 'Test & devreye alma', icon: CheckCircle2 },
    ],
  },
  {
    id: 'ges-res-ops',
    label: 'Saha & İSG',
    items: [
      { to: '/gunluk-raporlar', label: 'Günlük raporlar', icon: ClipboardList },
      { to: '/puantaj', label: 'Personel puantajı', icon: UserCheck },
      { to: '/makine-parki', label: 'Makine parkı', icon: Truck },
      { to: '/isg', label: 'İSG', icon: HardHat },
    ],
  },
  {
    id: 'ges-res-shared',
    label: 'Tedarik & yönetim',
    items: [
      { to: '/malzemeler', label: 'Malzeme listesi', icon: Package },
      { to: '/depo', label: 'Depo ve stok', icon: Warehouse },
      { to: '/saticilar', label: 'Satıcılar', icon: Building2 },
      { to: '/teklifler', label: 'Teklif karşılaştırma', icon: FileSpreadsheet },
      { to: '/faturalar', label: 'Faturalar', icon: Receipt },
      { to: '/dokumanlar', label: 'Dokümanlar', icon: FolderOpen },
      { to: '/yonetici-raporu', label: 'Yönetici raporu', icon: FileBarChart2 },
      { to: '/asistan', label: 'Asistan', icon: Sparkles },
      { to: '/kullanicilar', label: 'Kullanıcılar', icon: UsersIcon },
    ],
  },
];

const GES_RES_FIELD_GROUPS = [
  {
    id: 'ges-res-field',
    label: 'GES / RES Saha',
    items: [
      { to: '/ges-res/saha', label: 'Santral saha & üniteler', icon: Zap },
      { to: '/ges-res/harita', label: 'Santral haritası', icon: MapPin },
      { to: '/ges-res/devreye-alma', label: 'Test & devreye alma', icon: CheckCircle2 },
      { to: '/gunluk-raporlar', label: 'Günlük raporlar', icon: ClipboardList },
      { to: '/puantaj', label: 'Personel puantajı', icon: UserCheck },
      { to: '/makine-parki', label: 'Makine parkı', icon: Truck },
      { to: '/isg', label: 'İSG ve toolbox', icon: HardHat },
    ],
  },
];

const SUPPLIER_GROUPS = [
  {
    id: 'supplier',
    label: 'Tedarikçi portalı',
    items: [
      { to: '/malzemeler', label: 'Açık malzemeler', icon: Package },
      { to: '/tekliflerim', label: 'Tekliflerim', icon: FileText },
      { to: '/faturalarim', label: 'Faturalarım', icon: Receipt },
      { to: '/firma-bilgilerim', label: 'Firma bilgilerim', icon: Building2 },
    ],
  },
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
        <div className="cmd-list" role="listbox" aria-label="Sayfa sonuçları">
          {filtered.length === 0 ? (
            <div className="cmd-empty" role="status">Eşleşen sayfa bulunamadı</div>
          ) : (
            filtered.map((it, idx) => {
              const Icon = it.icon;
              return (
                <button
                  key={it.to}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIdx}
                  className={`cmd-item ${idx === activeIdx ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => selectItem(it)}
                >
                  <span className="cmd-item-left">
                    <Icon size={16} strokeWidth={1.6} aria-hidden="true" />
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

function AppSidebar({ menuOpen, setMenuOpen, installPrompt, onInstallApp }) {
  const instance = useInstanceMode();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isOwner = user.role === 'owner';
  const isField = user.role === 'field';
  const isSub = user.role === 'subcontractor';
  const isInspector = user.role === 'inspector';
  const isSupplier = !isOwner && !isField && !isSub && !isInspector;
  const [workspace, setWorkspace] = useWorkspace();
  const { options: sectorOptions } = useSectorOptions();
  const hasEnhSectors = sectorOptions.some((o) => o.id === 'enh' || o.id === 'edas' || o.id === 'tm');
  const hasGesResSectors = sectorOptions.some((o) => o.id === 'ges' || o.id === 'res');
  const canSwitchWorkspace = (isOwner || isField) && hasEnhSectors && hasGesResSectors;
  const effectiveWorkspace = !hasEnhSectors && hasGesResSectors ? 'ges_res' : !hasGesResSectors ? 'enh' : workspace;
  const isGesResMode = effectiveWorkspace === 'ges_res';

  useEffect(() => {
    if (location.pathname.startsWith('/ges-res') && workspace !== 'ges_res' && hasGesResSectors) {
      setWorkspace('ges_res');
    } else if (!hasEnhSectors && hasGesResSectors && workspace !== 'ges_res') {
      setWorkspace('ges_res');
    }
  }, [location.pathname, workspace, setWorkspace, hasEnhSectors, hasGesResSectors]);

  function switchWorkspace(nextWs) {
    setWorkspace(nextWs);
    if (nextWs === 'ges_res') {
      navigate(isOwner ? '/ges-res' : '/ges-res/saha');
    } else {
      navigate(isOwner ? '/' : '/saha');
    }
  }
  const [theme, toggleTheme] = useTheme();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('ptyp_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [cmdOpen, setCmdOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState(null);
  const [pwBusy, setPwBusy] = useState(false);
  const userMenuRef = useRef(null);

  const navGroups = useMemo(() => {
    if (isOwner) return isGesResMode ? GES_RES_OWNER_GROUPS : OWNER_GROUPS;
    if (isField) return isGesResMode ? GES_RES_FIELD_GROUPS : FIELD_GROUPS;
    if (isSub) return SUBCONTRACTOR_GROUPS;
    if (isInspector) return INSPECTOR_GROUPS;
    return SUPPLIER_GROUPS;
  }, [isOwner, isField, isSub, isInspector, isGesResMode]);

  const flatItems = useMemo(
    () => navGroups.flatMap((g) => g.items.map((it) => ({ ...it, group: g.label }))),
    [navGroups]
  );

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('ptyp_sidebar_collapsed', next ? '1' : '0');
      } catch {
        /* yok say */
      }
      return next;
    });
  }

  useEffect(() => {
    setMenuOpen(false);
    setUserMenuOpen(false);
  }, [location.pathname, setMenuOpen]);

  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setUserMenuOpen(false);
        setMenuOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setMenuOpen]);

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
      const res = await api.post('/api/auth/change-password', { old_password: oldPw, new_password: newPw });
      // Sunucu diğer oturumları kapatır ve bu cihaz için yeni token döner
      if (res?.token) setToken(res.token);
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
  const roleLabel = isOwner ? 'İş sahibi' : isField ? 'Saha ekibi' : isSub ? 'Taşeron' : isInspector ? 'İşveren / kontrol' : 'Satıcı';
  const homePath = isOwner
    ? isGesResMode ? '/ges-res' : '/'
    : isField
      ? isGesResMode ? '/ges-res/saha' : '/saha'
      : isSub ? '/taseron' : isInspector ? '/denetim' : '/malzemeler';
  const homeLabel = isOwner ? 'Genel bakışa dön' : isField ? 'Saha sayfasına dön' : isSub ? 'Hakedişlerime dön' : isInspector ? 'Onay ekranına dön' : 'Açık malzemelere dön';

  return (
    <>
      <a href="#main-content" className="skip-link">
        İçeriğe geç
      </a>

      <header className="mobile-topbar">
        <button
          type="button"
          className="mobile-menu-btn"
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="Menüyü aç veya kapat"
          aria-expanded={menuOpen}
          aria-controls="app-sidebar"
        >
          {menuOpen ? <X size={18} strokeWidth={1.75} aria-hidden="true" /> : <Menu size={18} strokeWidth={1.75} aria-hidden="true" />}
        </button>
        <Link to={homePath} className="mobile-topbar-brand" aria-label={`PTYP — ${homeLabel}`}>
          <PtypMark />
          <strong>PTYP</strong>
          <span>{roleLabel}</span>
        </Link>
        <div className="mobile-topbar-actions">
          {(isOwner || isField || isSupplier) && <NotificationBell canRefresh={isOwner} />}
          <button
            type="button"
            className="topbar-icon-btn"
            onClick={() => setCmdOpen(true)}
            aria-label="Hızlı geçiş"
          >
            <Search size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="topbar-icon-btn"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Açık tema' : 'Koyu tema'}
          >
            {theme === 'dark' ? <Sun size={16} strokeWidth={1.75} aria-hidden="true" /> : <Moon size={16} strokeWidth={1.75} aria-hidden="true" />}
          </button>
        </div>
      </header>

      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} aria-hidden="true" />}

      <aside id="app-sidebar" className={`sidebar ${collapsed ? 'collapsed' : ''} ${menuOpen ? 'open' : ''}`} aria-label="Yan menü">
        <div className="sidebar-head">
          <Link to={homePath} className="sidebar-brand" title={`PTYP — ${homeLabel}`} aria-label={`PTYP — ${homeLabel}`}>
            <PtypMark />
            {!collapsed && (
              <div className="sidebar-brand-text">
                <strong>PTYP</strong>
                <span>{isGesResMode ? 'GES / RES EPC' : instance.instance_label}</span>
              </div>
            )}
          </Link>
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={toggleCollapsed}
            title={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
            aria-label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
            aria-expanded={!collapsed}
          >
            {collapsed ? <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden="true" /> : <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="sidebar-close-btn"
            onClick={() => setMenuOpen(false)}
            aria-label="Menüyü kapat"
          >
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {canSwitchWorkspace && (
          <div className={`workspace-switcher ${collapsed ? 'collapsed' : ''}`} role="tablist" aria-label="Çalışma alanı seçici">
            <button
              type="button"
              role="tab"
              aria-selected={!isGesResMode}
              className={`workspace-tab ${!isGesResMode ? 'active' : ''}`}
              onClick={() => switchWorkspace('enh')}
              title="ENH / EDAŞ İletim ve Dağıtım"
            >
              <Activity size={14} />
              {!collapsed && <span>ENH</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isGesResMode}
              className={`workspace-tab ges-res ${isGesResMode ? 'active' : ''}`}
              onClick={() => switchWorkspace('ges_res')}
              title="GES / RES EPC Modülü"
            >
              <Sun size={14} />
              {!collapsed && <span>GES / RES</span>}
            </button>
          </div>
        )}

        <div className="sidebar-search-wrap">
          <button
            type="button"
            className="sidebar-cmd-btn"
            onClick={() => setCmdOpen(true)}
            title="Hızlı geçiş (Ctrl+K)"
          >
            <Search size={15} strokeWidth={1.75} />
            {!collapsed && (
              <>
                <span className="sidebar-cmd-text">Hızlı geçiş…</span>
                <kbd className="kbd">Ctrl K</kbd>
              </>
            )}
          </button>
          {(isOwner || isField || isSupplier) && (
            <div className="sidebar-notif-wrap">
              <NotificationBell className="sidebar-cmd-btn" showLabel={!collapsed} canRefresh={isOwner} />
            </div>
          )}
        </div>

        <nav className="sidebar-nav" aria-label="Ana menü">
          {navGroups.map((group) => (
            <div key={group.id} className="sidebar-group">
              {!collapsed && <div className="sidebar-group-label">{group.label}</div>}
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    title={collapsed ? item.label : undefined}
                    className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
                  >
                    <Icon size={17} strokeWidth={1.7} />
                    {!collapsed && <span className="sidebar-link-label">{item.label}</span>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot" ref={userMenuRef}>
          <div className="sidebar-foot-bar">
            <button
              type="button"
              className={`sidebar-user-btn ${userMenuOpen ? 'open' : ''}`}
              onClick={() => setUserMenuOpen((v) => !v)}
              title={displayName}
              aria-haspopup="menu"
              aria-expanded={userMenuOpen}
            >
              <span className="user-avatar">
                {getInitials(displayName)}
                <span className="user-avatar-dot status-dot ok" />
              </span>
              {!collapsed && (
                <>
                  <span className="sidebar-user-info">
                    <span className="sidebar-user-name">{displayName}</span>
                    <span className="sidebar-user-role">{roleLabel}</span>
                  </span>
                  <ChevronDown size={14} strokeWidth={1.75} className="user-chevron" />
                </>
              )}
            </button>

            {!collapsed && (
              <button
                type="button"
                className="sidebar-theme-btn"
                onClick={toggleTheme}
                title={theme === 'dark' ? 'Açık tema' : 'Koyu tema'}
                aria-label={theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
              >
                {theme === 'dark' ? <Sun size={16} strokeWidth={1.75} /> : <Moon size={16} strokeWidth={1.75} />}
              </button>
            )}
          </div>

          {userMenuOpen && (
            <div className="sidebar-popover" role="menu">
              <div className="user-popover-head">
                <div className="user-popover-name">{displayName}</div>
                <div className="user-popover-role">{roleLabel}</div>
              </div>
              <div className="user-popover-list">
                {collapsed && (
                  <button
                    type="button"
                    className="user-popover-item"
                    onClick={() => {
                      toggleTheme();
                      setUserMenuOpen(false);
                    }}
                  >
                    {theme === 'dark' ? <Sun size={15} strokeWidth={1.75} /> : <Moon size={15} strokeWidth={1.75} />}
                    <span>{theme === 'dark' ? 'Açık tema' : 'Koyu tema'}</span>
                  </button>
                )}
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
                <button
                  type="button"
                  className="user-popover-item danger"
                  onClick={async () => {
                    setUserMenuOpen(false);
                    if (!window.confirm('Bu cihaz dahil tüm cihazlardaki oturumlarınız kapatılsın mı?')) return;
                    try {
                      await api.post('/api/auth/logout-all', {});
                    } catch {
                      /* çevrimdışıysa yalnızca yerel çıkış yapılır */
                    }
                    logout();
                    navigate('/login');
                  }}
                >
                  <MonitorX size={15} strokeWidth={1.75} />
                  <span>Tüm oturumları kapat</span>
                </button>
              </div>
            </div>
          )}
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
  const [workspace] = useWorkspace();
  const isGesResMode = workspace === 'ges_res' || location.pathname.startsWith('/ges-res');
  const [menuOpen, setMenuOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [installPrompt, setInstallPrompt] = useState(null);
  const demoMode = useInstanceMode().demo_mode;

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
            : user.role === 'subcontractor'
              ? '/taseron'
              : user.role === 'inspector'
                ? '/denetim'
                : '/malzemeler';
    return <Navigate to={target} replace />;
  }

  return (
    <div className={isLogin || isPublic ? 'layout-login' : 'layout'}>
      {!isLogin && !isPublic && (
        <AppSidebar
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          installPrompt={installPrompt}
          onInstallApp={handleInstallApp}
        />
      )}
      <main id="main-content" tabIndex={-1} className={isLogin || isPublic ? 'main-login' : 'main'}>
        {demoMode && !isLogin && !isPublic && (
          <div className="notice-banner" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="status-dot amber" aria-hidden="true" />
            <span>
              <strong>Demo ortamı</strong> — örnek verilerle inceliyorsunuz; burada yapılan işlemler canlı sistemi etkilemez
            </span>
          </div>
        )}
        {!isOnline && !isLogin && !isPublic && (
          <div className="notice-banner" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="status-dot amber" aria-hidden="true" />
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
              <Route path="/faturalar" element={<Invoices />} />
              <Route path="/is-takibi" element={<WorkTracking />} />
              <Route path="/guzergah" element={<Navigate to="/is-takibi" replace />} />
              <Route path="/kamulastirma" element={<Kamulastirma />} />
              <Route path="/planlama" element={<Planlama />} />
              <Route path="/depo" element={<Depo />} />
              <Route path="/hakedisler" element={<ProgressPayments />} />
              <Route path="/taseronlar" element={<Taseronlar />} />
              <Route path="/maliyet" element={<Maliyet />} />
              <Route path="/asistan" element={<Asistan />} />
              <Route path="/denetim" element={<Denetim />} />
              <Route path="/fiyat-farki" element={<FiyatFarki />} />
              <Route path="/kesif" element={<Kesif />} />
              <Route path="/saha" element={<Saha />} />
              <Route path="/saha/direk/:proje/:direk" element={<Saha />} />
              <Route path="/gunluk-raporlar" element={<DailyReports />} />
              <Route path="/puantaj" element={<Puantaj />} />
              <Route path="/makine-parki" element={<MakineParki />} />
              <Route path="/yonetici-raporu" element={<YoneticiRaporu />} />
              <Route path="/isg" element={<Isg />} />
              <Route path="/dokumanlar" element={<Dokumanlar />} />
              <Route path="/belge-kmz" element={<DocumentKmz />} />
              <Route path="/kullanicilar" element={<Users />} />
              <Route path="/ges-res" element={<GesResOverview />} />
              <Route path="/ges-res/saha" element={<GesResField />} />
              <Route path="/ges-res/harita" element={<GesResMap />} />
              <Route path="/ges-res/hakedis" element={<GesResHakedis />} />
              <Route path="/ges-res/devreye-alma" element={<GesResCommissioning />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </>
          ) : user && user.role === 'field' ? (
            <>
              <Route path="/saha" element={<Saha />} />
              <Route path="/saha/direk/:proje/:direk" element={<Saha />} />
              <Route path="/ges-res/saha" element={<GesResField />} />
              <Route path="/ges-res/harita" element={<GesResMap />} />
              <Route path="/ges-res/devreye-alma" element={<GesResCommissioning />} />
              <Route path="/gunluk-raporlar" element={<DailyReports />} />
              <Route path="/puantaj" element={<Puantaj />} />
              <Route path="/makine-parki" element={<MakineParki />} />
              <Route path="/isg" element={<Isg />} />
              <Route path="*" element={<Navigate to="/saha" replace />} />
            </>
          ) : user && user.role === 'inspector' ? (
            <>
              <Route path="/denetim" element={<Denetim />} />
              <Route path="*" element={<Navigate to="/denetim" replace />} />
            </>
          ) : user && user.role === 'subcontractor' ? (
            <>
              <Route path="/taseron" element={<TaseronPortal />} />
              <Route path="*" element={<Navigate to="/taseron" replace />} />
            </>
          ) : (
            <>
              <Route path="/" element={<Navigate to="/malzemeler" replace />} />
              <Route path="/malzemeler" element={<SupplierMaterials />} />
              <Route path="/tekliflerim" element={<SupplierQuotes />} />
              <Route path="/faturalarim" element={<SupplierInvoices />} />
              <Route path="/firma-bilgilerim" element={<SupplierProfile />} />
              <Route path="*" element={<Navigate to="/malzemeler" replace />} />
            </>
          )}
        </Routes>
      </main>
      {!isLogin && !isPublic && user && (user.role === 'field' || user.role === 'owner') && (
        <nav className="mobile-bottom-nav" aria-label="Mobil hızlı menü">
          {user.role === 'owner' && (
            <NavLink to={isGesResMode ? '/ges-res' : '/'} end className={({ isActive }) => (isActive ? 'mb-item active' : 'mb-item')}>
              {isGesResMode ? <Sun size={18} strokeWidth={1.6} /> : <LayoutDashboard size={18} strokeWidth={1.6} />}
              <span>Özet</span>
            </NavLink>
          )}
          <NavLink to={isGesResMode ? '/ges-res/saha' : '/saha'} className={({ isActive }) => (isActive ? 'mb-item active' : 'mb-item')}>
            {isGesResMode ? <Zap size={18} strokeWidth={1.6} /> : <MapPin size={18} strokeWidth={1.6} />}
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
            <NavLink to={isGesResMode ? '/ges-res/hakedis' : '/hakedisler'} className={({ isActive }) => (isActive ? 'mb-item active' : 'mb-item')}>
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
