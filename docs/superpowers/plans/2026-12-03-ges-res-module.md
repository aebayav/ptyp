# GES / RES EPC Bağımsız Modül Uygulama Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PTYP içinde ENH/direk dünyasından bağımsız menüye, 5 özel ekrana ve kendi PostgreSQL veri modeline sahip tam işlevli GES/RES EPC modülünü kurmak.

**Architecture:** Sol menü üstünde `ENH / Dağıtım` ↔ `GES / RES EPC` çalışma alanı seçicisi ile navigasyon ve proje listeleri ayrıştırılır. Backend'de `poles` tablosundan bağımsız `renewable_units`, `renewable_stage_locks` ve `renewable_commissioning_checks` tabloları (Migrasyon #17) ile `/api/ges-res/*` API'si eklenir; günlük hakediş kayıtları mevcut `daily_hakedis_ledger` SHA-256 `prev_hash` zincirine `renewable_unit_id` ve `pole_idx = -unit.id` ile yazılarak mevcut zincir doğrulama, gün mühürleme, Master Key ve aylık hakediş altyapısı korunur.

**Tech Stack:** TypeScript, Express 5, PostgreSQL (`pg`), Vitest, React 18, Vite 8, React Router, Leaflet, Lucide React.

**Spec:** `docs/superpowers/specs/2026-12-03-ges-res-module-design.md`

## Global Constraints
- Yeni migrasyon yalnızca `server/src/migrations.ts` sonuna `#17` olarak eklenir; mevcut migrasyonlar değiştirilmez.
- GES/RES ekranlarında ENH terimleri ("Direk", "Kanton", "DTL", "İzolatör") kullanılmaz.
- `daily_hakedis_ledger` hash zinciri (`prev_hash` + `entry_hash`) kırılmaz; GES/RES kayıtları `pole_idx = -unit.id` ve `renewable_unit_id = unit.id` ile yazılır.
- `ENABLED_SECTORS=ges,res` ortamında uygulama doğrudan `GES / RES EPC` çalışma alanında açılır ve `/ges-res/hakedis` tüm hakediş işlemlerini (birim fiyat, gün mühürleme, Master Key, zincir doğrulama, aylık hakediş) tek başına karşılar.
- `supplier` rolü `/api/ges-res/*` uçlarına erişemez; `field` rolü yalnızca saha, harita ve devreye alma ekranlarını kullanabilir.

## Review Focus
- **Çift hakediş koruması:** `erection` alt aşamalarının bir kısmı kilitliyken "Tüm Montajı Kilitle" çağrıldığında yalnızca kalan alt aşamalar kilitlenmeli; toplam %100'ü aşmamalı (Task 1 & Task 3 testleri).
- **Sıra dışı aşama kilidi reddi:** Önceki ana aşama (`excavation` → `foundation` → `erection` → `fittings` → `stringing` → `completed`) kilitlenmeden sonraki ana aşama kilitlenmeye çalışıldığında `400` dönmeli (Task 1 & Task 3).
- **Geri alma sonrası durum tutarlılığı:** `revert-stage` sonrası `renewable_units.current_stage` kalan aktif kilitlere göre doğru alt aşamaya düşmeli ve negatif hakediş satırı hash zincirini korumalı (Task 1 & Task 3).
- **Karma kurulum izolasyonu:** `ENH / Dağıtım` ve `GES / RES EPC` arasında geçişte `useProjects()` yanlış sektör projesini seçmemeli; seçili proje yeni çalışma alanında yoksa ilk uygun projeye düşmeli (Task 4).
- **Boş/sıfır metrajlı ünite kilitleme:** `specs_json` eksik veya boş geldiğinde varsayılan GES/RES metrajları devreye girmeli, `NaN` veya negatif tutar üretilmemeli (Task 1).

---

### Task 1: GES/RES Hesaplama Motoru, Aşama Durum Makinesi ve Varsayılan Şablonlar

**Files:**
- Create: `server/src/ges-res-calc.ts`
- Test: `server/test/ges-res.test.ts`

