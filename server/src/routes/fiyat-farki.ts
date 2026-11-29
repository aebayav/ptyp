// Hakediş fiyat farkı: TÜİK endeks kayıtları + Pn formülü.
// Pn = İn / İo (cari endeks / baz endeks); Fark = Tutar × (Pn − 1).
// Kamu işlerinde resmi formül endeks ağırlıklarıyla (a,b,c...) çalışır; bu modül
// tek endeksli sade hesabı verir — ağırlıklı hesap endeks kayıtlarının üzerine eklenebilir.
import { Router, Request, Response } from 'express';
import { pool } from '../db';
import { requireAuth, requireRole } from '../auth';
import { config } from '../config';
import { fetchTcmbSeries } from '../tcmb-inflation';

const router = Router();
router.use(requireAuth, requireRole('owner'));

const PERIOD_RE = /^\d{4}-\d{2}$/;

function validPeriod(p: string): boolean {
  if (!PERIOD_RE.test(p)) return false;
  const m = Number(p.slice(5));
  return m >= 1 && m <= 12;
}

// Kayıtlı endeksler
router.get('/', async (req: Request, res: Response) => {
  const pid = Number(req.query.project_id);
  if (!Number.isInteger(pid) || pid <= 0) return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  const { rows } = await pool.query(
    `SELECT id, period, index_name, value, notes FROM price_indices
     WHERE project_id = $1 ORDER BY period DESC, index_name`,
    [pid]
  );
  res.json(rows);
});

router.post('/', async (req: Request, res: Response) => {
  const pid = Number(req.body?.project_id);
  const period = String(req.body?.period || '').trim();
  const index_name = String(req.body?.index_name || 'TUFE').trim().toUpperCase().slice(0, 20) || 'TUFE';
  const value = Number(req.body?.value);
  const notes = String(req.body?.notes || '').trim().slice(0, 200);
  if (!Number.isInteger(pid) || pid <= 0) return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  if (!validPeriod(period)) return res.status(400).json({ error: 'Periyot YYYY-AA biçiminde olmalı (ör. 2026-03).' });
  if (!Number.isFinite(value) || value <= 0) return res.status(400).json({ error: 'Endeks değeri pozitif bir sayı olmalı.' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO price_indices (project_id, period, index_name, value, notes)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (project_id, period, index_name) DO UPDATE SET value = EXCLUDED.value, notes = EXCLUDED.notes
       RETURNING *`,
      [pid, period, index_name, value, notes]
    );
    res.status(201).json(rows[0]);
  } catch (e: any) {
    if (e?.code === '23505') return res.status(400).json({ error: 'Bu periyot ve endeks için kayıt zaten var (güncellendi).' });
    throw e;
  }
});

router.delete('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Geçersiz kayıt.' });
  const r = await pool.query('DELETE FROM price_indices WHERE id = $1', [id]);
  if ((r.rowCount ?? 0) === 0) return res.status(404).json({ error: 'Kayıt bulunamadı.' });
  res.status(204).end();
});

// ---------- Otomatik endeks çekme (EVDS varsa EVDS, yoksa TCMB kamuya açık tablo) ----------
// POST /api/fiyat-farki/fetch { project_id, period: 'YYYY-MM', index_name }
router.post('/fetch', async (req: Request, res: Response) => {
  const pid = Number(req.body?.project_id);
  const period = String(req.body?.period || '').trim();
  const rawIdx = String(req.body?.index_name || 'TUFE').toUpperCase().trim();
  const indexName: 'TUFE' | 'YI-UFE' = rawIdx === 'UFE' || rawIdx === 'YI-UFE' ? 'YI-UFE' : 'TUFE';
  if (!Number.isInteger(pid) || pid <= 0) return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  if (!validPeriod(period)) return res.status(400).json({ error: 'Periyot YYYY-AA biçiminde olmalı (ör. 2026-10).' });

  // 1) EVDS API anahtarı tanımlıysa resmi EVDS2/3 uç noktasını dene
  if (config.evdsApiKey) {
    const series = indexName === 'TUFE' ? config.evdsSeriesTuie : config.evdsSeriesUfe;
    if (series) {
      const dd = `01-${period.slice(5)}-${period.slice(0, 4)}`;
      const url = `https://evds2.tcmb.gov.tr/service/evds/series=${series}&startDate=${dd}&endDate=${dd}&type=json`;
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 12000);
        const resp = await fetch(url, { signal: ctrl.signal, headers: { key: config.evdsApiKey } });
        clearTimeout(t);
        const raw: any = await resp.json().catch(() => null);
        if (resp.ok && raw && Array.isArray(raw.items) && raw.items.length > 0) {
          const item = raw.items[0];
          const valueKey = Object.keys(item).find((k: string) => k !== 'Tarih' && k !== 'UNIXTIME');
          const value = Number(item[valueKey ?? '']);
          if (valueKey && Number.isFinite(value) && value > 0) {
            const { rows } = await pool.query(
              `INSERT INTO price_indices (project_id, period, index_name, value, notes)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (project_id, period, index_name) DO UPDATE SET value = EXCLUDED.value, notes = EXCLUDED.notes
               RETURNING *`,
              [pid, period, rawIdx, value, `Otomatik: EVDS ${series}`]
            );
            return res.status(201).json({ ...rows[0], source: 'EVDS', series });
          }
        }
      } catch {
        // EVDS erişilemezse kamuya açık TCMB tablosuna düş
      }
    }
  }

  // 2) Anahtarsız resmi kaynak: TCMB kamuya açık enflasyon tablosu
  try {
    const seriesRows = await fetchTcmbSeries(indexName);
    const match = seriesRows.find((r) => r.period === period);
    if (!match) {
      const latest = seriesRows[seriesRows.length - 1]?.period || '—';
      return res.status(404).json({
        error: `${period} dönemi TCMB tablosunda henüz yok (en güncel: ${latest}).`,
      });
    }
    const { rows } = await pool.query(
      `INSERT INTO price_indices (project_id, period, index_name, value, notes)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (project_id, period, index_name) DO UPDATE SET value = EXCLUDED.value, notes = EXCLUDED.notes
       RETURNING *`,
      [pid, period, rawIdx, match.value, match.notes]
    );
    return res.status(201).json({ ...rows[0], source: 'TCMB' });
  } catch (e: any) {
    return res.status(502).json({
      error: 'TCMB enflasyon verisi alınamadı: ' + (e?.name === 'AbortError' ? 'zaman aşımı.' : e?.message || 'bağlantı hatası.'),
    });
  }
});

