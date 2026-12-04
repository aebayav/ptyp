# Satıcı Portalı (Fatura, Son Teklif Tarihi, Toplu Teklif, Bildirimler) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Satıcı portalına kazanılan tekliflerden fatura oluşturma (yönetici kabul/ret, sunucuda PDF), malzeme bazında son teklif tarihi, toplu teklif ve satıcıya hedefli uygulama içi bildirimler eklemek.

**Architecture:** İş kuralları, `subcontractors.ts` kalıbında olduğu gibi route'lardan ayrı alan modüllerinde (`invoices.ts`, `quote-deadline.ts`, `bulk-quotes.ts`, `supplier-notify.ts`) durur. Bu modüller tipli hata (`InvoiceError` vb.) fırlatır, route'lar ince kalır. Şema değişikliklerinin hepsi tek bir migrasyonda yapılır (id 26). Bildirimler mevcut `notifications` tablosuna `supplier_id` ve `source` alanları eklenerek hedeflenir. "Bir teklif bir kez faturalanır" ve "fatura no benzersiz" kuralları kısmi UNIQUE index'lerle veritabanında zorlanır.

**Tech Stack:** Express 5 + TypeScript, PostgreSQL (`pg`), Vitest, React 18 + Vite, `pdfkit` (yeni) + DejaVu Sans TTF (yeni, gömülü).

**Spec:** `docs/superpowers/specs/2026-12-04-satici-portali-design.md`

## Global Constraints

- Üretilen belge resmi fatura değildir. PDF'te başlık "FATURA (Proforma)" olur ve "Bu belge e-Fatura değildir." ibaresi bulunur. Arayüzde fatura ekranlarında da aynı ibare görünür.
- Satıcıya hiçbir bildirim e-postayla gitmez. Satıcıya hedefli kayıtlar yöneticilerin sabah özetine de girmez.
- Faturayı yalnızca satıcı oluşturur, düzenler, siler ve iptal eder. Yönetici yalnızca kabul ve ret eder.
- KDV oranları: 0, 1, 10, 20; varsayılan 20. Para birimleri: TRY, USD, EUR. Bir fatura tek para biriminde kesilir.
- Önerilen fatura numarasının biçimi `PTYP-<yıl>-<4 haneli sıra>` (ör. `PTYP-2026-0001`).
- Son teklif tarihi Europe/Istanbul saatine göre yorumlanır. Saat girilmezse 23:59 kabul edilir.
- Para tutarları SQL tarafında `NUMERIC` ile ve `ROUND(...,2)` kullanılarak hesaplanır. JS'te kayan nokta ile toplanan bir tutar veritabanına yazılmaz.
- Yetki her uç noktada sunucuda zorlanır. Satıcı her zaman `req.user.supplier_id` ile filtrelenir. Başka satıcıya ait kayıt istendiğinde 403 değil **404** döner (kaydın varlığı sızmamalı).
- Arayüz metinleri Türkçe olur ve mevcut sınıflar kullanılır: `page-head`, `toolbar`, `table-wrap`, `Modal`, `badge-*`, `btn*`, `field`, `form-row`, `form-error`, `notice-banner`, `error-banner`, `empty`.
- Veritabanı testleri `server/test/*.db.test.ts` dosyalarında `describe.skipIf(process.env.PTYP_TEST_DB !== '1')` kalıbıyla yazılır. Çalıştırma komutu: `cd server && PTYP_TEST_DB=1 PGHOST=localhost PGPORT=5432 PGUSER=ptyp_test PGPASSWORD=ptyp_test PGDATABASE=ptyp_test npx vitest run <dosya>`. Yerelde Postgres yoksa `docker run -d --name ptyp-test-pg -e POSTGRES_USER=ptyp_test -e POSTGRES_PASSWORD=ptyp_test -e POSTGRES_DB=ptyp_test -p 5432:5432 postgres:16` ile başlatılır.
- Çalışma `main` dışında bir dalda yapılır: `feat/satici-portali`.
- Yeni modüllerdeki `Queryable` tipi `server/src/supplier-notify.ts`'ten import edilir (Task 2). Task 1 bu tipi kullanmaz.

## Review Focus

1. **Satıcı başka satıcının fatura id'siyle detay veya PDF ister** → 404 döner, içerik sızmaz. *(Task 5 ve Task 7 testleri)*
2. **Aynı teklif iki taslağa aynı anda eklenir** (iki sekme) → biri başarılı olur, diğeri anlaşılır bir 409 alır. *(Task 5 testi)*
3. **Yönetici, taslakta duran bir teklifin seçimini kaldırır, ardından satıcı "Gönder" der** → 400 döner ve hangi kalemin geçersiz olduğu söylenir. Taslak bozulmaz. *(Task 5 testi)*
4. **Satıcı sayfayı açtığında süre dolmamıştır, gönderdiğinde dolmuştur** → tekli teklifte 400 döner. Toplu teklifte hiçbir satır kaydedilmez ve o satır hatalı olarak işaretlenir. *(Task 3 ve Task 4 testleri)*
5. **Vergi numarası boş olan bir satıcı faturayı gönderir** → 400 döner ve "Firma bilgilerim" ekranına yönlendiren bir mesaj gösterilir. Alıcı firma bilgisi eksikse ayrı bir mesaj çıkar. *(Task 5 testi)*

---

### Task 1: Şema, firma vergi bilgileri ve alıcı firma profili

**Files:**
- Modify: `server/src/migrations.ts` (listenin sonuna id 26 `supplier_portal`)
- Create: `server/src/routes/company-profile.ts`
- Modify: `server/src/routes/suppliers.ts` (vergi alanları + `/me` uçları, owner kısıtından önce)
- Modify: `server/src/index.ts` (`app.use('/api/company-profile', companyProfileRouter)`)
- Test: `server/test/supplier-profile.db.test.ts`

**Interfaces:**
- Produces (şema, migrasyon 26 — tümü idempotent):
  - `suppliers.tax_office TEXT NOT NULL DEFAULT ''`, `suppliers.tax_number TEXT NOT NULL DEFAULT ''`
  - `materials.quote_deadline TIMESTAMPTZ` (NULL = sınırsız)
  - `notifications.supplier_id INTEGER REFERENCES suppliers(id) ON DELETE CASCADE` (NULL = personel), `notifications.source TEXT NOT NULL DEFAULT 'rule'` (`'rule'|'event'`), index `idx_notifications_supplier ON notifications(supplier_id) WHERE supplier_id IS NOT NULL`
  - `company_profile(id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1), name, tax_office, tax_number, address, phone, email TEXT NOT NULL DEFAULT '', updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`
  - `invoices(id SERIAL PK, supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT, invoice_no TEXT NOT NULL, invoice_date DATE NOT NULL DEFAULT CURRENT_DATE, currency TEXT NOT NULL DEFAULT 'TRY', vat_rate NUMERIC(5,2) NOT NULL DEFAULT 20, subtotal/vat_amount/total NUMERIC(16,2) NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','accepted','rejected','cancelled')), seller_name/seller_tax_office/seller_tax_number/seller_address/buyer_name/buyer_tax_office/buyer_tax_number/buyer_address/notes/reject_reason TEXT NOT NULL DEFAULT '', created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL, submitted_at/decided_at TIMESTAMPTZ, created_at/updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`
  - `invoice_lines(id SERIAL PK, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE, quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE RESTRICT, active BOOLEAN NOT NULL DEFAULT true, position INTEGER NOT NULL DEFAULT 0, material_code/material_name/unit TEXT NOT NULL DEFAULT '', quantity NUMERIC(12,2) NOT NULL DEFAULT 0, unit_price NUMERIC(14,2) NOT NULL DEFAULT 0, amount NUMERIC(16,2) NOT NULL DEFAULT 0)`
  - `CREATE UNIQUE INDEX uq_invoice_lines_active_quote ON invoice_lines(quote_id) WHERE active`
  - `CREATE UNIQUE INDEX uq_invoices_supplier_no ON invoices(supplier_id, invoice_no) WHERE status <> 'cancelled'`
  - `CREATE INDEX idx_invoices_supplier_status ON invoices(supplier_id, status)`
