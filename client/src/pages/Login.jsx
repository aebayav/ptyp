import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, getApiBaseUrl, setApiBaseUrl } from '../api';
import { useAuth } from '../AuthContext';
import { PtypMark } from '../App';

function CorridorSchematic() {
  return (
    <div className="auth-schematic-wrap" aria-hidden="true">
      <svg className="auth-schematic-svg" viewBox="0 0 520 220" fill="none" xmlns="http://www.w3.org/2000/svg">
        {/* Elevation baseline & terrain profile */}
        <path
          d="M 16 184 Q 110 176, 195 162 T 370 170 T 504 156"
          stroke="rgba(237, 241, 247, 0.16)"
          strokeWidth="1.2"
        />
        <line x1="16" y1="196" x2="504" y2="196" stroke="rgba(237, 241, 247, 0.08)" strokeDasharray="3 4" />

        {/* Catenary conductors (upper & lower phase curves) */}
        <path
          d="M 88 76 Q 178 112, 268 62 Q 354 104, 440 70"
          stroke="rgba(237, 241, 247, 0.28)"
          strokeWidth="1.2"
        />
        <path
          d="M 88 94 Q 178 130, 268 80 Q 354 122, 440 88"
          stroke="#f59e0b"
          strokeWidth="1.5"
        />
        <path
          d="M 88 54 Q 178 82, 268 42 Q 354 78, 440 50"
          stroke="rgba(237, 241, 247, 0.14)"
          strokeWidth="1"
          strokeDasharray="4 4"
        />

        {/* Tower 1 (D-01) */}
        <g stroke="rgba(237, 241, 247, 0.55)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 88 54 L 74 176 M 88 54 L 102 176" />
          <path d="M 68 76 H 108 M 72 94 H 104 M 78 122 H 98 M 76 148 H 100" />
          <path d="M 81 94 L 97 122 M 95 94 L 79 122 M 79 122 L 99 148 M 97 122 L 77 148" strokeOpacity="0.45" />
        </g>

        {/* Tower 2 (D-02 — active highlighted pole) */}
        <g stroke="#edf1f7" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 268 42 L 251 163 M 268 42 L 285 163" />
          <path d="M 244 62 H 292 M 248 80 H 288 M 256 108 H 280 M 253 134 H 283" />
          <path d="M 259 80 L 279 108 M 277 80 L 257 108 M 257 108 L 282 134 M 279 108 L 254 134" strokeOpacity="0.45" />
        </g>
        <circle cx="268" cy="42" r="4" fill="#f59e0b" />

        {/* Tower 3 (D-03) */}
        <g stroke="rgba(237, 241, 247, 0.55)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 440 50 L 426 160 M 440 50 L 454 160" />
          <path d="M 420 70 H 460 M 424 88 H 456 M 430 116 H 450 M 428 138 H 452" />
          <path d="M 433 88 L 449 116 M 447 88 L 431 116" strokeOpacity="0.45" />
        </g>

        {/* Pole index labels */}
        <text x="88" y="212" textAnchor="middle" fill="#7f8b9b" fontSize="12" fontFamily="Nunito, sans-serif" fontWeight="600">
          D-01
        </text>
        <text x="268" y="212" textAnchor="middle" fill="#f59e0b" fontSize="12" fontFamily="Nunito, sans-serif" fontWeight="700">
          D-02 · 380 kV
        </text>
        <text x="440" y="212" textAnchor="middle" fill="#7f8b9b" fontSize="12" fontFamily="Nunito, sans-serif" fontWeight="600">
          D-03
        </text>
      </svg>
    </div>
  );
}

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showServerCfg, setShowServerCfg] = useState(false);
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());
  const [demoAccounts, setDemoAccounts] = useState([]);
  const [instanceLabel, setInstanceLabel] = useState(null);

  useEffect(() => {
    api
      .get('/api/auth/mode')
      .then((m) => {
        if (m?.enabled_sectors?.length && m.enabled_sectors.length < 5) setInstanceLabel(m.instance_label);
        if (m?.demo_mode && Array.isArray(m.demo_accounts)) {
          setDemoAccounts(m.demo_accounts);
        }
      })
      .catch(() => {});
  }, []);

  function finishLogin(token, user) {
    login(token, user);
    let after = null;
    try {
      after = sessionStorage.getItem('ptyp_after_login');
      sessionStorage.removeItem('ptyp_after_login');
    } catch {
      /* yok say */
    }
    navigate(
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
                : '/malzemeler',
      { replace: true }
    );
  }

  async function loginAsDemo(demoUsername) {
    setBusy(true);
    setError(null);
    try {
      const { token, user } = await api.post('/api/auth/demo-login', { username: demoUsername });
      finishLogin(token, user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token, user } = await api.post('/api/auth/login', { username, password });
      finishLogin(token, user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <section className="auth-visual">
        <div className="auth-visual-head">
          <div className="auth-visual-brand">
            <PtypMark />
            <span className="auth-wordmark">PTYP</span>
          </div>
          <span className="auth-visual-spec">{instanceLabel || 'ENH · Trafo Merkezi'}</span>
        </div>

        <div>
          <CorridorSchematic />
          <div className="auth-visual-copy">
            <h2>Güzergahtan hakedişe tek hat görünürlüğü</h2>
            <p>
              Direk montaj ilerlemesi, kamulaştırma parselleri, malzeme tedariği ve hakediş kesintilerini saha ve merkez ekipleri için tek kayıt sisteminde toplar.
            </p>
          </div>
        </div>

        <div className="auth-visual-foot">
          <span className="auth-visual-foot-item">
            <span className="status-dot amber" />
            <span>Saha ve direk takibi</span>
          </span>
          <span className="auth-visual-foot-item">
            <span className="status-dot ok" />
            <span>Keşif ve hakediş</span>
          </span>
          <span className="auth-visual-foot-item">
            <span className="status-dot" />
            <span>Tedarik portalı</span>
          </span>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          <div className="auth-brand">
            <div className="auth-brand-row">
              <h1>Oturum açın</h1>
              {demoAccounts.length > 0 && (
                <span className="pill" style={{ marginLeft: 'auto' }}>
                  Demo
                </span>
              )}
            </div>
            <p>İş sahibi, saha ekibi ve satıcı hesapları</p>
          </div>

          {error && <div className="form-error">{error}</div>}

          {demoAccounts.length > 0 && (
            <div className="demo-box">
              <div className="demo-box-title">Tek tıkla demo girişi</div>
              {demoAccounts.map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  disabled={busy}
                  onClick={() => loginAsDemo(acc.username)}
                  className="btn demo-account-btn"
                >
                  <span className="demo-account-label">{acc.label}</span>
                  <span className="demo-account-desc">{acc.desc}</span>
                </button>
              ))}
            </div>
          )}

          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="login-username">Kullanıcı adı</label>
              <input
                id="login-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoFocus
                required
                autoComplete="username"
              />
            </div>
            <div className="field">
              <label htmlFor="login-password">Şifre</label>
              <input
                id="login-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
              {busy ? 'Giriş yapılıyor…' : 'Giriş yap'}
            </button>
          </form>

          <p className="auth-note">
            Uzak sunucu veya mobil bağlantı için{' '}
            <button
              type="button"
              className="auth-note-link"
              onClick={() => setShowServerCfg((v) => !v)}
            >
              sunucu ayarını düzenleyin
            </button>
          </p>

          {showServerCfg && (
            <div className="auth-server-box">
              <label htmlFor="server-url-input">Sunucu adresi</label>
              <div className="auth-server-row">
                <input
                  id="server-url-input"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://ptyp.sirketiniz.com"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setApiBaseUrl(serverUrl);
                    setShowServerCfg(false);
                  }}
                >
                  Kaydet
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
