# Satıcı Portalı: Fatura, Son Teklif Tarihi, Toplu Teklif ve Bildirimler — Tasarım

Tarih: 2026-12-04 · Durum: onay bekliyor

## Amaç ve neden

Satıcı (`supplier` rolü) portalı bugün yalnızca iki şey yapıyor: açık malzemelere tek tek teklif vermek ve
kendi tekliflerini izlemek. Teklif seçildiğinde satıcının yapabileceği bir şey kalmıyor ve satıcı, kendisini
ilgilendiren olaylardan (yeni malzeme açıldı, teklifi seçildi) haberdar olmuyor.

Bu iş portalı satın alma akışının sonuna kadar uzatır: satıcı **zamanında** (son teklif tarihi), **hızlı**
(toplu teklif) teklif verir, **haberdar olur** (bildirimler) ve kazandığı teklifler için **fatura oluşturur**.
PTYP satılabilir bir ürün olarak geliştiriliyor; resmi e-Fatura entegrasyonu ilk müşteri bulunduğunda
yapılacak, bu iş onun zeminini hazırlar.

## Hedefler

1. **Fatura oluşturma** — satıcı kendi kazandığı (seçilmiş) tekliflerden fatura oluşturur; yönetici kabul/ret eder; PDF indirilir.
2. **Son teklif tarihi** — yönetici malzemeye son teklif tarihi koyar; satıcı kalan süreyi görür; süre dolunca satıcı teklif veremez/değiştiremez.
3. **Toplu teklif** — satıcı birden çok açık malzemeyi seçip tek ekranda fiyatlarını girer, tek seferde gönderir.
4. **Satıcı bildirimleri** — satıcı yalnızca kendisini ilgilendiren bildirimleri uygulama içi zilde görür (e-posta yok).

Faturayı **yalnızca satıcı** oluşturur, düzenler ve iptal eder; yönetici yalnızca kabul / ret eder (kullanıcı kararı).

## Hedef dışı (bu turda yok)

- GİB e-Fatura / e-Arşiv entegrasyonu, resmi fatura numarası, mali mühür. Üretilen belge **resmi fatura değildir**.
- Sipariş (PO) adımı, irsaliye ↔ fatura eşleştirmesi, kısmi teslimat/kısmi faturalama.
- Ödeme takibi (ödendi işaretleme, vade). Kabul edilen faturanın Maliyet modülüne otomatik gider olarak düşmesi.
- Kur çevirisi (fatura teklifin para biriminde kesilir).
- Faturaya teklif dışı serbest kalem (nakliye vb.) ekleme.
- Yöneticinin satıcı adına fatura oluşturması / düzenlemesi.
- Satıcıya e-posta bildirimi.

## Anti-hedefler (çalışsa bile başarısızlık sayılır)

- Satıcının başka bir satıcının teklifini, faturasını, fiyatını veya bildirimini görebilmesi.
- Aynı teklifin iki geçerli faturada yer alabilmesi (eşzamanlı isteklerde bile).
- Belgenin resmi e-Fatura sanılması — PDF'te ve ekranda "Bu belge e-Fatura değildir" ibaresi zorunlu.
- Mevcut yönetici/saha bildirimlerinin davranışının bozulması.

## Mevcut durum (ilgili kısımlar)

- `materials` (global, projeye bağlı değil): `status` ∈ open / evaluating / ordered / delivered. Satıcı yalnızca `open` olanları görür (`server/src/routes/materials.ts`).
- `quotes`: malzeme × satıcı, `price`, `currency` (TRY/USD/EUR), `status` ∈ requested / received / selected. Yönetici `POST /api/quotes/:id/select` ile seçer; aynı malzemenin diğer seçilileri `received`a döner (`server/src/routes/quotes.ts`). Satıcı yalnızca kendi teklifini, yalnızca `open` malzemeye verir; seçilmiş teklifi değiştiremez.
- `suppliers`: ad, yetkili, telefon, e-posta, adres, not. **Vergi bilgisi yok.** `users.supplier_id` satıcı hesabını firmaya bağlar; `users.email` + `users.notify_email` var.
- Bildirimler (`server/src/notifications.ts`): 15 dakikada bir çalışan kural motoru uyarıları üretir, `notifications` tablosuyla eşitler. **Eşitleme, o turda üretilmeyen tüm açık kayıtları "çözüldü" yapar.** Tablo kişiye/firmaya hedeflenmez; `/api/notifications` yalnızca owner ve field'a açıktır (field için tür filtresi var). Okundu bilgisi `notification_reads`te kullanıcı bazında.
- PDF üretimi için sunucuda kütüphane yok; Yönetici Raporu tarayıcı yazdırmasıyla PDF'e çevriliyor.
- Alıcı firma (PTYP'yi kullanan şirket) bilgileri hiçbir yerde tutulmuyor.
- Testler: `server/test/*.test.ts` (Vitest), veritabanı testleri `*.db.test.ts`.

## Yaklaşımlar ve kararlar

### Fatura neye dayanır
- **A) Kazanılan tekliflerden — SEÇİLDİ (kullanıcı kararı).** Kalemler otomatik dolar, mükerrer fatura engellenebilir, yönetici hangi teklifin faturalandığını görür. Bedeli: teklif dışı kalem eklenemez.
- B) Serbest fatura — esnek ama tekliflerle bağ ve mükerrer kontrolü yok.
- C) İrsaliyeden — en doğrusu ama önce sipariş adımı gerekir; kapsamı büyütür.

