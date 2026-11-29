import { describe, it, expect } from 'vitest';
import { parseTcmbInflationHtml, buildIndexSeries } from '../src/tcmb-inflation';

const SAMPLE_TUFE_HTML = `
<table>
  <tr><th>Ay-Yıl</th><th>TÜFE (Yıllık % Değişim)</th><th>TÜFE (Aylık % Değişim)</th></tr>
  <tr><td>10-2026</td><td>29.77</td><td>2.58</td></tr>
  <tr><td>09-2026</td><td>29.73</td><td>1.84</td></tr>
  <tr><td>08-2026</td><td>31.51</td><td>1.84</td></tr>
</table>`;

const SAMPLE_UFE_HTML = `
<table>
  <tr><th>Ay-Yıl</th><th>Yıllık</th><th>Aylık</th></tr>
  <tr><td>10-2026</td><td>&nbsp;</td><td>27.41</td><td>&nbsp;</td><td>1.65</td></tr>
  <tr><td>09-2026</td><td>&nbsp;</td><td>27.38</td><td>&nbsp;</td><td>2.07</td></tr>
</table>`;

describe('tcmb-inflation', () => {
  it('parses TCMB TÜFE HTML chronologically and computes exact Pn ratio', () => {
    const rates = parseTcmbInflationHtml(SAMPLE_TUFE_HTML, 'TUFE');
    expect(rates.map((r) => r.period)).toEqual(['2026-08', '2026-09', '2026-10']);
    const series = buildIndexSeries(rates, 'TUFE');
    expect(series).toHaveLength(3);
    // Pn(2026-10 / 2026-08) = (1 + 0.0184) * (1 + 0.0258) = 1.04467472
    const pn = series[2].value / series[0].value;
    expect(pn).toBeCloseTo(1.0184 * 1.0258, 3);
    expect(series[2].notes).toContain('TCMB');
  });

  it('parses TCMB Yİ-ÜFE 5-column HTML table', () => {
    const rates = parseTcmbInflationHtml(SAMPLE_UFE_HTML, 'YI-UFE');
    expect(rates).toEqual([
      { period: '2026-09', yearlyPct: 27.38, monthlyPct: 2.07 },
      { period: '2026-10', yearlyPct: 27.41, monthlyPct: 1.65 },
    ]);
    const series = buildIndexSeries(rates, 'YI-UFE');
    expect(series[1].value / series[0].value).toBeCloseTo(1.0165, 3);
  });
});
