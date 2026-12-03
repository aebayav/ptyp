// Gerçek PostgreSQL ile defter damgalama. TSA isteği taklit edilir.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

const sent: any[] = [];
vi.mock('../src/mailer', () => ({
  isMailEnabled: () => true,
  sendMail: async (m: unknown) => {
    sent.push(m);
  },
}));

let tsaFails = false;
vi.mock('../src/tsa', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    requestTimestamp: async (_url: string, digest: Buffer) => {
      if (tsaFails) throw new Error('bağlantı yok');
      return { token: Buffer.concat([Buffer.from([0x30, 0x22, 0x04, 0x20]), digest]), genTime: '2026-12-03T22:00:00Z' };
    },
  };
});

const enabled = process.env.PTYP_TEST_DB === '1';

describe.skipIf(!enabled)('defter damgası (PostgreSQL)', () => {
  let db: typeof import('../src/db');
  let la: typeof import('../src/ledger-anchor');
  let projectId: number;

  async function addEntry(amount: number) {
    const { buildLedgerEntryHash, LEDGER_GENESIS_HASH } = await import('../src/teias-ledger');
    const prev = await db.pool.query(
      'SELECT entry_hash FROM daily_hakedis_ledger WHERE project_id = $1 ORDER BY id DESC LIMIT 1',
      [projectId]
    );
    const p = {
      prev_hash: prev.rows[0]?.entry_hash || LEDGER_GENESIS_HASH,
      project_id: projectId,
      work_date: '2026-12-01',
      pole_idx: 1,
      stage: 'foundation',
      poz_code: 'T-1',
      qty: 1,
      unit_price: amount,
      total_amount: amount,
      entry_type: 'normal',
      locked_by: null,
    };
    await db.pool.query(
      `INSERT INTO daily_hakedis_ledger (project_id, work_date, pole_idx, stage, poz_code, item_name,
         qty, unit_price, total_amount, entry_type, prev_hash, entry_hash)
       VALUES ($1, $2, 1, 'foundation', 'T-1', 'Temel', 1, $3, $3, 'normal', $4, $5)`,
      [projectId, p.work_date, amount, p.prev_hash, buildLedgerEntryHash(p)]
    );
  }

  beforeAll(async () => {
    db = await import('../src/db');
    la = await import('../src/ledger-anchor');
    await db.initSchema();
    projectId = (await db.pool.query(`INSERT INTO projects (name) VALUES ('Damga Hattı') RETURNING id`)).rows[0].id;
    await db.pool.query(
      `INSERT INTO users (username, password_hash, role, email) VALUES ('anchorowner', 'x', 'owner', 'anchor@example.com')
       ON CONFLICT DO NOTHING`
    );
  });

  afterAll(async () => {
    await db?.pool.end();
  });

  it('boş defteri damgalamaz', async () => {
    expect((await la.anchorProject(projectId)).status).toBe('empty');
  });

  it('zincir başını damgalar, e-postalar ve doğrular', async () => {
    await addEntry(1000);
    await addEntry(500);
    const out = await la.anchorProject(projectId, { now: new Date('2026-12-03T22:30:00Z') });
    expect(out.status).toBe('anchored');
    const a = out.anchor!;
    expect(a.anchor_date).toBe('2026-12-04'); // İstanbul saatiyle
    expect(a.entry_count).toBe(2);
    expect(a.canonical).toMatch(/^PTYP-LEDGER-V1\|\d+\|2026-12-04\|\d+\|[0-9a-f]{24}\|2$/);

    const mail = sent.at(-1);
    expect(mail.bcc).toContain('anchor@example.com');
    expect(mail.attachments.map((x: any) => x.filename.split('.').pop())).toEqual(['txt', 'tsr']);
    const row = await db.pool.query('SELECT emailed_at FROM ledger_anchors WHERE id = $1', [a.id]);
    expect(row.rows[0].emailed_at).not.toBeNull();

    const v = await la.verifyAnchor(projectId, a.id);
    expect(v.valid).toBe(true);
  });

  it('yeni kayıt yoksa tekrar damgalamaz; yeni kayıt sonrası eski damga geçerli kalır', async () => {
    expect((await la.anchorProject(projectId)).status).toBe('unchanged');
    const [first] = await la.listAnchors(projectId);
    await addEntry(250);
    expect((await la.anchorProject(projectId)).status).toBe('anchored');
    expect((await la.verifyAnchor(projectId, first.id)).valid).toBe(true);
  });

  it('damgalanmış bir kayıt sonradan değiştirilirse doğrulama başarısız olur', async () => {
    const [latest] = await la.listAnchors(projectId);
    await db.pool.query(
      `UPDATE daily_hakedis_ledger SET total_amount = 9999 WHERE id = (
         SELECT min(id) FROM daily_hakedis_ledger WHERE project_id = $1)`,
      [projectId]
    );
    const v = await la.verifyAnchor(projectId, latest.id);
    expect(v.valid).toBe(false);
    expect(v.checks[0].ok).toBe(false);
  });

  it('bozuk zinciri damgalamaz, hatayı kaydeder', async () => {
    const out = await la.anchorProject(projectId, { force: true });
    expect(out.status).toBe('failed');
    expect(out.anchor!.error).toMatch(/Zincir doğrulanamadı/);
  });

  it('TSA hatasını kaydeder ve zamanlayıcı aynı gün tekrar denemez', async () => {
    const p2 = (await db.pool.query(`INSERT INTO projects (name) VALUES ('Damga 2') RETURNING id`)).rows[0].id;
    const keep = projectId;
    projectId = p2;
    await addEntry(100);
    projectId = keep;
    tsaFails = true;
    const now = new Date('2026-12-05T09:00:00Z');
    const out = await la.ledgerAnchorTick(now);
    const mine = out.find((o) => o.anchor?.project_id === p2)!;
    expect(mine.status).toBe('failed');
    expect(mine.error).toMatch(/bağlantı yok/);
    expect((await la.ledgerAnchorTick(now)).find((o) => o.anchor?.project_id === p2)).toBeUndefined();
    tsaFails = false;
  });
});
