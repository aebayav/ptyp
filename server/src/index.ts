import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { initSchema } from './db';
import { config, validateConfig } from './config';
import { applySecurity, publicLimiter, sanitizeRequestKeys } from './security';
import authRouter from './routes/auth';
import usersRouter from './routes/users';
import quoteUploadRouter from './routes/quote-upload';
import materialsRouter from './routes/materials';
import suppliersRouter from './routes/suppliers';
import companyProfileRouter from './routes/company-profile';
import quotesRouter from './routes/quotes';
import workgroupsRouter from './routes/workgroups';
import tasksRouter from './routes/tasks';
import polesRouter from './routes/poles';
import projectsRouter from './routes/projects';
import exportRouter from './routes/export';
import overviewRouter from './routes/overview';
import progressPaymentsRouter from './routes/progress-payments';
import dailyReportsRouter from './routes/daily-reports';
import kmzGeneratorRouter from './routes/kmz-generator';
import kesifRouter from './routes/kesif';
import sahaRouter from './routes/saha';
import parcelsRouter from './routes/parcels';
import stockRouter from './routes/stock';
import planningRouter from './routes/planning';
import fiyatFarkiRouter from './routes/fiyat-farki';
import isgRouter from './routes/isg';
import documentsRouter from './routes/documents';
import hakedisLedgerRouter from './routes/hakedis-ledger';
import notificationsRouter from './routes/notifications';
import weatherRouter from './routes/weather';
import ledgerAnchorsRouter from './routes/ledger-anchors';
import subcontractorsRouter from './routes/subcontractors';
import costsRouter from './routes/costs';
import invoicesRouter from './routes/invoices';
import inspectionRouter from './routes/inspection';
import assistantRouter from './routes/assistant';
import gesResRouter from './routes/ges-res';
import fleetRouter from './routes/fleet';
import personnelRouter from './routes/personnel';
import executiveReportRouter from './routes/executive-report';
import { startNotificationScheduler } from './notifications';
import { startLedgerAnchorScheduler } from './ledger-anchor';
import { startLedgerAutoseal } from './ledger-autoseal';

validateConfig(); // üretimde güvensiz varsayılanlarla açılmayı reddeder
const app = express();
applySecurity(app);
app.use(express.json({ limit: '2mb' }));
app.use(sanitizeRequestKeys); // JSON gövdesinde prototype pollution anahtarlarını temizle

// ---------- Açık uç (giriş gerektirmez) ----------
app.use('/api/auth', authRouter);
app.use('/api/public', publicLimiter, quoteUploadRouter); // satıcı teklif dosyası yükleme (herkese açık, IP başına sınırlı)

// ---------- Buradan sonrası kimlik doğrulama ister (route dosyalarında requireAuth) ----------
app.use('/api/users', usersRouter);
app.use('/api/materials', materialsRouter);
app.use('/api/suppliers', suppliersRouter);
app.use('/api/company-profile', companyProfileRouter);
app.use('/api/quotes', quotesRouter);
app.use('/api/workgroups', workgroupsRouter);
app.use('/api/tasks', tasksRouter);
app.use('/api/poles', polesRouter);
app.use('/api/projects', projectsRouter);
app.use('/api/export', exportRouter);
app.use('/api/progress-payments', progressPaymentsRouter);
app.use('/api/daily-reports', dailyReportsRouter);
app.use('/api/kmz-generator', kmzGeneratorRouter);
app.use('/api/kesif', kesifRouter);
app.use('/api/saha', sahaRouter);
app.use('/api/parcels', parcelsRouter);
app.use('/api/stock', stockRouter);
app.use('/api/planning', planningRouter);
app.use('/api/fiyat-farki', fiyatFarkiRouter);
app.use('/api/isg', isgRouter);
app.use('/api/documents', documentsRouter);
app.use('/api/ledger', ledgerAnchorsRouter);
app.use('/api/ledger', hakedisLedgerRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/weather', weatherRouter);
app.use('/api/subcontractors', subcontractorsRouter);
app.use('/api/costs', costsRouter);
app.use('/api/inspection', inspectionRouter);
app.use('/api/assistant', assistantRouter);
app.use('/api/ges-res', gesResRouter);
app.use('/api/fleet', fleetRouter);
app.use('/api/personnel', personnelRouter);
app.use('/api/reports/executive', executiveReportRouter);
app.use('/api/invoices', invoicesRouter);
app.use('/api', overviewRouter);

// ---------- İstemci (build edilmiş SPA) ----------
const dist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  // index.html önbelleğe alınmasın (yeni bundle'lar anında görünsün);
  // hash'li asset'ler uzun ömürlü cache'lenebilir
  app.use(
    express.static(dist, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
        else res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    })
  );
  // SPA fallback: API dışı GET isteklerinde index.html döndür
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(dist, 'index.html'));
  });
}

// ---------- 404 ----------
app.use((_req, res) => {
  res.status(404).json({ error: 'İstenen kaynak bulunamadı.' });
});

// ---------- Hata yakalama (Türkçe, açıklayıcı) ----------
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use(
  (
    err: Error & { code?: string; name?: string; status?: number },
    _req: Request,
    res: Response,
    _next: NextFunction
  ) => {
    if (err && err.name === 'MulterError') {
      return res.status(400).json({ error: 'Dosya yükleme hatası: dosya çok büyük olabilir (en fazla 10 MB).' });
    }
    if (err && err.code === '23505') {
      return res.status(400).json({ error: 'Bu kayıt zaten mevcut (benzersiz alan çakışması).' });
    }
    // 4xx hatalar (ör. InvalidDateError) kullanıcıya olduğu gibi iletilir
    if (err && err.status && err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: err.message });
    }
    // 500 detayları istemciye sızmasın (DB hataları, dosya yolları vb. hassas bilgi)
    console.error('[PTYP hata]', err.message, err.stack);
    res.status(500).json({ error: 'Sunucuda beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.' });
  }
);

function lanIPs(): string[] {
  const ips: string[] = [];
  for (const nets of Object.values(os.networkInterfaces())) {
    for (const net of nets || []) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

// Kütüphane içi (örn. pdf-parse) stray rejection'larının sunucuyu
// çökertmemesi için global koruma
process.on('unhandledRejection', (reason) => {
  console.error('Unexpected rejection:', reason instanceof Error ? reason.message : reason);
});

initSchema()
  .then(() => {
    startNotificationScheduler();
    startLedgerAnchorScheduler();
    startLedgerAutoseal();
    const server = app.listen(config.port, '0.0.0.0', () => {
      console.log('');
      console.log('  ⚡ PTYP — Elektrik Nakil Hattı & Trafo Merkezi Proje Yönetim Sistemi');
      console.log('  ------------------------------------------------------------');
      console.log(`  Yerel : http://localhost:${config.port}`);
      for (const ip of lanIPs()) console.log(`  Ağ    : http://${ip}:${config.port}`);
      console.log('');
    });
    // Node.js HTTP Slowloris / bağlantı tükenmesi koruması
    server.headersTimeout = 30_000;
    server.keepAliveTimeout = 65_000;
    server.requestTimeout = 300_000;
    server.maxHeadersCount = 64;
  })
  .catch((e) => {
    console.error('Veritabanına bağlanılamadı / şema oluşturulamadı:', e.message);
    console.error('Bağlantı ayarlarını server/.env dosyasından kontrol edin.');
    process.exit(1);
  });
