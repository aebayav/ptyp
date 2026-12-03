import { describe, expect, it } from 'vitest';
import {
  buildExecutiveReportText,
  computeAttendanceCost,
  computeFleetLogCost,
  evaluatePersonCertStatus,
} from '../src/fleet-personnel-calc';

describe('Fleet, Personnel Puantaj & Executive Report calc engine', () => {
  it('computes rental vs owned equipment log cost accurately', () => {
    const rentalDaily = computeFleetLogCost({
      ownership: 'kiralik',
      daily_rate: 12000,
      hourly_rate: 0,
      hours_worked: 8,
      fuel_cost: 2500,
      maintenance_cost: 0,
    });
    expect(rentalDaily.rental_cost).toBe(12000);
    expect(rentalDaily.total_cost).toBe(14500);

    const rentalHourly = computeFleetLogCost({
      ownership: 'kiralik',
      daily_rate: 0,
      hourly_rate: 1800,
      hours_worked: 5.5,
      fuel_cost: 1000,
      maintenance_cost: 500,
    });
    expect(rentalHourly.rental_cost).toBe(9900);
    expect(rentalHourly.total_cost).toBe(11400);

    const owned = computeFleetLogCost({
      ownership: 'ozmal',
      daily_rate: 10000,
      hourly_rate: 0,
      hours_worked: 8,
      fuel_cost: 3000,
      maintenance_cost: 1500,
    });
    expect(owned.rental_cost).toBe(0);
    expect(owned.total_cost).toBe(4500);
  });

  it('computes attendance wage for tam, yarim, izin, devamsiz and overtime', () => {
    expect(computeAttendanceCost({ status: 'tam', daily_wage: 2000, overtime_hours: 2, overtime_hourly_rate: 350 })).toBe(2700);
    expect(computeAttendanceCost({ status: 'yarim', daily_wage: 2000, overtime_hours: 0, overtime_hourly_rate: 350 })).toBe(1000);
    expect(computeAttendanceCost({ status: 'izin', daily_wage: 2000, overtime_hours: 0, overtime_hourly_rate: 350 })).toBe(0);
    expect(computeAttendanceCost({ status: 'devamsiz', daily_wage: 2000, overtime_hours: 3, overtime_hourly_rate: 350 })).toBe(0);
  });

  it('matches ISG certificates case-insensitively and flags expired vs expiring soon', () => {
    const certs = [
      { person_name: 'Ahmet Yılmaz', cert_type: 'Yüksekte Çalışma', expiry_date: '2026-11-20' },
      { person_name: 'ahmet yılmaz', cert_type: 'EKAT', expiry_date: '2026-12-20' },
      { person_name: 'Mehmet Demir', cert_type: 'Sağlık Raporu', expiry_date: '2027-06-01' },
    ];
    const res = evaluatePersonCertStatus('AHMET YILMAZ', certs, '2026-12-03');
    expect(res.blocked).toBe(true);
    expect(res.expired).toHaveLength(1);
    expect(res.expiringSoon).toHaveLength(1);
    expect(res.warningText).toContain('Yüksekte Çalışma');

    const ok = evaluatePersonCertStatus('Mehmet Demir', certs, '2026-12-03');
    expect(ok.blocked).toBe(false);
    expect(ok.expired).toHaveLength(0);
    expect(ok.expiringSoon).toHaveLength(0);
  });

  it('formats executive report text cleanly for Telegram/Email dispatch', () => {
    const text = buildExecutiveReportText({
      projectName: 'Karapınar 50 MWp GES',
      projectType: 'ges',
      periodLabel: 'Haftalık Özet (2026-11-26 – 2026-12-03)',
      progressPct: 64,
      completedAssets: 16,
      totalAssets: 25,
      assetPlural: 'blok',
      earnedTotal: 4250000,
      actualCost: 3100000,
      margin: 1150000,
      fleetCost: 320000,
      fleetHours: 184,
      laborCost: 480000,
      manDays: 210,
      expiredCerts: 2,
      openIncidents: 0,
    });
    expect(text).toContain('Karapınar 50 MWp GES');
    expect(text).toContain('%64');
    expect(text).toContain('16/25 blok');
    expect(text).toContain('Süresi dolmuş İSG belgesi: 2');
  });
});
