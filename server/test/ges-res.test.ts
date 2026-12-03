import { describe, expect, it } from 'vitest';
import {
  computeCurrentStageFromLocks,
  computeRenewableStageEntries,
  computeRenewableSubStageEntries,
  DEFAULT_GES_SPECS,
  DEFAULT_RES_SPECS,
  ERECTION_SUB_STAGE_KEYS,
  getDefaultPlantChecks,
  getDefaultUnitChecks,
  getRemainingErectionSubStages,
  normalizeUnitSpecs,
  validateStageLockRequest,
} from '../src/ges-res-calc';
import { getSectorTemplate } from '../src/sector-templates';

describe('GES/RES calculation engine & stage machine', () => {
  it('normalizes missing, invalid, or negative specs to safe defaults', () => {
    const ges = normalizeUnitSpecs('ges', { grading_m3: -50, pile_count: 'abc', panel_count: 1200 });
    expect(ges.grading_m3).toBe(DEFAULT_GES_SPECS.grading_m3);
    expect(ges.pile_count).toBe(DEFAULT_GES_SPECS.pile_count);
    expect(ges.panel_count).toBe(1200);

    const res = normalizeUnitSpecs('res', null);
    expect(res).toEqual(DEFAULT_RES_SPECS);
  });

  it('computes GES stage entries from real solar specs without NaN', () => {
    const prices = getSectorTemplate('ges').default_unit_prices;
    const specs = normalizeUnitSpecs('ges', {
      grading_m3: 100,
      pile_count: 60,
      structure_ton: 15,
      inverter_count: 3,
      dc_cable_m: 1200,
      ac_cable_m: 300,
    });

    const exc = computeRenewableStageEntries('ges', specs, 'excavation', prices);
    expect(exc[0].poz_code).toBe('GES-TESVIYE');
    expect(exc[0].qty).toBe(100);

    const fnd = computeRenewableStageEntries('ges', specs, 'foundation', prices);
    expect(fnd[0].poz_code).toBe('GES-KAZIK-TEMEL');
    expect(fnd[0].qty).toBe(60);

    const ere = computeRenewableStageEntries('ges', specs, 'erection', prices);
    expect(ere[0].poz_code).toBe('GES-KONSTRUKSIYON');
    expect(ere[0].qty).toBe(15);

    const fit = computeRenewableStageEntries('ges', specs, 'fittings', prices);
    expect(fit[0].poz_code).toBe('GES-INVERTOR-PANO');
    expect(fit[0].qty).toBe(3);

    const str = computeRenewableStageEntries('ges', specs, 'stringing', prices);
    expect(str[0].poz_code).toBe('GES-DC-AC-KABLO');
    expect(str[0].qty).toBe(1.5); // (1200 + 300) / 1000 km

    const cmp = computeRenewableStageEntries('ges', specs, 'completed', prices);
    expect(cmp[0].poz_code).toBe('GES-TEST-KABUL');
    expect(cmp[0].qty).toBe(1);
  });

  it('computes RES stage entries from real turbine specs (concrete + rebar in foundation)', () => {
    const prices = getSectorTemplate('res').default_unit_prices;
    const specs = normalizeUnitSpecs('res', {
      excavation_m3: 700,
      concrete_m3: 450,
      rebar_ton: 52,
      steel_ton: 280,
      mv_switchgear_count: 2,
      ring_cable_m: 800,
    });

    const fnd = computeRenewableStageEntries('res', specs, 'foundation', prices);
    expect(fnd).toHaveLength(2);
    expect(fnd.find((x) => x.poz_code === 'RES-TEMEL-BETON')?.qty).toBe(450);
    expect(fnd.find((x) => x.poz_code === 'RES-TEMEL-DEMIR')?.qty).toBe(52);

    const str = computeRenewableStageEntries('res', specs, 'stringing', prices);
    expect(str[0].poz_code).toBe('RES-RING-KABLO');
    expect(str[0].qty).toBe(0.8);
  });

  it('sums 5 erection sub-stages to exactly 100% of full erection amount', () => {
    for (const sector of ['ges', 'res'] as const) {
      const prices = getSectorTemplate(sector).default_unit_prices;
      const specs = normalizeUnitSpecs(sector, {});
      const full = computeRenewableStageEntries(sector, specs, 'erection', prices);
      const fullTotal = full.reduce((s, r) => s + r.total_amount, 0);

      let subTotal = 0;
      for (const key of ERECTION_SUB_STAGE_KEYS) {
        const lines = computeRenewableSubStageEntries(sector, specs, key, prices);
        subTotal += lines.reduce((s, r) => s + r.total_amount, 0);
      }
      expect(Math.round(subTotal * 100) / 100).toBe(Math.round(fullTotal * 100) / 100);
    }
  });

  it('enforces sequential main stages and prevents erection double-billing', () => {
    // Cannot skip excavation
    const bad1 = validateStageLockRequest([], 'foundation');
    expect(bad1.ok).toBe(false);

    // Lock excavation -> foundation
    expect(validateStageLockRequest([], 'excavation')).toEqual({ ok: true, stagesToLock: ['excavation'] });
    expect(validateStageLockRequest(['excavation'], 'foundation')).toEqual({ ok: true, stagesToLock: ['foundation'] });

    // Out-of-order erection sub-stages allowed once foundation is locked
    const sub1 = validateStageLockRequest(['excavation', 'foundation'], 'erection_arms');
    expect(sub1).toEqual({ ok: true, stagesToLock: ['erection_arms'] });

    // Duplicate lock rejected
    const dup = validateStageLockRequest(['excavation', 'foundation', 'erection_arms'], 'erection_arms');
    expect(dup.ok).toBe(false);

    // Full "erection" only locks the remaining 4 sub-stages (prevents double-billing)
    const rest = validateStageLockRequest(['excavation', 'foundation', 'erection_arms'], 'erection');
    expect(rest.ok).toBe(true);
    if (rest.ok) {
      expect(rest.stagesToLock).toHaveLength(4);
      expect(rest.stagesToLock).not.toContain('erection_arms');
    }

    // Cannot lock fittings until all 5 erection sub-stages are done
    const earlyFit = validateStageLockRequest(['excavation', 'foundation', 'erection_arms'], 'fittings');
    expect(earlyFit.ok).toBe(false);

    // Once all 5 sub-stages are locked, fittings is allowed
    const allErection = ['excavation', 'foundation', ...ERECTION_SUB_STAGE_KEYS];
    expect(validateStageLockRequest(allErection, 'fittings')).toEqual({ ok: true, stagesToLock: ['fittings'] });
    expect(getRemainingErectionSubStages(allErection)).toEqual([]);
  });

  it('recomputes current_stage cleanly including after revert', () => {
    expect(computeCurrentStageFromLocks([])).toBe('pending');
    expect(computeCurrentStageFromLocks(['excavation'])).toBe('excavation');
    expect(computeCurrentStageFromLocks(['excavation', 'foundation', 'erection_delivery'])).toBe('foundation');
    expect(computeCurrentStageFromLocks(['excavation', 'foundation', ...ERECTION_SUB_STAGE_KEYS])).toBe('erection');
    expect(computeCurrentStageFromLocks(['excavation', 'foundation', ...ERECTION_SUB_STAGE_KEYS, 'fittings'])).toBe('fittings');
    expect(
      computeCurrentStageFromLocks(['excavation', 'foundation', ...ERECTION_SUB_STAGE_KEYS, 'fittings', 'stringing', 'completed'])
    ).toBe('completed');
    // After reverting one erection sub-stage, current_stage drops back to foundation
    expect(
      computeCurrentStageFromLocks(['excavation', 'foundation', 'erection_delivery', 'erection_legs', 'erection_body', 'erection_arms'])
    ).toBe('foundation');
  });

  it('provides distinct default commissioning checklists for GES and RES', () => {
    const gesPlant = getDefaultPlantChecks('ges');
    const resPlant = getDefaultPlantChecks('res');
    const gesUnit = getDefaultUnitChecks('ges');
    const resUnit = getDefaultUnitChecks('res');

    expect(gesPlant.some((c) => c.check_code === 'GES-SCADA')).toBe(true);
    expect(resPlant.some((c) => c.check_code === 'RES-MINISTRY')).toBe(true);
    expect(gesUnit.some((c) => c.check_code === 'GES-IV-CURVE')).toBe(true);
    expect(resUnit.some((c) => c.check_code === 'RES-72H-TRIAL')).toBe(true);
  });
});
