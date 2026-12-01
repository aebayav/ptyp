# PTYP — Çoklu Sektör Enerji Altyapı Proje & Hakediş Yönetim Sistemi

**TEİAŞ ENH (154 / 380 kV)**, **EDAŞ / TEDAŞ Dağıtım (OG/AG · Köşk · Yeraltı)**, **GES EPC**, **RES EPC** ve **Trafo Merkezi (TM)** projeleri için tek çekirdekli proje, saha ve hakediş yönetim platformu:
çoklu sektör şablon motoru, günlük kilitli hakediş defteri, 5 alt aşamalı montaj, tedarik, iş takibi, keşif (BOQ), offline mobil saha takibi ve belgeden otomatik KMZ üretimi.

**Teknoloji:** React 18 + Vite 8 (frontend) · Express 5 + TypeScript (backend) · PostgreSQL 16/17 (veritabanı) · Python FastAPI OCR servisi (RapidOCR + Ollama fallback)

## Desteklenen Sektör Şablonları

Her proje oluşturulurken bir sektör şablonu seçilir; ilgili sektörün **6 ana aşama adı**, toplamı `%100` eden **5'li montaj alt aşamaları**, **varsayılan sözleşme birim fiyat poz cetveli** ve **kilit kuralları** otomatik yüklenir (`server/src/sector-templates.ts`):

| Kod | Sektör | Örnek Varlık | Poz Cetveli | Kanton Kilidi |
|---|---|---|---|---|
| `enh` | TEİAŞ ENH (154 / 380 kV) | Direk (`PA1`, `2FA1`, `CPA`, `3PA1`, `2PA1` — 25 resmi tip) | `TEIAS-*` | Açık |
| `edas` | EDAŞ / TEDAŞ Dağıtım (OG/AG · Köşk · Yeraltı) | Direk / Köşk | `TEDAS-*` | Açık |
| `ges` | GES — Güneş Enerjisi Santrali EPC | Blok / İnvertör | `GES-*` | Bağımsız |
| `res` | RES — Rüzgar Enerjisi Santrali EPC | Türbin (WTG) | `RES-*` | Bağımsız |
| `tm` | Trafo Merkezi (TM) | Fider / Portal | `TEIAS-*` | Bağımsız |

Tek bir kurulumda hangi sektörlerin aktif olacağı `ENABLED_SECTORS` ortam değişkeniyle kısıtlanabilir (örn. `ENABLED_SECTORS=enh,edas,tm` veya `ENABLED_SECTORS=ges,res`; boş bırakılırsa tüm 5 sektör aktiftir).

## Modüller

| Modül | Açıklama |
|---|---|
| Portföy & Projeler | Çoklu proje özeti, sektör şablonuyla yeni proje açma/düzenleme, gecikme/uyarı önceliklendirmesi |
| Tedarik — Malzeme Listesi | Sektör malzemeleri, tedarik durumu, hedef fiyatlar |
| Tedarik — Satıcılar | Tedarikçi firmalar ve teklif geçmişi |
| Tedarik — Teklif & Karşılaştırma | Teklif toplama, en uygun teklifi seçme |
| Depo & Stok | İrsaliye girişi, sahaya sevk, sarfiyat; kalan stok + keşif karşılaştırması (saha talepleri bağlanabilir) |
| İş Takibi & Güzergah | İş grupları, görevler, ağırlıklı ilerleme, harita |
| Kamulaştırma | Açıklık bazında parsel/malik/irtifak/bedel takibi; izinsiz parseller haritada kırmızı ve saha kilidi |
| Plan & Gerçekleşme | Ağırlıklı ilerlemeden otomatik S-eğrisi + Gantt + gecikme uyarısı |
| Günlük Hakediş Defteri & Aylık Hakediş | Değiştirilemez günlük hakediş kayıtları (SHA-256 hash), 5 alt aşamalı oransal montaj, resmi TEİAŞ ağırlık kataloğu, Master Key fail-safe kilit açma, tek tık aylık hakediş oluşturma |
| Fiyat Farkı | TÜİK endeks kayıtları + Pn formülü (Pn = İn/İo, Fark = Tutar × (Pn − 1)); **Otomatik Getir** ile TCMB EVDS'den resmi endeks değeri çekilir (`EVDS_API_KEY` gerekli) |
| Keşif (BOQ) | DTL belgesinden otomatik keşif özeti — düzenlenebilir kalemler, Excel çıktısı |
| Saha (Mobil & Offline) | GPS doğrulamalı fotoğraf yükleme, offline IndexedDB kuyruğu + Service Worker senkronizasyonu, QR kartları, malzeme talebi (`field` rolü) |
| Saha Günlük Raporu | Günlük personel, ekipman ve imalat kaydı |
| İSG | Toolbox eğitimleri, ramak kala / kaza kayıtları, personel sertifikaları + bitiş uyarıları |
| Belge → KMZ | PDF/TIFF/Excel'den otomatik yön + `DİREK NO` sütun tespitiyle DTL tablosunu okuyup KMZ üretme |
| Dokümanlar | Pafta, DTL revizyonları ve onay yazıları — projeye bağlı, revizyonlu, dosyalı |
| Kullanıcılar | İş sahibi (`owner`), saha (`field`) ve satıcı (`supplier`) hesapları; izole `DEMO_MODE=true` tek tık 3 rol girişi |
| İhale Kutusu | EKAP ihale duyuruları — tarayıcıda tek tıklamalık tarama; teslim tarihli liste, değişim uyarıları |

