// Regras puras de despesas (spec 07): análise por conta, pessoa, mês ou projeto [CP16] e margem do
// repasse de despesas faturáveis ao cliente [CP18].
import { campoCsv } from "./csv";

export type Dimensao = "conta" | "pessoa" | "mes" | "projeto";

export const ROTULO_DIMENSAO: Record<Dimensao, string> = { conta: "Conta", pessoa: "Pessoa", mes: "Mês", projeto: "Projeto" };

export interface DespesaAnalise {
  amount: number;
  conta: string;
  pessoa: string;
  data: Date;
  projeto: string;
}

export interface Grupo {
  chave: string;
  total: number;
  quantidade: number;
  filhos: Grupo[];
}

const mesDe = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
const ordemDoMes = (chave: string) => {
  const [m, a] = chave.split("/");
  return Number(a) * 100 + Number(m);
};

function chaveDe(d: DespesaAnalise, dim: Dimensao): string {
  if (dim === "mes") return mesDe(d.data);
  if (dim === "projeto") return d.projeto || "Sem projeto";
  if (dim === "pessoa") return d.pessoa || "Sem pessoa";
  return d.conta || "Sem conta";
}

function agrupar(ds: DespesaAnalise[], niveis: Dimensao[]): Grupo[] {
  if (!niveis.length) return [];
  const [dim, ...resto] = niveis;
  const mapa = new Map<string, DespesaAnalise[]>();
  for (const d of ds) {
    const k = chaveDe(d, dim);
    mapa.set(k, [...(mapa.get(k) ?? []), d]);
  }
  const grupos = [...mapa.entries()].map(([chave, itens]) => ({ chave, total: itens.reduce((s, i) => s + i.amount, 0), quantidade: itens.length, filhos: agrupar(itens, resto) }));
  return dim === "mes" ? grupos.sort((a, b) => ordemDoMes(a.chave) - ordemDoMes(b.chave)) : grupos.sort((a, b) => b.total - a.total || a.chave.localeCompare(b.chave, "pt-BR"));
}

/** Tabela dinâmica simples: até 2 níveis; mês em ordem do calendário, os outros do maior para o menor. */
export function agruparDespesas(ds: DespesaAnalise[], niveis: Dimensao[]): { grupos: Grupo[]; total: number; quantidade: number } {
  return { grupos: agrupar(ds, niveis.slice(0, 2)), total: ds.reduce((s, d) => s + d.amount, 0), quantidade: ds.length };
}

const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/** CSV da análise: uma linha por grupo do último nível, com a linha de total no fim. */
export function csvAnalise(r: { grupos: Grupo[]; total: number; quantidade: number }, niveis: Dimensao[]): string {
  const n = niveis.slice(0, 2);
  const linhas = [[...n.map((d) => ROTULO_DIMENSAO[d]), "Quantidade", "Total"].join(";")];
  const andar = (gs: Grupo[], prefixo: string[]) => {
    for (const g of gs) {
      if (g.filhos.length) andar(g.filhos, [...prefixo, g.chave]);
      else linhas.push([...prefixo, g.chave].map(campoCsv).concat([String(g.quantidade), reais(g.total)]).join(";"));
    }
  };
  andar(r.grupos, []);
  linhas.push(["Total", ...n.slice(1).map(() => ""), String(r.quantidade), reais(r.total)].join(";"));
  return linhas.join("\r\n") + "\r\n";
}

/** Valor repassado ao cliente com a margem (%), arredondado ao centavo para baixo. */
export function precoComMargem(valor: number, margem: number): number {
  if (!Number.isFinite(margem) || margem < 0 || margem > 1000) throw new Error("Margem deve ficar entre 0% e 1000%.");
  return Math.floor((valor * (100 + margem)) / 100 + 1e-9);
}
