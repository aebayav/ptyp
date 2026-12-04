// Proforma fatura PDF'i. DejaVu Sans gömülür (Türkçe karakterler için); fontlar
// src/ ve dist/ altında aynı göreli yolla bulunur: server/assets/fonts.
import path from 'path';
import PDFDocument from 'pdfkit';
import type { InvoiceDetail, InvoiceStatus } from './invoices';

const FONT_DIR = path.resolve(__dirname, '../assets/fonts');
const REGULAR = path.join(FONT_DIR, 'DejaVuSans.ttf');
const BOLD = path.join(FONT_DIR, 'DejaVuSans-Bold.ttf');

const STATUS_TR: Record<InvoiceStatus, string> = {
  draft: 'Taslak',
  submitted: 'Gönderildi',
  accepted: 'Kabul edildi',
  rejected: 'Reddedildi',
  cancelled: 'İptal edildi',
};

const M = 40;
const W = 595.28 - 2 * M;
const COLS = [
  { label: 'Kod', w: 70, align: 'left' },
  { label: 'Malzeme', w: 165, align: 'left' },
  { label: 'Miktar', w: 60, align: 'right' },
  { label: 'Birim', w: 45, align: 'left' },
  { label: 'Birim Fiyat', w: 85, align: 'right' },
  { label: 'Tutar', w: 90, align: 'right' },
] as const;

const num = (v: string, digits: number) =>
  Number(v).toLocaleString('tr-TR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const qty = (v: string) =>
  Number(v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
const trDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
};

export async function renderInvoicePdf(inv: InvoiceDetail): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: M, info: { Title: `Fatura ${inv.invoice_no}` } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.registerFont('R', REGULAR);
  doc.registerFont('B', BOLD);
  const money = (v: string) => `${num(v, 2)} ${inv.currency}`;
  const isDraft = inv.status === 'draft';

  const watermark = () => {
    if (!isDraft) return;
    doc.save();
    doc.rotate(-45, { origin: [297.64, 420.94] });
    doc.fillColor('#e4e4e4').font('B').fontSize(110);
    doc.text('TASLAK', 0, 420.94 - 55, { width: 595.28, align: 'center', lineBreak: false });
    doc.restore();
    doc.fillColor('#000000');
  };

  const drawHeader = (y: number): number => {
    doc.font('B').fontSize(9).fillColor('#000000');
    let x = M;
    doc.rect(M, y - 3, W, 18).fill('#eeeeee');
    doc.fillColor('#000000');
    for (const c of COLS) {
      doc.text(c.label, x + 3, y + 2, { width: c.w - 6, align: c.align, lineBreak: false });
      x += c.w;
    }
    return y + 20;
  };

  watermark();
  doc.fillColor('#000000').font('B').fontSize(20).text('FATURA (Proforma)', M, M, { width: W, align: 'center' });
  doc.font('R').fontSize(9).fillColor('#555555').text('Bu belge e-Fatura değildir.', { width: W, align: 'center' });
  doc.fillColor('#000000');

  // Satıcı / alıcı blokları yan yana
  const top = doc.y + 14;
  const colW = (W - 20) / 2;
  const party = (title: string, p: InvoiceDetail['seller'], x: number): number => {
    doc.font('B').fontSize(9).fillColor('#555555').text(title, x, top, { width: colW });
    doc.font('B').fontSize(10).fillColor('#000000').text(p.name, x, doc.y + 2, { width: colW });
    doc.font('R').fontSize(9);
    doc.text(p.address, x, doc.y + 1, { width: colW });
    doc.text(`Vergi Dairesi: ${p.tax_office}`, x, doc.y + 1, { width: colW });
    doc.text(`Vergi No: ${p.tax_number}`, x, doc.y + 1, { width: colW });
    return doc.y;
  };
  const y1 = party('SATICI', inv.seller, M);
  const y2 = party('ALICI', inv.buyer, M + colW + 20);

  let y = Math.max(y1, y2) + 14;
  doc.font('R').fontSize(10);
  doc.text(`Fatura No: ${inv.invoice_no}`, M, y, { width: W / 3, lineBreak: false });
  doc.text(`Tarih: ${trDate(inv.invoice_date)}`, M + W / 3, y, { width: W / 3, lineBreak: false });
  doc.text(`Durum: ${STATUS_TR[inv.status] ?? inv.status}`, M + (2 * W) / 3, y, { width: W / 3, lineBreak: false });
  y += 26;

  y = drawHeader(y);
  const bottom = 841.89 - M - 90; // toplamlar için pay bırakılır
  doc.font('R').fontSize(9);
  for (const l of inv.lines) {
    const cells = [
      l.material_code,
      l.material_name,
      qty(l.quantity),
      l.unit,
      money(l.unit_price),
      money(l.amount),
    ];
    doc.font('R').fontSize(9);
    const h = Math.max(...cells.map((t, i) => doc.heightOfString(t, { width: COLS[i].w - 6 }))) + 6;
    if (y + h > bottom) {
      doc.addPage();
      watermark();
      y = drawHeader(M);
      doc.font('R').fontSize(9);
    }
    let x = M;
    cells.forEach((t, i) => {
      doc.fillColor('#000000').text(t, x + 3, y + 2, { width: COLS[i].w - 6, align: COLS[i].align });
      x += COLS[i].w;
    });
    y += h;
    doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.3).strokeColor('#bbbbbb').stroke();
  }

  // Toplamlar (blok bölünmesin)
  if (y + 80 > 841.89 - M) {
    doc.addPage();
    watermark();
    y = M;
  }
  y += 12;
  const lw = 150;
  const totals: [string, string, boolean][] = [
    ['Ara Toplam', money(inv.subtotal), false],
    [`KDV (%${Number(inv.vat_rate)})`, money(inv.vat_amount), false],
    ['Genel Toplam', money(inv.total), true],
  ];
  for (const [label, value, strong] of totals) {
    doc.font(strong ? 'B' : 'R').fontSize(strong ? 11 : 10).fillColor('#000000');
    doc.text(label, M + W - 300, y, { width: lw, lineBreak: false });
    doc.text(value, M + W - 300 + lw, y, { width: 150, align: 'right', lineBreak: false });
    y += strong ? 18 : 16;
  }

  doc.end();
  return done;
}
