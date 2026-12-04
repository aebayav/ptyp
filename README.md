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
| Tedarik — Satıcılar | Tedarikçi firmalar (vergi dairesi / vergi no dahil) ve teklif geçmişi |
| Tedarik — Teklif & Karşılaştırma | Teklif toplama, en uygun teklifi seçme |
| Depo & Stok | İrsaliye girişi, sahaya sevk, sarfiyat; kalan stok + keşif karşılaştırması (saha talepleri bağlanabilir) |
| İş Takibi & Güzergah | İş grupları, görevler, ağırlıklı ilerleme, harita |
| Kamulaştırma | Açıklık bazında parsel/malik/irtifak/bedel takibi; izinsiz parseller haritada kırmızı ve saha kilidi |
| Plan & Gerçekleşme | Ağırlıklı ilerlemeden otomatik S-eğrisi + Gantt + gecikme uyarısı |
| Günlük Hakediş Defteri & Aylık Hakediş | Değişiklik tespit edilebilir (*tamper-evident*) SHA-256 hash-zincirli (`prev_hash`) günlük hakediş defteri ve `/verify-chain` doğrulama API'si, 5 alt aşamalı oransal montaj, resmi TEİAŞ ağırlık kataloğu, Master Key fail-safe kilit açma, gün sonu otomatik mühürleme (`LEDGER_AUTOSEAL_HOUR`, varsayılan 00:00), zincir başının her gece bağımsız RFC 3161 zaman damgasıyla dış kanıtı (`LEDGER_TSA_URL`, `openssl ts -verify` ile PTYP'den bağımsız doğrulanabilir), tek tık aylık hakediş oluşturma |
| Taşeronlar | Taşeron firma kartları, proje bazlı sözleşme (aşama, direk aralığı, tarih kapsamı; sözleşme fiyatının yüzdesi veya poz bazlı fiyat, teminat kesintisi), mühürlü günlük defterden otomatik taşeron hakedişi (bir defter satırı bir kez ödenir; taslak → onay → ödendi), Excel çıktısı ve kendi hakedişlerini gören `subcontractor` rolü |
| Maliyet ve Kârlılık | Sözleşme bedeli (yoksa keşif toplamı), kategori bütçeleri, KDV hariç gider kaydı; onaylı taşeron hakedişleri otomatik gider; gelir (günlük defter / aylık hakediş) karşısında brüt kâr, kategori bazında bütçe kullanımı, gerçekleşen eğilimden tamamlanma maliyeti ve tahmini kâr, aylık kümülatif gelir–gider grafiği |
| İşveren / Kontrol Portalı | `inspector` rolü (yalnızca atanan projeler): mühürlü günlük defter günleri ve aylık hakedişler için onay / gerekçeli itiraz; kararlar silinmez, karar sonrası içerik değişirse "güncel değil" işaretlenir; itirazlar yöneticiye bildirim olarak düşer; yönetici tüm kararları "İşveren onayları" ekranında izler |
| Fiyat Farkı | TÜİK endeks kayıtları + Pn formülü (Pn = İn/İo, Fark = Tutar × (Pn − 1)); **Otomatik Getir** ile TCMB EVDS'den resmi endeks değeri çekilir (`EVDS_API_KEY` gerekli) |
| Keşif (BOQ) | DTL belgesinden otomatik keşif özeti — düzenlenebilir kalemler, Excel çıktısı |
| Saha (Mobil & Offline) | GPS doğrulamalı fotoğraf yükleme, direk numara levhası okuma (levha başka direği gösterirse fotoğraf incelemeye düşer; `POLE_PLATE_CHECK`), offline IndexedDB kuyruğu + Service Worker senkronizasyonu, QR kartları, malzeme talebi (`field` rolü) |
| Saha Günlük Raporu | Günlük personel, ekipman ve imalat kaydı; proje konumundan otomatik hava kaydı (sıcaklık, rüzgar, hamle, yağış — Open-Meteo) ve 5 günlük montaj rüzgar tahmini (`WIND_CAUTION_MS` / `WIND_STOP_MS`) |
| İSG | Toolbox eğitimleri, ramak kala / kaza kayıtları, personel sertifikaları + bitiş uyarıları |
| Belge → KMZ | PDF/TIFF/Excel'den otomatik yön + `DİREK NO` sütun tespitiyle DTL tablosunu okuyup KMZ üretme |
| Asistan | Yerel Ollama modeliyle proje verisine soru-cevap ("bu ay kaç direk dikildi", "hangi açıklıklarda kamulaştırma eksik") ve haftalık özet. Model veritabanına erişmez; sunucunun hazırladığı durum özetinden cevaplar, veri dışarı çıkmaz (`OLLAMA_URL`, `ASSISTANT_MODEL`) |
| Bildirimler | Gecikmiş görev, dolan İSG sertifikası, mühürlenmemiş hakediş günü, kritik stok, onay bekleyen saha fotoğrafı ve bekleyen saha talebi uyarıları; uygulama içi zil + her sabah yöneticilere e-posta özeti (`SMTP_*`) |
| Dokümanlar | Pafta, DTL revizyonları ve onay yazıları — projeye bağlı, revizyonlu, dosyalı |
| Kullanıcılar | İş sahibi (`owner`), saha (`field`) ve satıcı (`supplier`) hesapları; satıcı hesabı bir tedarikçi firmaya bağlanır; izole `DEMO_MODE=true` tek tık 3 rol girişi |

