import { describe, it, expect } from 'vitest';
import { wmoToWeather, windRisk, parseDaily, openMeteoUrl, addDays } from '../src/weather';

describe('wmoToWeather', () => {
  it.each([
    [0, 'acik'], [1, 'acik'], [3, 'bulutlu'], [45, 'sisli'], [61, 'yagmurlu'],
    [81, 'yagmurlu'], [73, 'kar'], [86, 'kar'], [95, 'firtina'], [99, 'firtina'],
  ])('%i → %s', (code, kind) => expect(wmoToWeather(code)).toBe(kind));
});

describe('windRisk (varsayılan 8 / 12 m/s, hamle ×1,5)', () => {
  it('sakin hava', () => expect(windRisk(4, 9)).toBe('ok'));
  it('ortalama rüzgar dikkat eşiğinde', () => expect(windRisk(8, 10)).toBe('caution'));
  it('hamle dikkat eşiğinde (12 m/s)', () => expect(windRisk(5, 12)).toBe('caution'));
  it('ortalama rüzgar durdurma eşiğinde', () => expect(windRisk(12.5, 14)).toBe('stop'));
  it('hamle durdurma eşiğinde (18 m/s)', () => expect(windRisk(7, 18)).toBe('stop'));
  it('veri yoksa ok', () => expect(windRisk(null, null)).toBe('ok'));
});

describe('parseDaily', () => {
  it('Open-Meteo yanıtını günlük kayıtlara çevirir', () => {
    const json = {
      daily: {
        time: ['2026-12-03', '2026-12-04'],
        weather_code: [61, 0],
        temperature_2m_max: [9.46, 12.1],
        temperature_2m_min: [3.2, 1.04],
        wind_speed_10m_max: [13.04, 3.2],
        wind_gusts_10m_max: [21.6, 6.1],
        precipitation_sum: [7.25, 0],
      },
    };
    const [a, b] = parseDaily(json);
    expect(a).toMatchObject({ date: '2026-12-03', weather: 'yagmurlu', temp_max: 9.5, wind_max_ms: 13, wind_risk: 'stop', precipitation_mm: 7.3 });
    expect(b).toMatchObject({ weather: 'acik', wind_risk: 'ok' });
  });
  it('bozuk yanıtta boş liste', () => expect(parseDaily({})).toEqual([]));
});

describe('openMeteoUrl', () => {
  it('yakın tarihler forecast, eski tarihler archive ucunu kullanır', () => {
    expect(openMeteoUrl(39.9, 32.8, '2026-11-20', '2026-11-20', '2026-12-03')).toContain('api.open-meteo.com/v1/forecast');
    expect(openMeteoUrl(39.9, 32.8, '2026-06-01', '2026-06-01', '2026-12-03')).toContain('archive-api.open-meteo.com');
    expect(openMeteoUrl(39.9, 32.8, '2026-12-03', '2026-12-05', '2026-12-03')).toContain('wind_speed_unit=ms');
  });
  it('addDays ay geçişini yapar', () => expect(addDays('2026-11-30', 1)).toBe('2026-12-01'));
});
