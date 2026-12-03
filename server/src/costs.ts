// Proje maliyet ve kârlılığı: gelir (günlük hakediş defteri, yoksa aylık
// hakedişler) karşısında gider (elle girilen + onaylı taşeron hakedişleri),
// kategori bütçeleri ve tamamlanma maliyeti tahmini. Tutarlar KDV hariçtir.
import { pool } from './db';

export const COST_CATEGORIES = [
  { key: 'taseron', label: 'Taşeron' },
  { key: 'malzeme', label: 'Malzeme' },
  { key: 'personel', label: 'Personel' },
  { key: 'ekipman', label: 'Ekipman / makine' },
  { key: 'nakliye', label: 'Nakliye' },
  { key: 'genel', label: 'Genel gider' },
  { key: 'diger', label: 'Diğer' },
] as const;

export type CostCategory = (typeof COST_CATEGORIES)[number]['key'];
export const isCostCategory = (k: string): k is CostCategory => COST_CATEGORIES.some((c) => c.key === k);

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface ProfitInput {
  contractAmount: number | null; // projects.contract_amount
  kesifTotal: number; // keşif toplamı (sözleşme bedeli girilmemişse)
  ledgerTotal: number; // günlük hakediş defteri toplamı
  paymentsTotal: number; // aylık hakedişler (taslak hariç)
  budgets: Record<string, number>;
  costs: Record<string, number>; // kategori → gerçekleşen
  monthlyEarned: { month: string; amount: number }[]; // YYYY-MM
  monthlyCost: { month: string; amount: number }[];
}