Tedarikçiler kendi portalında yalnızca açık malzemeleri ve kendi tekliflerini görür.

### Satıcı portalı

- **Son teklif tarihi:** Yönetici açık bir malzemeye son teklif tarihi (Europe/Istanbul; saat girilmezse 23:59) koyar. Süre dolunca satıcı o malzemeye teklif veremez ve teklifini değiştiremez.
- **Toplu teklif:** Satıcı açık malzemeler için tek ekrandan birden çok teklif girer.
- **Bildirim zili:** Satıcıya hedefli bildirimler (yeni açılan malzeme, teklifin seçilmesi veya seçimden çıkması, son tarihe 24 saatten az kalması, fatura kararı) yalnızca uygulama içi zilde görünür. Satıcıya e-posta gitmez; bu kayıtlar yöneticilerin sabah özetine de girmez.
- **Faturalar:** Satıcı, seçilmiş (`selected`) tekliflerinden fatura taslağı oluşturur, düzenler, gönderir veya iptal eder; yönetici yalnızca kabul eder ya da reddeder. KDV oranı 0/1/10/20 (varsayılan 20), para birimi TRY/USD/EUR (bir fatura tek para biriminde). Alıcı bilgileri `company_profile` kaydından gelir.
- **Önemli:** Üretilen belge **"FATURA (Proforma)"** başlıklı bir PDF'tir ve **e-Fatura değildir**; resmi fatura yerine geçmez.

Demo ortamında (`seed-demo.ts`) Anadolu Çelik için gönderilmiş bir fatura, faturalanabilir bir teklif ve son teklif tarihli iki açık malzeme hazır gelir.

## E-posta bildirimleri

Kural motoru (`server/src/notifications.ts`) 15 dakikada bir veritabanını tarar ve uyarıları uygulama içi bildirim merkezine yazar. Her sabah `NOTIFY_DIGEST_HOUR` (varsayılan 07:00, Europe/Istanbul) saatinde açık uyarıların özeti, e-posta adresi tanımlı ve bildirimi açık **iş sahibi** hesaplarına gönderilir (Kullanıcılar sayfası). Birden fazla instance çalışsa da özet günde bir kez gider.

```bash
SMTP_HOST=smtp.firma.com
SMTP_PORT=587          # 465 için SMTP_SECURE=true
SMTP_USER=ptyp@firma.com
SMTP_PASS=...
SMTP_FROM="PTYP <ptyp@firma.com>"
PUBLIC_BASE_URL=https://ptyp.firma.com   # e-postadaki bağlantılar için
```

