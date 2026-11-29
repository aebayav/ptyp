# PTYP — Kurumsal Kurulum Kılavuzu (Self-Hosted)

PTYP herhangi bir dış sunucuya veya bulut aboneliğine bağımlı olmadan firmanızın kendi sunucusunda (Linux VPS, şirket içi sunucu veya yerel bilgisayar) çalışır.

---

## 1. Hızlı Kurulum (Docker Compose — Önerilen)

**Gereksinim:** Docker ve Docker Compose (`docker --version`)

```bash
# 1. Depoyu indirin
git clone https://github.com/aebayav/ptyp.git
cd ptyp

# 2. Ortam ayarlarını oluşturun
cp .env.example .env
# .env içinde PGPASSWORD, JWT_SECRET ve PTYP_ADMIN_PASSWORD alanlarını doldurun

# 3. Başlatın
docker compose up -d --build
```

Uygulama varsayılan olarak **`http://<sunucu-ip>:3000`** adresinde açılır. PostgreSQL tabloları ve ilk yönetici hesabı ilk başlangıçta otomatik oluşturulur.

### Güncelleme
```bash
git pull
docker compose up -d --build
```

### Yedekleme (PostgreSQL)
```bash
docker compose exec db pg_dump -U ptyp_app ptyp > ptyp_yedek_$(date +%F).sql
```

---

## 2. Docker Olmadan Kurulum (Node.js 22 + PostgreSQL 16)

```bash
npm run setup
cp .env.example server/.env   # server/.env içini doldurun
npm run build
NODE_ENV=production npm start
```

---

## 3. Masaüstünde İnternetsiz (Çevrimdışı) Kullanım

PTYP, masaüstü ve mobil tarayıcılarda **PWA (Progressive Web App)** olarak kurulabilir:

1. Chrome veya Edge üzerinden firmanızın PTYP adresini (HTTPS veya `localhost`) açıp giriş yapın.
2. Sol menü altındaki **Masaüstüne kur** butonuna (veya adres çubuğundaki yükleme simgesine) tıklayın.
3. Uygulama Windows/macOS/Linux masaüstünüze bağımsız pencere olarak eklenir.
4. İnternet kesildiğinde dahi son açtığınız projeler, tablolar, direk listesi ve özetler yerel önbellekten okunabilir; saha kayıtları çevrimdışı kuyruğa alınır ve bağlantı geldiğinde otomatik senkronize edilir.