- Produces (HTTP):
  - `GET /api/company-profile` (owner, supplier) → `{ name, tax_office, tax_number, address, phone, email }` (satır yoksa boş alanlar)
  - `PUT /api/company-profile` (owner) → aynı şekil; upsert `id = 1`
  - `GET /api/suppliers/me`, `PUT /api/suppliers/me` (supplier) → kendi kartı. `name` salt okunurdur. Düzenlenebilenler: `phone, email, address, tax_office, tax_number`.
  - Owner `POST/PUT /api/suppliers` `tax_office`, `tax_number` alanlarını da kabul eder ve döner.
- Produces (TS, `server/src/routes/suppliers.ts` içinde export): `validateTaxNumber(raw: string): string | null` → hata mesajı ya da null. Boş değer geçerlidir. Dolu değer 10 veya 11 rakamdan oluşmalı; değilse mesaj `'Vergi numarası 10 (VKN) veya 11 (TCKN) haneli olmalıdır.'`

- [ ] **Step 1: Dalı aç** — `git checkout -b feat/satici-portali`
- [ ] **Step 2: Failing test yaz** — `server/test/supplier-profile.db.test.ts`:
  - `migrasyon 26 tabloları ve kısmi indexleri oluşturur`: `pg_indexes` içinde `uq_invoice_lines_active_quote` ve `uq_invoices_supplier_no` bulunur. `initSchema()` iki kez çağrılınca hata vermez.
  - `validateTaxNumber`: `''` → null, `'1234567890'` → null, `'12345678901'` → null, `'12345'` → mesaj, `'12345abcde'` → mesaj.
  - `company_profile tek satırdır`: `INSERT INTO company_profile (id) VALUES (2)` CHECK ihlaliyle reddedilir.