**Interfaces:**
- Consumes: `LedgerStage`, `ErectionSubStageKey`, `UnitPriceRow`, `ORDERED_STAGES` from `server/src/teias-ledger.ts`; `getSectorTemplate` from `server/src/sector-templates.ts`.
- Produces:
  - Types: `RenewableSector = 'ges' | 'res'`, `RenewableUnitKind = 'ges_block' | 'res_turbine'`, `GesUnitSpecs`, `ResUnitSpecs`, `RenewableUnitSpecs`, `RenewableLedgerLine`, `DefaultCheckDef`.
  - Constants: `DEFAULT_GES_SPECS`, `DEFAULT_RES_SPECS`, `RENEWABLE_MAIN_STAGES`, `ERECTION_SUB_STAGE_KEYS`.
  - Functions:
    - `normalizeUnitSpecs(sector: RenewableSector, raw?: Record<string, unknown> | null): RenewableUnitSpecs`
    - `computeRenewableStageEntries(sector: RenewableSector, specs: RenewableUnitSpecs, stage: LedgerStage, unitPrices: UnitPriceRow[]): RenewableLedgerLine[]`
    - `computeRenewableSubStageEntries(sector: RenewableSector, specs: RenewableUnitSpecs, subKey: ErectionSubStageKey, unitPrices: UnitPriceRow[]): RenewableLedgerLine[]`
    - `getRemainingErectionSubStages(activeStages: Iterable<string>): ErectionSubStageKey[]`
    - `validateStageLockRequest(activeStages: Iterable<string>, requestedStage: string): { ok: true; stagesToLock: string[] } | { ok: false; error: string }`
    - `computeCurrentStageFromLocks(activeStages: Iterable<string>): string`
    - `getDefaultPlantChecks(sector: RenewableSector): DefaultCheckDef[]`
    - `getDefaultUnitChecks(sector: RenewableSector): DefaultCheckDef[]`

- [ ] **Step 1: Write failing unit tests in `server/test/ges-res.test.ts`**
  Cover:
  - `normalizeUnitSpecs` fallback to defaults when empty/invalid/negative.
  - `computeRenewableStageEntries` for GES (`grading_m3`, `pile_count`, `structure_ton`, `inverter_count`, `(dc_cable_m + ac_cable_m)/1000`, `1 blok`) and RES (`excavation_m3`, `concrete_m3` + `rebar_ton`, `steel_ton`, `mv_switchgear_count`, `ring_cable_m/1000`, `1 türbin`).
  - `computeRenewableSubStageEntries` sum across all 5 sub-stages equals full `erection` amount.
  - `validateStageLockRequest`: rejects `foundation` before `excavation`; allows out-of-order erection sub-stages once `foundation` is locked; rejects already-locked stage; `"erection"` locks only remaining unlocked sub-stages (double-billing guard); rejects `fittings` before all 5 erection sub-stages are locked.
  - `computeCurrentStageFromLocks`: returns `'pending'`, `'excavation'`, `'foundation'`, `'erection'` (only when all 5 sub-stages or `'erection'` active), `'fittings'`, `'stringing'`, `'completed'`, and downgrades properly after revert.
  - `getDefaultPlantChecks` and `getDefaultUnitChecks` return distinct GES vs RES checklists.

- [ ] **Step 2: Run test to verify it fails**
  Run: `npm test --workspace=server -- test/ges-res.test.ts`
  Expected: FAIL (`Cannot find module '../src/ges-res-calc'`).

- [ ] **Step 3: Implement `server/src/ges-res-calc.ts`**
  Implement all exported types, defaults, calculation functions, sequential stage validator, sub-stage remaining calculator, and GES/RES commissioning templates using `getSectorTemplate(sector)`.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `npm test --workspace=server -- test/ges-res.test.ts`
  Expected: All tests PASS.

---

### Task 2: PostgreSQL Migrasyon #17 (`ges_res_module`)

**Files:**
- Modify: `server/src/migrations.ts` (append migration `#17` after `#16`)

**Interfaces:**
- Produces SQL schema:
  - `renewable_units` (`id`, `project_id`, `unit_kind`, `code`, `name`, `zone`, `capacity_mw`, `lat`, `lng`, `current_stage`, `specs_json`, `notes`, `sort_order`, `created_at`, `updated_at`, `UNIQUE(project_id, code)`)
  - `renewable_stage_locks` (`id`, `project_id`, `unit_id`, `stage`, `work_date`, `locked_by`, `locked_by_name`, `locked_by_role`, `locked_at`, `note`, `is_active`, `reverted_by`, `reverted_by_name`, `reverted_at`, `revert_reason`, partial unique index on `(unit_id, stage) WHERE is_active = true`)
  - `renewable_commissioning_checks` (`id`, `project_id`, `unit_id`, `check_code`, `title`, `category`, `status`, `measured_value`, `checked_by`, `checked_by_name`, `checked_at`, `notes`, `created_at`, unique index on `(project_id, COALESCE(unit_id, 0), check_code)`)
  - `daily_hakedis_ledger`: `ADD COLUMN IF NOT EXISTS renewable_unit_id`, `ADD COLUMN IF NOT EXISTS renewable_lock_id` + index on `(renewable_unit_id)`.

- [ ] **Step 1: Add Migration `#17` (`ges_res_module`) to `server/src/migrations.ts`**
  Follow existing idempotent `CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` conventions.

- [ ] **Step 2: Verify TypeScript compilation**
  Run: `npm run build --workspace=server`
  Expected: Compiles with 0 errors.

---

