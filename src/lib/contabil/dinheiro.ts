// Valores monetários são sempre inteiros em centavos.

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const num = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** R$ 1.234,56 */
export function formatBRL(cents: number | null | undefined): string {
  return brl.format((cents ?? 0) / 100).replace(/ /g, " ");
}

/** 1.234,56 (sem símbolo, para tabelas densas) */
export function formatNum(cents: number | null | undefined): string {
  return num.format((cents ?? 0) / 100);
}

/** Valor compacto para eixos de gráfico: 1,2 mil, 3,4 mi */
export function formatCompact(cents: number): string {
  const v = cents / 100;
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  if (abs >= 1_000) return `${(v / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return v.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
}

/**
 * Converte texto digitado em centavos. Aceita "1.234,56", "1234,56", "1234.56", "R$ 10".
 * Retorna null quando não é número.
 */
export function parseBRL(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") return Number.isFinite(input) ? Math.round(input * 100) : null;
  let s = input.replace(/R\$|\s/g, "").trim();
  if (!s) return null;
  const neg = s.startsWith("-") || (s.startsWith("(") && s.endsWith(")"));
  s = s.replace(/[()\-+]/g, "");
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastComma > lastDot) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > -1 && lastComma > -1) {
    s = s.replace(/,/g, "");
  } else if (lastDot > -1) {
    // "1.234" com 3 casas após o ponto é milhar no padrão brasileiro
    const parts = s.split(".");
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) s = s.replace(/\./g, "");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return neg ? -cents : cents;
}

/** Arredondamento bancário-neutro (meio para cima) em centavos. */
export function roundCents(v: number): number {
  return Math.sign(v) * Math.round(Math.abs(v) + 1e-9);
}

export function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
