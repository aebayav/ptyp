# PTYP — Çok aşamalı üretim imajı (Node 22 Alpine)
# Kullanım: docker compose up -d --build

FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json ./
COPY server/package.json server/package-lock.json ./server/
COPY client/package.json client/package-lock.json ./client/

RUN npm --prefix server ci --no-audit --no-fund \
 && npm --prefix client ci --no-audit --no-fund

COPY server ./server
COPY client ./client

RUN npm --prefix server run build \
 && npm --prefix client run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY server/package.json server/package-lock.json ./server/
RUN npm --prefix server ci --omit=dev --no-audit --no-fund

COPY --from=builder /app/server/dist ./server/dist
COPY server/assets ./server/assets
COPY --from=builder /app/client/dist ./client/dist

RUN mkdir -p /app/server/uploads

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--no-warnings", "server/dist/index.js"]