// ---------- Toplu otomatik senkronizasyon (son N ay TÜFE + Yİ-ÜFE) ----------
// POST /api/fiyat-farki/sync { project_id, months?: 24 }
router.post('/sync', async (req: Request, res: Response) => {
  const pid = Number(req.body?.project_id);
  const months = Math.min(60, Math.max(3, Number(req.body?.months || 24)));
  if (!Number.isInteger(pid) || pid <= 0) return res.status(400).json({ error: 'Geçerli bir proje seçin.' });

  try {
    const [tufeAll, ufeAll] = await Promise.all([
      fetchTcmbSeries('TUFE'),
      fetchTcmbSeries('YI-UFE'),
    ]);
    const toSave = [...tufeAll.slice(-months), ...ufeAll.slice(-months)];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const item of toSave) {
        await client.query(
          `INSERT INTO price_indices (project_id, period, index_name, value, notes)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (project_id, period, index_name) DO UPDATE SET value = EXCLUDED.value, notes = EXCLUDED.notes`,
          [pid, item.period, item.index_name, item.value, item.notes]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    res.json({
      synced: toSave.length,
      latest_tufe: tufeAll[tufeAll.length - 1]?.period || null,
      latest_ufe: ufeAll[ufeAll.length - 1]?.period || null,
      source: 'TCMB',
    });
  } catch (e: any) {
    res.status(502).json({
      error: 'TCMB enflasyon verileri çekilemedi: ' + (e?.name === 'AbortError' ? 'zaman aşımı.' : e?.message || 'bağlantı hatası.'),
    });
  }
});

// Pn hesabı: GET /api/fiyat-farki/compute?project_id=&index_name=&base=&current=&amount=
router.get('/compute', async (req: Request, res: Response) => {
  const pid = Number(req.query.project_id);
  const indexName = String(req.query.index_name || 'TUFE').toUpperCase();
  const base = String(req.query.base || '');
  const current = String(req.query.current || '');
  const amount = Number(req.query.amount);
  if (!Number.isInteger(pid) || pid <= 0) return res.status(400).json({ error: 'Geçerli bir proje seçin.' });
  if (!validPeriod(base) || !validPeriod(current)) {
    return res.status(400).json({ error: 'Baz ve cari periyot YYYY-AA biçiminde olmalı.' });
  }
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Tutar pozitif bir sayı olmalı.' });

  const { rows } = await pool.query(
    `SELECT period, value FROM price_indices
     WHERE project_id = $1 AND index_name = $2 AND period IN ($3, $4)`,
    [pid, indexName, base, current]
  );
  const b = rows.find((r: any) => r.period === base);
  const c = rows.find((r: any) => r.period === current);
  if (!b || !c) {
    return res.status(400).json({ error: 'Seçilen periyotlar için endeks kaydı bulunamadı. Önce endeks girin.' });
  }
  const baseValue = Number(b.value);
  const currentValue = Number(c.value);
  const pn = currentValue / baseValue;
  const fark = amount * (pn - 1);
  const ratio = fark / amount;
  res.json({
    index_name: indexName,
    base_period: base,
    current_period: current,
    base_value: baseValue,
    current_value: currentValue,
    pn: Math.round(pn * 10000) / 10000,
    amount,
    fark: Math.round(fark * 100) / 100,
    fark_yuzde: Math.round(ratio * 10000) / 100,
  });
});

export default router;