- [ ] **Step 3: Testin başarısız olduğunu gör** — çalıştırma komutu için Global Constraints'e bak, dosya `test/supplier-profile.db.test.ts`. Beklenen: FAIL (index yok / export yok).
- [ ] **Step 4: Migrasyon 26'yı, `validateTaxNumber`'ı, `/me` uçlarını ve company-profile route'unu yaz.** `/me` uçları `router.use(requireAuth, requireRole('owner'))` satırından **önce** `router.get('/me', requireAuth, requireRole('supplier'), …)` olarak tanımlanır. Satıcının `supplier_id`'si yoksa 403 döner (mesaj quotes.ts'teki ile aynı). Owner `DELETE /api/suppliers/:id`'ye dokunma, o Task 6'da değişecek.
- [ ] **Step 5: Testi geçir** — aynı komut, beklenen PASS. Ardından `cd server && npx vitest run` (unit) ve `npm --prefix server run build` hatasız tamamlanmalı.
- [ ] **Step 6: Commit** — `git add server && git commit -m "feat(tedarik): fatura şeması, satıcı vergi bilgileri ve alıcı firma profili"`

### Task 2: Satıcıya hedefli bildirim altyapısı

**Files:**
- Create: `server/src/supplier-notify.ts`
- Modify: `server/src/notifications.ts` (`Alert.supplier_id`, eşitleme, 30 gün temizliği, özet filtresi)
- Modify: `server/src/routes/notifications.ts` (supplier rolü + kapsam filtresi)
- Test: `server/test/supplier-notify.db.test.ts`

**Interfaces:**
- Consumes: Task 1 şeması (`notifications.supplier_id`, `notifications.source`).
- Produces (`server/src/supplier-notify.ts`):
  ```ts
  export interface Queryable { query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }> }
  export interface EventNotice { kind: string; key: string; title: string; body?: string; link: string; severity?: 'info' | 'warning' | 'critical' }
  export async function notifySupplier(db: Queryable, supplierId: number, n: EventNotice): Promise<void>
  export async function notifyAllSuppliers(db: Queryable, n: EventNotice): Promise<void> // her satıcı için key = `${n.key}:s${id}`
  export async function notifyStaff(db: Queryable, n: EventNotice): Promise<void>         // supplier_id NULL
  export async function resolveNotice(db: Queryable, key: string): Promise<void>
  ```
  Upsert davranışı: `source='event'`, `severity` varsayılanı `'info'`. Çakışmada title/body/link/severity/supplier_id güncellenir; `created_at = now()`, `updated_at = now()`, `resolved_at = NULL` olur ve o kaydın `notification_reads` satırları silinir. Böylece aynı olay yeniden olursa (malzeme yeniden açıldı, teklif yeniden seçildi) kayıt yeniden okunmamış görünür.
- Produces (`notifications.ts`): `Alert` arayüzüne `supplier_id?: number | null` eklenir. Eşitlemedeki INSERT `supplier_id` ve `source='rule'` yazar. Çözme sorgusuna `AND source = 'rule'` eklenir. Aynı transaction içinde `UPDATE notifications SET resolved_at = now() WHERE source = 'event' AND resolved_at IS NULL AND created_at < now() - interval '30 days'` çalışır. Özet sorgusu `WHERE resolved_at IS NULL AND supplier_id IS NULL` olur.
- Produces (HTTP): `router.use(requireAuth, requireRole('owner', 'field', 'supplier'))`. Kapsam kuralı: supplier için `n.supplier_id = <kendi supplier_id>` (yoksa boş liste), owner ve field için `n.supplier_id IS NULL` (field'da mevcut `FIELD_KINDS` filtresi korunur). Bu kapsam `GET /`, `POST /:id/read` (kapsam dışındaki id sessizce yok sayılır) ve `POST /read-all` için geçerlidir. `/refresh`, `/email-status`, `/test-email` owner'a özel kalır.

- [ ] **Step 1: Failing test yaz** — `server/test/supplier-notify.db.test.ts` (mailer'ı `notifications.db.test.ts`'teki gibi mock'la):
  - `satıcı bildirimi yalnızca o satıcıya görünür`: Satıcı A'ya `notifySupplier` çağrılır. Bildirim listesini döndüren sorgu fonksiyonu route'tan export edilmeli: `listNotifications(db, user: { id, role, supplier_id }): Promise<{ items, unread }>`. A kullanıcısı 1 kayıt görür, B kullanıcısı 0, owner 0.
  - `eşitleme olay bildirimlerini çözmez`: `notifySupplier` + `notifyStaff` sonrasında `syncNotifications()` çalışır, iki kaydın `resolved_at` değeri NULL kalır.
  - `30 günden eski olay bildirimi eşitlemede çözülür`: `created_at` 31 gün geriye çekilir → `syncNotifications()` → `resolved_at` dolu olur.
  - `aynı key ile yeniden bildirim okunmamışa döner`: okundu işaretlenir → aynı key ile `notifySupplier` → `read === false`.
  - `notifyAllSuppliers her satıcıya bir kayıt açar`: 2 satıcı varken key `material_open:m5` ile çağrılır → `material_open:m5:s<idA>` ve `…:s<idB>` kayıtları oluşur.
  - `sabah özeti satıcı kayıtlarını içermez`: Bildirim eklendikten sonra `sendDailyDigest()` çalışır, gönderilen e-posta gövdesinde satıcı bildiriminin başlığı geçmez.
- [ ] **Step 2: Testin başarısız olduğunu gör** — beklenen: FAIL (modül yok).
- [ ] **Step 3: `supplier-notify.ts`'yi, `notifications.ts` değişikliklerini ve route'u yaz.** Route'taki sorgu `listNotifications(db, user)` fonksiyonuna taşınıp export edilir. `GET /` bu fonksiyonu çağırır.
- [ ] **Step 4: Testleri geçir** — `supplier-notify.db.test.ts` ve mevcut `notifications.db.test.ts` PASS olmalı.
- [ ] **Step 5: Commit** — `feat(bildirim): satıcıya hedefli uygulama içi bildirimler`

### Task 3: Son teklif tarihi ve "malzeme açıldı" bildirimi

**Files:**
- Create: `server/src/quote-deadline.ts`
- Modify: `server/src/routes/materials.ts` (deadline alanı, satıcı listesi alanları, açılış bildirimi)
- Modify: `server/src/routes/quotes.ts` (satıcının POST/PUT/DELETE işlemlerinde süre kontrolü)
- Modify: `server/src/notifications.ts` (`quote_deadline` kuralı → `RULES`)
- Test: `server/test/quote-deadline.test.ts` (unit), `server/test/quote-deadline.db.test.ts`

**Interfaces:**
- Consumes: Task 2 `notifyAllSuppliers`.
- Produces (`server/src/quote-deadline.ts`):
  ```ts
  export function parseDeadline(raw: unknown): string | null
  // '' | null | undefined → null; 'YYYY-MM-DD' → 'YYYY-MM-DD 23:59'; 'YYYY-MM-DDTHH:mm' veya 'YYYY-MM-DD HH:mm' → 'YYYY-MM-DD HH:mm';
  // geçersiz biçim/takvim tarihi → throw new Error('Son teklif tarihi geçersiz.')
  export const DEADLINE_TZ = 'Europe/Istanbul';
  export async function supplierQuoteBlock(db: Queryable, materialId: number): Promise<string | null>
  // null = teklif verilebilir; aksi halde mesaj:
  // 'Seçilen malzeme bulunamadı.' | 'Bu malzeme için teklif toplama kapatılmış.' | 'Bu malzeme için son teklif tarihi geçti.'
  ```
  Yazma sırasında `$n::timestamp AT TIME ZONE 'Europe/Istanbul'` kullanılır. Okumada iki alan döner: `quote_deadline` (ISO, geri sayım için) ve `quote_deadline_local` (`to_char(quote_deadline AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD"T"HH24:MI')`, form için).
- Produces (HTTP):
  - Owner `POST/PUT /api/materials` `quote_deadline` alanını kabul eder (geçersizse 400 ve parse mesajı) ve liste ile tekil yanıtta `quote_deadline`, `quote_deadline_local` döner.
  - Satıcı `GET /api/materials` mevcut alanlara ek olarak `quote_deadline`, `deadline_passed` (boolean, SQL'de `quote_deadline IS NOT NULL AND quote_deadline < now()`) döner. Süresi geçmiş ama durumu hâlâ `open` olan malzemeler listede kalır.
  - Satıcının `POST /api/quotes`, `PUT /api/quotes/:id` ve `DELETE /api/quotes/:id` istekleri `supplierQuoteBlock` sonucu null değilse 400 ve o mesajla reddedilir. PUT'ta kontrol edilen malzeme mevcut teklifin malzemesidir. Mevcut `status !== 'open'` kontrolü bu fonksiyona taşınır. Owner bu kontrolden etkilenmez.
  - Malzeme `open` durumuyla oluşturulduğunda veya durumu başka bir değerden `open`'a geçtiğinde `notifyAllSuppliers(pool, { kind: 'material_open', key: 'material_open:m<id>', title: '"<ad>" teklife açıldı', body: '<miktar> <birim>' + (deadline ? ' · Son teklif: <gg.aa.yyyy ss:dd>' : ''), link: '/malzemeler' })` çağrılır.
- Produces (kural): `RULES.quote_deadline`. Durumu `open` olan ve `quote_deadline` değeri `now()` ile `now() + interval '24 hours'` arasında kalan her malzeme için, o malzemeye teklifi olmayan her satıcıya şu uyarı üretilir: `{ key: 'quote_deadline:m<mid>:s<sid>', kind: 'quote_deadline', severity: 'warning', project_id: null, supplier_id: sid, title: '"<ad>" için son teklif: <gg.aa.yyyy ss:dd>', body: 'Henüz teklif vermediniz.', link: '/malzemeler' }`.

- [ ] **Step 1: Unit test yaz** — `quote-deadline.test.ts`: `parseDeadline('')` → null; `('2026-12-10')` → `'2026-12-10 23:59'`; `('2026-12-10T14:30')` → `'2026-12-10 14:30'`; `('2026-02-30')` hata fırlatır; `('10.12.2026')` hata fırlatır.
- [ ] **Step 2: DB test yaz** — `quote-deadline.db.test.ts`:
  - `süresi geçmiş malzemeye satıcı teklif veremez`: `quote_deadline = now() - interval '1 minute'` → `supplierQuoteBlock` → `'Bu malzeme için son teklif tarihi geçti.'`
  - `süresi gelecekte olan malzeme serbest`: → null.
  - `deadline kuralı yalnızca teklifi olmayan satıcıya uyarı üretir`: A teklif vermiş, B vermemiş; deadline +2 saat → `RULES.quote_deadline(pool)` B için tek bir uyarı döner, `supplier_id = B`.
  - `deadline 24 saatten uzaksa uyarı yok`: +30 saat → boş.
- [ ] **Step 3: Testlerin başarısız olduğunu gör.**
- [ ] **Step 4: Uygula** (`quote-deadline.ts`, materials/quotes route'ları, kural).
- [ ] **Step 5: Testleri geçir, ardından build** — `npm --prefix server run build`.
- [ ] **Step 6: Commit** — `feat(tedarik): son teklif tarihi ve malzeme açıldı bildirimi`

### Task 4: Toplu teklif

**Files:**
- Create: `server/src/bulk-quotes.ts`
- Modify: `server/src/routes/quotes.ts` (`POST /bulk`, `/:id` route'larından **önce**)
- Test: `server/test/bulk-quotes.db.test.ts`

**Interfaces:**
- Consumes: Task 3 `supplierQuoteBlock`.
- Produces:
  ```ts
  export interface BulkQuoteInput {
    currency: string; validity_date: string; notes: string;
    items: { material_id: number; price: number; delivery_days: number | null }[];
  }
  export class BulkQuoteError extends Error {
    constructor(message: string, public rowErrors: { material_id: number; error: string }[] = []) { super(message); }
  }
  export async function saveBulkQuotes(supplierId: number, input: BulkQuoteInput): Promise<any[]> // QUOTE_SELECT biçiminde kayıtlar
  ```
  Tek transaction içinde çalışır, hep-ya-hiç. Önce tüm satırlar doğrulanır, ardından yazılır. Satır hataları şunlardır: `supplierQuoteBlock` mesajı; `"Teklif fiyatı 0'dan büyük olmalıdır."`; satıcının bu malzemedeki teklifi `selected` ise `'Seçilmiş teklif değiştirilemez.'`; aynı `material_id` tekrarlanırsa `'Bu malzeme listede birden fazla kez var.'`. Herhangi bir satırda hata varsa `throw new BulkQuoteError('Bazı satırlar kaydedilemedi; hiçbir teklif gönderilmedi.', rowErrors)`. Ortak alan hataları (`items` boş, geçersiz para birimi, geçersiz geçerlilik tarihi) satır hatası olmadan aynı sınıfla fırlatılır. Satıcının bu malzemede teklifi varsa en son `updated_at` değerine sahip teklif güncellenir, yoksa yeni teklif eklenir (`status = 'received'`).
- Produces (HTTP): `POST /api/quotes/bulk` (yalnızca supplier) → 200 `{ quotes }` veya 400 `{ error, row_errors }`.

- [ ] **Step 1: Failing test yaz:**
  - `geçerli iki satır kaydedilir; mevcut teklif güncellenir`: Bir malzemede önceden teklif var (fiyat 100). Bulk çağrısı `[{m1, 120}, {m2, 50}]` → teklif sayısı 2 olur, m1'in fiyatı 120.
  - `bir satır süresi geçmişse hiçbiri kaydedilmez`: m2'nin deadline'ı geçmiş → `BulkQuoteError` fırlar, `rowErrors` `[{ material_id: m2, error: 'Bu malzeme için son teklif tarihi geçti.' }]` olur, m1'in fiyatı değişmez.
  - `seçilmiş teklif satırı reddedilir`.
  - `tekrarlanan malzeme reddedilir`.
- [ ] **Step 2: Testin başarısız olduğunu gör.**
- [ ] **Step 3: Uygula.**
- [ ] **Step 4: Testleri geçir.**
- [ ] **Step 5: Commit** — `feat(tedarik): toplu teklif`

### Task 5: Fatura alan modülü

**Files:**
- Create: `server/src/invoices.ts`
- Test: `server/test/invoices.db.test.ts`

**Interfaces:**
- Consumes: Task 1 şeması, Task 2 `notifySupplier`, `notifyStaff`, `resolveNotice`.
- Produces:
  ```ts
  export class InvoiceError extends Error { constructor(message: string, public status = 400, public details?: unknown) }
  export type InvoiceStatus = 'draft' | 'submitted' | 'accepted' | 'rejected' | 'cancelled';
  export const VAT_RATES = [0, 1, 10, 20];
  export const LOCKING_STATUSES: InvoiceStatus[] = ['submitted', 'accepted', 'rejected'];
  export interface DraftInput { invoice_no: string; invoice_date: string; vat_rate: number; notes: string; quote_ids: number[] }
  export interface InvoiceLine { quote_id: number; position: number; material_code: string; material_name: string; unit: string; quantity: string; unit_price: string; amount: string }
  export interface Party { name: string; tax_office: string; tax_number: string; address: string }
  export interface InvoiceDetail {
    id: number; supplier_id: number; supplier_name: string; invoice_no: string; invoice_date: string; currency: string;
    vat_rate: string; subtotal: string; vat_amount: string; total: string; status: InvoiceStatus; notes: string; reject_reason: string;
    submitted_at: string | null; decided_at: string | null; created_at: string;
    seller: Party; buyer: Party;                // taslakta güncel kart/profil, sonrasında anlık görüntü
    lines: InvoiceLine[];
    invalid_lines: { quote_id: number; material_name: string; reason: string }[]; // yalnızca taslakta dolu olabilir
  }
  export async function listBillableQuotes(db: Queryable, supplierId: number, invoiceId?: number): Promise<any[]>
  export async function suggestInvoiceNo(db: Queryable, supplierId: number, year: number): Promise<string>
  export async function listInvoices(filter: { supplierId?: number; status?: InvoiceStatus }): Promise<any[]> // detay değil özet: id, no, tarih, satıcı, para birimi, toplam, durum, kalem sayısı
  export async function getInvoice(id: number, supplierId?: number): Promise<InvoiceDetail>
  export async function createDraft(supplierId: number, userId: number, input: DraftInput): Promise<InvoiceDetail>
  export async function updateDraft(id: number, supplierId: number, input: DraftInput): Promise<InvoiceDetail>
  export async function deleteDraft(id: number, supplierId: number): Promise<void>
  export async function submitInvoice(id: number, supplierId: number): Promise<InvoiceDetail>
  export async function cancelInvoice(id: number, supplierId: number): Promise<InvoiceDetail>
  export async function decideInvoice(id: number, userId: number, decision: 'accept' | 'reject', reason?: string): Promise<InvoiceDetail>
  export async function lockedQuotes(db: Queryable, quoteIds: number[]): Promise<Map<number, string>> // quote_id → invoice_no; yalnızca LOCKING_STATUSES
  export async function releaseDraftLines(db: Queryable, quoteIds: number[]): Promise<void> // taslak faturalardaki bu tekliflere ait satırları siler ve o taslakların toplamlarını yeniden hesaplar
  ```

**Kurallar (spec §2'den, kesin değerler):**
- `supplierId` verilmiş ve kayıt bu satıcıya ait değilse `InvoiceError('Fatura bulunamadı.', 404)`.
- **Kalem hesabı SQL'de yapılır:** `amount = ROUND(m.quantity * q.price, 2)`, `subtotal = SUM(amount)`, `vat_amount = ROUND(subtotal * vat_rate / 100, 2)`, `total = subtotal + vat_amount`. `position` değeri `quote_ids` sırasıdır.
- **create/update doğrulaması:** `invoice_no` boş olamaz (`'Fatura numarası zorunludur.'`). `invoice_date` geçerli bir tarih olmalı. `vat_rate ∈ VAT_RATES` (`'KDV oranı 0, 1, 10 veya 20 olmalıdır.'`). `quote_ids` boş olamaz (`'En az bir teklif seçin.'`). Her teklif bu satıcıya ait ve `selected` olmalı (`'"<malzeme>" faturalanabilir bir teklif değil.'`). Tüm tekliflerin para birimi aynı olmalı (`'Bir faturadaki tüm teklifler aynı para biriminde olmalıdır.'`). `currency` ilk teklifin para biriminden alınır. Yalnızca `draft` durumundaki fatura güncellenebilir/silinebilir; aksi halde `InvoiceError('Yalnızca taslak fatura değiştirilebilir.', 409)`.
- **Unique ihlali (23505) eşlemesi:** `uq_invoice_lines_active_quote` → `InvoiceError('Seçilen tekliflerden biri başka bir faturaya eklendi; listeyi yenileyin.', 409)`; `uq_invoices_supplier_no` → `InvoiceError('Bu fatura numarası zaten kullanılıyor.', 409)`.
- **getInvoice (taslakta):** Kalemler güncel teklif ve malzeme değerleriyle yeniden hesaplanıp kaydedilir. Teklif artık `selected` değilse veya para birimi faturanınkinden farklıysa kalem `invalid_lines` listesine girer, nedeni sırasıyla `'Teklif artık seçili değil.'` veya `'Para birimi faturayla uyuşmuyor.'` olur. `seller` güncel satıcı kartından, `buyer` `company_profile`'dan doldurulur.
- **submitInvoice:** Transaction içinde fatura satırı ve kalemlerin teklifleri `FOR UPDATE` ile kilitlenir, kalemler yeniden hesaplanır. `invalid_lines` boş değilse `InvoiceError('Bazı kalemler artık faturalanamaz.', 400, { invalid_lines })`. Satıcı `name` veya `tax_number` boşsa `InvoiceError('Firma bilgileriniz eksik: "Firma bilgilerim" ekranından vergi dairesi ve vergi numaranızı girin.')`. Alıcı `name` veya `tax_number` boşsa `InvoiceError('Alıcı firma bilgileri eksik; yöneticinizle iletişime geçin.')`. Geçerse taraflar `seller_*`/`buyer_*` sütunlarına kopyalanır, `status = 'submitted'`, `submitted_at = now()` olur ve `notifyStaff({ kind: 'invoice_submitted', key: 'invoice_submitted:<id>', title: '<satıcı> fatura gönderdi: <no>', body: '<toplam> <para birimi>', link: '/faturalar' })` çağrılır.
- **cancelInvoice:** Yalnızca `rejected` → `cancelled`. Aksi halde `InvoiceError('Yalnızca reddedilen fatura iptal edilebilir.', 409)`. Kalemler `active = false` yapılır.
- **decideInvoice:** Yalnızca `submitted` durumundaki fatura için çalışır, aksi halde `InvoiceError('Yalnızca gönderilmiş fatura için karar verilebilir.', 409)`. Ret kararında `reason.trim()` boş olamaz (`'Ret gerekçesi zorunludur.'`). `decided_at`, `decided_by` ve `reject_reason` yazılır, ardından `resolveNotice('invoice_submitted:<id>')` çağrılır. Satıcıya `notifySupplier(sid, { kind: 'invoice_decision', key: 'invoice_decision:<id>', severity: kabul ? 'info' : 'warning', title: kabul ? '<no> numaralı faturanız kabul edildi' : '<no> numaralı faturanız reddedildi', body: kabul ? '' : '<gerekçe>', link: '/faturalarim' })` gönderilir.
- **suggestInvoiceNo:** Satıcının o yıla ait, `cancelled` olmayan ve `^PTYP-<yıl>-\d{4}$` biçimine uyan faturalarındaki en büyük sıra + 1 alınır. Hiç yoksa sıra 1 olur. Sonuç `PTYP-<yıl>-<sıra 4 hane>`.
- **listBillableQuotes:** Satıcının `selected` teklifleri içinden, `invoiceId` dışındaki bir faturada aktif kalemi olmayanlar döner. Her satır şu alanları taşır: `quote_id, material_code, material_name, unit, quantity, price, currency, amount`.

- [ ] **Step 1: Failing test yaz** — `invoices.db.test.ts`. Kurulum: 2 satıcı (A vergi bilgisi dolu, B boş), dolu bir `company_profile`, A'nın 3 seçili teklifi (TRY m1 qty 10 × 12.50, TRY m2 qty 3 × 100, USD m3), bir owner kullanıcısı.
  - `taslak oluşturur ve toplamları SQL ile hesaplar`: `[m1, m2]` ve KDV 20 → subtotal `'425.00'`, vat_amount `'85.00'`, total `'510.00'`, lines.length 2.
  - `farklı para birimi reddedilir`: `[m1, m3]` → 400.
  - `aynı teklif iki taslağa aynı anda eklenemez`: `Promise.allSettled` ile iki `createDraft` aynı `m1` için → biri fulfilled, diğeri `InvoiceError` 409 ile rejected.
  - `başka satıcının faturası 404`: `getInvoice(id, B)` → status 404.
  - `seçimi kaldırılan kalem gönderimi engeller`: m2 teklifi `received` yapılır → `submitInvoice` 400 ile döner, `details.invalid_lines[0].quote_id` m2'nin id'si.
  - `vergi bilgisi eksik satıcı gönderemez`: B'ye seçili bir teklif tanımlanır, B taslak oluşturup gönderir → mesaj `'Firma bilgileriniz eksik'` ile başlar.
  - `gönderim taraf bilgisini kopyalar ve personeli bilgilendirir`: gönderim sonrası `seller_tax_number` dolu olur, `notifications` tablosunda `invoice_submitted:<id>` kaydı `supplier_id IS NULL` ile bulunur.
  - `ret gerekçe ister; ret → iptal → teklif yeniden faturalanır`: Boş gerekçe 400 döner. Gerekçeli ret, satıcıda `invoice_decision:<id>` kaydı oluşturur ve `invoice_submitted:<id>` çözülür. `cancelInvoice` sonrası `listBillableQuotes(A)` m1'i yeniden içerir. Aynı fatura numarasıyla yeni taslak açılabilir.
  - `suggestInvoiceNo`: Hiç fatura yoksa `PTYP-2026-0001`. `PTYP-2026-0007` numaralı bir fatura varken `PTYP-2026-0008`.
  - `lockedQuotes yalnızca kilitleyen durumları sayar`: taslaktaki teklif map'te yer almaz, gönderilmiş faturadaki teklif yer alır.
- [ ] **Step 2: Testin başarısız olduğunu gör.**
- [ ] **Step 3: `invoices.ts`'yi uygula.** Transaction kalıbı için `subcontractors.ts` içindeki `createPayment`'a bak.
- [ ] **Step 4: Testleri geçir.**
- [ ] **Step 5: Commit** — `feat(fatura): satıcı faturası alan modülü`

### Task 6: Yönetici işlemlerinde fatura kilidi ve teklif seçim bildirimleri

**Files:**
- Modify: `server/src/routes/quotes.ts`, `server/src/routes/materials.ts`, `server/src/routes/suppliers.ts`
- Test: `server/test/invoice-locks.db.test.ts`

**Interfaces:**
- Consumes: Task 5 `lockedQuotes`, `releaseDraftLines`. Task 2 `notifySupplier`.
- Kilit hatası ortak mesajı: `'Bu teklif <no> numaralı faturada; önce faturanın iptal edilmesi gerekir.'`, HTTP **409**. Malzeme ve satıcı için mesajlar aynı kalıpta: `'Bu malzemenin teklifi <no> numaralı faturada; …'` ve `'Bu satıcının <no> numaralı faturası var; …'`.
- Kilit kuralı (spec §2 "Faturadaki teklifin korunması"): Her işlem bir transaction içinde, ilgili teklif satırları `SELECT … FOR UPDATE` ile kilitlendikten sonra `lockedQuotes` ile kontrol edilir.
  - `POST /quotes/:id/unselect` ve owner `PUT /quotes/:id` → teklif kilitliyse 409.
  - `POST /quotes/:id/select` → aynı malzemedeki o anki seçili teklif (hedef dışında) kilitliyse 409.
  - Owner `DELETE /quotes/:id` → kilitliyse 409. Değilse önce `releaseDraftLines([id])`, sonra silme.
  - `PUT /materials/:id` → `quantity` veya `unit` değişiyorsa ve malzemenin herhangi bir teklifi kilitliyse 409.
  - `DELETE /materials/:id` → malzemenin teklifleri arasında kilitli olan varsa 409. Değilse `releaseDraftLines(o teklifler)`, sonra silme.
  - `DELETE /suppliers/:id` → satıcının taslak dışında herhangi bir faturası varsa (iptal edilmiş olanlar dahil, geçmiş korunur) 409 ve mesaj `'Bu satıcının faturaları var; geçmiş korunması için silinemez.'` *(kurucu kararı)*. Değilse taslak faturaları silinir, ardından satıcı silinir.
- Bildirimler:
  - select → seçilen teklifin satıcısına `{ kind: 'quote_selected', key: 'quote_selected:<quoteId>', title: '"<malzeme>" teklifiniz seçildi', body: '<fiyat> <para birimi>', link: '/tekliflerim' }`.
  - Select işlemi başka bir seçili teklifi düşürdüyse ve unselect işleminde → o teklifin satıcısına `{ kind: 'quote_unselected', key: 'quote_selected:<quoteId>', severity: 'warning', title: '"<malzeme>" teklifinizin seçimi kaldırıldı', link: '/tekliflerim' }`. Aynı key kullanıldığı için eski "seçildi" kaydının yerini alır.
- `QUOTE_SELECT` sorgusuna aktif fatura numarası eklenir: `(SELECT i.invoice_no FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id WHERE il.quote_id = q.id AND il.active) AS invoice_no` ve `(… i.status …) AS invoice_status`.

- [ ] **Step 1: Failing test yaz.** Route'lar ince kaldığı için kilit kontrolleri route'tan export edilen yardımcılar üzerinden test edilir: quotes.ts'te `assertQuoteMutable(db, quoteId)`, materials.ts'te `assertMaterialMutable(db, materialId, changes: { quantity?: number; unit?: string } | 'delete')`, suppliers.ts'te `assertSupplierDeletable(db, supplierId)`. Hepsi `Promise<void>` döner ve kilitliyse `InvoiceError(…, 409)` fırlatır.
  - `gönderilmiş faturadaki teklif değiştirilemez` → 409, mesajda fatura no geçer.
  - `taslaktaki teklif değiştirilebilir, silinince taslak kalemi de düşer`.
  - `kilitli teklifin malzemesinde miktar değişmez, ad değişir`: `{ quantity: 99 }` → 409; `{}` → geçer.
  - `iptal edilmiş faturası olan satıcı silinemez`.
  - `seçim bildirimi`: select akışı için `selectQuote(db, quoteId)` yardımcısı export edilir. Seçim sonrası seçilen satıcıda `quote_selected:<id>` kaydı bulunur. Başka bir teklif seçildiğinde eski satıcının kaydı `quote_unselected` türüne geçer.
- [ ] **Step 2: Testin başarısız olduğunu gör.**
- [ ] **Step 3: Uygula.** Route handler'ları yardımcıları çağırır, `InvoiceError` → `res.status(e.status).json({ error: e.message })`.
- [ ] **Step 4: Testleri geçir.** Tüm DB testleri (`npx vitest run --project db`) PASS olmalı.
- [ ] **Step 5: Commit** — `feat(fatura): faturadaki teklifleri yönetici işlemlerine karşı kilitle`

### Task 7: Fatura HTTP uçları ve PDF

**Files:**
- Create: `server/src/routes/invoices.ts`, `server/src/invoice-pdf.ts`
- Create: `server/assets/fonts/DejaVuSans.ttf`, `server/assets/fonts/DejaVuSans-Bold.ttf`, `server/assets/fonts/LICENSE-DejaVu.txt`
- Modify: `server/src/index.ts` (`app.use('/api/invoices', invoicesRouter)`), `server/package.json` (`pdfkit`, `@types/pdfkit`), `Dockerfile` (runner aşamasına `COPY server/assets ./server/assets`)
- Test: `server/test/invoice-pdf.test.ts` (unit)

**Interfaces:**
- Consumes: Task 5'teki tüm export'lar.
- Produces (`invoice-pdf.ts`): `export async function renderInvoicePdf(inv: InvoiceDetail): Promise<Buffer>`. Fontlar `path.resolve(__dirname, '../assets/fonts')` altından yüklenir; bu yol hem `src/` hem `dist/` için çalışır. İçerik sırası şöyle: başlık `FATURA (Proforma)`, altında `Bu belge e-Fatura değildir.`, satıcı ve alıcı blokları yan yana (unvan, adres, vergi dairesi, vergi no), fatura no, tarih (gg.aa.yyyy) ve durum etiketi, kalem tablosu (Kod, Malzeme, Miktar, Birim, Birim Fiyat, Tutar), ardından Ara Toplam, `KDV (%<oran>)`, Genel Toplam. Tutarlar `tr-TR` biçiminde ve para birimiyle yazılır. `status === 'draft'` ise sayfa ortasında açık gri, çapraz `TASLAK` filigranı basılır. Uzun kalem listeleri sayfa sonunda tablo başlığını tekrarlayarak yeni sayfaya geçer.
- Produces (HTTP, hepsi `requireAuth`; hata eşlemesi `InvoiceError` → `e.status`, `details` varsa `{ error, ...details }`):
  | Uç | Rol | Fonksiyon |
  |---|---|---|
  | `GET /api/invoices` `?status=&supplier_id=` | owner (filtreli), supplier (yalnızca kendi; `supplier_id` yok sayılır) | `listInvoices` |
  | `GET /api/invoices/billable-quotes` `?invoice_id=` | supplier | `listBillableQuotes` |
  | `GET /api/invoices/next-number` | supplier | `suggestInvoiceNo(yıl = İstanbul'a göre bu yıl)` → `{ invoice_no }` |
  | `GET /api/invoices/:id` | owner, supplier | `getInvoice` |
  | `GET /api/invoices/:id/pdf` | owner, supplier | `getInvoice` + `renderInvoicePdf`; `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="fatura-<no güvenli>.pdf"` |
  | `POST /api/invoices` | supplier | `createDraft` → 201 |
  | `PUT /api/invoices/:id` | supplier | `updateDraft` |
  | `DELETE /api/invoices/:id` | supplier | `deleteDraft` → 204 |
  | `POST /api/invoices/:id/submit` | supplier | `submitInvoice` |
  | `POST /api/invoices/:id/cancel` | supplier | `cancelInvoice` |
  | `POST /api/invoices/:id/accept` | owner | `decideInvoice(…, 'accept')` |
  | `POST /api/invoices/:id/reject` `{ reason }` | owner | `decideInvoice(…, 'reject', reason)` |

  `supplier_id`'si olmayan satıcı hesabı 403 alır (quotes.ts'teki mesajla aynı). Sabit yollar (`billable-quotes`, `next-number`) `/:id` route'undan önce tanımlanır.

- [ ] **Step 1: Bağımlılık ve fontları ekle** — `npm --prefix server install pdfkit` ve `npm --prefix server install -D @types/pdfkit`. DejaVu fontlarını geçici olarak `npm --prefix server install --no-save dejavu-fonts-ttf` ile indir. `node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf`, `DejaVuSans-Bold.ttf` ve lisans dosyasını `server/assets/fonts/` altına kopyala.
- [ ] **Step 2: Failing unit test yaz** — `invoice-pdf.test.ts`. Türkçe karakterli (`'Şişli Çelik İletken Ğ Ü Ö'`) ve 60 kalemli bir taslak `InvoiceDetail` sabiti kurulur.
  - Çıktı `Buffer`'ın ilk 5 baytı `%PDF-`.
  - 60 kalemli fatura birden çok sayfa üretir: `(buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length >= 2`.
  - Hata fırlatmaz.
- [ ] **Step 3: Testin başarısız olduğunu gör.**
- [ ] **Step 4: `invoice-pdf.ts`, route'lar, `index.ts` mount'u ve Dockerfile satırını yaz.**
- [ ] **Step 5: Testi ve build'i geçir** — `cd server && npx vitest run test/invoice-pdf.test.ts`, ardından `npm --prefix server run build`. Sonra elle kontrol: `npm run dev` ile sunucuyu başlat, demo verisinde bir taslak oluşturulduktan sonra (Task 10'dan önce elle) `GET /api/invoices/:id/pdf` ile inen dosya açılır, Türkçe karakterler ve "TASLAK" filigranı görünür.
- [ ] **Step 6: Commit** — `feat(fatura): fatura uçları ve sunucuda PDF üretimi`

### Task 8: İstemci — satıcı portalı

**Files:**
- Create: `client/src/pages/SupplierInvoices.jsx`, `client/src/components/InvoiceEditor.jsx`, `client/src/components/BulkQuoteModal.jsx`, `client/src/pages/SupplierProfile.jsx`
- Modify: `client/src/pages/SupplierMaterials.jsx`, `client/src/pages/SupplierQuotes.jsx`, `client/src/App.jsx`, `client/src/utils.jsx`

**Interfaces:**
- Consumes: Task 1 `/api/suppliers/me`; Task 2 `/api/notifications`; Task 3 satıcı malzeme alanları; Task 4 `/api/quotes/bulk`; Task 6 `invoice_no`/`invoice_status` (teklif listesi); Task 7 fatura uçları.
- Produces (`utils.jsx`):
  - `INVOICE_STATUS = { draft: { label: 'Taslak', cls: 'badge-gray' }, submitted: { label: 'Gönderildi', cls: 'badge-blue' }, accepted: { label: 'Kabul edildi', cls: 'badge-green' }, rejected: { label: 'Reddedildi', cls: 'badge-red' }, cancelled: { label: 'İptal', cls: 'badge-gray' } }`
  - `deadlineInfo(iso: string | null, now = new Date()): { text: string; level: 'none' | 'ok' | 'soon' | 'passed' }`. Metinler: `'Süre sınırı yok'` | `'Son gün: 12 Ara 14:30 · 3 gün kaldı'` | `'… · 5 saat kaldı'` (24 saatten azsa `level: 'soon'`) | `'Süre doldu'`.
  - `VAT_RATES = [0, 1, 10, 20]`

Davranış:
- **App.jsx:** `SUPPLIER_GROUPS` öğelerine `{ to: '/faturalarim', label: 'Faturalarım', icon: Receipt }` ve `{ to: '/firma-bilgilerim', label: 'Firma bilgilerim', icon: Building2 }` eklenir. Satıcı rotalarına iki sayfa eklenir. `NotificationBell` koşulu `(isOwner || isField || isSupplier)` olur; satıcıda `canRefresh={false}`. Bu değişiklik hem üst çubuktaki hem kenar çubuğundaki zil için geçerlidir.
- **SupplierMaterials:** Her satıra bir "Son teklif" sütunu eklenir, değeri `deadlineInfo` ile hesaplanır. `soon` → `badge-amber`, `passed` → `badge-red` ve teklif düğmeleri `disabled` olur. Satır başındaki seçim kutusu yalnızca süresi geçmemiş satırlarda gösterilir. Başlıkta bir "Tümünü seç" kutusu bulunur. Toolbar'da "Seçilenlere teklif ver (N)" düğmesi `BulkQuoteModal`'ı açar.
- **BulkQuoteModal** `({ materials, myQuotes, onCancel, onSaved })`: Seçilen her malzeme bir satırdır: kod/ad, miktar/birim, Birim fiyat* ve Teslim (gün). Satıcının mevcut teklifi varsa değerleri önden doldurulur. Ortak alanlar: para birimi, geçerlilik tarihi, not. Gönderimde `POST /api/quotes/bulk` çağrılır. 400 yanıtında `row_errors` ilgili satırların altında kırmızı olarak gösterilir, üstte `error` yazılır ve modal açık kalır. Başarıda `onSaved(count)` çağrılır ve sayfa `notice-banner` içinde `'<N> teklif gönderildi.'` gösterir.
- **SupplierQuotes:** `invoice_no` doluysa durum yanında `badge-blue` ile `Faturalandı: <no>` gösterilir.
- **SupplierProfile:** `/api/suppliers/me` formu. Firma adı salt okunur. Düzenlenebilenler: telefon, e-posta, adres, vergi dairesi, vergi no. Kaydedince `notice-banner` gösterilir. Vergi no eksikse üstte açıklama: `'Fatura gönderebilmek için vergi dairesi ve vergi numaranızı girin.'`
- **SupplierInvoices:** Başlık "Faturalarım", alt başlık "Bu belge e-Fatura değildir." Tablo sütunları: Fatura no, Tarih, Kalem, Tutar (`fmtMoney(total, currency)`), Durum (`INVOICE_STATUS`). Satır eylemleri durum bazındadır:
  - taslak → Düzenle / Gönder / Sil / PDF
  - gönderildi veya kabul edildi → Görüntüle / PDF
  - reddedildi → Görüntüle (ret gerekçesi kırmızı kutuda) / İptal et / PDF
  - iptal → Görüntüle
  Gönder, Sil ve İptal işlemleri `window.confirm` ister. Gönderim 400 dönüp `invalid_lines` taşırsa düzenleyici açılır ve geçersiz kalemler işaretlenir. PDF için `apiDownload('/api/invoices/<id>/pdf', 'fatura-<no>.pdf')` kullanılır.
- **InvoiceEditor** `({ invoice?, onCancel, onSaved })`: Yeni faturada `next-number` ile fatura no önden doldurulur ve tarih bugün olarak gelir. Faturalanabilir teklifler (`billable-quotes?invoice_id=`) işaretlenebilir bir tablo olarak listelenir. İlk işaretlenen teklifin para birimi dışındaki satırlar devre dışı kalır ve yanında `'Farklı para birimi'` yazar. KDV oranı select ile seçilir (`VAT_RATES`), not alanı vardır. Ara toplam, KDV ve toplam önizlemesi istemcide yalnızca gösterim amacıyla hesaplanır; kaydedilen değerleri sunucu hesaplar. Kaydedince taslak olarak saklanır. `invalid_lines` satırları kırmızı gösterilir ve nedeni yazar. Faturalanabilir teklif yoksa `empty` mesajı: `'Faturalanabilecek seçilmiş teklifiniz yok.'`

- [ ] **Step 1: `utils.jsx` eklemelerini yap.**
- [ ] **Step 2: SupplierProfile ve App.jsx yönlendirme/menü/zil değişikliklerini yap.**
- [ ] **Step 3: SupplierMaterials'a son teklif sütunu, seçim ve BulkQuoteModal ekle; SupplierQuotes'a "Faturalandı" rozetini ekle.**
- [ ] **Step 4: SupplierInvoices + InvoiceEditor.**
- [ ] **Step 5: Build** — `npm --prefix client run build` hatasız.
- [ ] **Step 6: Elle doğrulama** — `npm run dev`, `demo-tedarikci` ile giriş (Task 10 tohum verisi henüz yoksa owner ile bir teklif seçilir ve vergi bilgisi girilir). Akış: toplu teklif → süresi dolmuş satırda düğme kapalı → zilde "teklifiniz seçildi" → fatura oluştur → gönder → PDF iner.
- [ ] **Step 7: Commit** — `feat(portal): satıcı faturaları, toplu teklif, son teklif tarihi ve bildirim zili`

### Task 9: İstemci — yönetici tarafı

**Files:**
- Create: `client/src/pages/Invoices.jsx`, `client/src/components/CompanyProfileModal.jsx`
- Modify: `client/src/pages/Materials.jsx`, `client/src/pages/Suppliers.jsx`, `client/src/pages/Quotes.jsx`, `client/src/App.jsx`

**Interfaces:**
- Consumes: Task 1 `/api/company-profile` ve tedarikçi vergi alanları; Task 3 `quote_deadline_local`; Task 6 `invoice_no` ve 409 mesajları; Task 7 fatura uçları; Task 8 `INVOICE_STATUS`, `deadlineInfo`.

Davranış:
- **App.jsx:** Owner'ın her iki Tedarik grubuna (`tedarik` ve `ges-res-shared`), "Teklif karşılaştırma"nın hemen ardından `{ to: '/faturalar', label: 'Faturalar', icon: Receipt }` eklenir. Owner rotalarına `/faturalar` eklenir.
- **Invoices (owner):** Başlık "Faturalar", alt başlık "Satıcı faturaları · Bu belgeler e-Fatura değildir." Toolbar'da durum ve satıcı filtresi bulunur, ayrıca bir "Alıcı firma bilgileri" düğmesi `CompanyProfileModal`'ı açar. Profilde unvan veya vergi no boşsa sayfa üstünde `error-banner` gösterilir: `'Alıcı firma bilgileri eksik; satıcılar fatura gönderemez.'` Tablo sütunları: Satıcı, Fatura no, Tarih, Tutar, Durum. Detay modalında taraf blokları, kalemler, toplamlar ve PDF düğmesi bulunur. Durum `submitted` ise "Kabul et" ve "Reddet" düğmeleri gösterilir. Reddet bir gerekçe textarea'sı açar; gerekçe boşken gönder düğmesi pasiftir. Varsayılan filtre `submitted`'tır, böylece bekleyen faturalar önce görünür.
- **CompanyProfileModal:** Alanlar: unvan*, vergi dairesi, vergi no*, adres, telefon, e-posta. `PUT /api/company-profile` ile kaydedilir.
- **Materials:** Formda "Son teklif tarihi" `datetime-local` alanı bulunur (`quote_deadline_local` ile doldurulur, boş bırakılabilir). Listede bir "Son teklif" sütunu `deadlineInfo` ile gösterilir.
- **Suppliers:** Formda "Vergi dairesi" ve "Vergi no" alanları bulunur. Listede firma adının altında küçük gri `VKN <no>` yazılır. Silme 409 dönerse sunucu mesajı `alert` ile gösterilir (mevcut catch bunu zaten yapıyor).
- **Quotes:** `invoice_no` dolu tekliflerde `Faturalandı: <no>` rozeti gösterilir. Seç, Seçimi kaldır, Düzenle ve Sil işlemleri 409 dönerse sunucu mesajı gösterilir. Düğmeler gizlenmez; kural sunucuda olduğu için mesaj yeterlidir.

- [ ] **Step 1: CompanyProfileModal + Invoices + App.jsx.**
- [ ] **Step 2: Materials, Suppliers ve Quotes değişiklikleri.**
- [ ] **Step 3: Build** — `npm --prefix client run build` hatasız.
- [ ] **Step 4: Elle doğrulama** — Owner ile: alıcı profili boşken banner görünür → profil doldurulur → satıcının gönderdiği fatura "Gönderildi" filtresinde görünür → gerekçeyle ret → satıcı zilinde ret bildirimi → satıcı iptal eder → yeniden keser → owner kabul eder. Faturalı teklifte "Seçimi kaldır" 409 mesajı gösterir.
- [ ] **Step 5: Commit** — `feat(tedarik): yönetici fatura ekranı, alıcı firma profili, son teklif tarihi alanı`

### Task 10: Demo tohum verisi ve README

**Files:**
- Modify: `server/src/scripts/seed-demo.ts`, `README.md`

**Interfaces:**
- Consumes: Task 1–7 şeması ve `createDraft` / `submitInvoice` fonksiyonları (tohumda doğrudan SQL yerine bu fonksiyonlar kullanılır; böylece toplamlar tutarlı olur).

- [ ] **Step 1: Tohum verisini güncelle.**
  - `TRUNCATE` listesine `company_profile` ekle.
  - Dört tedarikçiye örnek `tax_office` ve 10 haneli `tax_number` ver.
  - `company_profile`'ı örnek alıcıyla doldur (`'Demo Enerji Taahhüt A.Ş.'`).
  - İki açık malzemeye son teklif tarihi koy: biri +2 gün, biri +12 saat.
  - Anadolu Çelik'in (`demo-tedarikci`) iki teklifini `selected` yap.
  - Bunlardan birinden gönderilmiş bir fatura oluştur (`createDraft` ve `submitInvoice` ile, transaction dışında tohum sonunda). Diğer teklif faturalanabilir halde kalsın.
- [ ] **Step 2: Doğrula** — `DEMO_MODE=true` ile tohumu çalıştır (projede mevcut olan yöntemle, `seed-demo.ts`'in başındaki kullanım notuna bak). Ardından `demo-yonetici` ile Faturalar sayfasında 1 gönderilmiş fatura görünmeli, `demo-tedarikci` ile Faturalarım'da 1 fatura ve Yeni fatura ekranında 1 faturalanabilir teklif bulunmalı.
- [ ] **Step 3: README.** Modüller tablosundaki "Tedarik — Satıcılar" ve "Kullanıcılar" satırları ile "Tedarikçiler kendi portalında…" cümlesini güncelle. Satıcı portalının son teklif tarihi, toplu teklif, bildirim zili ve faturalar özelliklerini anlat. Faturanın e-Fatura olmadığını ve satıcıya e-posta gitmediğini belirt.
- [ ] **Step 4: Tüm doğrulama** — `npm test` (unit), tüm DB testleri (`PTYP_TEST_DB=1 … npx vitest run`), `npm run build`. Hepsi hatasız tamamlanmalı.
- [ ] **Step 5: Commit** — `chore(demo): satıcı portalı tohum verisi ve README`
