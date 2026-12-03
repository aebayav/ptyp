# GES / RES EPC Bağımsız Modül Tasarımı

**Tarih:** 2026-12-03  
**Durum:** Onay bekliyor  
**Kapsam:** PTYP içinde ENH / EDAŞ dünyasından tamamen bağımsız menü, ekranlar ve veri modeline sahip GES (Güneş Enerjisi Santrali) ve RES (Rüzgar Enerjisi Santrali) EPC modülü.

---

## 1. Amaç ve Neden

PTYP şu anda GES ve RES projelerini `server/src/sector-templates.ts` üzerinden tek çekirdek şablonu olarak destekliyor. Ancak bu yapıda GES/RES projeleri ENH için tasarlanmış `poles` tablosunu (ör. `concrete_m3` sütununda kazık adedi, `insulator_count` sütununda invertör adedi) ve ENH ekranlarını (`Saha ve direkler`, `İş takibi ve güzergah`, `Kamulaştırma`, `Belge → KMZ`) paylaşıyor.

Kullanıcı, GES/RES çalışmalarının ENH'den bağımsız kendi menüsü ve ekranları olan ayrı bir modül olmasını istiyor. Böylece:
- GES/RES ekipleri direk, güzergah, kamulaştırma veya DTL gibi ENH kavramlarıyla karşılaşmadan yalnızca santral iş akışında çalışır.
- GES (blok/invertör, kazık, masa, PV panel, DC/AC kablo, IV-Curve/SCADA) ve RES (türbin/WTG, platform, temel beton/donatı, kule-nacelle-kanat, 34.5 kV ring kablo, komisyoning/72 saat deneme) kendi gerçek teknik alanlarıyla yönetilir.
- Kurulum `ENABLED_SECTORS=ges,res` ile açıldığında doğrudan GES/RES çalışma alanıyla başlar; karma kurulumlarda ise sol menüdeki modül seçiciyle tek tıkla geçiş yapılır.

---

## 2. Hedefler, Hedef Dışı ve Kaçınılacaklar

### Hedefler
- Sol menüde **Çalışma Alanı (Modül) Seçici** (`ENH / Dağıtım` ↔ `GES / RES EPC`) ile ENH ve GES/RES navigasyonunun net ayrımı.
- `poles` tablosundan bağımsız, GES ve RES ünitelerine özel PostgreSQL tabloları (`renewable_units`, `renewable_stage_locks`, `renewable_commissioning_checks`).
- İlk sürümde 5 adet GES/RES ekranı:
  1. **GES/RES Genel Bakış & Santral Projeleri** (`/ges-res`)
  2. **Santral Saha & Ünite Takibi** (`/ges-res/saha`)
  3. **Santral Yerleşim Haritası** (`/ges-res/harita`)
  4. **GES/RES Hakediş & Birim Fiyat** (`/ges-res/hakedis`)
  5. **Test, Devreye Alma & Kabul** (`/ges-res/devreye-alma`)
- Mevcut SHA-256 hash-zincirli günlük hakediş defteri (`daily_hakedis_ledger`), aylık hakediş oluşturma (`progress_payments`) ve Master Key denetim altyapısının GES/RES üniteleriyle sorunsuz çalışması.
- Ortak modüllerin (Günlük Raporlar, İSG, Tedarik/Depo, Dokümanlar, Kullanıcılar) GES/RES çalışma alanından da erişilebilir kalması.

### Hedef Dışı (Bu Fazda Yapılmayacaklar)
- Mevcut ENH `poles` tablosuna daha önce test amaçlı girilmiş GES/RES verilerinin otomatik göçü (isteğe bağlı olarak sonradan eklenebilir).
- SCADA/invertör gerçek zamanlı telemetri (Modbus/API) entegrasyonu.
- GES/RES için ayrı bir mobil APK veya ayrı sunucu/veritabanı kurulumu (aynı PTYP uygulaması içinde bağımsız modül olarak yaşar).

### Kaçınılacaklar (Anti-Goals)
- GES/RES ekranlarında ENH terimlerinin ("Direk", "Kanton", "DTL", "İzolatör") sızması.
- `poles` tablosunu GES/RES alanlarıyla şişirmek veya mevcut ENH/EDAŞ akışlarını bozmak.

---

## 3. Değerlendirilen Yaklaşımlar