### Satıcı bildirimleri
- **a) Mevcut `notifications` tablosuna hedef satıcı alanı eklemek — SEÇİLDİ (benim önerim, itiraz edilmedi).** Zil bileşeni ve okundu mantığı yeniden kullanılır.
- b) Ayrı satıcı bildirim tablosu — daha izole ama zil/okundu/e-posta mantığı iki kez yazılır.

### Fatura PDF'i
- a) Tarayıcı yazdırma sayfası — bağımlılık yok, ama tek tık indirme yok.
- **b) Sunucuda PDF üretimi — SEÇİLDİ (kullanıcı kararı).** Tek tıkla dosya iner, ileride e-postaya eklenebilir. Bedeli: yeni bağımlılık ve Türkçe font gömme.

### Fatura veri modeli
- **Başlık + kalem tabloları; kalem teklife bağlı; "iptal edilmemiş faturalarda bir teklif bir kez" kuralı veritabanı kısıtıyla — SEÇİLDİ (tek makul yol).** JSON alanında tutmak bu garantiyi veremez.

## Tasarım

### 1. Firma ve vergi bilgileri (faturanın ön koşulu)

Fatura iki tarafın vergi bilgisini ister; ikisi de bugün yok.

- `suppliers` tablosuna: `tax_office` (vergi dairesi), `tax_number` (VKN 10 hane / TCKN 11 hane). Yönetici satıcı kartında düzenler; satıcı portalda "Firma bilgilerim" ekranından kendi kaydının adres, telefon, e-posta, vergi dairesi ve vergi no alanlarını düzenleyebilir (firma adı yalnızca yöneticide).
- Alıcı bilgileri için tek satırlık bir ayar kaydı: unvan, vergi dairesi, vergi no, adres. Yönetici bir "Firma bilgileri" formundan girer (Kullanıcılar sayfasının yanına veya ayarlar bölümüne).
- Fatura **gönderilirken** her iki tarafın unvan ve vergi no'su dolu olmalı; eksikse anlaşılır hata. Bu bilgiler faturaya **gönderim anında kopyalanır** (anlık görüntü): taslakta güncel kart bilgisi gösterilir, gönderildikten sonra kart değişse de fatura değişmez. *(Kurucu kararı: kopya oluşturmada alınırsa, bilgilerini sonradan dolduran satıcının taslağı hiç gönderilemezdi.)*

### 2. Faturalar

**Veri:**
- `invoices`: satıcı, fatura no, fatura tarihi, para birimi, KDV oranı, ara toplam, KDV tutarı, genel toplam, durum, satıcı ve alıcı bilgilerinin anlık görüntüsü, not, ret gerekçesi, oluşturan (satıcı) kullanıcı, gönderim / karar zamanları ve kararı veren kullanıcı.
- `invoice_lines`: fatura, teklif, malzeme kodu/adı, birim, miktar, birim fiyat, tutar (oluşturma anındaki değerlerin kopyası).
- Bir teklif, durumu `iptal` olmayan en fazla bir faturada yer alır — veritabanı düzeyinde zorunlu.
- Fatura no, satıcı bazında **iptal edilmemiş** faturalar arasında benzersiz (reddedilip iptal edilen fatura aynı numarayla yeniden kesilebilir). Önerilen `PTYP-<yıl>-<sıra>` numarasında sıra, satıcının o yılki iptal edilmemiş faturalarının en büyüğünün bir fazlası; silinen taslak numara tüketmez. *(Kurucu kararı.)*
- `invoice_lines.quote_id` teklif silinmesini engeller (RESTRICT); teklifin silinmesine yol açan her yol aşağıdaki "faturadaki teklifin korunması" kuralıyla önceden reddedilir.

**Durumlar:**

```
taslak ──gönder──▶ gönderildi ──kabul──▶ kabul edildi
  │                     │
  sil                   └──ret (gerekçe zorunlu)──▶ reddedildi ──iptal──▶ iptal
```

