import { roundCents, sum } from "./dinheiro";

export type TaxMode = "EXCLUSIVE" | "INCLUSIVE" | "NONE";

export interface TaxComponentInput {
  name: string;
  rate: number; // percentual
}

export interface TaxRateInput {
  id: string;
  name: string;
  components: TaxComponentInput[];
}

export interface LineInput {
  quantity: number;
  unitPrice: number; // centavos
  discountPct?: number;
  taxRateId?: string | null;
  accountId?: string | null;
}

export interface LineResult {
  /** Valor da linha como aparece no documento (líquido em EXCLUSIVE, bruto em INCLUSIVE). */
  lineAmount: number;
  /** Valor sem imposto. */
  net: number;
  taxAmount: number;
  /** Imposto por componente, na ordem dos componentes da alíquota. */
  taxByComponent: { name: string; rate: number; amount: number }[];
}

export interface TaxBreakdown {
  taxRateId: string;
  name: string;
  rate: number;
  amount: number;
}

export interface DocumentTotals {
  lines: LineResult[];
  subtotal: number;
  taxTotal: number;
  total: number;
  taxes: TaxBreakdown[];
}

export function totalRate(rate: TaxRateInput | undefined | null): number {
  if (!rate) return 0;
  return sum(rate.components.map((c) => c.rate));
}

/** Valor da linha antes de imposto: quantidade × preço − desconto. */
export function grossLineAmount(line: LineInput): number {
  const raw = line.quantity * line.unitPrice;
  const disc = line.discountPct ? raw * (line.discountPct / 100) : 0;
  return roundCents(raw - disc);
}

/** Divide um imposto total entre componentes, proporcional às alíquotas, sem perder centavos. */
function splitTax(total: number, components: TaxComponentInput[]): number[] {
  const r = sum(components.map((c) => c.rate));
  if (r === 0 || components.length === 0) return components.map(() => 0);
  const parts = components.map((c) => Math.floor((total * c.rate) / r));
  let rest = total - sum(parts);
  for (let i = 0; rest > 0; i = (i + 1) % parts.length, rest--) parts[i]++;
  return parts;
}

export function computeLine(line: LineInput, mode: TaxMode, rate?: TaxRateInput | null): LineResult {
  const amount = grossLineAmount(line);
  const components = mode === "NONE" || !rate ? [] : rate.components;
  const r = sum(components.map((c) => c.rate)) / 100;
  if (components.length === 0 || r === 0) {
    return { lineAmount: amount, net: amount, taxAmount: 0, taxByComponent: [] };
  }
  if (mode === "INCLUSIVE") {
    const tax = roundCents(amount - amount / (1 + r));
    const parts = splitTax(tax, components);
    return {
      lineAmount: amount,
      net: amount - tax,
      taxAmount: tax,
      taxByComponent: components.map((c, i) => ({ name: c.name, rate: c.rate, amount: parts[i] })),
    };
  }
  // EXCLUSIVE: cada componente calculado sobre o líquido
  const parts = components.map((c) => roundCents((amount * c.rate) / 100));
  return {
    lineAmount: amount,
    net: amount,
    taxAmount: sum(parts),
    taxByComponent: components.map((c, i) => ({ name: c.name, rate: c.rate, amount: parts[i] })),
  };
}

export function computeTotals(
  lines: LineInput[],
  mode: TaxMode,
  rates: TaxRateInput[],
): DocumentTotals {
  const byId = new Map(rates.map((r) => [r.id, r]));
  const results = lines.map((l) => computeLine(l, mode, l.taxRateId ? byId.get(l.taxRateId) : null));
  const taxMap = new Map<string, TaxBreakdown>();
  results.forEach((res, i) => {
    const rid = lines[i].taxRateId;
    if (!rid) return;
    res.taxByComponent.forEach((c) => {
      const key = `${c.name}|${c.rate}`;
      const cur = taxMap.get(key) ?? { taxRateId: rid, name: c.name, rate: c.rate, amount: 0 };
      cur.amount += c.amount;
      taxMap.set(key, cur);
    });
  });
  const taxTotal = sum(results.map((r) => r.taxAmount));
  const subtotal = sum(results.map((r) => r.lineAmount));
  const total = mode === "INCLUSIVE" ? subtotal : subtotal + taxTotal;
  return {
    lines: results,
    subtotal,
    taxTotal,
    total,
    taxes: [...taxMap.values()].filter((t) => t.amount !== 0),
  };
}
