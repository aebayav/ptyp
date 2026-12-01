#!/usr/bin/env bash
# PTYP İzole Demo Sunucusu Kurulum Betiği
# Canlı ptyp (port 3000, DB: ptyp) servisine KESİNLİKLE dokunmaz.
# Çalıştırma: sudo bash ~/ptyp/scripts/setup-demo-vps.sh
set -euo pipefail

APP_USER="${APP_USER:-${SUDO_USER:-ptyp}}"
APP_DIR="${APP_DIR:-/home/${APP_USER}/ptyp}"
PROD_ENV="${APP_DIR}/server/.env"
DEMO_ENV="${APP_DIR}/server/.env.demo"
DEMO_UPLOADS="${DEMO_UPLOADS:-/home/${APP_USER}/ptyp-demo-uploads}"
DEMO_PORT="${DEMO_PORT:-3001}"
DEMO_DB="${DEMO_DB:-ptyp_demo}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Lütfen sudo ile çalıştırın: sudo bash $0" >&2
  exit 1
fi

if [ ! -f "$PROD_ENV" ]; then
  echo "Hata: ${PROD_ENV} bulunamadı." >&2
  exit 1
fi

# 1. Canlı .env'den yalnızca DB bağlantı bilgilerini oku
PGHOST=$(grep -E '^PGHOST=' "$PROD_ENV" | cut -d= -f2- || echo "localhost")
PGPORT=$(grep -E '^PGPORT=' "$PROD_ENV" | cut -d= -f2- || echo "5432")
PGUSER=$(grep -E '^PGUSER=' "$PROD_ENV" | cut -d= -f2- || echo "ptyp_app")
PGPASSWORD=$(grep -E '^PGPASSWORD=' "$PROD_ENV" | cut -d= -f2- || echo "")

# 2. Ayrı PostgreSQL veritabanı (ptyp_demo) oluştur
echo "[1/5] '${DEMO_DB}' veritabanı hazırlanıyor..."
if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='${DEMO_DB}'" | grep -q 1; then
  sudo -u postgres createdb -O "$PGUSER" "$DEMO_DB"
  echo "      '${DEMO_DB}' oluşturuldu."
else
  echo "      '${DEMO_DB}' zaten mevcut."
fi

# 3. Ayrı upload klasörü ve server/.env.demo oluştur
echo "[2/5] İzole demo yapılandırması yazılıyor (${DEMO_ENV})..."
mkdir -p "${DEMO_UPLOADS}/pole-photos" "${DEMO_UPLOADS}/docs"
chown -R "${APP_USER}:${APP_USER}" "${DEMO_UPLOADS}"

JWT_DEMO=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
cat > "$DEMO_ENV" <<EOF
NODE_ENV=production
PORT=${DEMO_PORT}
DEMO_MODE=true
PGHOST=${PGHOST}
PGPORT=${PGPORT}
PGUSER=${PGUSER}
PGPASSWORD=${PGPASSWORD}
PGDATABASE=${DEMO_DB}
PTYP_UPLOAD_DIR=${DEMO_UPLOADS}
JWT_SECRET=${JWT_DEMO}
PTYP_ADMIN_USERNAME=demo-yonetici
PTYP_ADMIN_PASSWORD=demo1234
EOF
chown "${APP_USER}:${APP_USER}" "$DEMO_ENV"
chmod 600 "$DEMO_ENV"

# 4. Demo verisini yükle
echo "[3/5] Örnek ENH & TM demo verileri yükleniyor..."
sudo -u "${APP_USER}" bash -c "cd '${APP_DIR}' && PTYP_ENV_FILE='${DEMO_ENV}' node server/dist/scripts/seed-demo.js --reset"

# 5. Ayrı systemd servisi (ptyp-demo.service) oluştur ve başlat
echo "[4/5] ptyp-demo.service kuruluyor (port ${DEMO_PORT})..."
cat > /etc/systemd/system/ptyp-demo.service <<EOF
[Unit]
Description=PTYP — Demo Ortamı (İzole, Port ${DEMO_PORT})
After=network.target postgresql.service

[Service]
User=${APP_USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
Environment=PTYP_ENV_FILE=${DEMO_ENV}
ExecStart=/usr/bin/node --no-warnings server/dist/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now ptyp-demo
systemctl restart ptyp-demo
sleep 2

echo "[5/5] Doğrulama:"
echo "  Canlı ptyp servisi : $(systemctl is-active ptyp)"
echo "  Demo servisi       : $(systemctl is-active ptyp-demo)"
echo "  Demo API yanıtı    : $(curl -s http://127.0.0.1:${DEMO_PORT}/api/auth/mode)"
echo ""
echo "Hazır! Reverse proxy üzerinden Port ${DEMO_PORT} için bir alan adı yayınlayabilirsiniz (ör. https://demo.example.com)."