### Task 3: GES/RES Backend API (`/api/ges-res`)

**Files:**
- Create: `server/src/routes/ges-res.ts`
- Modify: `server/src/index.ts` (mount `/api/ges-res` with `gesResRouter`)

**Interfaces:**
- Consumes: Task 1 (`server/src/ges-res-calc.ts`), Task 2 tables, `buildLedgerEntryHash`, `LEDGER_GENESIS_HASH`, `verifyLedgerChain`, `verifyMasterKey` from `server/src/teias-ledger.ts`, `getEnabledSectors`, `getSectorTemplate` from `server/src/sector-templates.ts`, `requireAuth`, `requireRole` from `server/src/auth.ts`.
- Produces HTTP endpoints under `/api/ges-res`:
  - `GET /overview`
  - `GET /projects`, `POST /projects`, `PUT /projects/:projectId`, `DELETE /projects/:projectId`
  - `GET /projects/:projectId/units`, `POST /projects/:projectId/units` (supports single or `{ bulk: { prefix, start, count, zone, capacity_mw, specs } }`)
  - `PUT /units/:unitId`, `DELETE /units/:unitId`
  - `POST /units/:unitId/lock-stage` (transactional: validates stage order, inserts `renewable_stage_locks`, appends SHA-256 `prev_hash` entries to `daily_hakedis_ledger` with `pole_idx = -unit.id`, updates `renewable_units.current_stage`)
  - `POST /units/:unitId/revert-stage` (`owner` only + Master Key check: deactivates lock, inserts negative reversal ledger entries in hash chain, writes `master_key_audit`, recomputes `current_stage`)
  - `GET /projects/:projectId/prices`, `PUT /projects/:projectId/prices`
  - `GET /projects/:projectId/ledger` (returns entries, daily summary, chain verification, monthly payments list, and Master Key configured flag)
  - `GET /projects/:projectId/commissioning`, `POST /projects/:projectId/commissioning`, `PUT /commissioning/:checkId`, `DELETE /commissioning/:checkId`

- [ ] **Step 1: Implement `server/src/routes/ges-res.ts`**
  Include helper `ensureProjectUnitPrices(projectId, sector)` and `seedPlantChecks(projectId, sector)` / `seedUnitChecks(projectId, unitId, sector)` inside transactions. Enforce `requireAuth` + `requireRole('owner', 'field')`, restricting project/unit delete, price edits, and stage revert to `owner`.

- [ ] **Step 2: Mount router in `server/src/index.ts`**
  Import `gesResRouter` and register `app.use('/api/ges-res', gesResRouter)`.

- [ ] **Step 3: Run server build and tests**
  Run: `npm run build --workspace=server && npm test --workspace=server`
  Expected: Build succeeds and all server tests PASS.

---

### Task 4: Çalışma Alanı Seçici, Navigasyon ve Proje İzolasyonu

**Files:**
- Modify: `client/src/utils.jsx` (workspace helper `getActiveWorkspace`, `setActiveWorkspace`, `isRenewableProject`, and workspace-aware `useProjects(preferredId, workspaceFilter)`)
- Modify: `client/src/App.jsx` (workspace switcher in sidebar, `GES_RES_OWNER_GROUPS`, `GES_RES_FIELD_GROUPS`, auto-switch on `/ges-res*` and `ENABLED_SECTORS`, routes for `/ges-res*`)
- Modify: `client/src/styles.css` (styles for `.workspace-switcher` and `.ges-res-*` shared layout helpers)

**Interfaces:**
- Produces:
  - `getActiveWorkspace()`, `setActiveWorkspace(ws)` in `client/src/utils.jsx` (persisted in `localStorage` under `ptyp_workspace`, dispatches custom `ptyp:workspace` event).
  - `useProjects(preferredId = null, scope = 'auto')`: when `scope === 'auto'`, filters projects by active workspace (`ges,res` when in `ges_res`, `enh,edas,tm` when in `enh`); `scope === 'all'` returns all.
  - Routes in `client/src/App.jsx`:
    - `/ges-res` → `GesResOverview`
    - `/ges-res/saha` → `GesResField`
    - `/ges-res/harita` → `GesResMap`
    - `/ges-res/hakedis` → `GesResHakedis`
    - `/ges-res/devreye-alma` → `GesResCommissioning`

- [ ] **Step 1: Update `client/src/utils.jsx`**
  Add workspace state helpers and make `useProjects` react to workspace changes and filter projects cleanly so ENH and GES/RES projects never mix.

- [ ] **Step 2: Update `client/src/App.jsx` and `client/src/styles.css`**
  Add the 2-way workspace switcher (`ENH / Dağıtım` ↔ `GES / RES EPC`) in `AppSidebar`, hide it when `ENABLED_SECTORS` only contains one group, update brand subtitle (`GES / RES EPC` vs `ENH ve trafo`), add GES/RES nav groups for `owner` and `field`, and register all 5 `/ges-res/*` routes.

