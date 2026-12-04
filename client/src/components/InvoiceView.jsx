import { fmtMoney, fmtNum, fmtDate, INVOICE_STATUS, StatusBadge } from '../utils';

export function Totals({ subtotal, vat, total, vatRate, currency }) {
  return (
    <div style={{ textAlign: 'right', marginTop: 8 }}>
      <div>Ara toplam: {fmtMoney(subtotal, currency)}</div>
      <div>KDV (%{Number(vatRate)}): {fmtMoney(vat, currency)}</div>
      <div style={{ fontWeight: 700 }}>Toplam: {fmtMoney(total, currency)}</div>
    </div>
  );
}

function PartyBlock({ title, party }) {
  return (
    <div style={{ flex: 1, minWidth: 200 }}>
      <div className="muted" style={{ fontSize: 11.5, textTransform: 'uppercase' }}>{title}</div>
      <div style={{ fontWeight: 600 }}>{party?.name || '—'}</div>
      {party?.tax_office && <div style={{ fontSize: 12.5 }}>V.D.: {party.tax_office}</div>}
      {party?.tax_number && <div style={{ fontSize: 12.5 }}>VKN: {party.tax_number}</div>}
      {party?.address && <div className="muted" style={{ fontSize: 12.5 }}>{party.address}</div>}
    </div>
  );
}

// Salt okunur fatura gövdesi (satıcı ve yönetici ekranlarında ortak).
// showParties: satıcı/alıcı taraf bloklarını göster. children: kalemlerin altına (ör. işlem düğmeleri).
export default function InvoiceView({ invoice, showParties = false, children }) {
  const currency = invoice.currency;
  return (
    <div>
      <div style={{ marginBottom: 8 }}>
        <StatusBadge meta={INVOICE_STATUS[invoice.status]} />{' '}
        <span className="muted">{fmtDate(invoice.invoice_date)}</span>
      </div>
      {showParties && (
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
          <PartyBlock title="Satıcı" party={invoice.seller} />
          <PartyBlock title="Alıcı" party={invoice.buyer} />
        </div>
      )}
      {invoice.status === 'rejected' && invoice.reject_reason && (
        <div className="form-error">Ret gerekçesi: {invoice.reject_reason}</div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Malzeme</th>
              <th className="num">Miktar</th>
              <th className="num">Birim fiyat</th>
              <th className="num">Tutar</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((l) => (
              <tr key={l.quote_id}>
                <td>
                  <div style={{ fontWeight: 600 }}>{l.material_name}</div>
                  <div className="muted" style={{ fontSize: 11.5 }}>{l.material_code}</div>
                </td>
                <td className="num">{fmtNum(l.quantity)} {l.unit}</td>
                <td className="num">{fmtMoney(l.unit_price, currency)}</td>
                <td className="num">{fmtMoney(l.amount, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {invoice.notes && <p className="muted">Not: {invoice.notes}</p>}
      <Totals
        subtotal={Number(invoice.subtotal)}
        vat={Number(invoice.vat_amount)}
        total={Number(invoice.total)}
        vatRate={invoice.vat_rate}
        currency={currency}
      />
      {children}
    </div>
  );
}