Tedarikçiler kendi portalında yalnızca açık malzemeleri ve kendi tekliflerini görür.

## Belge → KMZ ve Keşif boru hattı

1. Belge (PDF metin katmanı / taranmış PDF / TIFF / Excel) yüklenir.
2. Taranmış belgeler **Indra OCR** (ONNX, CPU, ana motor) ile okunur; eksik/zayıf hücreler **GLM-OCR** (Ollama) ile doldurulur.
3. Koordinatlar **ITRF-96 / 3° TM** (otomatik dilim tespiti, il/ilçe tablosu + doğrulama) veya WGS84 üzerinden dönüştürülür; referans KMZ ile şantiye grid kalibrasyonu yapılabilir.
4. Direkler DTL öznitelikleriyle zenginleştirilir (tip, fonksiyon, istasyon, geçiş). OCR bozulan direk tipleri bilinen tip sözlüğüyle eşleştirilip düzeltilir (`server/src/tower-types.ts`).
5. Düzeltilebilir tablo → KMZ üretimi + projeye kayıt. Toplu yüklemede tüm dosyaların DTL satırları birleştirilir.
6. **Keşif**: DTL'den otomatik BOQ kalemleri üretilir — direk tipi adetleri, hat uzunluğu, iletken miktarı (kg/m), izolatör takımları. Kalemler düzenlenebilir, birim fiyat girilebilir, Excel'e aktarılabilir.

## CI/CD (GitHub Actions)

`.github/workflows/ci-cd.yml`:

- **Her push / PR'de:** bağımlılıklar (`npm ci`), vitest testleri (parser + tip eşleştirme + DATE regresyonları), server + client build.
- **main'e push'ta (testler geçerse):** Turguz VPS'e dağıtım — `git reset --hard origin/main` → `npm run build` → `sudo -n systemctl restart ptyp` → `is-active` sağlık kontrolü.

Gereksinimler:

1. GitHub repo ayarları → Secrets and variables → Actions → **`DEPLOY_SSH_KEY`** sırrı: `C:\Users\abaya\.ssh\id_ed25519` dosyasının içeriği (jump-host'a kayıtlı anahtar; şifresiz olmalı).
2. Sunucuda `/etc/sudoers.d/ptyp-ci` — `turguz` kullanıcısına yalnızca `systemctl restart/is-active ptyp` için NOPASSWD yetkisi (dar kapsam, `visudo -c` ile doğrulanmış).

Sır tanımlı değilken dağıtım adımı sessizce atlanır (testler yine koşar); sır eklendikten sonraki ilk push tam döngüyü çalıştırır.

## Proje yapısı

```
ptyp-main/
├── server/               # Express + TypeScript API
│   └── src/
│       ├── routes/       # auth, materials, suppliers, quotes, workgroups, tasks,
│       │                 # poles, projects, progress-payments, daily-reports,
│       │                 # kmz-generator, kesif, export, overview, users
│       ├── dtl-parser.ts # 27 sütunlu DTL ayrıştırıcı (Excel / metin / OCR)
│       ├── tower-types.ts# direk tipi sözlüğü + OCR bozulma eşleştirici
│       ├── coord-parser.ts # TM3/UTM/WGS84 dönüşümleri
│       ├── kmz-builder.ts / kmz-parser.ts
│       └── db.ts         # PostgreSQL şema + migrasyonlar
├── client/               # React + Vite
│   └── src/pages/        # Dashboard, Materials, Suppliers, Quotes, WorkTracking,
│                         # ProgressPayments, Kesif, DailyReports, DocumentKmz, ...
├── ocr-service/          # Python FastAPI — Indra OCR + GLM-OCR (Ollama)
├── deploy/               # systemd servisleri (ptyp, ocr, ollama)
└── scripts/              # DB kurulum şablonu, demo verisi
```

## Kurulum

Gereksinimler: Node.js 22+, PostgreSQL 17.

```bash
# 1) Veritabanı ve kullanıcı (bir kez)
"C:\Users\<kullanıcı>\PostgreSQL\bin\psql.exe" -U postgres -h localhost -f scripts\setup-db.sql

# 2) Ortam dosyası
cp server/.env.example server/.env   # PGPASSWORD ve diğer ayarları doldurun

# 3) Bağımlılıklar + derleme
npm run setup
npm run build

# 4) Başlat
npm start
```

Uygulama `http://localhost:3000` adresinde açılır. İlk açılışta hiç kullanıcı yoksa
`.env`'deki yönetici hesabı otomatik oluşturulur.

Geliştirme modu: `npm run dev` (server :3000 + Vite dev :5173)

## OCR servisi (ayrı bileşen)

`ocr-service/` FastAPI uygulaması `127.0.0.1:8787`'de çalışır; Node sunucu `OCR_URL`
üzerinden çağırır. Gereksinimler:

- Python 3.12 + venv (`ocr-service/.venv`)
- `pip install -r ocr-service/requirements.txt` (Indra OCR dahil)
- Ollama + `glm-ocr` modeli (yedek/dolgu okuma için)
- systemd: `deploy/ocr.service` (not: `OCR_CONCURRENCY=1` — eşzamanlı istekler modeli çökertir)

## Dağıtım (canlı sunucu & ölçeklenebilir çoklu-instance)

**1) Doğrudan VPS (systemd):**

