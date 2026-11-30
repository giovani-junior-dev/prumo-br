// Regras da tabela de relatórios: seções recolhíveis, colunas de comparação e chave da nota.
import type { Report, ReportRow } from "@/lib/servicos/relatorios";
import type { IndicatorKind } from "@/lib/contabil/indicadores";
import { formatBRL } from "@/lib/contabil/dinheiro";

/** Para cada linha, o índice da seção que a recolhe; -1 = sempre visível (títulos, totais, linhas soltas). */
export function sectionOf(rows: ReportRow[]): number[] {
  let current = -1;
  return rows.map((r, i) => {
    if (r.kind === "section") {
      current = i;
      return -1;
    }
    if (r.kind === "line" && current >= 0) return current;
    current = -1;
    return -1;
  });
}

export function formatPct(v: number): string {
  return `${v.toFixed(1).replace(".", ",")}%`;
}

/** Valor de um indicador no formato do tipo dele (tela de indicadores e cartão do painel). */
export function formatarIndicador(kind: IndicatorKind, v: number | null): string {
  if (v === null) return "—";
  if (kind === "money") return formatBRL(v);
  if (kind === "pct") return formatPct(v);
  const virgula = v.toFixed(2).replace(".", ",");
  if (kind === "days") return `${v} dias`;
  if (kind === "times") return `${virgula} vezes`;
  return virgula;
}

/** Com duas ou mais colunas de valor, acrescenta a variação da primeira sobre a segunda, em valor e %. */
export function withComparison(r: Report): Report {
  const numeric = r.columns.map((_, i) => r.rows.some((x) => typeof x.cells[i] === "number"));
  const valueCols = numeric.map((n, i) => (n ? i : -1)).filter((i) => i >= 0);
  if (valueCols.length < 2) return r;
  const [a, b] = valueCols;
  return {
    ...r,
    columns: [...r.columns, "Variação", "Var. %"],
    rows: r.rows.map((x) => {
      const cur = x.cells[a];
      const prev = x.cells[b];
      if (typeof cur !== "number" || typeof prev !== "number") return { ...x, cells: [...x.cells, null, null] };
      const diff = cur - prev;
      return { ...x, cells: [...x.cells, diff, prev ? formatPct((diff / Math.abs(prev)) * 100) : "—"] };
    }),
  };
}

/** Chave do período onde a nota fica guardada. */
export function noteKey(p: { inicio?: string; fim?: string; data?: string }): string {
  if (p.inicio || p.fim) return `${p.inicio ?? ""}..${p.fim ?? ""}`;
  return p.data || "padrao";
}
