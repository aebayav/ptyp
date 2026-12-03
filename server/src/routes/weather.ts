// Proje konumu için günlük hava (rapor otomatik doldurma) ve montaj rüzgar tahmini.
import { Router, Request, Response } from 'express';
import { requireAuth, requireRole } from '../auth';
import { config } from '../config';
import { addDays, projectWeather, todayIstanbul, WeatherError } from '../weather';

const router = Router();
router.use(requireAuth, requireRole('owner', 'field'));

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function projectIdOf(req: Request): number {
  const pid = Number(req.query.project_id);
  if (!Number.isInteger(pid) || pid <= 0) throw new WeatherError('Geçerli bir proje seçin.');
  return pid;
}

async function handle(res: Response, fn: () => Promise<unknown>) {
  try {
    res.json(await fn());
  } catch (e: any) {
    if (e instanceof WeatherError) return res.status(e.status).json({ error: e.message });
    console.error('[PTYP hava]', e?.message);
    res.status(502).json({ error: 'Hava durumu servisine ulaşılamadı. Daha sonra tekrar deneyin.' });
  }
}

// Tek gün (günlük raporu doldurmak için)
router.get('/daily', (req: Request, res: Response) =>
  handle(res, async () => {
    const pid = projectIdOf(req);
    const date = String(req.query.date || '');
    if (!ISO.test(date)) throw new WeatherError('Geçerli bir tarih seçin (YYYY-AA-GG).');
    if (date > addDays(todayIstanbul(), 14)) throw new WeatherError('En fazla 14 gün sonrası sorgulanabilir.');
    const [day] = await projectWeather(pid, date, date);
    if (!day) throw new WeatherError('Bu tarih için hava verisi bulunamadı.');
    return day;
  })
);

// Bugünden itibaren N gün tahmin (montaj planlaması için rüzgar riski)
router.get('/forecast', (req: Request, res: Response) =>
  handle(res, async () => {
    const pid = projectIdOf(req);
    const days = Math.min(Math.max(Number(req.query.days) || 5, 1), 14);
    const start = todayIstanbul();
    const list = await projectWeather(pid, start, addDays(start, days - 1));
    return { days: list, thresholds: { caution_ms: config.windCautionMs, stop_ms: config.windStopMs } };
  })
);

export default router;
