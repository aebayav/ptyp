import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { renderInvoicePdf } from '../src/invoice-pdf';
import type { InvoiceDetail } from '../src/invoices';

const party = (name: string) => ({
  name,
  tax_office: 'Şişli V.D.',
  tax_number: '1234567890',
  address: 'Çelik Sok. No:5 Ğ Ü Ö, İstanbul',
});

function fixture(lineCount: number, status: InvoiceDetail['status'] = 'draft'): InvoiceDetail {
  return {
    id: 1,
    supplier_id: 1,
    supplier_name: 'Şişli Çelik İletken Ğ Ü Ö',
    invoice_no: 'PTYP-2026-0001',
    invoice_date: '2026-12-04',
    currency: 'TRY',
    vat_rate: '20',
    subtotal: '1234567.50',
    vat_amount: '246913.50',
    total: '1481481.00',
    status,
    notes: '',
    reject_reason: '',
    submitted_at: null,
    decided_at: null,
    created_at: '2026-12-04T10:00:00Z',
    seller: party('Şişli Çelik İletken Ğ Ü Ö'),
    buyer: party('Alıcı Enerji Ltd. Şti.'),
    lines: Array.from({ length: lineCount }, (_, i) => ({
      quote_id: i + 1,
      position: i + 1,
      material_code: `MLZ-${i + 1}`,
      material_name: `Şişli Çelik İletken Ğ Ü Ö ${i + 1}`,
      unit: 'adet',
      quantity: '10.000',
      unit_price: '42.50',
      amount: '425.00',
    })),
    invalid_lines: [],
  };
}

describe('renderInvoicePdf', () => {
  it('geçerli bir PDF üretir', async () => {
    const buf = await renderInvoicePdf(fixture(3));
    expect(buf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('60 kalem birden çok sayfa üretir', async () => {
    const buf = await renderInvoicePdf(fixture(60));
    const pages = (buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
    expect(pages).toBeGreaterThanOrEqual(2);
    const tmp = path.join(os.tmpdir(), 'ptyp-sample-invoice.pdf');
    fs.writeFileSync(tmp, buf);
    expect(fs.statSync(tmp).size).toBeGreaterThan(10_000);
  });

  it('kabul edilmiş fatura da hata vermeden çizilir', async () => {
    await expect(renderInvoicePdf(fixture(2, 'accepted'))).resolves.toBeInstanceOf(Buffer);
  });
});
