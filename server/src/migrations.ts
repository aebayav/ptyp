// Numaralı şema migrasyonları.
//
// Kurallar:
//  - Her migrasyon BİR KEZ çalışır ve `schema_migrations` tablosuna kaydedilir.
//  - Uygulanmış bir migrasyonu ASLA değiştirmeyin; yeni değişiklik = yeni numara (listenin sonuna).
//  - Her migrasyon kendi transaction'ı içinde koşar: hata olursa o adım tamamen geri alınır.
//  - Aynı anda iki sunucu süreci açılırsa advisory lock sayesinde yalnızca biri migrasyon yapar.
import type { PoolClient } from 'pg';

export interface Migration {
  id: number;
  name: string;
  up: (c: PoolClient) => Promise<void>;
}

async function columns(c: PoolClient, table: string): Promise<Set<string>> {
  const r = await c.query(`SELECT column_name FROM information_schema.columns WHERE table_name = $1`, [table]);
  return new Set(r.rows.map((x: any) => x.column_name));
}

async function constraintExists(c: PoolClient, name: string): Promise<boolean> {
  const r = await c.query(`SELECT 1 FROM pg_constraint WHERE conname = $1`, [name]);
  return (r.rowCount ?? 0) > 0;
}

export const MIGRATIONS: Migration[] = [
  {
    // Migrasyon sistemi öncesindeki tüm şema + elle yazılmış eski migrasyonlar.
    // Tamamen idempotent: mevcut (eski) veritabanlarında güvenle çalışır.
    id: 1,
    name: 'baseline',
    up: async (c) => {
      await c.query(`
        CREATE TABLE IF NOT EXISTS materials (
          id            SERIAL PRIMARY KEY,
          code          TEXT NOT NULL UNIQUE,
          name          TEXT NOT NULL,
          category      TEXT NOT NULL DEFAULT '',
          spec          TEXT NOT NULL DEFAULT '',
          unit          TEXT NOT NULL DEFAULT 'adet',
          quantity      NUMERIC(12,2) NOT NULL DEFAULT 1,
          target_price  NUMERIC(14,2),
          status        TEXT NOT NULL DEFAULT 'open',
          notes         TEXT NOT NULL DEFAULT '',
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS suppliers (
          id            SERIAL PRIMARY KEY,
          name          TEXT NOT NULL,
          contact_name  TEXT NOT NULL DEFAULT '',
          phone         TEXT NOT NULL DEFAULT '',
          email         TEXT NOT NULL DEFAULT '',
          address       TEXT NOT NULL DEFAULT '',
          notes         TEXT NOT NULL DEFAULT '',
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS quotes (
          id            SERIAL PRIMARY KEY,
          material_id   INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
          supplier_id   INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
          price         NUMERIC(14,2) NOT NULL,
          currency      TEXT NOT NULL DEFAULT 'TRY',
          delivery_days INTEGER,
          validity_date TEXT NOT NULL DEFAULT '',
          status        TEXT NOT NULL DEFAULT 'received',
          notes         TEXT NOT NULL DEFAULT '',
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS projects (
          id          SERIAL PRIMARY KEY,
          name        TEXT NOT NULL,
          type        TEXT NOT NULL DEFAULT 'enh',
          capacity    TEXT NOT NULL DEFAULT '',
          employer    TEXT NOT NULL DEFAULT '',
          contract_no TEXT NOT NULL DEFAULT '',
          start_date  TEXT NOT NULL DEFAULT '',
          end_date    TEXT NOT NULL DEFAULT '',
          route       JSONB,
          file_name   TEXT,
          uploaded_at TEXT,
          point_total INTEGER,
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS users (
          id            SERIAL PRIMARY KEY,
          username      TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role          TEXT NOT NULL DEFAULT 'owner',
          display_name  TEXT NOT NULL DEFAULT '',
          supplier_id   INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS work_groups (
          id            SERIAL PRIMARY KEY,
          code          TEXT NOT NULL UNIQUE,
          name          TEXT NOT NULL,
          weight        NUMERIC(5,2) NOT NULL DEFAULT 0,
          progress      NUMERIC(5,2) NOT NULL DEFAULT 0,
          planned_start TEXT NOT NULL DEFAULT '',
          planned_end   TEXT NOT NULL DEFAULT '',
          status        TEXT NOT NULL DEFAULT 'pending',
          notes         TEXT NOT NULL DEFAULT '',
          segment_from  INTEGER,
          segment_to    INTEGER,
          project_id    INTEGER REFERENCES projects(id) ON DELETE CASCADE,
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS tasks (
          id            SERIAL PRIMARY KEY,
          work_group_id INTEGER NOT NULL REFERENCES work_groups(id) ON DELETE CASCADE,
          title         TEXT NOT NULL,
          description   TEXT NOT NULL DEFAULT '',
          assignee_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
          due_date      TEXT NOT NULL DEFAULT '',
          status        TEXT NOT NULL DEFAULT 'todo',
          priority      TEXT NOT NULL DEFAULT 'normal',
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE INDEX IF NOT EXISTS idx_tasks_group ON tasks(work_group_id);
        CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);

        CREATE TABLE IF NOT EXISTS poles (
          id    SERIAL PRIMARY KEY,
          name  TEXT NOT NULL DEFAULT '',
          lat   DOUBLE PRECISION NOT NULL,
          lon   DOUBLE PRECISION NOT NULL,
          alt   DOUBLE PRECISION,
          idx   INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS kmz_meta (
          key   TEXT PRIMARY KEY,
          value JSONB NOT NULL
        );

        CREATE TABLE IF NOT EXISTS daily_reports (
          id            SERIAL PRIMARY KEY,
          project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          report_date   DATE NOT NULL,
          weather       TEXT NOT NULL DEFAULT '',
          temperature   NUMERIC(4,1),
          work_summary  TEXT NOT NULL DEFAULT '',
          issues        TEXT NOT NULL DEFAULT '',
          created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE(project_id, report_date)
        );

        CREATE TABLE IF NOT EXISTS daily_report_crew (
          id          SERIAL PRIMARY KEY,
          report_id   INTEGER NOT NULL REFERENCES daily_reports(id) ON DELETE CASCADE,
          role        TEXT NOT NULL,
          company     TEXT NOT NULL DEFAULT '',
          count       INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS daily_report_equipment (
          id              SERIAL PRIMARY KEY,
          report_id       INTEGER NOT NULL REFERENCES daily_reports(id) ON DELETE CASCADE,
          equipment_type  TEXT NOT NULL,
          description     TEXT NOT NULL DEFAULT '',
          count           INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS progress_payments (
          id            SERIAL PRIMARY KEY,
          project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          period_no     INTEGER NOT NULL,
          period_label  TEXT NOT NULL,
          status        TEXT NOT NULL DEFAULT 'draft',
          submitted_at  TIMESTAMPTZ,
          approved_at   TIMESTAMPTZ,
          notes         TEXT NOT NULL DEFAULT '',
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS progress_payment_items (
          id              SERIAL PRIMARY KEY,
          payment_id      INTEGER NOT NULL REFERENCES progress_payments(id) ON DELETE CASCADE,
          work_group_id   INTEGER REFERENCES work_groups(id) ON DELETE SET NULL,
          item_name       TEXT NOT NULL,
          unit            TEXT NOT NULL DEFAULT 'adet',
          contract_qty    NUMERIC(12,2) NOT NULL DEFAULT 0,
          previous_qty    NUMERIC(12,2) NOT NULL DEFAULT 0,
          current_qty     NUMERIC(12,2) NOT NULL DEFAULT 0,
          unit_price      NUMERIC(14,2) NOT NULL DEFAULT 0,
          notes           TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS project_dtl (
          project_id  INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
          header      JSONB NOT NULL DEFAULT '{}',
          rows        JSONB NOT NULL DEFAULT '[]',
          file_name   TEXT,
          source      TEXT,
          updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS pole_status (
          id          SERIAL PRIMARY KEY,
          project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          pole_idx    INTEGER NOT NULL,
          status      TEXT NOT NULL DEFAULT 'none',
          note        TEXT NOT NULL DEFAULT '',
          updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
          updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE(project_id, pole_idx)
        );

        CREATE TABLE IF NOT EXISTS pole_photos (
          id           SERIAL PRIMARY KEY,
          project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          pole_idx     INTEGER NOT NULL,
          filename     TEXT NOT NULL,
          caption      TEXT NOT NULL DEFAULT '',
          uploaded_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS saha_requests (
          id            SERIAL PRIMARY KEY,
          project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          item_name     TEXT NOT NULL,
          qty           NUMERIC(12,2) NOT NULL DEFAULT 1,
          unit          TEXT NOT NULL DEFAULT 'adet',
          pole_ref      TEXT NOT NULL DEFAULT '',
          needed_by     TEXT NOT NULL DEFAULT '',
          note          TEXT NOT NULL DEFAULT '',
          status        TEXT NOT NULL DEFAULT 'open',
          requested_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
          fulfilled_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
          fulfilled_at  TIMESTAMPTZ
        );

        CREATE TABLE IF NOT EXISTS kesif_items (
          id          SERIAL PRIMARY KEY,
          project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          position    INTEGER NOT NULL,
          item_name   TEXT NOT NULL,
          unit        TEXT NOT NULL DEFAULT 'adet',
          qty         NUMERIC(14,3) NOT NULL DEFAULT 0,
          unit_price  NUMERIC(14,2) NOT NULL DEFAULT 0,
          notes       TEXT NOT NULL DEFAULT '',
          updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE INDEX IF NOT EXISTS idx_quotes_material ON quotes(material_id);
        CREATE INDEX IF NOT EXISTS idx_quotes_supplier ON quotes(supplier_id);
        CREATE INDEX IF NOT EXISTS idx_daily_reports_project ON daily_reports(project_id);
        CREATE INDEX IF NOT EXISTS idx_daily_report_crew_report ON daily_report_crew(report_id);
        CREATE INDEX IF NOT EXISTS idx_daily_report_equip_report ON daily_report_equipment(report_id);
        CREATE INDEX IF NOT EXISTS idx_progress_payments_project ON progress_payments(project_id);
        CREATE INDEX IF NOT EXISTS idx_progress_payment_items_payment ON progress_payment_items(payment_id);
        CREATE INDEX IF NOT EXISTS idx_kesif_items_project ON kesif_items(project_id);
        CREATE INDEX IF NOT EXISTS idx_pole_photos_pole ON pole_photos(project_id, pole_idx);
      `);

      // Eski veritabanları: güzergah kesim alanları
      const wgCols = await columns(c, 'work_groups');
      if (!wgCols.has('segment_from')) {
        await c.query('ALTER TABLE work_groups ADD COLUMN segment_from INTEGER');
        await c.query('ALTER TABLE work_groups ADD COLUMN segment_to INTEGER');
      }

      // Çoklu proje desteği — varsayılan proje + mevcut verileri ona bağla
      const projCount = await c.query('SELECT COUNT(*)::int AS c FROM projects');
      if (projCount.rows[0].c === 0) {
        await c.query(`INSERT INTO projects (name) VALUES ('Şantiye 1')`);
      }
      const firstProjId = (await c.query('SELECT MIN(id) AS id FROM projects')).rows[0].id;

      const poleCols = await columns(c, 'poles');
      if (!poleCols.has('project_id')) await c.query('ALTER TABLE poles ADD COLUMN project_id INTEGER');
      if (!poleCols.has('meta')) await c.query('ALTER TABLE poles ADD COLUMN meta JSONB');
      await c.query('UPDATE poles SET project_id = $1 WHERE project_id IS NULL', [firstProjId]);
      await c.query('ALTER TABLE poles ALTER COLUMN project_id SET NOT NULL');
      if (!(await constraintExists(c, 'poles_project_fk'))) {
        await c.query(
          'ALTER TABLE poles ADD CONSTRAINT poles_project_fk FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE'
        );
      }

      if (!wgCols.has('project_id')) await c.query('ALTER TABLE work_groups ADD COLUMN project_id INTEGER');
      await c.query('UPDATE work_groups SET project_id = $1 WHERE project_id IS NULL', [firstProjId]);
      await c.query('ALTER TABLE work_groups ALTER COLUMN project_id SET NOT NULL');
      if (!(await constraintExists(c, 'work_groups_project_fk'))) {
        await c.query(
          'ALTER TABLE work_groups ADD CONSTRAINT work_groups_project_fk FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE'
        );
      }

      // Eski kmz_meta verisini varsayılan projeye taşı
      const meta = await c.query(
        `SELECT key, value FROM kmz_meta WHERE key IN ('route', 'file_name', 'uploaded_at', 'point_total')`
      );
      if (meta.rows.length > 0) {
        const m: Record<string, any> = {};
        for (const r of meta.rows) m[r.key] = r.value;
        const cur = await c.query('SELECT route FROM projects WHERE id = $1', [firstProjId]);
        if (cur.rows[0].route == null) {
          await c.query(
            'UPDATE projects SET route = $1, file_name = $2, uploaded_at = $3, point_total = $4 WHERE id = $5',
            [m.route || null, m.file_name || null, m.uploaded_at || null, m.point_total || null, firstProjId]
          );
        }
      }

      // Projeler: tip/kapasite/işveren/sözleşme alanları
      const projCols = await columns(c, 'projects');
      if (!projCols.has('type')) {
        await c.query(`ALTER TABLE projects ADD COLUMN type TEXT NOT NULL DEFAULT 'enh'`);
        await c.query(`ALTER TABLE projects ADD COLUMN capacity TEXT NOT NULL DEFAULT ''`);
        await c.query(`ALTER TABLE projects ADD COLUMN employer TEXT NOT NULL DEFAULT ''`);
        await c.query(`ALTER TABLE projects ADD COLUMN contract_no TEXT NOT NULL DEFAULT ''`);
        await c.query(`ALTER TABLE projects ADD COLUMN start_date TEXT NOT NULL DEFAULT ''`);
        await c.query(`ALTER TABLE projects ADD COLUMN end_date TEXT NOT NULL DEFAULT ''`);
      }
      // Referans hizalama (yerel şantiye gridi ofseti, derece cinsinden)
      if (!projCols.has('grid_dlat')) {
        await c.query(`ALTER TABLE projects ADD COLUMN grid_dlat DOUBLE PRECISION NOT NULL DEFAULT 0`);
        await c.query(`ALTER TABLE projects ADD COLUMN grid_dlon DOUBLE PRECISION NOT NULL DEFAULT 0`);
      }
    },
  },

  {
    // Metin olarak tutulan tarih alanlarını gerçek DATE tipine çevirir.
    // Boş metin → NULL. 'YYYY-MM-DD' ve 'GG.AA.YYYY' biçimleri dönüştürülür;
    // dönüştürülemeyen değerler kaybolmasın diye önce `migration_date_backup` tablosuna yedeklenir.
    id: 2,
    name: 'text-dates-to-date',
    up: async (c) => {
      await c.query(`
        CREATE OR REPLACE FUNCTION ptyp_try_date(v TEXT) RETURNS DATE AS $$
        BEGIN
          v := btrim(coalesce(v, ''));
          IF v = '' THEN RETURN NULL; END IF;
          IF v ~ '^\\d{4}-\\d{2}-\\d{2}' THEN
            RETURN substr(v, 1, 10)::date;
          ELSIF v ~ '^\\d{1,2}[./]\\d{1,2}[./]\\d{4}$' THEN
            RETURN to_date(replace(v, '/', '.'), 'DD.MM.YYYY');
          END IF;
          RETURN NULL;
        EXCEPTION WHEN others THEN
          RETURN NULL;
        END;
        $$ LANGUAGE plpgsql IMMUTABLE;

        CREATE TABLE IF NOT EXISTS migration_date_backup (
          table_name  TEXT NOT NULL,
          row_id      INTEGER NOT NULL,
          column_name TEXT NOT NULL,
          old_value   TEXT NOT NULL,
          backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);

      const targets: [string, string][] = [
        ['projects', 'start_date'],
        ['projects', 'end_date'],
        ['work_groups', 'planned_start'],
        ['work_groups', 'planned_end'],
        ['tasks', 'due_date'],
        ['quotes', 'validity_date'],
        ['saha_requests', 'needed_by'],
      ];
      for (const [table, col] of targets) {
        const type = await c.query(
          `SELECT data_type FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`,
          [table, col]
        );
        if (type.rows[0]?.data_type !== 'text') continue; // zaten dönüştürülmüş / yok
        // Dönüştürülemeyecek (boş olmayan) değerleri yedekle
        await c.query(
          `INSERT INTO migration_date_backup (table_name, row_id, column_name, old_value)
           SELECT $1, id, $2, ${col} FROM ${table}
           WHERE btrim(coalesce(${col}, '')) <> '' AND ptyp_try_date(${col}) IS NULL`,
          [table, col]
        );
        await c.query(`ALTER TABLE ${table} ALTER COLUMN ${col} DROP DEFAULT`);
        await c.query(`ALTER TABLE ${table} ALTER COLUMN ${col} DROP NOT NULL`);
        await c.query(`ALTER TABLE ${table} ALTER COLUMN ${col} TYPE DATE USING ptyp_try_date(${col})`);
      }

      await c.query(`CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date) WHERE status <> 'done'`);
    },
  },

  {
    // Belge → KMZ ayrıştırma işleri: sunucu yeniden başlasa da kaybolmasın
    id: 3,
    name: 'parse-jobs',
    up: async (c) => {
      await c.query(`
        CREATE TABLE IF NOT EXISTS parse_jobs (
          id           UUID PRIMARY KEY,
          kind         TEXT NOT NULL DEFAULT 'kmz-parse',
          status       TEXT NOT NULL DEFAULT 'queued',
          progress     TEXT NOT NULL DEFAULT '',
          file_name    TEXT,
          file_path    TEXT,
          params       JSONB NOT NULL DEFAULT '{}',
          result       JSONB,
          error        TEXT,
          attempts     INTEGER NOT NULL DEFAULT 0,
          created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
          started_at   TIMESTAMPTZ,
          finished_at  TIMESTAMPTZ
        );
        CREATE INDEX IF NOT EXISTS idx_parse_jobs_status ON parse_jobs(status);
      `);
    },
  },

  {
    // Kamulaştırma / arazi takibi: açıklık (direk arası) bazında parsel kayıtları.
    // pole_from/pole_to, poles tablosunun idx alanına bakar (yeniden işlemede değişmez).
    id: 4,
    name: 'parcels',
    up: async (c) => {
      await c.query(`
        CREATE TABLE IF NOT EXISTS parcels (
          id              SERIAL PRIMARY KEY,
          project_id      INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          pole_from_idx   INTEGER NOT NULL,
          pole_to_idx     INTEGER NOT NULL,
          parcel_no       TEXT NOT NULL DEFAULT '',
          owner_name      TEXT NOT NULL DEFAULT '',
          easement_status TEXT NOT NULL DEFAULT 'belirsiz',
          legal_status    TEXT NOT NULL DEFAULT 'yok',
          price           NUMERIC(14,2),
          notes           TEXT NOT NULL DEFAULT '',
          created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_parcels_project ON parcels(project_id);
      `);
    },
  },

  {
    // Depo & stok: irsaliye ile giriş, şantiyeye sevk, sarfiyat; kalan stok =
    // giriş − (sevk + sarfiyat). Saha talepleri sevk kaydına bağlanabilir.
    id: 5,
    name: 'stock-movements',
    up: async (c) => {
      await c.query(`
        CREATE TABLE IF NOT EXISTS stock_movements (
          id              SERIAL PRIMARY KEY,
          project_id      INTEGER REFERENCES projects(id) ON DELETE CASCADE,
          material_id     INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
          movement_type   TEXT NOT NULL DEFAULT 'giris',
          qty             NUMERIC(14,3) NOT NULL DEFAULT 0,
          unit            TEXT NOT NULL DEFAULT 'adet',
          irsaliye_no     TEXT NOT NULL DEFAULT '',
          supplier_id     INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
          saha_request_id INTEGER REFERENCES saha_requests(id) ON DELETE SET NULL,
          note            TEXT NOT NULL DEFAULT '',
          created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_stock_movements_material ON stock_movements(material_id);
        CREATE INDEX IF NOT EXISTS idx_stock_movements_project ON stock_movements(project_id);
      `);
    },
  },

  {
    // Hakediş fiyat farkı: TÜİK endeks değerleri (aylık) + Pn hesabı.
    id: 6,
    name: 'price-indices',
    up: async (c) => {
      await c.query(`
        CREATE TABLE IF NOT EXISTS price_indices (
          id          SERIAL PRIMARY KEY,
          project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          period      TEXT NOT NULL,
          index_name  TEXT NOT NULL DEFAULT 'TUFE',
          value       NUMERIC(14,4) NOT NULL,
          notes       TEXT NOT NULL DEFAULT '',
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE(project_id, period, index_name)
        );
        CREATE INDEX IF NOT EXISTS idx_price_indices_project ON price_indices(project_id);
      `);
    },
  },

  {
    // İSG: toolbox eğitimleri, ramak kala / kaza kayıtları, personel sertifikaları.
    id: 7,
    name: 'safety',
    up: async (c) => {
      await c.query(`
        CREATE TABLE IF NOT EXISTS safety_trainings (
          id              SERIAL PRIMARY KEY,
          project_id      INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          training_date   DATE NOT NULL DEFAULT CURRENT_DATE,
          topic           TEXT NOT NULL,
          attendees       INTEGER NOT NULL DEFAULT 0,
          notes           TEXT NOT NULL DEFAULT '',
          created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_safety_trainings_project ON safety_trainings(project_id);

        CREATE TABLE IF NOT EXISTS safety_incidents (
          id            SERIAL PRIMARY KEY,
          project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          incident_date DATE NOT NULL DEFAULT CURRENT_DATE,
          incident_type TEXT NOT NULL DEFAULT 'ramak_kala',
          severity      TEXT NOT NULL DEFAULT 'hafif',
          description   TEXT NOT NULL,
          root_cause    TEXT NOT NULL DEFAULT '',
          actions       TEXT NOT NULL DEFAULT '',
          reported_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_safety_incidents_project ON safety_incidents(project_id);

        CREATE TABLE IF NOT EXISTS certifications (
          id          SERIAL PRIMARY KEY,
          project_id  INTEGER REFERENCES projects(id) ON DELETE CASCADE,
          person_name TEXT NOT NULL,
          cert_type   TEXT NOT NULL,
          issue_date  DATE,
          expiry_date DATE,
          notes       TEXT NOT NULL DEFAULT '',
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_certifications_project ON certifications(project_id);
      `);
    },
  },

  {
    // Doküman & revizyon: pafta, DTL, onay yazıları — projeye bağlı, revizyonlu.
    id: 8,
    name: 'project-documents',
    up: async (c) => {
      await c.query(`
        CREATE TABLE IF NOT EXISTS project_documents (
          id          SERIAL PRIMARY KEY,
          project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          category    TEXT NOT NULL DEFAULT 'diger',
          title       TEXT NOT NULL,
          revision    TEXT NOT NULL DEFAULT 'R0',
          file_name   TEXT NOT NULL,
          file_path   TEXT NOT NULL,
          notes       TEXT NOT NULL DEFAULT '',
          uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_project_documents_project ON project_documents(project_id);
      `);
    },
  },

  {
    // Otomatik iş planı & saha aşaması senkronizasyonu:
    //  1) work_groups.saha_stage: iş grubunun bağlı olduğu saha direk aşaması
    //     ('excavation'|'foundation'|'erection'|'fittings'|'stringing'|'completed'|'all'|'')
    //  2) work_groups.code benzersizliğini global yerine proje bazına (project_id, code) taşı
    id: 9,
    name: 'work-plan-automation',
    up: async (c) => {
      const wgCols = await columns(c, 'work_groups');
      if (!wgCols.has('saha_stage')) {
        await c.query(`ALTER TABLE work_groups ADD COLUMN saha_stage TEXT NOT NULL DEFAULT ''`);
      }
      if (await constraintExists(c, 'work_groups_code_key')) {
        await c.query(`ALTER TABLE work_groups DROP CONSTRAINT work_groups_code_key`);
      }
      if (!(await constraintExists(c, 'work_groups_project_code_key'))) {
        await c.query(
          `ALTER TABLE work_groups ADD CONSTRAINT work_groups_project_code_key UNIQUE (project_id, code)`
        );
      }
    },
  },

  {
    // %100 Lokal Saha Fotoğrafı Doğrulama Karar Motoru + Otomatik Hakediş Havuzu:
    //  1) pole_photos tablosuna koordinat ifşa etmeyen bağıl sapma (gps_distance_m),
    //     en yakın direk kilidi (nearest_pole_idx/name/distance_m), görsel parmak izi (phash/sha256),
    //     karar durumu (decision_status), puan (decision_score) ve açıklanabilir karne (scorecard) sütunları
    //  2) hakedis_pool tablosu: onaylanan direk aşamalarını DTL metraj/tonaj karşılıklarıyla hakediş havuzunda toplar
    id: 10,
    name: 'saha-decision-hakedis-pool',
    up: async (c) => {
      const ppCols = await columns(c, 'pole_photos');
      const addCol = async (col: string, def: string) => {
        if (!ppCols.has(col)) {
          await c.query(`ALTER TABLE pole_photos ADD COLUMN ${col} ${def}`);
        }
      };
      await addCol('stage', `TEXT NOT NULL DEFAULT ''`);
      await addCol('phash', `TEXT NOT NULL DEFAULT ''`);
      await addCol('sha256', `TEXT NOT NULL DEFAULT ''`);
      await addCol('gps_distance_m', `NUMERIC(8,1)`);
      await addCol('nearest_pole_idx', `INTEGER`);
      await addCol('nearest_pole_name', `TEXT NOT NULL DEFAULT ''`);
      await addCol('nearest_distance_m', `NUMERIC(8,1)`);
      await addCol('decision_status', `TEXT NOT NULL DEFAULT 'auto_approved'`);
      await addCol('decision_score', `INTEGER NOT NULL DEFAULT 85`);
      await addCol('scorecard', `JSONB NOT NULL DEFAULT '{}'`);
      await addCol('reviewed_by', `INTEGER REFERENCES users(id) ON DELETE SET NULL`);
      await addCol('reviewed_at', `TIMESTAMPTZ`);
      await addCol('review_note', `TEXT NOT NULL DEFAULT ''`);

      await c.query(`CREATE INDEX IF NOT EXISTS idx_pole_photos_phash ON pole_photos(project_id, phash)`);
      await c.query(`CREATE INDEX IF NOT EXISTS idx_pole_photos_decision ON pole_photos(project_id, decision_status)`);

      await c.query(`
        CREATE TABLE IF NOT EXISTS hakedis_pool (
          id                SERIAL PRIMARY KEY,
          project_id        INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          pole_idx          INTEGER NOT NULL,
          pole_name         TEXT NOT NULL DEFAULT '',
          stage             TEXT NOT NULL,
          tower_type        TEXT NOT NULL DEFAULT '',
          pole_function     TEXT NOT NULL DEFAULT '',
          work_group_id     INTEGER REFERENCES work_groups(id) ON DELETE SET NULL,
          item_name         TEXT NOT NULL DEFAULT '',
          unit              TEXT NOT NULL DEFAULT 'adet',
          qty               NUMERIC(12,2) NOT NULL DEFAULT 1,
          unit_price        NUMERIC(14,2) NOT NULL DEFAULT 0,
          evidence_photo_id INTEGER REFERENCES pole_photos(id) ON DELETE SET NULL,
          decision_score    INTEGER NOT NULL DEFAULT 0,
          gps_distance_m    NUMERIC(8,1),
          status            TEXT NOT NULL DEFAULT 'ready',
          payment_id        INTEGER REFERENCES progress_payments(id) ON DELETE SET NULL,
          reviewed_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
          reviewed_at       TIMESTAMPTZ,
          notes             TEXT NOT NULL DEFAULT '',
          created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE (project_id, pole_idx, stage)
        );
        CREATE INDEX IF NOT EXISTS idx_hakedis_pool_project ON hakedis_pool(project_id, status);
      `);
    },
  },

  // #11–13: Kaldırılan İhale İzleme modülüne aitti (tenders, ihale_* tabloları).
  // Numaralar geçmiş kurulumlarla uyum için korunur; yeni kurulumda hiçbir şey
  // oluşturmaz. Var olan kurulumlardaki tablolar #17 ile kaldırılır.
  { id: 11, name: 'ihale-izleme', up: async () => {} },
  { id: 12, name: 'ihale-ingest-token-csprng', up: async () => {} },
  { id: 13, name: 'ihale-ekap-cookies', up: async () => {} },

  {
    // TEİAŞ detaylı direk tertibatı, kilitli aşama takibi, değiştirilemez günlük
    // hakediş defteri (append-only ledger) ve ana kullanıcı Master Key denetim izi.
    id: 14,
    name: 'teias-daily-hakedis-ledger',
    up: async (c) => {
      await c.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS master_key_hash TEXT NOT NULL DEFAULT '';

        CREATE TABLE IF NOT EXISTS pole_specs (
          id                    SERIAL PRIMARY KEY,
          project_id            INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          pole_idx              INTEGER NOT NULL,
          voltage_kv            TEXT NOT NULL DEFAULT '154 kV',
          circuit_type          TEXT NOT NULL DEFAULT 'tek_devre',
          structure_type        TEXT NOT NULL DEFAULT 'lattice_steel',
          tower_type            TEXT NOT NULL DEFAULT '',
          pole_function         TEXT NOT NULL DEFAULT 'tasiyici',
          body_ext_m            NUMERIC(6,2) NOT NULL DEFAULT 0,
          leg_ext               TEXT NOT NULL DEFAULT '',
          soil_class            TEXT NOT NULL DEFAULT 'toprak',
          foundation_type       TEXT NOT NULL DEFAULT 'pabuclu',
          excavation_m3         NUMERIC(10,2) NOT NULL DEFAULT 0,
          concrete_m3           NUMERIC(10,2) NOT NULL DEFAULT 0,
          rebar_kg              NUMERIC(10,2) NOT NULL DEFAULT 0,
          steel_kg              NUMERIC(12,2) NOT NULL DEFAULT 0,
          insulator_type        TEXT NOT NULL DEFAULT 'cam_u160',
          insulator_arrangement TEXT NOT NULL DEFAULT 'tek_aski',
          insulator_count       INTEGER NOT NULL DEFAULT 3,
          hardware_set          TEXT NOT NULL DEFAULT '',
          has_jumper            BOOLEAN NOT NULL DEFAULT false,
          conductor_type        TEXT NOT NULL DEFAULT '1272 MCM Pheasant',
          bundle_count          INTEGER NOT NULL DEFAULT 1,
          opgw_type             TEXT NOT NULL DEFAULT '24 Core OPGW',
          span_m                NUMERIC(10,2) NOT NULL DEFAULT 320,
          grounding_type        TEXT NOT NULL DEFAULT 'kazikli',
          accessories           TEXT NOT NULL DEFAULT '',
          updated_by            INTEGER REFERENCES users(id) ON DELETE SET NULL,
          updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE(project_id, pole_idx)
        );
        CREATE INDEX IF NOT EXISTS idx_pole_specs_project ON pole_specs(project_id);

        CREATE TABLE IF NOT EXISTS project_unit_prices (
          id          SERIAL PRIMARY KEY,
          project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          poz_code    TEXT NOT NULL,
          stage       TEXT NOT NULL,
          item_name   TEXT NOT NULL,
          unit        TEXT NOT NULL DEFAULT 'adet',
          unit_price  NUMERIC(14,2) NOT NULL DEFAULT 0,
          notes       TEXT NOT NULL DEFAULT '',
          updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE(project_id, poz_code)
        );
        CREATE INDEX IF NOT EXISTS idx_project_unit_prices_project ON project_unit_prices(project_id);

        CREATE TABLE IF NOT EXISTS pole_stage_locks (
          id              SERIAL PRIMARY KEY,
          project_id      INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          pole_idx        INTEGER NOT NULL,
          stage           TEXT NOT NULL,
          work_date       DATE NOT NULL DEFAULT CURRENT_DATE,
          locked_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
          locked_by_name  TEXT NOT NULL DEFAULT '',
          locked_by_role  TEXT NOT NULL DEFAULT '',
          locked_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
          note            TEXT NOT NULL DEFAULT '',
          is_active       BOOLEAN NOT NULL DEFAULT true,
          reverted_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
          reverted_by_name TEXT NOT NULL DEFAULT '',
          reverted_at     TIMESTAMPTZ,
          revert_reason   TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_pole_stage_locks_project ON pole_stage_locks(project_id, pole_idx);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_pole_stage_locks_active_uniq
          ON pole_stage_locks(project_id, pole_idx, stage) WHERE is_active = true;

        CREATE TABLE IF NOT EXISTS daily_hakedis_ledger (
          id              SERIAL PRIMARY KEY,
          project_id      INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          work_date       DATE NOT NULL DEFAULT CURRENT_DATE,
          pole_idx        INTEGER NOT NULL,
          pole_name       TEXT NOT NULL DEFAULT '',
          stage           TEXT NOT NULL,
          poz_code        TEXT NOT NULL,
          item_name       TEXT NOT NULL,
          unit            TEXT NOT NULL DEFAULT 'adet',
          qty             NUMERIC(14,3) NOT NULL DEFAULT 0,
          unit_price      NUMERIC(14,2) NOT NULL DEFAULT 0,
          total_amount    NUMERIC(16,2) NOT NULL DEFAULT 0,
          entry_type      TEXT NOT NULL DEFAULT 'normal',
          ref_lock_id     INTEGER REFERENCES pole_stage_locks(id) ON DELETE SET NULL,
          locked_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
          locked_by_name  TEXT NOT NULL DEFAULT '',
          locked_by_role  TEXT NOT NULL DEFAULT '',
          locked_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
          day_sealed      BOOLEAN NOT NULL DEFAULT false,
          day_sealed_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
          day_sealed_at   TIMESTAMPTZ,
          entry_hash      TEXT NOT NULL DEFAULT '',
          payment_id      INTEGER REFERENCES progress_payments(id) ON DELETE SET NULL,
          override_reason TEXT NOT NULL DEFAULT '',
          spec_snapshot   JSONB NOT NULL DEFAULT '{}'
        );
        CREATE INDEX IF NOT EXISTS idx_daily_ledger_project_date ON daily_hakedis_ledger(project_id, work_date);
        CREATE INDEX IF NOT EXISTS idx_daily_ledger_payment ON daily_hakedis_ledger(payment_id);

        CREATE TABLE IF NOT EXISTS master_key_audit (
          id           SERIAL PRIMARY KEY,
          project_id   INTEGER REFERENCES projects(id) ON DELETE CASCADE,
          user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
          username     TEXT NOT NULL DEFAULT '',
          display_name TEXT NOT NULL DEFAULT '',
          action       TEXT NOT NULL,
          target_ref   TEXT NOT NULL DEFAULT '',
          reason       TEXT NOT NULL DEFAULT '',
          before_json  JSONB NOT NULL DEFAULT '{}',
          after_json   JSONB NOT NULL DEFAULT '{}',
          created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_master_key_audit_project ON master_key_audit(project_id, created_at DESC);
      `);
    },
  },
  {
    id: 15,
    name: 'user_token_version',
    async up(c) {
      await c.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;
      `);
    },
  },
  {
    id: 16,
    name: 'ledger_prev_hash_chain',
    async up(c) {
      await c.query(`
        ALTER TABLE daily_hakedis_ledger
          ADD COLUMN IF NOT EXISTS prev_hash TEXT NOT NULL DEFAULT 'GENESIS';
      `);
    },
  },
  {
    // İhale İzleme modülü kaldırıldı (odak: ENH proje yönetimi). Hasat tabloları
    // ve saklanan EKAP oturum çerezi silinir.
    id: 17,
    name: 'drop-ihale-izleme',
    async up(c) {
      await c.query(`
        DROP TABLE IF EXISTS tenders;
        DROP TABLE IF EXISTS ihale_monitor_queries;
        DROP TABLE IF EXISTS ihale_scan_runs;
        DROP TABLE IF EXISTS ihale_settings;
      `);
    },
  },
  {
    // Bildirimler: kural motorunun ürettiği uyarılar (dedupe_key ile tekil), kullanıcı
    // bazlı okundu bilgisi ve günlük e-posta özetinin bir kez gönderilmesi için kilit.
    id: 18,
    name: 'notifications',
    async up(c) {
      await c.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_email BOOLEAN NOT NULL DEFAULT true;

        CREATE TABLE IF NOT EXISTS notifications (
          id           SERIAL PRIMARY KEY,
          dedupe_key   TEXT NOT NULL UNIQUE,
          kind         TEXT NOT NULL,
          severity     TEXT NOT NULL DEFAULT 'warning',
          project_id   INTEGER REFERENCES projects(id) ON DELETE CASCADE,
          title        TEXT NOT NULL,
          body         TEXT NOT NULL DEFAULT '',
          link         TEXT NOT NULL DEFAULT '',
          content_hash TEXT NOT NULL DEFAULT '',
          created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
          resolved_at  TIMESTAMPTZ
        );
        CREATE INDEX IF NOT EXISTS idx_notifications_open ON notifications(resolved_at, severity);

        CREATE TABLE IF NOT EXISTS notification_reads (
          notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
          user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          read_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (notification_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS notification_digests (
          digest_date DATE PRIMARY KEY,
          sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
          recipients  INTEGER NOT NULL DEFAULT 0,
          alert_count INTEGER NOT NULL DEFAULT 0,
          error       TEXT NOT NULL DEFAULT ''
        );
      `);
    },
  },
  {
    // Hava durumu: Open-Meteo günlük verisi önbelleği ve günlük rapora ölçülen
    // rüzgar / yağış alanları (gecikme gerekçesi ve süre uzatımı için kayıt).
    id: 19,
    name: 'weather',
    async up(c) {
      await c.query(`
        CREATE TABLE IF NOT EXISTS weather_cache (
          project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          day        DATE NOT NULL,
          data       JSONB NOT NULL,
          fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (project_id, day)
        );
        ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS wind_max_ms NUMERIC(5,1);
        ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS gust_max_ms NUMERIC(5,1);
        ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS precipitation_mm NUMERIC(6,1);
        ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS weather_source TEXT NOT NULL DEFAULT 'manual';
      `);
    },
  },
  {
    // Hakediş defteri dış kanıtı: zincir başı özetinin RFC 3161 zaman damgası
    // (bağımsız TSA) ile mühürlenmesi. Token, `openssl ts -verify` ile
    // PTYP'den bağımsız doğrulanabilir.
    id: 20,
    name: 'ledger-anchors',
    async up(c) {
      await c.query(`
        CREATE TABLE IF NOT EXISTS ledger_anchors (
          id            SERIAL PRIMARY KEY,
          project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          anchor_date   DATE NOT NULL,
          head_entry_id INTEGER NOT NULL,
          head_hash     TEXT NOT NULL,
          entry_count   INTEGER NOT NULL,
          canonical     TEXT NOT NULL,
          digest        TEXT NOT NULL,
          tsa_url       TEXT,
          tsa_token     BYTEA,
          tsa_gen_time  TIMESTAMPTZ,
          emailed_at    TIMESTAMPTZ,
          error         TEXT,
          created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_ledger_anchors_project ON ledger_anchors(project_id, id DESC);
      `);
    },
  },
  {
    // Taşeronlar: firma kartı, proje bazlı sözleşme (kapsam: aşamalar + direk
    // aralığı + tarih), birim fiyatlar ve günlük defterden üretilen taşeron
    // hakedişi. Bir defter satırı en fazla bir taşeron hakedişine girer.
    id: 21,
    name: 'subcontractors',
    async up(c) {
      await c.query(`
        CREATE TABLE IF NOT EXISTS subcontractors (
          id           SERIAL PRIMARY KEY,
          name         TEXT NOT NULL,
          tax_no       TEXT NOT NULL DEFAULT '',
          contact_name TEXT NOT NULL DEFAULT '',
          phone        TEXT NOT NULL DEFAULT '',
          email        TEXT NOT NULL DEFAULT '',
          notes        TEXT NOT NULL DEFAULT '',
          active       BOOLEAN NOT NULL DEFAULT true,
          created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_subcontractors_name ON subcontractors(lower(name));
        ALTER TABLE users ADD COLUMN IF NOT EXISTS subcontractor_id INTEGER REFERENCES subcontractors(id) ON DELETE SET NULL;

        CREATE TABLE IF NOT EXISTS subcontractor_contracts (
          id               SERIAL PRIMARY KEY,
          project_id       INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          subcontractor_id INTEGER NOT NULL REFERENCES subcontractors(id) ON DELETE RESTRICT,
          title            TEXT NOT NULL DEFAULT '',
          stages           TEXT[] NOT NULL DEFAULT '{}',
          pole_from        INTEGER,
          pole_to          INTEGER,
          start_date       DATE,
          end_date         DATE,
          rate_pct         NUMERIC(6,2) NOT NULL DEFAULT 100,
          retention_pct    NUMERIC(5,2) NOT NULL DEFAULT 0,
          active           BOOLEAN NOT NULL DEFAULT true,
          notes            TEXT NOT NULL DEFAULT '',
          created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_sub_contracts_project ON subcontractor_contracts(project_id);

        CREATE TABLE IF NOT EXISTS subcontractor_rates (
          contract_id INTEGER NOT NULL REFERENCES subcontractor_contracts(id) ON DELETE CASCADE,
          poz_code    TEXT NOT NULL,
          unit_price  NUMERIC(14,2) NOT NULL,
          PRIMARY KEY (contract_id, poz_code)
        );

        CREATE TABLE IF NOT EXISTS subcontractor_payments (
          id               SERIAL PRIMARY KEY,
          contract_id      INTEGER NOT NULL REFERENCES subcontractor_contracts(id) ON DELETE RESTRICT,
          period_no        INTEGER NOT NULL,
          period_label     TEXT NOT NULL,
          from_date        DATE NOT NULL,
          to_date          DATE NOT NULL,
          status           TEXT NOT NULL DEFAULT 'draft',
          gross_amount     NUMERIC(16,2) NOT NULL DEFAULT 0,
          retention_pct    NUMERIC(5,2) NOT NULL DEFAULT 0,
          retention_amount NUMERIC(16,2) NOT NULL DEFAULT 0,
          other_deductions NUMERIC(16,2) NOT NULL DEFAULT 0,
          deduction_note   TEXT NOT NULL DEFAULT '',
          net_amount       NUMERIC(16,2) NOT NULL DEFAULT 0,
          created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
          approved_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
          approved_at      TIMESTAMPTZ,
          paid_at          TIMESTAMPTZ,
          created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE (contract_id, period_no)
        );

        CREATE TABLE IF NOT EXISTS subcontractor_payment_items (
          id                  SERIAL PRIMARY KEY,
          payment_id          INTEGER NOT NULL REFERENCES subcontractor_payments(id) ON DELETE CASCADE,
          ledger_id           INTEGER NOT NULL UNIQUE REFERENCES daily_hakedis_ledger(id) ON DELETE RESTRICT,
          work_date           DATE NOT NULL,
          pole_idx            INTEGER NOT NULL,
          pole_name           TEXT NOT NULL DEFAULT '',
          stage               TEXT NOT NULL,
          poz_code            TEXT NOT NULL,
          item_name           TEXT NOT NULL,
          unit                TEXT NOT NULL DEFAULT '',
          qty                 NUMERIC(14,3) NOT NULL,
          contract_unit_price NUMERIC(14,2) NOT NULL,
          unit_price          NUMERIC(14,2) NOT NULL,
          amount              NUMERIC(16,2) NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sub_items_payment ON subcontractor_payment_items(payment_id);
      `);
    },
  },
  {
    // Maliyet ve kârlılık: sözleşme bedeli, kategori bütçeleri ve gerçekleşen
    // giderler (KDV hariç). Taşeron hakedişleri gider olarak otomatik sayılır.
    id: 22,
    name: 'project-costs',
    async up(c) {
      await c.query(`
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS contract_amount NUMERIC(16,2);
        CREATE TABLE IF NOT EXISTS project_budgets (
          project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          category   TEXT NOT NULL,
          amount     NUMERIC(16,2) NOT NULL DEFAULT 0,
          PRIMARY KEY (project_id, category)
        );
        CREATE TABLE IF NOT EXISTS project_costs (
          id          SERIAL PRIMARY KEY,
          project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          cost_date   DATE NOT NULL,
          category    TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          vendor      TEXT NOT NULL DEFAULT '',
          document_no TEXT NOT NULL DEFAULT '',
          amount      NUMERIC(16,2) NOT NULL,
          created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_project_costs_project ON project_costs(project_id, cost_date);
      `);
    },
  },
  {
    // İşveren / kontrol mühendisi portalı: proje bazlı yetki ve mühürlü günlük
    // defter ile aylık hakedişler için onay / itiraz kayıtları (silinmez; son
    // karar geçerlidir). content_hash, karar sonrası içerik değişirse kararı
    // "güncel değil" gösterir.
    id: 23,
    name: 'inspection',
    async up(c) {
      await c.query(`
        CREATE TABLE IF NOT EXISTS inspector_projects (
          user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          PRIMARY KEY (user_id, project_id)
        );
        CREATE TABLE IF NOT EXISTS inspection_decisions (
          id           SERIAL PRIMARY KEY,
          project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          target_type  TEXT NOT NULL,
          target_ref   TEXT NOT NULL,
          decision     TEXT NOT NULL,
          comment      TEXT NOT NULL DEFAULT '',
          content_hash TEXT NOT NULL,
          user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
          user_name    TEXT NOT NULL DEFAULT '',
          created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_inspection_target ON inspection_decisions(project_id, target_type, target_ref, id DESC);
      `);
    },
  },
  {
    id: 24,
    name: 'ges_res_module',
    async up(c) {
      await c.query(`
        CREATE TABLE IF NOT EXISTS renewable_units (
          id            SERIAL PRIMARY KEY,
          project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          unit_kind     TEXT NOT NULL,
          code          TEXT NOT NULL,
          name          TEXT NOT NULL DEFAULT '',
          zone          TEXT NOT NULL DEFAULT '',
          capacity_mw   NUMERIC(10,3) NOT NULL DEFAULT 0,
          lat           DOUBLE PRECISION,
          lng           DOUBLE PRECISION,
          current_stage TEXT NOT NULL DEFAULT 'pending',
          specs_json    JSONB NOT NULL DEFAULT '{}',
          notes         TEXT NOT NULL DEFAULT '',
          sort_order    INTEGER NOT NULL DEFAULT 0,
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE(project_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_renewable_units_project
          ON renewable_units(project_id, sort_order, id);

        CREATE TABLE IF NOT EXISTS renewable_stage_locks (
          id               SERIAL PRIMARY KEY,
          project_id       INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          unit_id          INTEGER NOT NULL REFERENCES renewable_units(id) ON DELETE CASCADE,
          stage            TEXT NOT NULL,
          work_date        DATE NOT NULL DEFAULT CURRENT_DATE,
          locked_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
          locked_by_name   TEXT NOT NULL DEFAULT '',
          locked_by_role   TEXT NOT NULL DEFAULT '',
          locked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
          note             TEXT NOT NULL DEFAULT '',
          is_active        BOOLEAN NOT NULL DEFAULT true,
          reverted_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
          reverted_by_name TEXT NOT NULL DEFAULT '',
          reverted_at      TIMESTAMPTZ,
          revert_reason    TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_renewable_stage_locks_project
          ON renewable_stage_locks(project_id, unit_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_renewable_stage_locks_active_uniq
          ON renewable_stage_locks(unit_id, stage) WHERE is_active = true;

        CREATE TABLE IF NOT EXISTS renewable_commissioning_checks (
          id              SERIAL PRIMARY KEY,
          project_id      INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          unit_id         INTEGER REFERENCES renewable_units(id) ON DELETE CASCADE,
          check_code      TEXT NOT NULL,
          title           TEXT NOT NULL,
          category        TEXT NOT NULL DEFAULT 'test',
          status          TEXT NOT NULL DEFAULT 'pending',
          measured_value  TEXT NOT NULL DEFAULT '',
          checked_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
          checked_by_name TEXT NOT NULL DEFAULT '',
          checked_at      TIMESTAMPTZ,
          notes           TEXT NOT NULL DEFAULT '',
          created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_renewable_comm_uniq
          ON renewable_commissioning_checks(project_id, COALESCE(unit_id, 0), check_code);
        CREATE INDEX IF NOT EXISTS idx_renewable_comm_project
          ON renewable_commissioning_checks(project_id, unit_id);

        ALTER TABLE daily_hakedis_ledger
          ADD COLUMN IF NOT EXISTS renewable_unit_id INTEGER REFERENCES renewable_units(id) ON DELETE SET NULL;
        ALTER TABLE daily_hakedis_ledger
          ADD COLUMN IF NOT EXISTS renewable_lock_id INTEGER REFERENCES renewable_stage_locks(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_daily_ledger_renewable_unit
          ON daily_hakedis_ledger(renewable_unit_id);
      `);
    },
  },
  {
    id: 25,
    name: 'fleet_personnel_reports',
    async up(c) {
      await c.query(`
        CREATE TABLE IF NOT EXISTS fleet_equipment (
          id              SERIAL PRIMARY KEY,
          project_id      INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          code            TEXT NOT NULL,
          name            TEXT NOT NULL,
          category        TEXT NOT NULL DEFAULT 'diger',
          plate_or_serial TEXT NOT NULL DEFAULT '',
          ownership       TEXT NOT NULL DEFAULT 'kiralik',
          vendor_name     TEXT NOT NULL DEFAULT '',
          daily_rate      NUMERIC(14,2) NOT NULL DEFAULT 0,
          hourly_rate     NUMERIC(14,2) NOT NULL DEFAULT 0,
          status          TEXT NOT NULL DEFAULT 'aktif',
          notes           TEXT NOT NULL DEFAULT '',
          created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE(project_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_fleet_equipment_project ON fleet_equipment(project_id);

        CREATE TABLE IF NOT EXISTS fleet_logs (
          id               SERIAL PRIMARY KEY,
          project_id       INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          equipment_id     INTEGER NOT NULL REFERENCES fleet_equipment(id) ON DELETE CASCADE,
          log_date         DATE NOT NULL DEFAULT CURRENT_DATE,
          hours_worked     NUMERIC(8,2) NOT NULL DEFAULT 0,
          fuel_liters      NUMERIC(10,2) NOT NULL DEFAULT 0,
          fuel_cost        NUMERIC(14,2) NOT NULL DEFAULT 0,
          rental_cost      NUMERIC(14,2) NOT NULL DEFAULT 0,
          maintenance_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
          total_cost       NUMERIC(14,2) NOT NULL DEFAULT 0,
          operator_name    TEXT NOT NULL DEFAULT '',
          notes            TEXT NOT NULL DEFAULT '',
          created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_fleet_logs_project_date ON fleet_logs(project_id, log_date DESC);

        CREATE TABLE IF NOT EXISTS site_personnel (
          id                   SERIAL PRIMARY KEY,
          project_id           INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          full_name            TEXT NOT NULL,
          role_title           TEXT NOT NULL DEFAULT '',
          team_name            TEXT NOT NULL DEFAULT '',
          tc_or_sicil          TEXT NOT NULL DEFAULT '',
          phone                TEXT NOT NULL DEFAULT '',
          daily_wage           NUMERIC(14,2) NOT NULL DEFAULT 0,
          overtime_hourly_rate NUMERIC(14,2) NOT NULL DEFAULT 0,
          status               TEXT NOT NULL DEFAULT 'aktif',
          notes                TEXT NOT NULL DEFAULT '',
          created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_site_personnel_project ON site_personnel(project_id);

        CREATE TABLE IF NOT EXISTS attendance_logs (
          id             SERIAL PRIMARY KEY,
          project_id     INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          person_id      INTEGER NOT NULL REFERENCES site_personnel(id) ON DELETE CASCADE,
          work_date      DATE NOT NULL DEFAULT CURRENT_DATE,
          status         TEXT NOT NULL DEFAULT 'tam',
          overtime_hours NUMERIC(6,2) NOT NULL DEFAULT 0,
          computed_cost  NUMERIC(14,2) NOT NULL DEFAULT 0,
          cert_warning   TEXT NOT NULL DEFAULT '',
          notes          TEXT NOT NULL DEFAULT '',
          created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE(person_id, work_date)
        );
        CREATE INDEX IF NOT EXISTS idx_attendance_logs_project_date ON attendance_logs(project_id, work_date DESC);
      `);
    },
  },
  {
    id: 26,
    name: 'supplier_portal',
    async up(c) {
      await c.query(`
        ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS tax_office TEXT NOT NULL DEFAULT '';
        ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS tax_number TEXT NOT NULL DEFAULT '';
        ALTER TABLE materials ADD COLUMN IF NOT EXISTS quote_deadline TIMESTAMPTZ;
        ALTER TABLE notifications ADD COLUMN IF NOT EXISTS supplier_id INTEGER REFERENCES suppliers(id) ON DELETE CASCADE;
        ALTER TABLE notifications ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'rule';
        CREATE INDEX IF NOT EXISTS idx_notifications_supplier ON notifications(supplier_id) WHERE supplier_id IS NOT NULL;

        CREATE TABLE IF NOT EXISTS company_profile (
          id         INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
          name       TEXT NOT NULL DEFAULT '',
          tax_office TEXT NOT NULL DEFAULT '',
          tax_number TEXT NOT NULL DEFAULT '',
          address    TEXT NOT NULL DEFAULT '',
          phone      TEXT NOT NULL DEFAULT '',
          email      TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS invoices (
          id                 SERIAL PRIMARY KEY,
          supplier_id        INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
          invoice_no         TEXT NOT NULL,
          invoice_date       DATE NOT NULL DEFAULT CURRENT_DATE,
          currency           TEXT NOT NULL DEFAULT 'TRY',
          vat_rate           NUMERIC(5,2) NOT NULL DEFAULT 20,
          subtotal           NUMERIC(16,2) NOT NULL DEFAULT 0,
          vat_amount         NUMERIC(16,2) NOT NULL DEFAULT 0,
          total              NUMERIC(16,2) NOT NULL DEFAULT 0,
          status             TEXT NOT NULL DEFAULT 'draft'
                             CHECK (status IN ('draft','submitted','accepted','rejected','cancelled')),
          seller_name        TEXT NOT NULL DEFAULT '',
          seller_tax_office  TEXT NOT NULL DEFAULT '',
          seller_tax_number  TEXT NOT NULL DEFAULT '',
          seller_address     TEXT NOT NULL DEFAULT '',
          buyer_name         TEXT NOT NULL DEFAULT '',
          buyer_tax_office   TEXT NOT NULL DEFAULT '',
          buyer_tax_number   TEXT NOT NULL DEFAULT '',
          buyer_address      TEXT NOT NULL DEFAULT '',
          notes              TEXT NOT NULL DEFAULT '',
          reject_reason      TEXT NOT NULL DEFAULT '',
          created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
          decided_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
          submitted_at       TIMESTAMPTZ,
          decided_at         TIMESTAMPTZ,
          created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_supplier_no ON invoices(supplier_id, invoice_no) WHERE status <> 'cancelled';
        CREATE INDEX IF NOT EXISTS idx_invoices_supplier_status ON invoices(supplier_id, status);

        CREATE TABLE IF NOT EXISTS invoice_lines (
          id            SERIAL PRIMARY KEY,
          invoice_id    INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
          quote_id      INTEGER NOT NULL REFERENCES quotes(id) ON DELETE RESTRICT,
          active        BOOLEAN NOT NULL DEFAULT true,
          position      INTEGER NOT NULL DEFAULT 0,
          material_code TEXT NOT NULL DEFAULT '',
          material_name TEXT NOT NULL DEFAULT '',
          unit          TEXT NOT NULL DEFAULT '',
          quantity      NUMERIC(12,2) NOT NULL DEFAULT 0,
          unit_price    NUMERIC(14,2) NOT NULL DEFAULT 0,
          amount        NUMERIC(16,2) NOT NULL DEFAULT 0
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_lines_active_quote ON invoice_lines(quote_id) WHERE active;
      `);
    },
  },
];

/** Bekleyen migrasyonları sırayla uygular. */
export async function runMigrations(pool: import('pg').Pool): Promise<void> {
  const c = await pool.connect();
  try {
    // Aynı anda açılan ikinci süreç burada bekler
    await c.query(`SELECT pg_advisory_lock(hashtext('ptyp_schema_migrations'))`);
    await c.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id         INTEGER PRIMARY KEY,
        name       TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const done = new Set(
      (await c.query('SELECT id FROM schema_migrations')).rows.map((r: any) => Number(r.id))
    );
    const ids = MIGRATIONS.map((m) => m.id);
    if (new Set(ids).size !== ids.length) throw new Error('Migrasyon numaraları benzersiz olmalı.');

    for (const m of [...MIGRATIONS].sort((a, b) => a.id - b.id)) {
      if (done.has(m.id)) continue;
      const t0 = Date.now();
      await c.query('BEGIN');
      try {
        await m.up(c);
        await c.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [m.id, m.name]);
        await c.query('COMMIT');
        console.log(`[PTYP] Migrasyon #${m.id} (${m.name}) uygulandı — ${Date.now() - t0} ms`);
      } catch (e: any) {
        await c.query('ROLLBACK');
        throw new Error(`Migrasyon #${m.id} (${m.name}) başarısız: ${e.message}`);
      }
    }
  } finally {
    await c.query(`SELECT pg_advisory_unlock(hashtext('ptyp_schema_migrations'))`).catch(() => {});
    c.release();
  }
}
