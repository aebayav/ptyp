import { describe, it, expect } from 'vitest';
import { paymentTotals, subUnitPrice } from '../src/subcontractors';

describe('taşeron birim fiyatı', () => {
  const terms = { rate_pct: 70, retention_pct: 5 };
  it('poz için tanımlı fiyatı kullanır', () => {
    expect(subUnitPrice(1000, 'T-1', terms, new Map([['T-1', 650]]))).toBe(650);
  });
  it('yoksa sözleşme fiyatının yüzdesini alır', () => {
    expect(subUnitPrice(1234.56, 'T-2', terms, new Map())).toBe(864.19);
  });
});

describe('taşeron hakediş toplamları', () => {
  it('teminat kesintisi ve diğer kesintiler', () => {
    expect(paymentTotals([1000, 500.5, -200], 5, 100)).toEqual({
      gross_amount: 1300.5,
      retention_amount: 65.03,
      other_deductions: 100,
      net_amount: 1135.47,
    });
  });
  it('negatif brütte teminat kesilmez, negatif kesinti yok sayılır', () => {
    expect(paymentTotals([-300], 10, -50)).toEqual({ gross_amount: -300, retention_amount: 0, other_deductions: 0, net_amount: -300 });
  });
});
