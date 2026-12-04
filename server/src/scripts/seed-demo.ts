/**
 * PTYP Demo Veritabanı Tohumlama (Seed) Betiği
 *
 * Güvenlik: Yalnızca DEMO_MODE=true veya PGDATABASE adında "demo" geçiyorsa çalışır.
 * Canlı (ptyp) veritabanını yanlışlıkla etkilemesi imkânsızdır.
 *
 * Kullanım:
 *   PTYP_ENV_FILE=server/.env.demo node server/dist/scripts/seed-demo.js [--reset]
 */
import bcrypt from 'bcryptjs';
import { config } from '../config';
import { initSchema, pool } from '../db';
import { createDraft, submitInvoice } from '../invoices';

const DEMO_PASSWORD = process.env.PTYP_DEMO_PASSWORD || 'demo1234';
const RESET = process.argv.includes('--reset');

function assertDemoTarget() {
  const dbName = String(config.db.database || '').toLowerCase();
  if (!config.demoMode && !dbName.includes('demo')) {
    console.error(
      `[PTYP DEMO] İPTAL: Hedef veritabanı "${config.db.database}" demo ortamı değil (DEMO_MODE=true veya veritabanı adında "demo" şart).`
    );
    process.exit(1);
  }
}

async function seedDemo() {
  assertDemoTarget();
  await initSchema();

  const existing = await pool.query('SELECT COUNT(*)::int AS c FROM projects');
  if (existing.rows[0].c > 0 && !RESET) {
    console.log('[PTYP DEMO] Demo verisi zaten mevcut (--reset verilmedi, atlandı).');
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (RESET) {
      await client.query(`
        TRUNCATE TABLE
          hakedis_pool,
          pole_photos,
          pole_status,
          saha_requests,
          stock_movements,
          parcels,
          price_indices,
          safety_trainings,
          safety_incidents,
          certifications,
          project_documents,
          progress_payment_items,
          progress_payments,
          daily_report_crew,
          daily_report_equipment,
          daily_reports,
          kesif_items,
          project_dtl,
          tasks,
          work_groups,
          poles,
          quotes,
          company_profile,
          materials,
          projects,
          users,
          suppliers
        RESTART IDENTITY CASCADE
      `);
    }

    // 1. Tedarikçiler
    const supplierRows = [
      ['Anadolu Çelik Direk A.Ş.', 'Mehmet Kaya', '0312 555 11 20', 'teklif@anadoludirek.example', 'Sincan OSB, Ankara', 'Kafes çelik direk ve galvaniz imalatı', 'Sincan V.D.', '1234567801'],
      ['Kızılırmak İletken & Kablo San.', 'Ayşe Demir', '0352 555 24 80', 'satis@kizilirmakiletken.example', 'Kayseri OSB', 'ACSR 1272 MCM, 954 MCM, OPGW', 'Kayseri Kurumlar V.D.', '2345678902'],
      ['Hitit İzolatör & Hırdavat Ltd.', 'Serkan Yıldız', '0216 555 39 10', 'info@hititizolator.example', 'Tuzla, İstanbul', 'Cam/kompozit izolatör ve gergi/askı takımları', 'Tuzla V.D.', '3456789003'],
      ['Bozkır Hazır Beton & Nakliye', 'Hasan Çelik', '0376 555 47 00', 'sevkiyat@bozkirbeton.example', 'Çankırı Merkez', 'C25/30 temel betonu ve mikser sevkiyatı', 'Çankırı V.D.', '4567890104'],
    ];
    const supplierIds: number[] = [];
    for (const s of supplierRows) {
      const r = await client.query(
        `INSERT INTO suppliers (name, contact_name, phone, email, address, notes, tax_office, tax_number)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        s
      );
      supplierIds.push(r.rows[0].id);
    }

    // 2. Demo Kullanıcılar
    const hash = bcrypt.hashSync(DEMO_PASSWORD, 10);
    const ownerRes = await client.query(
      `INSERT INTO users (username, password_hash, role, display_name)
       VALUES ('demo-yonetici', $1, 'owner', 'Ahmet Yılmaz (Proje Müdürü)') RETURNING id`,
      [hash]
    );
    const fieldRes = await client.query(
      `INSERT INTO users (username, password_hash, role, display_name)
       VALUES ('demo-saha', $1, 'field', 'Emre Aydın (Saha Mühendisi)') RETURNING id`,
      [hash]
    );
    const supplierUserRes = await client.query(
      `INSERT INTO users (username, password_hash, role, display_name, supplier_id)
       VALUES ('demo-tedarikci', $1, 'supplier', 'Mehmet Kaya (Anadolu Çelik)', $2) RETURNING id`,
      [hash, supplierIds[0]]
    );
    const supplierUserId = supplierUserRes.rows[0].id;

    // Fatura alıcısı (şirket bilgileri)
    await client.query(
      `INSERT INTO company_profile (id, name, tax_office, tax_number, address, phone, email)
       VALUES (1, 'Demo Enerji Taahhüt A.Ş.', 'Çankaya V.D.', '9876543210', 'Çankaya, Ankara', '0312 555 00 00', 'muhasebe@demoenerji.example')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, tax_office = EXCLUDED.tax_office,
         tax_number = EXCLUDED.tax_number, address = EXCLUDED.address, phone = EXCLUDED.phone,
         email = EXCLUDED.email, updated_at = now()`
    );
    const ownerId = ownerRes.rows[0].id;
    const fieldId = fieldRes.rows[0].id;

    // 3. Malzemeler & Teklifler
    const matDefs = [
      ['MLZ-001', 'Galvanizli Kafes Çelik Direk (PA/PB/KD)', 'Direk', 'TS EN ISO 1461 sıcak daldırma galvaniz', 'ton', 165, 68500, 'awarded', '154 kV Çankırı-Eldivan ENH'],
      ['MLZ-002', '1272 MCM Pheasant ACSR İletken', 'İletken', 'Alüminyum-çelik özlü, 3 faz', 'km', 38.4, 245000, 'awarded', 'Makara bazlı sevkiyat'],
      ['MLZ-003', 'OPGW Fiber Optik Koruma İletkeni (24 Core)', 'İletken', 'Paslanmaz çelik tüplü 24 fiber', 'km', 13.2, 182000, 'open', 'Test sertifikalı teslim'],
      ['MLZ-004', 'U160BL Cam İzolatör (160 kN)', 'İzolatör', 'IEC 60305, 160 kN elektromekanik yük', 'adet', 1440, 690, 'awarded', 'Askı ve gergi zincirleri'],
      ['MLZ-005', '154 kV Çift Gergi Hırdavat Takımı', 'Hırdavat', 'Komple klemens, amortisör, ark boynuzu', 'takım', 48, 14800, 'open', 'Durdurucu direkler için'],
      ['MLZ-006', 'C25/30 Hazır Temel Betonu', 'Beton', 'Sülfata dayanıklı, pompa dahil', 'm3', 420, 3450, 'awarded', 'Şantiye teslim'],
      ['MLZ-007', 'S420 Nervürlü Temel Demiri', 'İnşaat', 'Ø12 - Ø20 mm karışık', 'ton', 46, 29200, 'open', 'Büküm dahil'],
      ['MLZ-008', '380 kV SF6 Devre Kesici (Fider)', 'Trafo Merkezi', '4000 A, 50 kA kesme kapasitesi', 'adet', 2, 4150000, 'open', 'Eskişehir TM tevsiat'],
    ];
    const matIds: number[] = [];
    for (const m of matDefs) {
      const r = await client.query(
        `INSERT INTO materials (code, name, category, spec, unit, quantity, target_price, status, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        m
      );
      matIds.push(r.rows[0].id);
    }

    const quoteDefs = [
      [matIds[0], supplierIds[0], 66800, 'TRY', 25, '2026-12-31', 'selected', 'Stoktan ilk parti 7 gün'],
      [matIds[0], supplierIds[2], 71200, 'TRY', 35, '2026-12-20', 'received', 'Nakliye hariç'],
      [matIds[1], supplierIds[1], 239500, 'TRY', 18, '2026-12-31', 'selected', 'Makara depozitosuz'],
      [matIds[2], supplierIds[1], 178000, 'TRY', 21, '2026-12-25', 'received', 'OTDR test raporu dahil'],
      [matIds[3], supplierIds[2], 665, 'TRY', 10, '2026-12-31', 'selected', 'Paletli teslim'],
      [matIds[4], supplierIds[2], 14350, 'TRY', 14, '2026-12-30', 'received', 'Sıcak daldırma galvaniz'],
      [matIds[5], supplierIds[3], 3380, 'TRY', 2, '2026-12-31', 'selected', 'Günlük 60 m³ kapasite'],
      [matIds[6], supplierIds[0], 28900, 'TRY', 7, '2026-12-28', 'selected', 'Kantar teslim'],
    ];
    const quoteIds: number[] = [];
    for (const q of quoteDefs) {
      const r = await client.query(
        `INSERT INTO quotes (material_id, supplier_id, price, currency, delivery_days, validity_date, status, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        q
      );
      quoteIds.push(r.rows[0].id);
    }

    // Son teklif tarihleri (iki açık malzeme)
    await client.query(`UPDATE materials SET quote_deadline = now() + interval '2 days' WHERE id = $1`, [matIds[2]]);
    await client.query(`UPDATE materials SET quote_deadline = now() + interval '12 hours' WHERE id = $1`, [matIds[4]]);

    // 4. Proje 1: 154 kV Çankırı – Eldivan ENH (Demo)
    const demoPoles = [
      { idx: 1, name: 'D-1', lat: 40.5982, lon: 33.6115, alt: 735, type: 'N+3', func: 'Nihayet', span: 0, status: 'completed', note: 'Çankırı TM çıkışı tamamlandı' },
      { idx: 2, name: 'D-2', lat: 40.5951, lon: 33.6042, alt: 748, type: 'PA+3', func: 'Taşıyıcı', span: 315, status: 'completed', note: 'Tel çekimi ve son kontrol bitti' },
      { idx: 3, name: 'D-3', lat: 40.5918, lon: 33.5968, alt: 762, type: 'PA+6', func: 'Taşıyıcı', span: 340, status: 'completed', note: 'Hakedişe dahil edildi' },
      { idx: 4, name: 'D-4', lat: 40.5882, lon: 33.5889, alt: 781, type: 'KD+3', func: 'Köşe Durdurucu', span: 365, status: 'stringing', note: 'Jumper ve gergi bağlantısı sürüyor' },
      { idx: 5, name: 'D-5', lat: 40.5835, lon: 33.5824, alt: 794, type: 'PB+3', func: 'Taşıyıcı', span: 330, status: 'fittings', note: 'İzolatör zincirleri takılıyor' },
      { idx: 6, name: 'D-6', lat: 40.5784, lon: 33.5759, alt: 812, type: 'PA+6', func: 'Taşıyıcı', span: 355, status: 'erection', note: 'Gövde montajı %85' },
      { idx: 7, name: 'D-7', lat: 40.5732, lon: 33.5691, alt: 830, type: 'KD+6', func: 'Köşe Durdurucu', span: 380, status: 'erection', note: 'Konsol montajı planlandı' },
      { idx: 8, name: 'D-8', lat: 40.5681, lon: 33.5618, alt: 845, type: 'PA+3', func: 'Taşıyıcı', span: 345, status: 'foundation', note: 'Temel betonu döküldü, kür bekleniyor' },
      { idx: 9, name: 'D-9', lat: 40.5634, lon: 33.5542, alt: 860, type: 'PB+6', func: 'Taşıyıcı', span: 360, status: 'foundation', note: 'Kalıp ve donatı kontrolü tamam' },
      { idx: 10, name: 'D-10', lat: 40.5588, lon: 33.5469, alt: 874, type: 'PA+3', func: 'Taşıyıcı', span: 325, status: 'excavation', note: 'Kaya zemin kırıcı ile kazılıyor' },
      { idx: 11, name: 'D-11', lat: 40.5541, lon: 33.5395, alt: 888, type: 'D+3', func: 'Durdurucu', span: 350, status: 'excavation', note: 'Parsel muvafakati alındı, kazı başladı' },
      { idx: 12, name: 'D-12', lat: 40.5495, lon: 33.5321, alt: 902, type: 'N+0', func: 'Nihayet', span: 310, status: 'none', note: 'Eldivan TM girişi, kamulaştırma bekleniyor' },
    ];

    const routeCoords = demoPoles.map((p) => [p.lat, p.lon]);
    const p1Res = await client.query(
      `INSERT INTO projects (name, type, capacity, employer, contract_no, start_date, end_date, route, file_name, uploaded_at, point_total)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11) RETURNING id`,
      [
        '154 kV Çankırı – Eldivan ENH (Demo)',
        'enh',
        '154 kV · 1272 MCM · 12 Direk',
        'TEİAŞ 8. Bölge Müdürlüğü (Örnek)',
        'DEMO-2026/154-01',
        '2026-06-01',
        '2027-03-31',
        JSON.stringify(routeCoords),
        'cankiri-eldivan-154kv-demo.kmz',
        new Date().toISOString(),
        demoPoles.length,
      ]
    );
    const p1Id = p1Res.rows[0].id;

    // Direkler + Saha Durumları
    for (const p of demoPoles) {
      await client.query(
        `INSERT INTO poles (project_id, idx, name, lat, lon, alt, meta)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
        [p1Id, p.idx, p.name, p.lat, p.lon, p.alt, JSON.stringify({ tower_type: p.type, pole_function: p.func, span_m: p.span })]
      );
      await client.query(
        `INSERT INTO pole_status (project_id, pole_idx, status, note, updated_by)
         VALUES ($1,$2,$3,$4,$5)`,
        [p1Id, p.idx, p.status, p.note, fieldId]
      );
    }

    // DTL tablosu
    const dtlRows = demoPoles.map((p) => ({
      pole: p.name,
      tower_type: p.type,
      function: p.func,
      span_m: p.span,
      weight_kg: p.func === 'Taşıyıcı' ? 11400 : 16800,
      concrete_m3: p.func === 'Taşıyıcı' ? 28.5 : 44.0,
    }));
    await client.query(
      `INSERT INTO project_dtl (project_id, header, rows, file_name, source)
       VALUES ($1, $2::jsonb, $3::jsonb, 'DTL-Cankiri-Eldivan-Demo.xlsx', 'demo')`,
      [p1Id, JSON.stringify({ line: '154 kV Çankırı-Eldivan ENH', conductor: '1272 MCM Pheasant', poles: demoPoles.length }), JSON.stringify(dtlRows)]
    );

    // İş Grupları (Proje 1)
    const wg1Defs = [
      ['IG-01', 'Güzergâh Aplikasyon ve Zemin Etüdü', 10, 100, '2026-06-01', '2026-07-10', 'done', '', 1, 12],
      ['IG-02', 'Direk Temel Kazı İşleri', 18, 92, '2026-07-05', '2026-09-15', 'in_progress', 'excavation', 1, 12],
      ['IG-03', 'Temel Betonu ve Demir Donatı', 22, 75, '2026-07-20', '2026-10-20', 'in_progress', 'foundation', 1, 12],
      ['IG-04', 'Kafes Çelik Direk Montajı', 25, 58, '2026-08-15', '2026-12-10', 'in_progress', 'erection', 1, 12],
      ['IG-05', 'İzolatör, Hırdavat ve Tel Çekimi', 20, 35, '2026-10-01', '2027-02-15', 'in_progress', 'stringing', 1, 12],
      ['IG-06', 'Test, Devreye Alma ve Geçici Kabul', 5, 0, '2027-02-16', '2027-03-31', 'pending', 'completed', 1, 12],
    ];
    const wg1Ids: number[] = [];
    for (const wg of wg1Defs) {
      const r = await client.query(
        `INSERT INTO work_groups (project_id, code, name, weight, progress, planned_start, planned_end, status, saha_stage, segment_from, segment_to)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [p1Id, ...wg]
      );
      wg1Ids.push(r.rows[0].id);
    }

    // Görevler (Proje 1)
    const task1Defs = [
      [wg1Ids[1], 'D-10 kaya kırıcı ile temel kazısı', 'Kaya zemin nedeniyle hidrolik kırıcı sevk edildi', fieldId, '2026-12-05', 'in_progress', 'high'],
      [wg1Ids[1], 'D-12 Eldivan TM giriş parseli muvafakat onayı', 'Kamulaştırma dosyası hukuk biriminde', ownerId, '2026-12-08', 'todo', 'high'],
      [wg1Ids[2], 'D-8 beton 7 günlük kırım testi raporu', 'Laboratuvar numune sonucu yüklenecek', fieldId, '2026-12-03', 'in_progress', 'normal'],
      [wg1Ids[3], 'D-6 ve D-7 konsol cıvata tork kontrolü', 'Tork anahtarı kalibrasyon formu eklenecek', fieldId, '2026-12-06', 'todo', 'normal'],
      [wg1Ids[4], 'D-1 – D-4 arası sehim ve klemens kontrolü', 'Termal ölçüm ve jumper bağlantısı', fieldId, '2026-12-04', 'in_progress', 'high'],
      [wg1Ids[0], 'Tüm güzergâh RTKGPS kazık teslimi', 'İdare kontrol mühendisiyle tutanak imzalandı', ownerId, '2026-07-08', 'done', 'normal'],
    ];
    for (const t of task1Defs) {
      await client.query(
        `INSERT INTO tasks (work_group_id, title, description, assignee_id, due_date, status, priority)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        t
      );
    }

    // Keşif Kalemleri
    const kesifDefs = [
      [1, 'Kafes Çelik Direk Temini ve Montajı (154 kV)', 'ton', 165, 84500, 'Galvaniz + nakliye + montaj dahil'],
      [2, '1272 MCM ACSR İletken Temini ve Çekimi', 'km', 38.4, 295000, '3 faz tek devre'],
      [3, 'OPGW Koruma Teli Temini ve Çekimi', 'km', 13.2, 215000, '24 fiber, ek kutuları dahil'],
      [4, 'Temel Kazısı (Toprak + Kaya Karışık)', 'm3', 1850, 920, 'Kaya kırıcı dahil'],
      [5, 'C25/30 Temel Betonu ve Demir Donatı', 'm3', 420, 6850, 'Kalıp + vibrasyon dahil'],
      [6, 'Cam İzolatör ve Hırdavat Takımları Montajı', 'takım', 108, 19500, 'Askı ve çift gergi zincirleri'],
    ];
    for (const k of kesifDefs) {
      await client.query(
        `INSERT INTO kesif_items (project_id, position, item_name, unit, qty, unit_price, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [p1Id, ...k]
      );
    }

    // Hakedişler (Proje 1)
    const pp1 = await client.query(
      `INSERT INTO progress_payments (project_id, period_no, period_label, status, submitted_at, approved_at, notes)
       VALUES ($1, 1, '1 No''lu Hakediş (Ekim 2026)', 'approved', now() - interval '25 days', now() - interval '18 days', 'D-1..D-5 temel ve montaj imalatları') RETURNING id`,
      [p1Id]
    );
    await client.query(
      `INSERT INTO progress_payment_items (payment_id, work_group_id, item_name, unit, contract_qty, previous_qty, current_qty, unit_price, notes)
       VALUES
         ($1, $2, 'Temel Kazısı (Toprak + Kaya)', 'm3', 1850, 0, 920, 920, 'D-1..D-6'),
         ($1, $3, 'C25/30 Temel Betonu ve Donatı', 'm3', 420, 0, 210, 6850, 'D-1..D-6'),
         ($1, $4, 'Kafes Çelik Direk Montajı', 'ton', 165, 0, 52, 84500, 'D-1..D-4')`,
      [pp1.rows[0].id, wg1Ids[1], wg1Ids[2], wg1Ids[3]]
    );

    const pp2 = await client.query(
      `INSERT INTO progress_payments (project_id, period_no, period_label, status, notes)
       VALUES ($1, 2, '2 No''lu Hakediş (Kasım 2026)', 'draft', 'D-4..D-9 ilerlemeleri ve ilk tel çekimi kesimi') RETURNING id`,
      [p1Id]
    );
    await client.query(
      `INSERT INTO progress_payment_items (payment_id, work_group_id, item_name, unit, contract_qty, previous_qty, current_qty, unit_price, notes)
       VALUES
         ($1, $2, 'Temel Kazısı (Toprak + Kaya)', 'm3', 1850, 920, 640, 920, 'D-7..D-11'),
         ($1, $3, 'C25/30 Temel Betonu ve Donatı', 'm3', 420, 210, 105, 6850, 'D-7..D-9'),
         ($1, $4, 'Kafes Çelik Direk Montajı', 'ton', 165, 52, 44, 84500, 'D-5..D-7'),
         ($1, $5, '1272 MCM ACSR İletken Çekimi', 'km', 38.4, 0, 11.2, 295000, 'D-1..D-4')`,
      [pp2.rows[0].id, wg1Ids[1], wg1Ids[2], wg1Ids[3], wg1Ids[4]]
    );

    // Parseller / Kamulaştırma
    await client.query(
      `INSERT INTO parcels (project_id, pole_from_idx, pole_to_idx, parcel_no, owner_name, easement_status, legal_status, price, notes)
       VALUES
         ($1, 1, 4, 'Ada 104 / Parsel 12', 'Hazine / Mera', 'tamamlandi', 'yok', 0, 'İrtifak tescili tamamlandı'),
         ($1, 5, 9, 'Ada 218 / Parsel 7', 'Örnek Tarım A.Ş.', 'anlasildi', 'yok', 185000, 'Muvafakatname imzalandı'),
         ($1, 10, 12, 'Ada 312 / Parsel 4', 'Ali Veli (Örnek)', 'beklemede', 'acele_kamulastirma', 240000, 'D-12 için mahkeme bedel tespiti sürüyor')`,
      [p1Id]
    );

    // Günlük Saha Raporları
    const dr1 = await client.query(
      `INSERT INTO daily_reports (project_id, report_date, weather, temperature, work_summary, issues, created_by)
       VALUES ($1, CURRENT_DATE - 1, 'Parçalı Bulutlu', 11.5, 'D-6 gövde montajı devam etti, D-4 jumper bağlantıları tamamlandı, D-10 kaya kırımı 18 m³.', 'D-12 parsel girişi için kamulaştırma onayı bekleniyor.', $2) RETURNING id`,
      [p1Id, fieldId]
    );
    await client.query(
      `INSERT INTO daily_report_crew (report_id, role, company, count) VALUES
       ($1, 'Montaj Ustası', 'Merkez Ekip', 8),
       ($1, 'Saha Mühendisi', 'PTYP Teknik', 2),
       ($1, 'Operatör', 'Bozkır Nakliye', 3)`,
      [dr1.rows[0].id]
    );
    await client.query(
      `INSERT INTO daily_report_equipment (report_id, equipment_type, description, count) VALUES
       ($1, 'Mobil Vinç 40T', 'D-6 direk montajı', 1),
       ($1, 'Ekskavatör + Kırıcı', 'D-10 temel kazısı', 1),
       ($1, '4x4 Pikap', 'Saha ulaşım', 2)`,
      [dr1.rows[0].id]
    );

    // Saha Malzeme Talepleri & Stok Hareketleri
    const req1 = await client.query(
      `INSERT INTO saha_requests (project_id, item_name, qty, unit, pole_ref, needed_by, note, status, requested_by)
       VALUES ($1, 'U160BL Cam İzolatör (160 kN)', 180, 'adet', 'D-5, D-6, D-7', '2026-12-04', 'Gergi ve askı zinciri montajı için acil sevk', 'open', $2) RETURNING id`,
      [p1Id, fieldId]
    );
    await client.query(
      `INSERT INTO stock_movements (project_id, material_id, movement_type, qty, unit, irsaliye_no, supplier_id, note, created_by)
       VALUES
         ($1, $2, 'giris', 110, 'ton', 'IRS-2026-0412', $5, '1. ve 2. parti direk teslimatı', $6),
         ($1, $2, 'sevk', 88, 'ton', 'SVK-2026-0118', NULL, 'D-1..D-7 şantiye sevki', $6),
         ($1, $3, 'giris', 1440, 'adet', 'IRS-2026-0488', $7, 'Komple cam izolatör partisi', $6),
         ($1, $3, 'sevk', 540, 'adet', 'SVK-2026-0124', NULL, 'D-1..D-5 montaj ekibine teslim', $6),
         ($1, $4, 'giris', 24, 'km', 'IRS-2026-0501', $8, '1272 MCM ilk 8 makara', $6)`,
      [p1Id, matIds[0], matIds[3], matIds[1], supplierIds[0], ownerId, supplierIds[2], supplierIds[1]]
    );
    void req1;

    // Fiyat Farkı Endeksleri (Örnek 2026 ayları)
    const idxRows = [
      ['2026-06', 'TUFE', 2380.42],
      ['2026-07', 'TUFE', 2432.15],
      ['2026-08', 'TUFE', 2481.90],
      ['2026-09', 'TUFE', 2536.70],
      ['2026-10', 'TUFE', 2594.10],
      ['2026-06', 'YI_UFE', 3412.80],
      ['2026-07', 'YI_UFE', 3478.20],
      ['2026-08', 'YI_UFE', 3539.65],
      ['2026-09', 'YI_UFE', 3602.40],
      ['2026-10', 'YI_UFE', 3668.90],
    ];
    for (const [period, indexName, val] of idxRows) {
      await client.query(
        `INSERT INTO price_indices (project_id, period, index_name, value, notes)
         VALUES ($1,$2,$3,$4,'Demo başlangıç verisi')`,
        [p1Id, period, indexName, val]
      );
    }

    // İSG Kayıtları
    await client.query(
      `INSERT INTO safety_trainings (project_id, training_date, topic, attendees, notes, created_by)
       VALUES
         ($1, CURRENT_DATE - 10, 'Yüksekte Çalışma ve Çift Lanyard Kullanımı', 14, 'D-6 montaj ekibi saha toolbox eğitimi', $2),
         ($1, CURRENT_DATE - 3, 'Enerjili Hat Yakınında Topraklama ve Kilitleme', 11, 'Tel çekimi öncesi güvenlik brifingi', $2)`,
      [p1Id, fieldId]
    );
    await client.query(
      `INSERT INTO safety_incidents (project_id, incident_date, incident_type, severity, description, root_cause, actions, reported_by)
       VALUES
         ($1, CURRENT_DATE - 6, 'ramak_kala', 'hafif', 'D-5 direği altında cıvata kovası emniyet ipi gevşedi', 'Malzeme çekme halatı düğümü kontrol edilmemiş', 'Karabinalı malzeme çantası zorunlu hale getirildi', $2)`,
      [p1Id, fieldId]
    );
    await client.query(
      `INSERT INTO certifications (project_id, person_name, cert_type, issue_date, expiry_date, notes)
       VALUES
         ($1, 'Emre Aydın', 'EKAT Belgesi (Yüksek Gerilim)', '2025-02-15', '2028-02-15', 'Geçerli'),
         ($1, 'Mustafa Şahin', 'Yüksekte Çalışma (IRATA/MYK)', '2025-05-10', '2027-05-10', 'Montaj formeni'),
         ($1, 'Kemal Öztürk', 'Mobil Vinç Operatör Belgesi', '2024-09-01', '2027-09-01', 'G sınıfı ehliyet')`,
      [p1Id]
    );

    // 5. Proje 2: 380 kV Eskişehir TM Tevsiat (Demo)
    const p2Res = await client.query(
      `INSERT INTO projects (name, type, capacity, employer, contract_no, start_date, end_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [
        '380 kV Eskişehir TM Tevsiat ve Fider Montajı (Demo)',
        'tm',
        '380 kV · 2 Hat Fideri',
        'TEİAŞ 4. Bölge Müdürlüğü (Örnek)',
        'DEMO-2026/380-02',
        '2026-08-01',
        '2027-05-15',
      ]
    );
    const p2Id = p2Res.rows[0].id;
    const wg2Defs = [
      ['TM-01', 'Şalt Sahası İnşaat ve Temel İşleri', 30, 85, '2026-08-01', '2026-11-15', 'in_progress'],
      ['TM-02', 'Çelik Konstrüksiyon ve Portal Montajı', 25, 45, '2026-10-01', '2027-01-15', 'in_progress'],
      ['TM-03', 'Primer Teçhizat (Kesici, Ayırıcı, PT/CT)', 30, 20, '2026-11-15', '2027-03-20', 'in_progress'],
      ['TM-04', 'Sekonder Koruma, SCADA ve Testler', 15, 0, '2027-03-01', '2027-05-15', 'pending'],
    ];
    for (const wg of wg2Defs) {
      const r = await client.query(
        `INSERT INTO work_groups (project_id, code, name, weight, progress, planned_start, planned_end, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [p2Id, ...wg]
      );
      if (wg[0] === 'TM-01') {
        await client.query(
          `INSERT INTO tasks (work_group_id, title, description, assignee_id, due_date, status, priority)
           VALUES ($1, 'Kablo kanalı prefabrik kapak montajı', '240 metre kanal kapakları yerleştirilecek', $2, '2026-12-10', 'in_progress', 'normal')`,
          [r.rows[0].id, fieldId]
        );
      }
      if (wg[0] === 'TM-03') {
        await client.query(
          `INSERT INTO tasks (work_group_id, title, description, assignee_id, due_date, status, priority)
           VALUES ($1, '380 kV SF6 kesici fabrika kabul testi (FAT)', 'İdare heyeti ile planlanacak', $2, '2026-12-18', 'todo', 'high')`,
          [r.rows[0].id, ownerId]
        );
      }
    }

    await client.query('COMMIT');

    // Fatura: createDraft/submitInvoice kendi havuz bağlantısı ve transaction'ını kullanır,
    // bu yüzden tohum transaction'ı kapandıktan sonra çağrılır.
    const draft = await createDraft(supplierIds[0], supplierUserId, {
      invoice_no: 'PTYP-2026-0001',
      invoice_date: new Date().toISOString().slice(0, 10),
      vat_rate: 20,
      notes: 'Demo fatura',
      quote_ids: [quoteIds[0]],
    });
    await submitInvoice(draft.id, supplierIds[0]);

    console.log(
      `[PTYP DEMO] Demo verisi başarıyla yüklendi (2 proje, 12 direk, 3 demo kullanıcı, teklifler, 1 gönderilmiş fatura, hakedişler, stok, İSG).`
    );
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

seedDemo().catch((err) => {
  console.error('[PTYP DEMO] Hata:', err);
  process.exit(1);
});
