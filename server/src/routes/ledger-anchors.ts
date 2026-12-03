// Hakediş defteri zaman damgaları (dış kanıt): listeleme, elle damgalama,
// doğrulama ve openssl ile bağımsız doğrulama için dosya indirme.
import { Router, Request, Response } from 'express';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { config } from '../config';
import { AnchorError, anchorFiles, anchorProject, listAnchors, verifyAnchor, verifyInstructions } from '../ledger-anchor';

const router = Router();
// Bu router /api/ledger altında defter router'ından önce bağlanır; yetki
// denetimi router.use ile değil, yalnızca damga yollarında uygulanır.
const ownerOnly = [requireAuth, requireRole('owner')];

function ids(req: Request): { projectId: number; anchorId: number } {
  const projectId = Number(req.params.projectId);
  const anchorId = req.params.anchorId === undefined ? 0 : Number(req.params.anchorId);
  if (!Number.isInteger(projectId) || projectId <= 0 || !Number.isInteger(anchorId) || anchorId < 0) {
    throw new AnchorError('Geçersiz istek.');
  }
  return { projectId, anchorId };
}

async function handle(res: Response, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e: any) {
    if (e instanceof AnchorError) {
      res.status(e.status).json({ error: e.message });
      return;
    }
    console.error('[PTYP defter damgası]', e?.message);
    res.status(500).json({ error: 'Damga işlemi başarısız.' });
  }
}

router.get('/:projectId/anchors', ...ownerOnly, (req: Request, res: Response) =>
  handle(res, async () => {
    const { projectId } = ids(req);
    res.json({
      enabled: Boolean(config.ledgerTsaUrl),
      tsa_url: config.ledgerTsaUrl || null,
      anchor_hour: config.ledgerAnchorHour,
      items: await listAnchors(projectId),
    });
  })
);

router.post('/:projectId/anchors', ...ownerOnly, (req: AuthedRequest, res: Response) =>
  handle(res, async () => {
    const { projectId } = ids(req);
    const out = await anchorProject(projectId, { createdBy: req.user!.id, force: true });
    if (out.status === 'empty') throw new AnchorError('Defterde henüz kayıt yok.');
    if (out.status === 'failed') {
      res.status(502).json({ error: out.error, anchor: out.anchor });
      return;
    }
    res.status(201).json(out);
  })
);

router.get('/:projectId/anchors/:anchorId/verify', ...ownerOnly, (req: Request, res: Response) =>
  handle(res, async () => {
    const { projectId, anchorId } = ids(req);
    res.json(await verifyAnchor(projectId, anchorId));
  })
);

router.get('/:projectId/anchors/:anchorId/files/:kind', ...ownerOnly, (req: Request, res: Response) =>
  handle(res, async () => {
    const { projectId, anchorId } = ids(req);
    const f = await anchorFiles(projectId, anchorId);
    const kind = req.params.kind;
    if (kind === 'tsr') {
      res.setHeader('Content-Type', 'application/timestamp-reply');
      res.setHeader('Content-Disposition', `attachment; filename="${f.base}.tsr"`);
      res.send(f.tsr);
    } else if (kind === 'txt') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${f.base}.txt"`);
      res.send(Buffer.from(f.canonical, 'utf8'));
    } else if (kind === 'howto') {
      res.json({ base: f.base, instructions: verifyInstructions(f.base) });
    } else {
      throw new AnchorError('Bilinmeyen dosya türü.', 404);
    }
  })
);

export default router;
