// Yerel yapay zekâ asistanı (yalnızca owner): proje durum özeti, soru-cevap, haftalık özet.
import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth, requireRole } from '../auth';
import { config } from '../config';
import { AssistantError, activeAssistantModel, askAssistant, chatLLM, collectFacts, factsToText, weeklySummaryText } from '../assistant';

const router = Router();
router.use(requireAuth, requireRole('owner'));

type H = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: H) => (req: Request, res: Response, _n: NextFunction) =>
  fn(req, res).catch((e: any) => {
    if (e instanceof AssistantError) return res.status(e.status).json({ error: e.message });
    console.error('[PTYP asistan]', e?.message);
    res.status(500).json({ error: 'İşlem başarısız.' });
  });

function pid(req: Request): number {
  const n = Number(req.params.projectId);
  if (!Number.isInteger(n) || n <= 0) throw new AssistantError('Geçersiz proje.', 400);
  return n;
}

async function facts(req: Request) {
  const f = await collectFacts(pid(req));
  if (!f) throw new AssistantError('Proje bulunamadı.', 404);
  return f;
}

router.get(
  '/:projectId/facts',
  wrap(async (req, res) => {
    const f = await facts(req);
    res.json({ facts: f, text: factsToText(f), model: activeAssistantModel() || null, provider: config.llmProvider });
  })
);

router.post(
  '/:projectId/ask',
  wrap(async (req, res) => {
    res.json(await askAssistant(pid(req), String(req.body?.question || '')));
  })
);

// Haftalık özet: kural tabanlı metin her zaman; polish=1 ise model akıcı paragrafa çevirir
router.get(
  '/:projectId/weekly',
  wrap(async (req, res) => {
    const f = await facts(req);
    const text = weeklySummaryText(f);
    if (req.query.polish !== '1') return res.json({ text, polished: null });
    const { text: polished, meta } = await chatLLM(
      [
        {
          role: 'system',
          content:
            'Aşağıdaki ENH şantiye haftalık özetini işverene gönderilecek resmi ama sade bir Türkçe rapora çevir. ' +
            'Rakamları ve tarihleri aynen koru, yeni bilgi ekleme. En fazla 180 kelime.',
        },
        { role: 'user', content: text },
      ],
      { numPredict: 500 }
    );
    res.json({ text, polished, usage: meta });
  })
);

export default router;
