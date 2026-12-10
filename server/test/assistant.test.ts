import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { AssistantError, buildMessages, chatEvren, chatOllama, factsToText, weeklySummaryText, type ProjectFacts } from '../src/assistant';

const facts: ProjectFacts = {
  project: { id: 2, name: '154 kV Çan–Biga ENH', employer: 'TEİAŞ' },
  today: '2026-12-03',
  poles: {
    total: 10,
    progress_pct: 41.5,
    by_status: [
      { status: 'none', label: 'Başlamadı', count: 4 },
      { status: 'erection', label: 'Direk Montajı', count: 5 },
      { status: 'issue', label: 'Sorun / Engel', count: 1 },
    ],
    issues: ['D-47'],
  },
  month: { from: '2026-12-01', to: '2026-12-03', stages: [{ stage: 'erection', label: 'Direk Montajı', poles: 3 }], erected_poles: 3, amount: 125000 },
  week: {
    from: '2026-11-27',
    to: '2026-12-03',
    stages: [
      { stage: 'erection', label: 'Direk Montajı', poles: 4 },
      { stage: 'foundation', label: 'Temel Betonu', poles: 2 },
    ],
    erected_poles: 4,
    amount: 180500.5,
  },
  last_ledger_date: '2026-12-02',
  parcels: {
    total: 3,
    by_status: [
      { status: 'izinli', label: 'İzinli', count: 1 },
      { status: 'izinsiz', label: 'İzinsiz', count: 2 },
    ],
    missing: [
      { span: 'D-44 – D-45', parcel_no: '112/4', status: 'İzinsiz' },
      { span: 'D-45 – D-46', parcel_no: '113/1', status: 'İzinsiz' },
    ],
  },
  requests: { open: 2, overdue: [{ item: 'Cıvata M16', qty: 200, unit: 'adet', needed_by: '2026-12-01', pole_ref: 'D-44' }] },
  photos_needs_review: 3,
  plate_mismatches: 1,
  unsealed_days: 0,
  isg: { expiring: [{ person: 'Ali Usta', cert: 'Yüksekte çalışma', expiry: '2026-12-20' }], incidents_30d: 0 },
  tasks_overdue: [],
  reports: [
    { date: '2026-12-02', weather: 'Rüzgarlı', wind_max_ms: 11.2, crew: 14, equipment: 3, summary: 'D-44 montajı', issues: 'Vinç arızası' },
    { date: '2026-12-01', weather: 'Açık', wind_max_ms: 4, crew: 12, equipment: 2, summary: 'D-43 montajı', issues: '' },
  ],
};

describe('factsToText', () => {
  it('soruların cevabını içeren satırları üretir', () => {
    const t = factsToText(facts);
    expect(t).toContain('Bu ay yapılan iş (01.12.2026 – 03.12.2026):');
    expect(t).toContain('- Direk montajı tamamlanan direk: 3');
    expect(t).toContain('- D-44 – D-45: parsel 112/4 (İzinsiz)');
    expect(t).toContain('Gecikmiş: Cıvata M16 200 adet, gereken 01.12.2026, D-44');
    expect(t).toContain('(1 tanesinde direk levhası uyuşmuyor)');
    expect(t).toContain('02.12.2026: Rüzgarlı, rüzgar 11.2 m/s, 14 kişi');
  });

  it('boş dönemi açıkça söyler', () => {
    const t = factsToText({ ...facts, month: { ...facts.month, stages: [], erected_poles: 0, amount: 0 }, reports: [] });
    expect(t).toContain('- Hakediş defterinde kayıt yok.');
    expect(t).toContain('Son 7 günde günlük rapor yok.');
  });
});

describe('weeklySummaryText', () => {
  it('haftanın işini ve riskleri listeler', () => {
    const t = weeklySummaryText(facts);
    expect(t.split('\n')[0]).toBe('154 kV Çan–Biga ENH — haftalık özet (27.11.2026 – 03.12.2026)');
    expect(t).toContain('Bu hafta: Direk Montajı 4, Temel Betonu 2.');
    expect(t).toContain('Günlük rapor: 2 gün, ortalama 13 kişi.');
    expect(t).toContain('Rüzgarlı günler: 02.12.2026 (11.2 m/s).');
    expect(t).toContain('- İzni tamamlanmamış 2 açıklık: D-44 – D-45; D-45 – D-46');
    expect(t).toContain('- 02.12.2026: Vinç arızası');
  });
});

describe('buildMessages', () => {
  it('sistem mesajına durum özetini koyar, soruyu kırpar', () => {
    const m = buildMessages(facts, 'x'.repeat(800));
    expect(m[0].role).toBe('system');
    expect(m[0].content).toContain('PROJE DURUMU\nProje: 154 kV Çan–Biga ENH');
    expect(m[1].content.length).toBe(500);
  });
});