| Yaklaşım | Özet | Artıları | Eksileri |
|---|---|---|---|
| **A — Çalışma Alanı Seçicili Ayrı Modül + Kendi Veri Modeli** *(Seçilen)* | Sol menü üstünde `ENH / Dağıtım` ↔ `GES / RES EPC` seçici; seçildiğinde yalnızca GES/RES ekranları + ortak modüller görünür. Ayrı `renewable_*` tabloları ve `/api/ges-res/*` API'si. | Sıfır kavram karmaşası; gerçek bağımsız ürün hissi; temiz veri modeli; `ENABLED_SECTORS=ges,res` ile doğrudan açılış. | Mevcut `poles` içindeki deneme GES/RES kayıtları taşınmaz. |
| **B — Aynı Sidebar İçinde Ayrı Menü Grubu + Kendi Veri Modeli** | Mod seçici olmadan mevcut sidebar'a yeni `GES / RES EPC` grubu eklenir. | Tek tıkla geçiş, `App.jsx`'te az değişiklik. | Zaten 5 grup / 18 öğe olan sidebar daha da kalabalıklaşır; ENH ekranları sürekli görünür kalır. |
| **C — Mevcut `poles` Tablosu Üzerinde Sadece Ayrı Ekranlar** | Yeni tablo açmadan mevcut `poles` + `hakedis-ledger` üzerine ayrı React sayfaları. | En hızlı kurulum. | Kazık adedinin `concrete_m3` sütununda tutulması gibi teknik borç kalıcılaşır; devreye alma ve santral verileri sıkışır. |

**Seçilen Yaklaşım:** **Yaklaşım A** (kullanıcı onayıyla).

---

## 4. Veri Modeli (Migrasyon #17: `ges_res_module`)

`server/src/migrations.ts` sonuna eklenecek idempotent migrasyon:

### 4.1 `renewable_units`
Her GES bloğu/invertörü veya RES türbini (WTG) için bağımsız varlık tablosu:
- `id SERIAL PRIMARY KEY`
- `project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
- `unit_kind TEXT NOT NULL` — `'ges_block'` veya `'res_turbine'`
- `code TEXT NOT NULL` — örn. `BLK-01`, `INV-04`, `WTG-01` (`UNIQUE(project_id, code)`)
- `name TEXT NOT NULL DEFAULT ''`
- `zone TEXT NOT NULL DEFAULT ''` — parsel / ada / sektör / ring adı
- `capacity_mw NUMERIC(10,3) NOT NULL DEFAULT 0` — GES için MWp (veya kWp/1000), RES için MWm
- `lat DOUBLE PRECISION`, `lng DOUBLE PRECISION`
- `current_stage TEXT NOT NULL DEFAULT 'pending'` — `pending | excavation | foundation | erection | fittings | stringing | completed`
- `specs_json JSONB NOT NULL DEFAULT '{}'` — sektöre özgü teknik metraj ve özellikler:
  - **GES (`ges_block`):** `{ grading_m3, pile_count, table_count, panel_count, panel_wp, structure_ton, inverter_count, inverter_kw, dc_cable_m, ac_cable_m }`
  - **RES (`res_turbine`):** `{ excavation_m3, concrete_m3, rebar_ton, turbine_model, hub_height_m, rotor_diameter_m, steel_ton, mv_switchgear_count, ring_cable_m }`
- `notes TEXT NOT NULL DEFAULT ''`
- `sort_order INTEGER NOT NULL DEFAULT 0`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`

### 4.2 `renewable_stage_locks`
Her ünitenin ana aşama ve 5'li montaj alt aşama (`erection_delivery`, `erection_legs`, `erection_body`, `erection_arms`, `erection_torque`) kilitleri:
- `id SERIAL PRIMARY KEY`
- `project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
- `unit_id INTEGER NOT NULL REFERENCES renewable_units(id) ON DELETE CASCADE`
- `stage TEXT NOT NULL` — ana aşama veya montaj alt aşama anahtarı
- `work_date DATE NOT NULL DEFAULT CURRENT_DATE`
- `locked_by INTEGER REFERENCES users(id) ON DELETE SET NULL`
- `locked_by_name TEXT NOT NULL DEFAULT ''`
- `locked_by_role TEXT NOT NULL DEFAULT ''`
- `locked_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `note TEXT NOT NULL DEFAULT ''`
- `is_active BOOLEAN NOT NULL DEFAULT true`
- `reverted_by`, `reverted_by_name`, `reverted_at`, `revert_reason`
- Kısmi benzersiz indeks: `UNIQUE (unit_id, stage) WHERE is_active = true`

