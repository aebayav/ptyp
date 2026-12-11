import { describe, expect, it } from 'vitest';
import { normalizeAiKesif, normalizeAiPlan, parseJsonObject } from '../src/ai-generators';

describe('ai-generators helpers', () => {
  it('markdown fence ve think bloğu içinden JSON nesnesi çıkarır', () => {
    const raw = '<think>hesap</think>\n```json\n{"summary":"ok","items":[{"item_name":"Direk","unit":"adet","qty":5}]}\n```';
    const parsed = parseJsonObject(raw);
    expect(parsed).toMatchObject({ summary: 'ok' });
  });

  it('AI iş planı ağırlıklarını tam 100e normalize eder ve geçersiz alanları temizler', () => {
    const plan = normalizeAiPlan(
      {
        summary: 'Test plan',
        resolved_dates: { start_date: '2026-01-01', end_date: '2026-06-30' },
        groups: [
          { code: 'FAZ-01', name: 'Kazı', weight: 20, planned_start: '2026-01-01', planned_end: '2026-02-15', saha_stage: 'excavation' },
          { code: 'FAZ-02', name: 'Montaj', weight: 30, planned_start: '2026-02-10', planned_end: '2026-05-01', saha_stage: 'erection' },
          { code: 'FAZ-03', name: 'Kabul', weight: 10, planned_start: '2026-05-01', planned_end: '2026-06-30', saha_stage: 'invalid_stage' },
        ],
        tasks: [
          { group_code: 'FAZ-01', title: 'Direk 1-10 kazı', priority: 'high', due_date: '2026-02-01' },
          { group_code: 'YOK', title: 'Bilinmeyen grup görevi', priority: 'urgent' },
        ],
      },
      '2026-01-01',
      '2026-06-30',
      1,
      35
    );

    const sum = plan.groups.reduce((s, g) => s + g.weight, 0);
    expect(sum).toBe(100);
    expect(plan.groups[2].saha_stage).toBe('');
    expect(plan.groups[0].segment_from).toBe(1);
    expect(plan.groups[0].segment_to).toBe(35);
    expect(plan.tasks[1].group_code).toBe('FAZ-01');
    expect(plan.tasks[1].priority).toBe('normal');
  });

  it('AI keşif kalemlerini doğrular ve negatif değerleri sıfırlar', () => {
    const kesif = normalizeAiKesif({
      summary: 'ENH keşfi',
      items: [
        { item_name: 'PA1 Direk', unit: 'adet', qty: 12, unit_price: 150000, notes: 'DTL' },
        { item_name: '  ', unit: 'adet', qty: 1 },
        { item_name: 'Temel Betonu', unit: 'm³', qty: 240.1234, unit_price: -5, notes: 'C30' },
      ],
    });
    expect(kesif.items).toHaveLength(2);
    expect(kesif.items[1]).toMatchObject({ item_name: 'Temel Betonu', qty: 240.123, unit_price: 0 });
  });
});
