// Indicadores financeiros (spec 11, fase 6). Cada índice com fórmula; vazio (null) quando falta base de cálculo.
import { diffDays } from "./datas";
import type { LedgerRow } from "./relatorios";

export type IndicatorKey = "receita" | "despesa" | "lucro" | "margemBruta" | "margemLiquida" | "maioresDespesas" | "pmr" | "pmp" | "liquidez" | "endividamento" | "giroCaixa";
export type IndicatorKind = "money" | "pct" | "days" | "ratio" | "times" | "list";

export const INDICATORS: { key: IndicatorKey; label: string; formula: string; kind: IndicatorKind }[] = [
  { key: "receita", label: "Receita", formula: "Receitas operacionais + outras receitas do período", kind: "money" },
  { key: "despesa", label: "Despesa", formula: "Custos das vendas + despesas operacionais do período", kind: "money" },
  { key: "lucro", label: "Lucro líquido", formula: "Receita − despesa", kind: "money" },
  { key: "margemBruta", label: "Margem bruta", formula: "(Receitas operacionais − custos das vendas) ÷ receitas operacionais × 100", kind: "pct" },
  { key: "margemLiquida", label: "Margem líquida", formula: "Lucro líquido ÷ receita × 100", kind: "pct" },
  { key: "maioresDespesas", label: "Maiores despesas", formula: "As 5 contas de custo ou despesa com maior valor no período", kind: "list" },
  { key: "pmr", label: "Prazo médio de recebimento", formula: "Contas a receber no fim ÷ faturado no período × dias do período", kind: "days" },
  { key: "pmp", label: "Prazo médio de pagamento", formula: "Contas a pagar no fim ÷ compras lançadas no período × dias do período", kind: "days" },
  { key: "liquidez", label: "Liquidez corrente", formula: "(Bancos + ativo circulante) ÷ passivo circulante", kind: "ratio" },
  { key: "endividamento", label: "Endividamento", formula: "(Passivo circulante + não circulante) ÷ ativo total × 100", kind: "pct" },
  { key: "giroCaixa", label: "Giro de caixa", formula: "Receita ÷ saldo médio dos bancos (início e fim do período)", kind: "times" },
];

export const DEFAULT_METRICS: IndicatorKey[] = ["receita", "despesa", "lucro", "margemBruta", "margemLiquida", "maioresDespesas", "pmr", "pmp", "liquidez", "endividamento"];

/** Lê a lista de métricas escolhidas (?metricas=a,b); vazio volta ao padrão. Preferência salva: aguardando spec 02. */
export function parseMetrics(raw: string | undefined): IndicatorKey[] {
  const valid = new Set(INDICATORS.map((i) => i.key));
  const list = (raw ?? "").split(",").map((s) => s.trim()).filter((s): s is IndicatorKey => valid.has(s as IndicatorKey));
  return list.length ? list : DEFAULT_METRICS;
}

const div = (a: number, b: number) => (b ? a / b : null);

export function computeIndicators(rows: LedgerRow[], from: Date, to: Date, controls: { receivable: string; payable: string }) {
  const upTo = rows.filter((r) => r.date <= to);
  const inP = upTo.filter((r) => r.date >= from);
  const before = rows.filter((r) => r.date < from);
  const flow = (types: string[], side: 1 | -1) => inP.filter((r) => types.includes(r.type)).reduce((s, r) => s + side * (r.debit - r.credit), 0);
  const bal = (list: LedgerRow[], pred: (r: LedgerRow) => boolean, side: 1 | -1) => list.filter(pred).reduce((s, r) => s + side * (r.debit - r.credit), 0);

  const revenueOp = flow(["REVENUE"], -1);
  const otherIncome = flow(["OTHER_INCOME"], -1);
  const cost = flow(["DIRECT_COST"], 1);
  const expenses = flow(["EXPENSE"], 1);
  const receita = revenueOp + otherIncome;
  const despesa = cost + expenses;
  const lucro = receita - despesa;

  const cashEnd = bal(upTo, (r) => r.type === "BANK", 1);
  const cashStart = bal(before, (r) => r.type === "BANK", 1);
  const currentAssets = cashEnd + bal(upTo, (r) => r.type === "CURRENT_ASSET", 1);
  const totalAssets = currentAssets + bal(upTo, (r) => r.type === "FIXED_ASSET", 1);
  const currentLiab = bal(upTo, (r) => r.type === "CURRENT_LIABILITY", -1);
  const longLiab = bal(upTo, (r) => r.type === "LONG_TERM_LIABILITY", -1);
  const ar = bal(upTo, (r) => r.accountId === controls.receivable, 1);
  const ap = bal(upTo, (r) => r.accountId === controls.payable, -1);
  const billed = inP.filter((r) => r.accountId === controls.receivable).reduce((s, r) => s + r.debit, 0);
  const purchased = inP.filter((r) => r.accountId === controls.payable).reduce((s, r) => s + r.credit, 0);
  const days = diffDays(to, from) + 1;

  const byAccount = new Map<string, { accountId: string; code: string; name: string; amount: number }>();
  for (const r of inP) {
    if (r.type !== "EXPENSE" && r.type !== "DIRECT_COST") continue;
    const cur = byAccount.get(r.accountId) ?? { accountId: r.accountId, code: r.code, name: r.name, amount: 0 };
    cur.amount += r.debit - r.credit;
    byAccount.set(r.accountId, cur);
  }
  const topExpenses = [...byAccount.values()].filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 5);
  const pct = (v: number | null) => (v === null ? null : v * 100);
  const daysOf = (v: number | null) => (v === null ? null : Math.round(v * days));

  return {
    values: {
      receita,
      despesa,
      lucro,
      margemBruta: pct(div(revenueOp - cost, revenueOp)),
      margemLiquida: pct(div(lucro, receita)),
      pmr: daysOf(div(ar, billed)),
      pmp: daysOf(div(ap, purchased)),
      liquidez: div(currentAssets, currentLiab),
      endividamento: pct(div(currentLiab + longLiab, totalAssets)),
      giroCaixa: div(receita, (cashStart + cashEnd) / 2),
    } as Record<Exclude<IndicatorKey, "maioresDespesas">, number | null>,
    topExpenses,
    days,
  };
}