---

### Task 5: GES/RES Genel Bakış ve Santral Saha & Ünite Takibi Ekranları

**Files:**
- Create: `client/src/pages/ges-res/GesResOverview.jsx`
- Create: `client/src/pages/ges-res/GesResField.jsx`

**Interfaces:**
- Consumes: `/api/ges-res/overview`, `/api/ges-res/projects`, `/api/ges-res/projects/:id/units`, `/api/ges-res/units/:id`, `/api/ges-res/units/:id/lock-stage`, `/api/ges-res/units/:id/revert-stage`.

- [ ] **Step 1: Implement `client/src/pages/ges-res/GesResOverview.jsx`**
  KPI strip (toplam santral, toplam MW, ünite ilerleme %, toplam hakediş, kabul test oranı), santral kartları (GES/RES rozeti, ilerleme çubuğu, hızlı saha/harita/hakediş/test linkleri), yeni GES veya RES santrali oluşturma modalı.

- [ ] **Step 2: Implement `client/src/pages/ges-res/GesResField.jsx`**
  Santral seçici, tekil veya toplu ünite ekleme modalı (`BLK-01..N` veya `WTG-01..N`), ünite listesi (aşama rozeti, kapasite MW, bölge, montaj alt aşama %'si), seçili ünite detay paneli:
  - Sektöre özel teknik metraj formu (GES: tesviye m³, kazık, masa, panel sayısı & Wp, konstrüksiyon ton, invertör, DC/AC kablo; RES: kazı m³, beton m³, donatı ton, türbin modeli, kule yüksekliği, rotor çapı, çelik ton, OG hücre, ring kablo).
  - 6 ana aşama ilerleme şeridi + `erection` için 5'li alt aşama kilitleme + "Tüm Montajı Kilitle" + Master Key ile kilit geri alma modalı.

---

### Task 6: Santral Haritası, GES/RES Hakediş ve Test & Devreye Alma Ekranları

**Files:**
- Create: `client/src/pages/ges-res/GesResMap.jsx`
- Create: `client/src/pages/ges-res/GesResHakedis.jsx`
- Create: `client/src/pages/ges-res/GesResCommissioning.jsx`

**Interfaces:**
- Consumes:
  - `loadLeaflet()` from `client/src/utils.jsx`
  - `/api/ges-res/projects/:id/units`, `/api/ges-res/units/:id`
  - `/api/ges-res/projects/:id/prices`, `/api/ges-res/projects/:id/ledger`
  - Existing `/api/ledger/master-key/set`, `/api/ledger/:projectId/daily/:workDate/seal`, `/api/ledger/:projectId/generate-monthly-payment`, `/api/ledger/:projectId/verify-chain`
  - `/api/ges-res/projects/:id/commissioning`, `/api/ges-res/commissioning/:checkId`

- [ ] **Step 1: Implement `client/src/pages/ges-res/GesResMap.jsx`**
  Leaflet haritası üzerinde santral ünitelerinin aşamaya göre renkli işaretçileri, koordinatsız üniteler için yan liste ve "Haritaya tıklayarak konum ata" modu, ünite tıklayınca özet popup ve hızlı saha linki.

- [ ] **Step 2: Implement `client/src/pages/ges-res/GesResHakedis.jsx`**
  Tam bağımsız GES/RES hakediş merkezi:
  - Sekme 1: `GES-*` / `RES-*` Birim Fiyat Cetveli düzenleme.
  - Sekme 2: Günlük Hakediş Defteri (günlük toplamlar, SHA-256 zincir doğrulama butonu, gün mühürleme, Master Key kurulum modalı).
  - Sekme 3: Aylık Hakediş Oluşturma & Liste (seçili ay için mühürlü/kilitli defter kayıtlarından tek tıkla `progress_payments` oluşturma ve durum takibi).

- [ ] **Step 3: Implement `client/src/pages/ges-res/GesResCommissioning.jsx`**
  Santral geneli + ünite bazlı test/devreye alma/kabul listesi, ünite ve kategori filtresi, satır içi durum (`Bekliyor / Devam / Geçti / Kaldı / Muaf`), ölçüm değeri ve not kaydetme, özel kontrol kalemi ekleme modalı.

---

### Task 7: Doğrulama (Testler ve Tam Derleme)

- [ ] **Step 1: Run all server unit tests**
  Run: `npm test --workspace=server`
  Expected: All test suites PASS (including `test/ges-res.test.ts` and `test/teias-ledger.test.ts`).

- [ ] **Step 2: Run full production build (server + client)**
  Run: `npm run build`
  Expected: Both TypeScript (`server`) and Vite (`client`) builds exit with code 0 and zero errors.