function monthRange(a: string, b: string): string[] {
  const out: string[] = [];
  let [y, m] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  while (y < by || (y === by && m <= bm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export function buildProfitability(i: ProfitInput) {
  const contract = i.contractAmount != null && i.contractAmount > 0 ? i.contractAmount : i.kesifTotal > 0 ? i.kesifTotal : null;
  const contractSource = i.contractAmount != null && i.contractAmount > 0 ? 'contract' : contract ? 'kesif' : null;
  const earned = i.ledgerTotal !== 0 ? i.ledgerTotal : i.paymentsTotal;
  const earnedSource = i.ledgerTotal !== 0 ? 'ledger' : i.paymentsTotal ? 'payments' : null;
  const actualCost = r2(Object.values(i.costs).reduce((s, v) => s + v, 0));
  const budgetTotal = r2(Object.values(i.budgets).reduce((s, v) => s + v, 0));
  const margin = r2(earned - actualCost);
  const progress = contract ? Math.min(1, Math.max(0, earned / contract)) : null;

  // Tamamlanma maliyeti: ilerleme %5'i geçtiyse gerçekleşen eğilimden, yoksa bütçeden
  let forecastCost: number | null = null;
  let forecastBasis: 'trend' | 'budget' | null = null;
  if (progress != null && progress >= 0.05 && actualCost > 0) {
    forecastCost = r2(actualCost / progress);
    forecastBasis = 'trend';
  } else if (budgetTotal > 0) {
    forecastCost = budgetTotal;
    forecastBasis = 'budget';
  }
  const forecastMargin = contract != null && forecastCost != null ? r2(contract - forecastCost) : null;

  const categories = COST_CATEGORIES.map((c) => {
    const budget = r2(i.budgets[c.key] || 0);
    const actual = r2(i.costs[c.key] || 0);
    return {
      key: c.key,
      label: c.label,
      budget,
      actual,
      remaining: r2(budget - actual),
      used_pct: budget > 0 ? Math.round((actual / budget) * 1000) / 10 : null,
    };
  });

  const months = [...i.monthlyEarned, ...i.monthlyCost].map((x) => x.month).sort();
  let series: { month: string; earned: number; cost: number; cum_earned: number; cum_cost: number }[] = [];
  if (months.length) {
    const e = new Map(i.monthlyEarned.map((x) => [x.month, x.amount]));
    const c = new Map(i.monthlyCost.map((x) => [x.month, x.amount]));
    let ce = 0;
    let cc = 0;
    series = monthRange(months[0], months[months.length - 1]).map((m) => {
      ce += e.get(m) || 0;
      cc += c.get(m) || 0;
      return { month: m, earned: r2(e.get(m) || 0), cost: r2(c.get(m) || 0), cum_earned: r2(ce), cum_cost: r2(cc) };
    });
  }

  return {
    summary: {
      contract_amount: contract,
      contract_source: contractSource,
      earned: r2(earned),
      earned_source: earnedSource,
      ledger_total: r2(i.ledgerTotal),
      payments_total: r2(i.paymentsTotal),
      progress_pct: progress != null ? Math.round(progress * 1000) / 10 : null,
      actual_cost: actualCost,
      budget_total: budgetTotal,
      margin,
      margin_pct: earned > 0 ? Math.round((margin / earned) * 1000) / 10 : null,
      forecast_cost: forecastCost,
      forecast_basis: forecastBasis,
      forecast_margin: forecastMargin,
      forecast_margin_pct: contract && forecastMargin != null ? Math.round((forecastMargin / contract) * 1000) / 10 : null,
    },
    categories,
    series,
  };
}

/** Onaylı / ödenmiş taşeron hakedişleri (gider olarak; net değil brüt — teminat da maliyettir). */
const SUB_COST_SQL = `
  SELECT COALESCE(sp.approved_at::date, sp.to_date) AS cost_date, sp.gross_amount::float AS amount,
         sp.id, sp.period_label, s.name AS vendor
  FROM subcontractor_payments sp
  JOIN subcontractor_contracts c ON c.id = sp.contract_id
  JOIN subcontractors s ON s.id = c.subcontractor_id
  WHERE c.project_id = $1 AND sp.status <> 'draft'`;

export async function projectProfitability(projectId: number) {
  const [proj, kesif, ledger, payments, budgets, costs, subs, fleet, labor, mEarned, mCost] = await Promise.all([
    pool.query('SELECT contract_amount::float AS contract_amount FROM projects WHERE id = $1', [projectId]),
    pool.query('SELECT COALESCE(SUM(qty * unit_price), 0)::float AS t FROM kesif_items WHERE project_id = $1', [projectId]),
    pool.query('SELECT COALESCE(SUM(total_amount), 0)::float AS t FROM daily_hakedis_ledger WHERE project_id = $1', [projectId]),
    pool.query(
      `SELECT COALESCE(SUM(i.current_qty * i.unit_price), 0)::float AS t
       FROM progress_payments pp JOIN progress_payment_items i ON i.payment_id = pp.id
       WHERE pp.project_id = $1 AND pp.status <> 'draft'`,
      [projectId]
    ),
    pool.query('SELECT category, amount::float AS amount FROM project_budgets WHERE project_id = $1', [projectId]),
    pool.query(
      'SELECT category, SUM(amount)::float AS amount FROM project_costs WHERE project_id = $1 GROUP BY category',
      [projectId]
    ),
    pool.query(`SELECT COALESCE(SUM(amount), 0)::float AS t FROM (${SUB_COST_SQL}) x`, [projectId]),
    pool.query('SELECT COALESCE(SUM(total_cost), 0)::float AS t FROM fleet_logs WHERE project_id = $1', [projectId]),
    pool.query('SELECT COALESCE(SUM(computed_cost), 0)::float AS t FROM attendance_logs WHERE project_id = $1', [projectId]),
    pool.query(
      `SELECT to_char(work_date, 'YYYY-MM') AS month, SUM(total_amount)::float AS amount
       FROM daily_hakedis_ledger WHERE project_id = $1 GROUP BY 1`,
      [projectId]
    ),
    pool.query(
      `SELECT to_char(cost_date, 'YYYY-MM') AS month, SUM(amount)::float AS amount FROM (
         SELECT cost_date, amount::float AS amount FROM project_costs WHERE project_id = $1
         UNION ALL SELECT cost_date, amount FROM (${SUB_COST_SQL}) s
         UNION ALL SELECT log_date AS cost_date, total_cost::float AS amount FROM fleet_logs WHERE project_id = $1
         UNION ALL SELECT work_date AS cost_date, computed_cost::float AS amount FROM attendance_logs WHERE project_id = $1
       ) x GROUP BY 1`,
      [projectId]
    ),
  ]);
  if (!proj.rows[0]) return null;
  const costMap: Record<string, number> = Object.fromEntries(costs.rows.map((r) => [r.category, Number(r.amount)]));
  costMap.taseron = (costMap.taseron || 0) + Number(subs.rows[0].t);
  costMap.ekipman = (costMap.ekipman || 0) + Number(fleet.rows[0].t);
  costMap.personel = (costMap.personel || 0) + Number(labor.rows[0].t);
  return buildProfitability({
    contractAmount: proj.rows[0].contract_amount,
    kesifTotal: Number(kesif.rows[0].t),
    ledgerTotal: Number(ledger.rows[0].t),
    paymentsTotal: Number(payments.rows[0].t),
    budgets: Object.fromEntries(budgets.rows.map((r) => [r.category, Number(r.amount)])),
    costs: costMap,
    monthlyEarned: mEarned.rows,
    monthlyCost: mCost.rows,
  });
}

/** Gider listesi: elle girilenler + taşeron hakedişleri (salt okunur satırlar). */
export async function listCosts(projectId: number) {
  const [manual, subs] = await Promise.all([
    pool.query(
      `SELECT id, cost_date::text AS cost_date, category, description, vendor, document_no, amount::float AS amount
       FROM project_costs WHERE project_id = $1 ORDER BY cost_date DESC, id DESC`,
      [projectId]
    ),
    pool.query(`SELECT * FROM (${SUB_COST_SQL}) x ORDER BY cost_date DESC`, [projectId]),
  ]);
  const auto = subs.rows.map((r) => ({
    id: `sub-${r.id}`,
    cost_date: String(r.cost_date instanceof Date ? r.cost_date.toISOString().slice(0, 10) : r.cost_date).slice(0, 10),
    category: 'taseron',
    description: `Taşeron hakedişi: ${r.period_label}`,
    vendor: r.vendor,
    document_no: '',
    amount: Number(r.amount),
    source: 'subcontractor_payment',
  }));
  return [...manual.rows.map((r) => ({ ...r, source: 'manual' })), ...auto].sort((a, b) =>
    a.cost_date < b.cost_date ? 1 : a.cost_date > b.cost_date ? -1 : 0
  );
}