`SMTP_HOST` boşsa e-posta kapalıdır; uygulama içi bildirimler yine çalışır. Kullanıcılar sayfasındaki **Bana deneme e-postası gönder** düğmesiyle ayar doğrulanabilir.

## Belge → KMZ ve Keşif boru hattı

1. Belge (PDF metin katmanı / taranmış PDF / TIFF / Excel) yüklenir.
2. Taranmış belgeler **Indra OCR** (ONNX, CPU, ana motor) ile okunur; eksik/zayıf hücreler **GLM-OCR** (Ollama) ile doldurulur.
3. Koordinatlar **ITRF-96 / 3° TM** (otomatik dilim tespiti, il/ilçe tablosu + doğrulama) veya WGS84 üzerinden dönüştürülür; referans KMZ ile şantiye grid kalibrasyonu yapılabilir.
4. Direkler DTL öznitelikleriyle zenginleştirilir (tip, fonksiyon, istasyon, geçiş). OCR bozulan direk tipleri bilinen tip sözlüğüyle eşleştirilip düzeltilir (`server/src/tower-types.ts`).
5. Düzeltilebilir tablo → KMZ üretimi + projeye kayıt. Toplu yüklemede tüm dosyaların DTL satırları birleştirilir.
6. **Keşif**: DTL'den otomatik BOQ kalemleri üretilir — direk tipi adetleri, hat uzunluğu, iletken miktarı (kg/m), izolatör takımları. Kalemler düzenlenebilir, birim fiyat girilebilir, Excel'e aktarılabilir.

## CI/CD (GitHub Actions)

`.github/workflows/ci-cd.yml`:

- **Her push / PR'de:** bağımlılıklar (`npm ci`), Vitest testleri ve server + client build çalıştırılır.
- **Opsiyonel otomatik dağıtım:** İlgili GitHub Actions deploy secret'ları tanımlandığında testler geçerse hedef sunucuya dağıtım yapılır; tanımlı değilse yalnızca test ve build adımları çalışır.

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
üzerinden çağırır. Servis `OCR_API_TOKEN` ile korunuyorsa Node tarafına da aynı
`OCR_API_TOKEN` verilir; her istekte `x-ocr-token` başlığı olarak gönderilir. Gereksinimler:

- Python 3.12 + venv (`ocr-service/.venv`)
- `pip install -r ocr-service/requirements.txt` (Indra OCR dahil)
- Ollama + `glm-ocr` modeli (yedek/dolgu okuma için)
- `POLE_CLASSIFY_MODEL` (varsayılan `ptyp-ai`) görsel modeli: direk tipi sınıflandırma ve `/read-pole-plate` direk numara levhası okuma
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

Modül imajı `ghcr.io/aebayav/ptyp:<etiket>` adresinden çeker. İmajı `Docker image`
iş akışı yayınlar: `v0.1.0` gibi bir git etiketi `0.1.0` ve `0.1` etiketlerini, `main`
dalı `main` ve `sha-<kısa>` etiketlerini üretir. Paket ilk yayında GitHub'da özel
(private) açılır; sunucunun çekebilmesi için paketi herkese açık yapın veya sunucuda
`docker login ghcr.io` ile `read:packages` yetkili bir token kullanın.

Arayüzdeki kurulum etiketi (`GES ve RES`, `ENH, EDAŞ ve TM` …) `ENABLED_SECTORS`
değerinden gelir. Saha fotoğrafları ve proje dokümanları aynı kalıcı klasöre
(`/app/server/uploads`) yazılır.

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

## Karanlık / aydınlık tema

Sol menünün altındaki tema düğmesiyle değiştirilir; tercih tarayıcıda saklanır.
Arayüz **Martel Sans** yazı tipini kullanır (npm ile self-host edilir).