### 4.3 `renewable_commissioning_checks`
Test, devreye alma ve kabul kontrol listesi:
- `id SERIAL PRIMARY KEY`
- `project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
- `unit_id INTEGER REFERENCES renewable_units(id) ON DELETE CASCADE` (`NULL` ise santral geneli kontrol, örn. SCADA veya Bakanlık kabulü)
- `check_code TEXT NOT NULL` — örn. `GES-IV-CURVE`, `GES-THERMAL`, `GES-SCADA`, `GES-KABUL`, `RES-COLD-COMM`, `RES-HOT-COMM`, `RES-72H-TRIAL`, `RES-MINISTRY`
- `title TEXT NOT NULL`
- `category TEXT NOT NULL DEFAULT 'test'` — `test | commissioning | acceptance`
- `status TEXT NOT NULL DEFAULT 'pending'` — `pending | in_progress | passed | failed | na`
- `measured_value TEXT NOT NULL DEFAULT ''` — örn. `"PR %82.4"`, `"0.85 Ω"`, `"72/72 saat"`
- `checked_by INTEGER REFERENCES users(id) ON DELETE SET NULL`
- `checked_by_name TEXT NOT NULL DEFAULT ''`
- `checked_at TIMESTAMPTZ`
- `notes TEXT NOT NULL DEFAULT ''`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `UNIQUE(project_id, COALESCE(unit_id, 0), check_code)` (veya uygulama kontrollü benzersizlik + indeks)

### 4.4 `daily_hakedis_ledger` Genişletmesi
Mevcut hash-zincirli günlük hakediş defterini bozmadan GES/RES ünitelerini bağlamak için:
- `ALTER TABLE daily_hakedis_ledger ADD COLUMN IF NOT EXISTS renewable_unit_id INTEGER REFERENCES renewable_units(id) ON DELETE SET NULL;`
- `ALTER TABLE daily_hakedis_ledger ADD COLUMN IF NOT EXISTS renewable_lock_id INTEGER REFERENCES renewable_stage_locks(id) ON DELETE SET NULL;`
- **Çakışma koruması (önerilen karar):** GES/RES kayıtları `daily_hakedis_ledger`'a yazılırken proje bazlı mevcut SHA-256 `prev_hash` zincirinin ucuna eklenir; eski `poles` kayıtlarıyla (`pole_idx >= 0`) çakışmaması için `pole_idx = -unit.id`, `pole_name = unit.code`, `renewable_unit_id = unit.id` ve `renewable_lock_id = lock.id` olarak yazılır. Böylece `verifyLedgerChain` ve aylık hakediş oluşturma kırılmadan çalışır.

---

## 5. İş Kuralları & Mimari Kararlar (Netleştirilmiş)

1. **Aşama Kilitleme ve Çift Hakediş Koruması *(önerilen karar)*:**
   - Üniteler (bloklar/türbinler) birbirinden bağımsız ilerler (kanton veya önceki ünite kilidi yok).
   - Her ünite içinde 6 ana aşama (`excavation → foundation → erection → fittings → stringing → completed`) sırayla kilitlenir.
   - `erection` aşamasında 5 montaj alt aşaması serbest sırayla kilitlenebilir; tüm 5 alt aşama tamamlandığında `erection` otomatik tamamlanmış sayılır. "Tüm Montajı Kilitle" aksiyonu yalnızca henüz kilitlenmemiş alt aşamaları kilitler — böylece çift hakediş oluşması imkânsızdır.
   - `revert-stage` (`owner` + Master Key) belirtilen aktif kilidi geri alır, ters hakediş satırı yazar ve `current_stage` değerini kalan en yüksek tamamlanmış aşamaya göre yeniden hesaplar.
2. **Test & Devreye Alma Bağımsızlığı *(önerilen karar)*:**
   - `renewable_commissioning_checks` kayıtları `completed` aşaması için sert kilit (blocker) değildir; ancak tamamlanmamış test varsa arayüzde uyarı rozeti gösterilir.
   - Proje açılışında santral geneli kabul kalemleri (`unit_id IS NULL`), ünite eklendiğinde ünite bazlı test kalemleri otomatik oluşturulur; kullanıcı özel kontrol kalemi de ekleyebilir.
3. **Tam Bağımsız Hakediş Yönetimi (`ENABLED_SECTORS=ges,res` uyumu) *(önerilen karar)*:**
   - `/ges-res/hakedis` (`GesResHakedis.jsx`) yalnızca salt okunur defter değil; birim fiyat düzenleme, günlük defter, gün mühürleme (`/api/ledger/:projectId/daily/:workDate/seal`), Master Key kurulumu (`/api/ledger/master-key/set`), SHA-256 zincir doğrulama ve aylık hakediş oluşturma (`/api/ledger/:projectId/generate-monthly-payment`) işlevlerini doğrudan barındırır.
4. **Karma Kurulumda Çalışma Alanı İzolasyonu *(önerilen karar)*:**
   - `ENH / Dağıtım` çalışma alanında ortak `useProjects()` ve ENH sayfaları `enh, edas, tm` projelerini gösterir.
   - `GES / RES EPC` çalışma alanında ortak modüller (`Günlük Raporlar`, `İSG`, `Depo`, `Dokümanlar`) proje seçicilerini otomatik olarak `ges, res` projelerine filtreler.

---

## 6. Backend API Tasarımı (`/api/ges-res`)

Yeni router: `server/src/routes/ges-res.ts` (`server/src/index.ts` içinde `/api/ges-res` altına bağlanır).
Yetkilendirme: `owner` tam yetki; `field` okuma + aşama kilitleme + test/devreye alma güncelleme; `supplier` erişemez.

| Endpoint | Metod | Açıklama |
|---|---|---|
| `/api/ges-res/overview` | GET | Yalnızca `type IN ('ges','res')` projelerin özeti: toplam MW, ünite sayısı, tamamlanma %, toplam hakediş, bekleyen kabul testleri. |
| `/api/ges-res/projects` | GET / POST | GES/RES projelerini listeler ve yeni GES veya RES projesi oluşturur (`projects` tablosuna `type='ges'` veya `'res'` yazar, varsayılan birim fiyatları ve santral geneli kabul kalemlerini otomatik açar). |
| `/api/ges-res/projects/:projectId/units` | GET / POST | Santralin bloklarını (GES) veya türbinlerini (RES) listeler / yeni ünite ekler (toplu üretim desteği: örn. `BLK-01..BLK-12` veya `WTG-01..WTG-08`). |
| `/api/ges-res/units/:unitId` | PUT / DELETE | Ünite teknik metrajlarını (`specs_json`), koordinatlarını ve adını günceller / siler. |
| `/api/ges-res/units/:unitId/lock-stage` | POST | Bir ana aşamayı veya 5'li montaj alt aşamasını kilitler, `renewable_stage_locks` kaydı açar, `specs_json` üzerinden gerçek GES/RES metrajlarıyla `daily_hakedis_ledger` satırlarını SHA-256 `prev_hash` zinciriyle yazar ve `current_stage` alanını günceller. |
| `/api/ges-res/units/:unitId/revert-stage` | POST | `owner` + Master Key doğrulamasıyla kilitli bir aşamayı geri alır, ters (negatif) hakediş defteri satırı ve `master_key_audit` kaydı yazar. |
| `/api/ges-res/projects/:projectId/prices` | GET / PUT | Proje bazlı `GES-*` / `RES-*` birim fiyat cetvelini döner ve günceller (`project_unit_prices`). |
| `/api/ges-res/projects/:projectId/ledger` | GET | Seçili GES/RES projesinin günlük hakediş defterini, gün bazlı özetini ve zincir doğrulama durumunu döner. |
| `/api/ges-res/projects/:projectId/commissioning` | GET / POST | Santral ve ünite bazlı devreye alma & kabul kontrol listesini döner; eksik varsayılan şablon kalemlerini otomatik oluşturur. |
| `/api/ges-res/commissioning/:checkId` | PUT | Kontrol kaleminin durumunu (`pending/in_progress/passed/failed/na`), ölçüm değerini ve notunu günceller. |

### Metraj Hesaplama Motoru (`server/src/ges-res-calc.ts`)
`specs_json` alanlarından gerçek metrajla hakediş satırları üretir (artık `PoleSpec` üzerinden uydurma eşleme yok):
- **GES:** `excavation` → `grading_m3`, `foundation` → `pile_count`, `erection` → `structure_ton` (+ 5 alt aşama ağırlıklı oranlama), `fittings` → `inverter_count`, `stringing` → `(dc_cable_m + ac_cable_m) / 1000`, `completed` → `1 blok`.
- **RES:** `excavation` → `excavation_m3`, `foundation` → `concrete_m3` + `rebar_ton`, `erection` → `steel_ton` (+ 5 alt aşama ağırlıklı oranlama), `fittings` → `mv_switchgear_count`, `stringing` → `ring_cable_m / 1000`, `completed` → `1 türbin`.

---

## 7. Frontend Mimarisi ve Ekranlar

### 7.1 Çalışma Alanı (Modül) Seçici (`client/src/App.jsx`)
- Sol menü üstünde iki seçenekli kompakt geçiş: **`ENH / Dağıtım`** ve **`GES / RES EPC`** (`localStorage` anahtarı: `ptyp_workspace`).
- URL `/ges-res*` ile açıldığında çalışma alanı otomatik `ges_res` olur; `ENABLED_SECTORS` yalnızca `ges`/`res` içeriyorsa seçici gizlenir ve doğrudan GES/RES modülü açılır. Benzer şekilde yalnızca `enh`/`edas`/`tm` aktifse GES/RES seçici gizlenir.
- `GES / RES EPC` aktifken sol menü grupları:
  - **GES / RES EPC:**
    - `/ges-res` — Genel bakış & santraller
    - `/ges-res/saha` — Santral saha & üniteler
    - `/ges-res/harita` — Santral haritası
    - `/ges-res/hakedis` — Hakediş & birim fiyat
    - `/ges-res/devreye-alma` — Test & kabul
  - **Saha & İSG (Ortak):** Günlük raporlar, İSG
  - **Tedarik & Yönetim (Ortak):** Malzeme listesi, Depo ve stok, Satıcılar, Teklifler, Dokümanlar, Kullanıcılar
- `field` (saha) rolü GES/RES modülünde yalnızca `/ges-res/saha`, `/ges-res/harita`, `/ges-res/devreye-alma`, `/gunluk-raporlar`, `/isg` ekranlarını görür.

### 7.2 Sayfalar (`client/src/pages/ges-res/`)
1. `GesResOverview.jsx` (`/ges-res`): Santral KPI kartları (toplam MW, ünite ilerleme %, toplam hakediş, kabul oranı), santral proje kartları, yeni GES veya RES santrali oluşturma modalı.
2. `GesResField.jsx` (`/ges-res/saha`): Proje seçici, toplu ünite oluşturma (ör. "12 Blok Ekle" veya "8 Türbin Ekle"), ünite listesi ve detay çekmecesi/paneli — teknik metraj düzenleme (`specs_json`), 6 ana aşama + 5 montaj alt aşaması kilitleme, Master Key ile geri alma.
3. `GesResMap.jsx` (`/ges-res/harita`): Leaflet haritası üzerinde santral ünitelerinin (GES blok / RES türbin) aşamaya göre renkli işaretçileri, haritaya tıklayarak koordinat atama, hızlı aşama özeti.
4. `GesResHakedis.jsx` (`/ges-res/hakedis`): Seçili santralin `GES-*` / `RES-*` birim fiyat cetvelini düzenleme, günlük hakediş defteri kayıtlarını görüntüleme, SHA-256 zincir doğrulama butonu ve aylık hakediş oluşturma bağlantısı.
5. `GesResCommissioning.jsx` (`/ges-res/devreye-alma`): GES (IV-Curve, Termal Kamera, Topraklama/İzolasyon, SCADA, Geçici Kabul) ve RES (Soğuk Komisyoning, Sıcak Komisyoning, 72 Saat Deneme, SCADA/Koruma, Bakanlık Kabulü) kontrol listeleri, ünite bazlı filtreleme, ölçüm değeri ve durum güncelleme.

---

## 8. Geliştiriciye Bırakılan Detaylar
- Mevcut PTYP tasarım diline (`styles.css`, açık/koyu tema, Lucide ikonları) birebir uyum.
- Vitest birim testleri (`server/test/ges-res.test.ts`): GES/RES metraj hesaplama, 5'li alt aşama oranlama, hash-zinciri uyumu ve varsayılan kontrol listesi üretimi.
- Mevcut ENH/EDAŞ testlerinin (`npm test`) ve build'lerin (`npm run build`) yeşil kalması.
