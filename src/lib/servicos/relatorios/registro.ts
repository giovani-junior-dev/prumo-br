// Registro dos relatórios da spec 11. Cada grupo fica num arquivo e entra aqui.
import type { Report } from "@/lib/servicos/relatorios";
import { CONTABEIS } from "./contabeis";
import { VENDAS_COMPRAS } from "./vendas-compras";
import { BANCO_ESTOQUE } from "./banco-estoque";
import { ORCAMENTO } from "./orcamento";
import { APURACAO } from "./reforma"; // fiscal-reforma

/** Filtros que a página genérica mostra para o relatório. */
export type FilterKind = "periodo" | "data" | "comparar" | "regime" | "banco" | "banco-um" | "dias" | "limite" | "origem" | "status-doc" | "status-despesa" | "agrupar-despesa" | "orcamento" | "mes" | "rastreio" | "cliente";

export interface ReportDef {
  slug: string;
  title: string;
  category: string;
  description: string;
  filters: FilterKind[];
  build: (p: Record<string, string>) => Promise<Report>;
}

export const REPORTS_11: ReportDef[] = [...CONTABEIS, ...VENDAS_COMPRAS, ...BANCO_ESTOQUE, ...ORCAMENTO, ...APURACAO];

/** Telas próprias (não passam pela página genérica) que aparecem na lista de relatórios. */
export const REPORT_PAGES_11: { slug: string; title: string; category: string; description: string }[] = [
  { slug: "orcamentos", title: "Orçamentos", category: "Orçamento", description: "Gestor de orçamentos: grade conta × mês, preencher do realizado, repetir valores, importar e exportar CSV." },
  { slug: "indicadores", title: "Indicadores", category: "Desempenho financeiro", description: "Painel com as métricas escolhidas: margens, prazos médios, liquidez, endividamento, giro de caixa e maiores despesas, comparados com o ano anterior." },
  { slug: "personalizados", title: "Relatórios personalizados", category: "Personalizados", description: "Relatórios salvos com filtros e layout próprio: rascunhos, publicados para todos e arquivados." },
  { slug: "agendados", title: "Envios agendados", category: "Personalizados", description: "Relatórios gerados em PDF ou CSV e enviados por e-mail na frequência escolhida." },
];

export function findReport11(slug: string): ReportDef | undefined {
  return REPORTS_11.find((r) => r.slug === slug);
}