- **taslak**: satıcı düzenler (kalem ekle/çıkar, no, tarih, KDV, not) veya siler. Silinen taslağın teklifleri serbest kalır.
- **gönderildi**: kilitli. Yöneticiye bildirim düşer.
- **kabul edildi**: son durum, değiştirilemez.
- **reddedildi**: satıcıya bildirim düşer. Satıcı faturayı **iptal** eder; teklifleri serbest kalır, yeni fatura kesebilir. (Reddedilen fatura düzeltilip yeniden gönderilmez; geçmiş korunur.)

**Kurallar:**
- Satıcı yalnızca kendi firmasının, durumu `selected` olan ve başka geçerli faturada olmayan tekliflerini ekleyebilir.
- Bir faturadaki tüm kalemler aynı para biriminde olmalı.
- Kalem tutarı = malzeme miktarı × teklif fiyatı. Miktar ve fiyat satıcı tarafından değiştirilemez.
- KDV oranı varsayılan %20, fatura bazında seçilebilir (0, 1, 10, 20). Tutarlar kuruşa yuvarlanır; ara toplam kalem tutarlarının toplamı, KDV = ara toplam × oran.
- Fatura no boşsa sistem `PTYP-<yıl>-<sıra>` önerir (satıcı bazında sıra); satıcı değiştirebilir. Fatura tarihi varsayılan bugün.
- **Faturadaki teklifin korunması** *(kurucu kararı)*: Bir teklif durumu `gönderildi`, `kabul edildi` veya `reddedildi` olan bir faturadaysa yönetici şunları yapamaz, anlaşılır hata alır: seçimi kaldırmak, aynı malzemede başka teklifi seçmek (seçiliyi dolaylı olarak düşürür), teklifin fiyat/para birimi/satıcı/durumunu değiştirmek, teklifi silmek, malzemenin miktarını/birimini değiştirmek, malzemeyi veya satıcıyı silmek. Fatura iptal edilince koruma kalkar.
- Teklif yalnızca bir **taslaktaysa** yönetici bu işlemleri yapabilir (taslak satıcıya aittir, satın alma kararını kilitlemez). Taslak kalemleri her görüntülemede ve **gönderim anında** güncel teklif/malzeme değerlerinden yeniden hesaplanır; teklif artık seçili değilse, silinmişse veya para birimi faturadan farklıysa gönderim reddedilir ve satıcıya hangi kalemin geçersiz olduğu söylenir. Teklif silinirken taslaktaki kalemi de silinir.

**Ekranlar:**
- Satıcı — "Faturalarım": liste (no, tarih, tutar, durum), "Yeni fatura". Yeni/düzenle ekranı faturalanabilir teklifleri listeler, işaretlenenler kalem olur, toplamlar canlı hesaplanır.
- Yönetici — "Faturalar" (Tedarik grubunda): tüm satıcıların faturaları, satıcı/durum filtresi, detay, kabul / ret (gerekçe).
- Her iki tarafta "PDF indir".
- Teklif ekranlarında (yönetici Teklif & Karşılaştırma, satıcı Tekliflerim) faturalanmış teklif "Faturalandı: <no>" olarak işaretlenir.

**PDF:** sunucuda üretilir, Türkçe karakterleri doğru basan gömülü bir font ile. İçerik: başlık "FATURA (Proforma)", "Bu belge e-Fatura değildir" ibaresi, satıcı ve alıcı bloğu (unvan, adres, vergi dairesi, vergi no), fatura no/tarih/durum, kalem tablosu (kod, malzeme, miktar, birim, birim fiyat, tutar), ara toplam / KDV / genel toplam (para birimiyle). Taslak PDF'inde belirgin "TASLAK" filigranı.

### 3. Son teklif tarihi

- `materials` tablosuna `quote_deadline` (tarih + saat, opsiyonel). Yönetici Malzeme Listesi'nde girer. Boşsa süre sınırı yok.
- Süre, Europe/Istanbul saatine göre o anın sonunda dolar (gün seçilip saat girilmezse 23:59).
- Satıcı portalında her açık malzemede "Son gün: 12 Ara · 3 gün kaldı"; son 24 saatte vurgulu; dolmuşsa "Süre doldu" ve teklif düğmeleri kapalı.
- Sunucu, süresi dolmuş malzemeye satıcının **teklif vermesini, güncellemesini ve silmesini** reddeder. Yönetici süre dolduktan sonra da teklif girebilir/düzenleyebilir.
- Süresi dolan malzeme satıcı listesinde görünmeye devam eder (süre doldu olarak) — yönetici durumunu `open`dan çıkarana kadar.

### 4. Toplu teklif