describe('chatOllama', () => {
  let server: http.Server;
  let lastBody: any = null;
  let reply: (res: http.ServerResponse) => void = () => {};
  const prev = { url: config.ollamaUrl, model: config.assistantModel };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        lastBody = JSON.parse(raw);
        reply(res);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as any;
    (config as any).ollamaUrl = `http://127.0.0.1:${port}`;
    (config as any).assistantModel = 'test-model';
  });
  afterAll(() => {
    server.close();
    (config as any).ollamaUrl = prev.url;
    (config as any).assistantModel = prev.model;
  });

  it('cevabı döndürür, düşünme bloğunu atar', async () => {
    reply = (res) => res.end(JSON.stringify({ message: { content: '<think>hm</think>\nBu ay 3 direk dikildi.' } }));
    const out = await chatOllama(buildMessages(facts, 'Bu ay kaç direk dikildi?'));
    expect(out).toBe('Bu ay 3 direk dikildi.');
    expect(lastBody).toMatchObject({ model: 'test-model', stream: false });
  });

  it('model yoksa anlaşılır hata verir', async () => {
    reply = (res) => {
      res.statusCode = 404;
      res.end('{}');
    };
    await expect(chatOllama([{ role: 'user', content: 'x' }])).rejects.toThrow('Model bulunamadı: test-model');
  });

  it('aynı anda ikinci isteği reddeder', async () => {
    reply = (res) => setTimeout(() => res.end(JSON.stringify({ message: { content: 'tamam' } })), 50);
    const first = chatOllama([{ role: 'user', content: 'a' }]);
    await expect(chatOllama([{ role: 'user', content: 'b' }])).rejects.toMatchObject({ status: 429 });
    await expect(first).resolves.toBe('tamam');
  });

  it('model kapalıysa 503', async () => {
    (config as any).assistantModel = '';
    await expect(chatOllama([{ role: 'user', content: 'x' }])).rejects.toBeInstanceOf(AssistantError);
    (config as any).assistantModel = 'test-model';
  });
});

describe('chatEvren', () => {
  let server: http.Server;
  let lastBody: any = null;
  let lastAuth = '';
  let reply: (res: http.ServerResponse) => void = () => {};
  const prev = {
    url: config.evrenBaseUrl,
    key: config.evrenApiKey,
    model: config.evrenAssistantModel,
    thinking: config.evrenThinking,
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      lastAuth = String(req.headers.authorization || '');
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        lastBody = JSON.parse(raw);
        reply(res);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as any;
    (config as any).evrenBaseUrl = `http://127.0.0.1:${port}/v1`;
    (config as any).evrenApiKey = 'evren_llm_test_key';
    (config as any).evrenAssistantModel = 'gemma-4-31b';
    (config as any).evrenThinking = false;
  });

  afterAll(() => {
    server.close();
    (config as any).evrenBaseUrl = prev.url;
    (config as any).evrenApiKey = prev.key;
    (config as any).evrenAssistantModel = prev.model;
    (config as any).evrenThinking = prev.thinking;
  });

  it('EVREN yanıtını, token ve kredi başlıklarını döndürür', async () => {
    reply = (res) => {
      res.setHeader('x-evren-credits-remaining', '42.5');
      res.setHeader('x-evren-quota-weight', '2.0');
      res.setHeader('x-evren-daily-remaining-tokens', '24999000');
      res.end(
        JSON.stringify({
          model: 'google/gemma-4-31b',
          choices: [{ message: { content: 'Bu ay 3 direk dikildi.' } }],
          usage: {
            prompt_tokens: 120,
            completion_tokens: 18,
            total_tokens: 138,
            prompt_tokens_details: { cached_tokens: 60 },
          },
        })
      );
    };
    const out = await chatEvren(buildMessages(facts, 'Bu ay kaç direk dikildi?'));
    expect(out.text).toBe('Bu ay 3 direk dikildi.');
    expect(lastAuth).toBe('Bearer evren_llm_test_key');
    expect(lastBody).toMatchObject({ model: 'gemma-4-31b', stream: false, thinking: false });
    expect(out.meta).toMatchObject({
      provider: 'evren',
      prompt_tokens: 120,
      completion_tokens: 18,
      cached_tokens: 60,
      quota_weight: '2.0',
      credits: { remaining: '42.5' },
    });
  });

  it('terms_not_accepted hatasını 403 olarak bildirir', async () => {
    reply = (res) => {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: { code: 'terms_not_accepted', message: 'onay gerekli' } }));
    };
    await expect(chatEvren([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ status: 403 });
  });

  it('API anahtarı yoksa 503 döner', async () => {
    (config as any).evrenApiKey = '';
    await expect(chatEvren([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ status: 503 });
    (config as any).evrenApiKey = 'evren_llm_test_key';
  });
});
