import { describe, it, expect } from 'vitest';
import { buildKmz } from '../src/kmz-builder';
import { parseKmz, parseKmlText } from '../src/kmz-parser';

// adm-zip + fast-xml-parser yükseltmelerine karşı regresyon: üretilen KMZ geri okunabilmeli
describe('KMZ üret → oku', () => {
  const poles = [
    { name: 'Portal-Başlangıç', lat: 39.9, lon: 32.85, alt: 900, meta: { tower_type: 'PORTAL', function: 'PORTAL' } },
    { name: '1', lat: 39.901, lon: 32.851, alt: 905, meta: { tower_type: 'PA1', function: 'TAŞIYICI' } },
    { name: '2', lat: 39.902, lon: 32.852, alt: null, meta: { tower_type: '2FA1', function: 'DURDURUCU' } },
  ];

  it('direk sayısı, koordinatlar ve tip bilgisi korunur', () => {
    const res = parseKmz(buildKmz(poles, 'Test Hattı'));
    expect(res.poles.length).toBe(3);
    const lats = res.poles.map((p) => p.lat).sort();
    expect(lats[0]).toBeCloseTo(39.9, 5);
    expect(lats[2]).toBeCloseTo(39.902, 5);
    expect(res.poles.some((p) => p.meta?.tower_type === '2FA1')).toBe(true);
  });

  it('XML varlıkları (&amp;) çözümlenir', () => {
    const kml = `<?xml version="1.0"?>
<kml><Document><Placemark><name>D-1 &amp; A</name>
<Point><coordinates>32.85,39.9,0</coordinates></Point></Placemark></Document></kml>`;
    const res = parseKmlText(kml);
    expect(res.poles.length).toBe(1);
    expect(res.poles[0].name).toBe('D-1 & A');
  });
});
