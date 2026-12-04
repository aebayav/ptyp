// Satıcı faturaları (proforma). İş kuralları ../invoices.ts içinde; burada yalnızca
// yetki, girdi ayrıştırma, hata eşleme ve PDF yanıtı var.
import { Router, Request, Response, NextFunction } from 'express';
import { pool } from '../db';
import { AuthedRequest, requireAuth, requireRole } from '../auth';
import { istanbulDate } from '../notifications';
import { renderInvoicePdf } from '../invoice-pdf';
import {
  InvoiceError,
  InvoiceStatus,
  cancelInvoice,
  createDraft,
  decideInvoice,
  deleteDraft,
  getInvoice,
  listBillableQuotes,
  listInvoices,
  submitInvoice,
  suggestInvoiceNo,
  updateDraft,
} from '../invoices';

const router = Router();
router.use(requireAuth);

const NO_SUPPLIER = 'Hesabınız bir satıcı firmasına bağlı değil. Yöneticinizle iletişime geçin.';
const STATUSES: InvoiceStatus[] = ['draft', 'submitted', 'accepted', 'rejected', 'cancelled'];

type Handler = (req: AuthedRequest, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, _next: NextFunction) =>
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof InvoiceError) {
      const extra = e.details && typeof e.details === 'object' ? e.details : {};
      return res.status(e.status).json({ error: e.message, ...extra });
    }
    console.error('[PTYP fatura]', e?.message);
    res.status(500).json({ error: 'İşlem başarısız.' });
  });

// Satıcı hesabı için supplier_id; yoksa 403 yanıtlayıp null döner
function supplierOf(req: AuthedRequest, res: Response): number | null {
  const sid = req.user!.supplier_id;
  if (!sid) {
    res.status(403).json({ error: NO_SUPPLIER });
    return null;
  }
  return Number(sid);
}

function idParam(req: Request): number {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) throw new InvoiceError('Fatura bulunamadı.', 404);
  return n;
}

// Owner tüm faturaları, satıcı yalnızca kendisininkini okur
async function loadForReader(req: AuthedRequest, res: Response) {
  let sid: number | undefined;
  if (req.user!.role === 'supplier') {
    const s = supplierOf(req, res);
    if (s === null) return null;
    sid = s;
  }
  return getInvoice(idParam(req), sid);
}

router.get('/', requireRole('owner', 'supplier'), wrap(async (req, res) => {
  const filter: { supplierId?: number; status?: InvoiceStatus } = {};
  if (req.user!.role === 'supplier') {
    const sid = supplierOf(req, res);
    if (sid === null) return;
    filter.supplierId = sid;
  } else if (req.query.supplier_id) {
    const n = Number(req.query.supplier_id);
    if (!Number.isInteger(n) || n <= 0) throw new InvoiceError('Geçersiz satıcı.');
    filter.supplierId = n;
  }
  if (req.query.status) {
    const st = String(req.query.status) as InvoiceStatus;
    if (!STATUSES.includes(st)) throw new InvoiceError('Geçersiz durum.');
    filter.status = st;
  }
  res.json(await listInvoices(filter));
}));

router.get('/billable-quotes', requireRole('supplier'), wrap(async (req, res) => {
  const sid = supplierOf(req, res);
  if (sid === null) return;
  const raw = req.query.invoice_id;
  const invoiceId = raw ? Number(raw) : undefined;
  if (invoiceId !== undefined && (!Number.isInteger(invoiceId) || invoiceId <= 0)) {
    throw new InvoiceError('Geçersiz fatura.');
  }
  res.json(await listBillableQuotes(pool, sid, invoiceId));
}));

router.get('/next-number', requireRole('supplier'), wrap(async (req, res) => {
  const sid = supplierOf(req, res);
  if (sid === null) return;
  const year = Number(istanbulDate().slice(0, 4));
  res.json({ invoice_no: await suggestInvoiceNo(pool, sid, year) });
}));

router.get('/:id', requireRole('owner', 'supplier'), wrap(async (req, res) => {
  const inv = await loadForReader(req, res);
  if (inv) res.json(inv);
}));

router.get('/:id/pdf', requireRole('owner', 'supplier'), wrap(async (req, res) => {
  const inv = await loadForReader(req, res);
  if (!inv) return;
  const buf = await renderInvoicePdf(inv);
  const safe = inv.invoice_no.replace(/[^A-Za-z0-9._-]/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `attachment; filename="fatura-${safe}.pdf"`);
  res.send(buf);
}));

router.post('/', requireRole('supplier'), wrap(async (req, res) => {
  const sid = supplierOf(req, res);
  if (sid === null) return;
  res.status(201).json(await createDraft(sid, req.user!.id, req.body || {}));
}));

router.put('/:id', requireRole('supplier'), wrap(async (req, res) => {
  const sid = supplierOf(req, res);
  if (sid === null) return;
  res.json(await updateDraft(idParam(req), sid, req.body || {}));
}));

router.delete('/:id', requireRole('supplier'), wrap(async (req, res) => {
  const sid = supplierOf(req, res);
  if (sid === null) return;
  await deleteDraft(idParam(req), sid);
  res.status(204).end();
}));

router.post('/:id/submit', requireRole('supplier'), wrap(async (req, res) => {
  const sid = supplierOf(req, res);
  if (sid === null) return;
  res.json(await submitInvoice(idParam(req), sid));
}));

router.post('/:id/cancel', requireRole('supplier'), wrap(async (req, res) => {
  const sid = supplierOf(req, res);
  if (sid === null) return;
  res.json(await cancelInvoice(idParam(req), sid));
}));

router.post('/:id/accept', requireRole('owner'), wrap(async (req, res) => {
  res.json(await decideInvoice(idParam(req), req.user!.id, 'accept'));
}));

router.post('/:id/reject', requireRole('owner'), wrap(async (req, res) => {
  res.json(await decideInvoice(idParam(req), req.user!.id, 'reject', String(req.body?.reason ?? '')));
}));

export default router;