```bash
npm run build                      # lokal derleme kapısı
ssh <sunucu> "cd ~/ptyp && git pull && npm run build && sudo systemctl restart ptyp"
```

**2) Docker Compose (tek firma self-hosted):**

```bash
cp .env.example .env
docker compose up -d --build
```

**3) `platypus-server` ile çoklu firma / çoklu sektör (aynı sunucuda tam izolasyon):**

`platypus-server` modül sistemiyle aynı sunucuda ENH ve GES/RES için birbirinden tamamen izole (ayrı PostgreSQL, ayrı upload klasörü, ayrı Caddy HTTPS alan adı) kurulumlar açılabilir:

```bash
# ENH / EDAŞ kurulumu (port 3000, ENABLED_SECTORS=enh,edas,tm)
platypus mount ptyp --as enh

# GES / RES kurulumu (port 3002, ENABLED_SECTORS=ges,res)
platypus mount ptyp --as gesres

# Tutarlı PG dump + fotoğraf yedeği:
platypus backup
```

## Mobil (Android / Capacitor)

Saha uygulaması Capacitor ile APK olarak paketlenir (`client/`):

```bash
npm --prefix client run mobile:init     # bir kez: cap add android
npm --prefix client run mobile:sync     # web derlemesini native projeye aktar
npm --prefix client run mobile:android  # Android Studio'da aç
```

`client/android/` klasörü `.gitignore`'dadır (yerel olarak üretilir). **APK'da saha GPS
özelliklerinin (En Yakın Direk, mesafe doğrulaması) çalışması için** Android projesini
yeniden ürettikten sonra `client/android-overrides/` içindeki izin dosyalarını kopyalayın
(ayrıntılar: `client/android-overrides/README.md`).

## İhale Kutusu (EKAP izleme)

EKAP, arama API'sini Cloudflare Turnstile ile korur ve tarayıcı otomasyonunu
(dürüst headless/headful dahi) reddeder. Bu yüzden tarama sunucuda,
**sizin giriş yapılı EKAP oturum çerezinizle** düz HTTP üzerinden yapılır —
günde bir kez, en fazla 5 sorgu × 3 sayfa (nazik hacim).

**Kurulum (bir kez):**

1. Tarayıcıda `ekapv2.kik.gov.tr`'i açın, **firma hesabınızla giriş yapın**.
2. **F12 → Network** → herhangi bir isteğe tıklayın → **Request Headers** →
   `cookie:` satırının tamamını kopyalayın.
3. PTYP **İhale Kutusu** sayfasındaki forma yapıştırıp kaydedin.
4. **"Şimdi Tara"** ile test edin: "X yeni, Y değişen" mesajı kutuyu doldurur.

**Günlük akış:** `deploy/ptyp-ihale-monitor.timer` (systemd) her sabah 06:00'da
taramayı koşturur; elle tetikleme de mümkündür.

- Sorguları İhale Kutusu'ndaki formdan yönetin (en fazla 5 aktif).
- İhale tarihi değişirse (erteleme) veya durum değişirse (iptal/düzeltme) kayıt
  yeniden okunmamış işaretlenir.
- Çerez süresi dolarsa tarama hatası **"oturumu yenile"** der → EKAP'e tekrar
  giriş yapıp yeni çerezi aynı forma kaydedin.
- **"tarama uyuyor"** çipi (İhale Kutusu + Portföy) son başarılı taramadan
  48 saat geçince yanar.

## Karanlık / aydınlık tema

Sol menünün altındaki tema düğmesiyle değiştirilir; tercih tarayıcıda saklanır.
Arayüz **Martel Sans** yazı tipini kullanır (npm ile self-host edilir).
