import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { fmtMoney, deadlineInfo } from '../utils';
import Modal from '../components/Modal';
import SupplierQuoteForm from '../components/SupplierQuoteForm';
import BulkQuoteModal from '../components/BulkQuoteModal';

// Satıcı görünümü: yalnızca açık (open) malzemeler, yalnızca kendi teklifleri
export default function SupplierMaterials() {
  const [materials, setMaterials] = useState([]);
  const [myQuotes, setMyQuotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null); // { material, quote? }
  const [notice, setNotice] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [bulkOpen, setBulkOpen] = useState(false);

  async function load() {
    try {
      setError(null);
      const [m, q] = await Promise.all([api.get('/api/materials'), api.get('/api/quotes')]);
      setMaterials(m);
      setMyQuotes(q);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return materials;
    return materials.filter(
      (m) =>
        m.code.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
    );
  }, [materials, search]);

  const isPassed = (m) => m.deadline_passed === true;
  const selectable = filtered.filter((m) => !isPassed(m));
  const allSelected = selectable.length > 0 && selectable.every((m) => selected.has(m.id));
  const selectedMaterials = materials.filter((m) => selected.has(m.id) && !isPassed(m));

  function toggleOne(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allSelected) selectable.forEach((m) => next.delete(m.id));
      else selectable.forEach((m) => next.add(m.id));
      return next;
    });
  }

  async function bulkSaved(count) {
    setBulkOpen(false);
    setSelected(new Set());
    setNotice(`${count} teklif gönderildi.`);
    await load();
  }

  const quoteFor = (id) => myQuotes.find((q) => q.material_id === id);

  async function submitQuote(material, existing, payload) {
    const body = { material_id: material.id, ...payload };
    if (existing) await api.put(`/api/quotes/${existing.id}`, body);
    else await api.post('/api/quotes', body);
    setModal(null);
    setNotice(existing ? 'Teklifiniz güncellendi.' : `"${material.name}" için teklifiniz gönderildi. Teşekkürler!`);
    await load();
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Açık malzemeler</h1>
          <p className="sub">Teklif bekleyen malzemeler</p>
        </div>
      </div>

      {notice && (
        <div className="notice-banner">
          {notice}
        </div>
      )}

      {error && (
        <div className="error-banner">
          <span>Liste yüklenemedi: {error}</span>
          <button className="btn btn-sm" onClick={load}>Tekrar dene</button>
        </div>
      )}

      <div className="toolbar">
        <input
          type="search"
          placeholder="Kod, ad veya kategori ara…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="muted" style={{ alignSelf: 'center', fontSize: 12.5 }}>
          {filtered.length} açık malzeme
        </span>
        <button
          type="button"
          className="btn btn-accent"
          disabled={selectedMaterials.length === 0}
          onClick={() => setBulkOpen(true)}
        >
          Seçilenlere teklif ver ({selectedMaterials.length})
        </button>
      </div>

      {loading ? (
        <div className="empty">Yükleniyor…</div>
      ) : materials.length === 0 ? (
        <div className="empty">
          Şu anda teklif toplanan malzeme yok. Daha sonra tekrar kontrol edin.
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ width: 32 }}>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    disabled={selectable.length === 0}
                    onChange={toggleAll}
                    aria-label="Tümünü seç"
                    title="Tümünü seç"
                  />
                </th>
                <th>Kod</th>
                <th>Malzeme</th>
                <th>Kategori</th>
                <th className="num">Miktar</th>
                <th>Durum</th>
                <th>Son teklif</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((m) => {
                const mine = quoteFor(m.id);
                const passed = isPassed(m);
                const dl = deadlineInfo(m.quote_deadline);
                return (
                  <tr key={m.id}>
                    <td>
                      {!passed && (
                        <input
                          type="checkbox"
                          checked={selected.has(m.id)}
                          onChange={() => toggleOne(m.id)}
                          aria-label={`${m.name} seç`}
                        />
                      )}
                    </td>
                    <td className="muted">{m.code}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{m.name}</div>
                      {m.spec && <div className="muted" style={{ fontSize: 11.5, maxWidth: 300 }}>{m.spec}</div>}
                    </td>
                    <td>{m.category || <span className="muted">—</span>}</td>
                    <td className="num">{m.quantity} {m.unit}</td>
                    <td><span className="badge badge-blue">Teklif Toplanıyor</span></td>
                    <td>
                      {dl.level === 'none' ? (
                        <span className="muted">{dl.text}</span>
                      ) : (
                        <span className={`badge ${dl.level === 'passed' ? 'badge-red' : dl.level === 'soon' ? 'badge-amber' : 'badge-gray'}`}>
                          {dl.text}
                        </span>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {mine ? (
                        <>
                          <span className="badge badge-green">Teklifiniz: {fmtMoney(mine.price, mine.currency)}</span>{' '}
                          <button className="btn btn-sm" disabled={passed} onClick={() => setModal({ material: m, quote: mine })}>
                            Güncelle
                          </button>
                        </>
                      ) : (
                        <button className="btn btn-sm btn-accent" disabled={passed} onClick={() => setModal({ material: m })}>
                          Teklif Ver
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {bulkOpen && (
        <BulkQuoteModal
          materials={selectedMaterials}
          myQuotes={myQuotes}
          onCancel={() => setBulkOpen(false)}
          onSaved={bulkSaved}
        />
      )}

      {modal && (
        <Modal
          title={`${modal.quote ? 'Teklifi Güncelle' : 'Teklif Ver'} — ${modal.material.name}`}
          onClose={() => setModal(null)}
        >
          <SupplierQuoteForm
            initial={modal.quote}
            onCancel={() => setModal(null)}
            onSubmit={(payload) => submitQuote(modal.material, modal.quote, payload)}
          />
        </Modal>
      )}
    </div>
  );
}