- "Açık malzemeler" tablosuna seçim kutuları ve "Seçilenlere teklif ver" düğmesi.
- Açılan ekranda seçilen her malzeme bir satır: birim fiyat (zorunlu), teslim süresi (gün). Ortak alanlar: para birimi, geçerlilik tarihi, not — tüm satırlara uygulanır.
- Daha önce teklif verilmiş malzemenin satırı mevcut değerlerle dolu gelir; gönderimde güncellenir.
- Gönderim **tek istekte ve hep-ya-hiç**: bir satır geçersizse (süresi dolmuş, malzeme kapanmış, fiyat yok, seçilmiş teklif) hiçbiri kaydedilmez ve hatalı satırlar ekranda işaretlenir.
- Tekli "Teklif Ver" akışı olduğu gibi kalır.

### 5. Bildirimler

**Model:** `notifications` tablosuna hedef satıcı alanı. Boşsa kayıt bugünkü gibi personele (owner/field) aittir; doluysa yalnızca o satıcı firmasının kullanıcılarına aittir. Ayrıca kaydın kural motorundan mı yoksa bir olaydan mı geldiğini ayıran bir alan.

**Kritik:** kural motorunun eşitlemesi yalnızca **kendi ürettiği** kayıtları çözüldü yapmalı; olaydan gelen kayıtlara dokunmamalı. Olay kayıtları okununca listede "okundu" olarak kalır ve oluşturulmasından 30 gün sonra çözüldü işaretlenip listeden düşer. "Fatura gönderildi" (personel) kaydı, fatura kabul veya ret edildiğinde çözüldü olur. Saha (`field`) rolü fatura bildirimlerini görmez (mevcut tür filtresi değişmez). *(Kurucu kararları.)*
- Toplu teklifte, satıcının aynı malzemede birden çok teklifi varsa en son güncellenen teklif güncellenir *(kurucu kararı)*.

**API:** `/api/notifications` satıcıya da açılır; satıcı yalnızca kendi firmasına hedefli kayıtları görür. Owner ve field mevcut davranışı korur ve satıcıya hedefli kayıtları görmez. Satıcı portalının üst çubuğuna mevcut zil bileşeni eklenir.

**Olaylar:**

| Olay | Alıcı | Bağlantı |
|---|---|---|
| Malzeme `open` durumuna geçti (yeni veya yeniden açıldı) | Tüm satıcılar | Açık malzemeler |
| Son teklif tarihine 24 saatten az kaldı ve satıcının bu malzemeye teklifi yok | O satıcı (kural motoru ile, saatlik değil 15 dakikalık turda) | Açık malzemeler |
| Teklifi seçildi | O satıcı | Tekliflerim |
| Teklifinin seçimi kaldırıldı | O satıcı | Tekliflerim |
| Faturası kabul edildi / reddedildi (gerekçeyle) | O satıcı | Faturalarım |
| Fatura gönderildi | Yöneticiler (personel bildirimi) | Faturalar |

**E-posta:** Satıcıya **hiçbir bildirim e-postayla gitmez** (kullanıcı kararı); satıcı bildirimleri yalnızca uygulama içi zildedir. Satıcıya hedefli kayıtlar yöneticilerin sabah e-posta özetine de girmez. Yöneticilerin sabah özeti olduğu gibi kalır; "Fatura gönderildi" (personel bildirimi) özet kapsamına girer.

## Kısıtlar

- Stack: Express 5 + TypeScript + PostgreSQL (`pg`), React 18 + Vite; şema değişiklikleri `server/src/migrations.ts`'e yeni numaralı migrasyon olarak, idempotent.
- Yetki her uç noktada sunucuda zorlanır (`requireRole`, satıcı için `req.user.supplier_id` filtresi); istemci gizlemesine güvenilmez.
- Para hesapları `NUMERIC` ile; JS tarafında kayan nokta ile toplam hesaplanıp kaydedilmez.
- Arayüz metinleri Türkçe; mevcut sayfa kalıpları (`page-head`, `table-wrap`, `Modal`, `badge-*`) kullanılır.
- `DEMO_MODE` tohum verisi (`server/src/scripts/seed-demo.ts`) satıcı vergi bilgisi, alıcı firma bilgisi ve birkaç örnek fatura içerecek şekilde güncellenir.

## Kurucuya bırakılanlar

- PDF kütüphanesi ve font seçimi (Türkçe karakter + lisans uygun olmalı).
- Tablo/sütun adları, uç nokta yolları, bileşen bölünmesi.
- Alıcı firma ayar kaydının tam yeri (tablo vs. mevcut bir ayar yapısı) ve formun hangi sayfada duracağı.
- Test kapsamı: en azından mükerrer fatura kısıtı (eşzamanlı), satıcı izolasyonu (fatura, bildirim), son teklif tarihi zorlaması, toplu teklifin hep-ya-hiç davranışı, eşitlemenin olay bildirimlerine dokunmaması için `*.db.test.ts` testleri.
