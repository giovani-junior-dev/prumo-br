// Painel configurável (spec 12, I10/X24): catálogo de cartões, ordem padrão e edição da ordem.
export type CartaoDef = { id: string; titulo: string; padrao: boolean };
export type ItemPainel = { id: string; visivel: boolean };
export type OperacaoPainel = "subir" | "descer" | "esconder" | "mostrar";

export const OPERACOES: OperacaoPainel[] = ["subir", "descer", "esconder", "mostrar"];

/** Cartões fixos na ordem padrão (depois das contas bancárias). `padrao` = visível sem preferência. */
export const CARTOES_FIXOS: CartaoDef[] = [
  { id: "faturas", titulo: "Faturas a receber", padrao: true },
  { id: "contas", titulo: "Contas a pagar", padrao: true },
  { id: "tarefas", titulo: "Tarefas", padrao: true },
  { id: "recebimentos", titulo: "Recebimentos recentes", padrao: true },
  { id: "entradas-saidas", titulo: "Entradas e saídas", padrao: true },
  { id: "lucro", titulo: "Lucro ou prejuízo", padrao: true },
  { id: "despesas-revisar", titulo: "Despesas para revisar", padrao: true },
  { id: "observacao", titulo: "Contas em observação", padrao: true },
  // Novos da spec 12: começam escondidos para o início continuar leve; cada um mostra quando quiser.
  { id: "fluxo-30", titulo: "Fluxo de caixa 30 dias", padrao: false },
  { id: "indicadores", titulo: "Indicadores", padrao: false },
  { id: "orcamento", titulo: "Orçamento × realizado", padrao: false },
  { id: "faturaveis", titulo: "Despesas faturáveis", padrao: false },
];

export const PREFIXO_BANCO = "banco:";

/** Catálogo completo: um cartão por conta bancária ativa, depois os fixos. */
export function catalogo(bancos: { id: string; nome: string }[]): CartaoDef[] {
  return [...bancos.map((b) => ({ id: `${PREFIXO_BANCO}${b.id}`, titulo: b.nome, padrao: true })), ...CARTOES_FIXOS];
}

/**
 * Painel do usuário: a ordem guardada (sem cartões que saíram do catálogo nem repetidos),
 * depois os cartões do catálogo que a preferência não conhece, com a visibilidade padrão.
 */
export function montarPainel(cat: CartaoDef[], salvo: ItemPainel[] | null): ItemPainel[] {
  const existe = new Set(cat.map((c) => c.id));
  const vistos = new Set<string>();
  const itens: ItemPainel[] = [];
  for (const i of salvo ?? []) {
    if (!existe.has(i.id) || vistos.has(i.id)) continue;
    vistos.add(i.id);
    itens.push({ id: i.id, visivel: i.visivel });
  }
  for (const c of cat) if (!vistos.has(c.id)) itens.push({ id: c.id, visivel: c.padrao });
  return itens;
}

/** Subir/descer troca com o vizinho; esconder/mostrar muda a visibilidade. Devolve lista nova. */
export function aplicarOperacao(itens: ItemPainel[], op: OperacaoPainel, id: string): ItemPainel[] {
  const i = itens.findIndex((x) => x.id === id);
  if (i < 0) throw new Error("Cartão não encontrado.");
  const novo = itens.map((x) => ({ ...x }));
  if (op === "esconder" || op === "mostrar") {
    novo[i].visivel = op === "mostrar";
    return novo;
  }
  const j = op === "subir" ? i - 1 : i + 1;
  if (j < 0 || j >= novo.length) return novo;
  [novo[i], novo[j]] = [novo[j], novo[i]];
  return novo;
}

/** Preferência guardada (JSON); valor ausente ou fora do formato vale como sem preferência. */
export function lerPreferencia(valor: string | null | undefined): ItemPainel[] | null {
  if (!valor) return null;
  let v: unknown;
  try {
    v = JSON.parse(valor);
  } catch {
    return null;
  }
  if (!Array.isArray(v)) return null;
  return v.flatMap((x) => (x && typeof x === "object" && typeof x.id === "string" && typeof x.visivel === "boolean" ? [{ id: x.id, visivel: x.visivel }] : []));
}

// Cartões novos que leem relatórios da spec 11.
import type { ReportRow } from "@/lib/servicos/relatorios";
import { MONTHS } from "@/lib/contabil/orcamento-grade";

/** Orçado e realizado acumulados por seção, a partir das linhas do relatório de variação do orçamento. */
export function resumoOrcamento(rows: ReportRow[]): { secao: string; orcado: number; realizado: number }[] {
  const out: { secao: string; orcado: number; realizado: number }[] = [];
  for (const r of rows) {
    if (r.kind === "section") out.push({ secao: String(r.cells[0]), orcado: 0, realizado: 0 });
    else if (r.kind === "line" && out.length) {
      const s = out[out.length - 1];
      s.orcado += Number(r.cells[5]) || 0;
      s.realizado += Number(r.cells[6]) || 0;
    }
  }
  return out;
}

/** Carga de dados do painel e os cartões que a usam. `"banco:*"` casa qualquer cartão de conta bancária. */
export type Carga = { para: string[]; carregar: () => Promise<unknown> };
type Resultado<T extends Record<string, Carga>> = { [K in keyof T]: Awaited<ReturnType<T[K]["carregar"]>> | null };

/** Roda, em paralelo, só as cargas de algum cartão visível; as outras voltam null sem consultar nada. */
export async function carregarVisiveis<T extends Record<string, Carga>>(visiveis: string[], cargas: T): Promise<Resultado<T>> {
  const visivel = (alvo: string) => (alvo.endsWith("*") ? visiveis.some((v) => v.startsWith(alvo.slice(0, -1))) : visiveis.includes(alvo));
  const chaves = Object.keys(cargas) as (keyof T)[];
  const valores = await Promise.all(chaves.map((k) => (cargas[k].para.some(visivel) ? cargas[k].carregar() : null)));
  return Object.fromEntries(chaves.map((k, i) => [k, valores[i]])) as Resultado<T>;
}

/**
 * Período do cartão Orçamento × realizado: no ano atual, de janeiro até o mês de hoje (o realizado vai até hoje);
 * em orçamento de outro ano, o ano inteiro. O rótulo leva o ano do orçamento.
 */
export function periodoDoOrcamento(ano: number, hoje: Date): { mes: number; rotulo: string } {
  const atual = ano === hoje.getUTCFullYear();
  const mes = atual ? hoje.getUTCMonth() + 1 : 12;
  return { mes, rotulo: `jan a ${MONTHS[mes - 1]}/${ano} · ${atual ? "até hoje" : "ano inteiro"}` };
}
