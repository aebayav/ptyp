/**
 * Makine Parkı, Personel Puantajı (İSG Sertifika Kontrolü) ve Yönetici Raporu Hesaplama Motoru.
 */

export interface FleetCostInput {
  ownership: 'ozmal' | 'kiralik' | string;
  daily_rate?: number | null;
  hourly_rate?: number | null;
  hours_worked?: number | null;
  fuel_cost?: number | null;
  maintenance_cost?: number | null;
  rental_cost_override?: number | null;
}

export interface FleetCostResult {
  rental_cost: number;
  fuel_cost: number;
  maintenance_cost: number;
  total_cost: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const nn = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function computeFleetLogCost(input: FleetCostInput): FleetCostResult {
  const hours = nn(input.hours_worked);
  const fuel = r2(nn(input.fuel_cost));
  const maint = r2(nn(input.maintenance_cost));
  let rental = 0;

  if (input.rental_cost_override != null && Number.isFinite(Number(input.rental_cost_override)) && Number(input.rental_cost_override) >= 0) {
    rental = r2(Number(input.rental_cost_override));
  } else if (input.ownership === 'kiralik') {
    const hourly = nn(input.hourly_rate);
    const daily = nn(input.daily_rate);
    if (hourly > 0 && hours > 0) {
      rental = r2(hourly * hours);
    } else if (daily > 0 && hours > 0) {
      rental = r2(daily);
    }
  }

  return {
    rental_cost: rental,
    fuel_cost: fuel,
    maintenance_cost: maint,
    total_cost: r2(rental + fuel + maint),
  };
}

export type AttendanceStatus = 'tam' | 'yarim' | 'izin' | 'rapor' | 'devamsiz';

export interface AttendanceCostInput {
  status: AttendanceStatus | string;
  daily_wage?: number | null;
  overtime_hours?: number | null;
  overtime_hourly_rate?: number | null;
}

export function computeAttendanceCost(input: AttendanceCostInput): number {
  const wage = nn(input.daily_wage);
  const otHours = nn(input.overtime_hours);
  const otRate = nn(input.overtime_hourly_rate) || r2((wage / 8) * 1.5);

  if (input.status === 'tam') {
    return r2(wage + otHours * otRate);
  }
  if (input.status === 'yarim') {
    return r2(wage * 0.5 + otHours * otRate);
  }
  return 0;
}

export interface CertRowLike {
  person_name: string;
  cert_type: string;
  expiry_date?: string | null;
}

export interface PersonCertStatus {
  blocked: boolean;
  expired: { cert_type: string; expiry_date: string; days_left: number }[];
  expiringSoon: { cert_type: string; expiry_date: string; days_left: number }[];
  warningText: string;
}

function normName(s: string): string {
  return String(s || '')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/\s+/g, ' ');
}

export function evaluatePersonCertStatus(
  personName: string,
  certs: CertRowLike[],
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): PersonCertStatus {
  const target = normName(personName);
  const refMs = new Date(`${referenceDateIso.slice(0, 10)}T00:00:00Z`).getTime();
  const expired: PersonCertStatus['expired'] = [];
  const expiringSoon: PersonCertStatus['expiringSoon'] = [];

  for (const c of certs) {
    if (!c.expiry_date || normName(c.person_name) !== target) continue;
    const expStr = String(c.expiry_date).slice(0, 10);
    const expMs = new Date(`${expStr}T00:00:00Z`).getTime();
    if (!Number.isFinite(expMs)) continue;
    const daysLeft = Math.round((expMs - refMs) / 86400000);
    if (daysLeft < 0) {
      expired.push({ cert_type: c.cert_type, expiry_date: expStr, days_left: daysLeft });
    } else if (daysLeft <= 30) {
      expiringSoon.push({ cert_type: c.cert_type, expiry_date: expStr, days_left: daysLeft });
    }
  }

  const parts: string[] = [];
  if (expired.length) {
    parts.push(`Süresi dolmuş: ${expired.map((e) => `${e.cert_type} (${e.expiry_date})`).join(', ')}`);
  }
  if (expiringSoon.length) {
    parts.push(`Yaklaşan: ${expiringSoon.map((e) => `${e.cert_type} (${e.days_left} gün)`).join(', ')}`);
  }

  return {
    blocked: expired.length > 0,
    expired,
    expiringSoon,
    warningText: parts.join(' | '),
  };
}

export interface ExecutiveReportSummary {
  projectName: string;
  projectType: string;
  periodLabel: string;
  progressPct: number;
  completedAssets: number;
  totalAssets: number;
  assetPlural: string;
  earnedTotal: number;
  actualCost: number;
  margin: number;
  fleetCost: number;
  fleetHours: number;
  laborCost: number;
  manDays: number;
  expiredCerts: number;
  openIncidents: number;
}

function fmtTry(v: number): string {
  return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 }).format(v || 0);
}

export function buildExecutiveReportText(r: ExecutiveReportSummary): string {
  return [
    `📊 PTYP Yönetici Raporu — ${r.projectName}`,
    `Dönem: ${r.periodLabel}`,
    `Sektör: ${r.projectType.toUpperCase()}`,
    '',
    `• Fiziki İlerleme: %${r.progressPct} (${r.completedAssets}/${r.totalAssets} ${r.assetPlural})`,
    `• Toplam Hakediş (Gelir): ${fmtTry(r.earnedTotal)}`,
    `• Toplam Gider: ${fmtTry(r.actualCost)} · Net Marj: ${fmtTry(r.margin)}`,
    `• Makine Parkı: ${r.fleetHours} saat · ${fmtTry(r.fleetCost)}`,
    `• Personel Puantaj: ${r.manDays} adam-gün · ${fmtTry(r.laborCost)}`,
    `• İSG: ${r.openIncidents} olay · Süresi dolmuş İSG belgesi: ${r.expiredCerts}`,
  ].join('\n');
}
