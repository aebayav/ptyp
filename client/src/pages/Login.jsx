import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, getApiBaseUrl, setApiBaseUrl } from '../api';
import { useAuth } from '../AuthContext';
import { PtypMark } from '../App';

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

  useEffect(() => {
    api
      .get('/api/auth/mode')
      .then((m) => {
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
    <div className="layout-login">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="auth-brand-row">
            <PtypMark />
            <h1>PTYP</h1>
            {demoAccounts.length > 0 && (
              <span className="pill" style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 600 }}>
                DEMO
              </span>
            )}
          </div>
          <p>ENH ve trafo merkezi proje yönetimi</p>
        </div>
        {error && <div className="form-error">{error}</div>}
        {demoAccounts.length > 0 && (
          <div
            style={{
              marginBottom: 16,
              padding: 12,
              borderRadius: 8,
              background: 'var(--soft-bg)',
              border: '1px solid var(--border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
              Tek tıkla demo girişi (örnek veriler)
            </div>
            {demoAccounts.map((acc) => (
              <button
                key={acc.username}
                type="button"
                disabled={busy}
                onClick={() => loginAsDemo(acc.username)}
                className="btn"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  textAlign: 'left',
                  padding: '9px 11px',
                  width: '100%',
                  height: 'auto',
                  whiteSpace: 'normal',
                  overflowWrap: 'break-word',
                  lineHeight: 1.35,
                  gap: 3,
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 13, width: '100%' }}>{acc.label}</span>
                <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', fontWeight: 400, width: '100%' }}>{acc.desc}</span>
              </button>
            ))}
          </div>
        )}
        <form onSubmit={submit}>
          <div className="field">
            <label>Kullanıcı adı</label>
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required autoComplete="username" />
          </div>
          <div className="field">
            <label>Şifre</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
          </div>
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? 'Giriş yapılıyor…' : 'Giriş yap'}
          </button>
        </form>
        <p className="auth-note">
          İş sahibi, saha ekibi ve satıcı hesapları aynı ekrandan giriş yapar ·{' '}
          <button
            type="button"
            onClick={() => setShowServerCfg((v) => !v)}
            style={{ background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', padding: 0, fontSize: 12, textDecoration: 'underline' }}
          >
            Sunucu ayarı
          </button>
        </p>
        {showServerCfg && (
          <div style={{ marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--soft-bg)', border: '1px solid var(--border)' }}>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 500, marginBottom: 6, color: 'var(--text-secondary)' }}>
              Sunucu adresi (APK / uzak bağlantı)
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="https://ptyp.sirketiniz.com"
                style={{ flex: 1, height: 32, fontSize: 12.5, padding: '0 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--input-bg)', color: 'var(--text)' }}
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
    </div>
  );
}
