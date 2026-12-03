import { describe, it, expect } from 'vitest';
import { buildProfitability } from '../src/costs';

const base = {
  contractAmount: null,
  kesifTotal: 0,
  ledgerTotal: 0,
  paymentsTotal: 0,
  budgets: {},
  costs: {},
  monthlyEarned: [],
  monthlyCost: [],
};

describe('kârlılık hesabı', () => {
  it('sözleşme bedeli, ilerleme, marj ve eğilim tahmini', () => {
    const r = buildProfitability({
      ...base,
      contractAmount: 1_000_000,
      kesifTotal: 900_000,
      ledgerTotal: 250_000,
      budgets: { taseron: 500_000, malzeme: 300_000 },
      costs: { taseron: 150_000, malzeme: 50_000 },
    });
    expect(r.summary).toMatchObject({
      contract_amount: 1_000_000,
      contract_source: 'contract',
      earned: 250_000,
      earned_source: 'ledger',
      progress_pct: 25,
      actual_cost: 200_000,
      margin: 50_000,
      margin_pct: 20,
      forecast_cost: 800_000,
      forecast_basis: 'trend',
      forecast_margin: 200_000,
      forecast_margin_pct: 20,
      budget_total: 800_000,
    });
    expect(r.categories.find((c) => c.key === 'taseron')).toMatchObject({ budget: 500_000, actual: 150_000, remaining: 350_000, used_pct: 30 });
  });

  it('sözleşme bedeli yoksa keşfi, defter yoksa aylık hakedişleri kullanır; erken aşamada bütçeyle tahmin', () => {
    const r = buildProfitability({ ...base, kesifTotal: 2_000_000, paymentsTotal: 40_000, budgets: { genel: 1_500_000 }, costs: { genel: 10_000 } });
    expect(r.summary).toMatchObject({ contract_source: 'kesif', earned_source: 'payments', progress_pct: 2, forecast_basis: 'budget', forecast_cost: 1_500_000, forecast_margin: 500_000 });
  });

  it('aylık seriyi boş ayları doldurarak kümülatif üretir', () => {
    const r = buildProfitability({
      ...base,
      monthlyEarned: [{ month: '2026-11', amount: 100 }, { month: '2027-01', amount: 50 }],
      monthlyCost: [{ month: '2026-12', amount: 30 }],
    });
    expect(r.series.map((s) => [s.month, s.cum_earned, s.cum_cost])).toEqual([
      ['2026-11', 100, 0],
      ['2026-12', 100, 30],
      ['2027-01', 150, 30],
    ]);
  });

  it('veri yoksa bölme hatası yok', () => {
    const r = buildProfitability(base);
    expect(r.summary).toMatchObject({ contract_amount: null, progress_pct: null, margin_pct: null, forecast_cost: null, forecast_margin: null });
    expect(r.series).toEqual([]);
  });
});
