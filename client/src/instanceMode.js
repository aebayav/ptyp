// Kurulum bilgisi (/api/auth/mode): demo modu ve etkin sektörlere göre arayüz etiketi.
// Tek istekle alınır ve önbelleğe konur; ENH ve GES/RES kurulumları aynı imajı kullanır.
import { useEffect, useState } from 'react';
import { api } from './api';

const DEFAULT_MODE = { demo_mode: false, demo_accounts: [], enabled_sectors: [], instance_label: 'ENH ve trafo' };
let cached = null;
let pending = null;

export function loadInstanceMode() {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    pending = api
      .get('/api/auth/mode')
      .then((m) => {
        cached = { ...DEFAULT_MODE, ...(m || {}) };
        if (typeof document !== 'undefined') document.title = `PTYP — ${cached.instance_label} Proje Yönetimi`;
        return cached;
      })
      .catch(() => {
        pending = null;
        return DEFAULT_MODE;
      });
  }
  return pending;
}

export function useInstanceMode() {
  const [mode, setMode] = useState(cached || DEFAULT_MODE);
  useEffect(() => {
    let alive = true;
    loadInstanceMode().then((m) => alive && setMode(m));
    return () => {
      alive = false;
    };
  }, []);
  return mode;
}
