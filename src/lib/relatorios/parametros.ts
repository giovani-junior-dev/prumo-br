// Filtros comuns a todos os relatórios: período, data de posição, comparação, regime e rastreio.
import { addDays, addMonths, endOfMonth, formatDate, parseDate, startOfMonth } from "@/lib/contabil/datas";

export type Basis = "ACCRUAL" | "CASH";
export type CompareMode = "none" | "previous" | "year";

export interface ReportParams {
  from: Date;
  to: Date;
  /** Data de posição (balanço, balancete, vencimentos). */
  asOf: Date;
  compare: CompareMode;
  /** Quantos períodos anteriores entram na comparação (1 a 12). */
  periods: number;
  basis: Basis;
  /** Rastreio (spec 02): opção da categoria na posição 1 e 2. */
  tracking1Id?: string;
  tracking2Id?: string;
}

export interface Period {
  from: Date;
  to: Date;
  label: string;
}

type Raw = Record<string, string | string[] | undefined>;

const one = (sp: Raw, k: string): string => {
  const v = sp[k];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
};

export const BASIS_LABEL: Record<Basis, string> = { ACCRUAL: "Competência", CASH: "Caixa" };

/** Lê os filtros da URL. `basis` é o padrão da empresa (Company.reportBasis, spec 03). */
export function parseReportParams(sp: Raw, defaults: { today: Date; basis?: Basis }): ReportParams {
  const from = parseDate(one(sp, "inicio")) ?? startOfMonth(defaults.today);
  const to = parseDate(one(sp, "fim")) ?? endOfMonth(defaults.today);
  const asOf = parseDate(one(sp, "data")) ?? defaults.today;
  const c = one(sp, "comparar");
  const compare: CompareMode = c === "anterior" ? "previous" : c === "ano" ? "year" : "none";
  const n = Number.parseInt(one(sp, "periodos"), 10);
  const periods = Number.isFinite(n) ? Math.min(12, Math.max(1, n)) : 1;
  const r = one(sp, "regime");
  const basis: Basis = r === "caixa" ? "CASH" : r === "competencia" ? "ACCRUAL" : (defaults.basis ?? "ACCRUAL");
  return {
    from,
    to,
    asOf,
    compare,
    periods,
    basis,
    tracking1Id: one(sp, "rastreio1") || undefined,
    tracking2Id: one(sp, "rastreio2") || undefined,
  };
}

/** Rastreio dos filtros no formato do razão (`ledgerRows`). */
export const trackingOf = (p: Pick<ReportParams, "tracking1Id" | "tracking2Id">) => ({ tracking1Id: p.tracking1Id, tracking2Id: p.tracking2Id });

const label = (from: Date, to: Date) => `${formatDate(from)} a ${formatDate(to)}`;

/** Período atual seguido dos períodos de comparação (o mais recente primeiro). */
export function comparisonPeriods(from: Date, to: Date, compare: CompareMode, periods: number): Period[] {
  const out: Period[] = [{ from, to, label: label(from, to) }];
  if (compare === "none") return out;
  const wholeMonths = from.getUTCDate() === 1 && endOfMonth(to).getTime() === to.getTime();
  const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth() + 1;
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  for (let k = 1; k <= periods; k++) {
    let f: Date;
    let t: Date;
    if (compare === "year") {
      f = addMonths(from, -12 * k);
      t = wholeMonths ? endOfMonth(addMonths(startOfMonth(to), -12 * k)) : addMonths(to, -12 * k);
    } else if (wholeMonths) {
      f = startOfMonth(addMonths(from, -months * k));
      t = endOfMonth(addMonths(startOfMonth(to), -months * k));
    } else {
      f = addDays(from, -days * k);
      t = addDays(to, -days * k);
    }
    out.push({ from: f, to: t, label: label(f, t) });
  }
  return out;
}

