// Lançamentos manuais (spec 08): filtros da lista e importação. Funções puras.
import type { Prisma } from "@prisma/client";
import { parseDate } from "./datas";
import { formatBRL } from "./dinheiro";
import type { CampoCsv, ErroCsv } from "@/lib/importar/csv";
import { LIMITES, busca } from "@/lib/limites";

type Params = Record<string, string | string[] | undefined>;
const um = (sp: Params, k: string) => {
  const v = sp[k];
  return ((Array.isArray(v) ? v[0] : v) ?? "").trim();
};

/** ?q=&de=&ate= da lista de lançamentos manuais, com o status da aba. */
export function filtroLancamentos(sp: Params, status: string | undefined): Prisma.JournalWhereInput {
  const q = busca(sp.q);
  const de = parseDate(um(sp, "de"));
  const ate = parseDate(um(sp, "ate"));
  const w: Prisma.JournalWhereInput = { sourceType: "MANUAL", status };
  if (de || ate) w.date = { ...(de ? { gte: de } : {}), ...(ate ? { lte: ate } : {}) };
  if (q)
    w.OR = [
      { number: { contains: q } },
      { narration: { contains: q } },
      { lines: { some: { description: { contains: q } } } },
      { lines: { some: { account: { code: { startsWith: q } } } } },
      { lines: { some: { account: { name: { contains: q } } } } },
    ];
  return w;
}

// ---------- Importação ----------

export interface LinhaLancamento {
  /** Número do registro no arquivo (cabeçalho = 1). */
  linha: number;
  data: Date;
  numero: string;
  historico: string;
  conta: string;
  debito: number | null;
  credito: number | null;
  contato: string;
  rastreio: string;
}

/** Contas pelo código; contatos e opções de rastreio pelo nome normalizado. */
export interface ContextoLancamentos {
  contas: Map<string, string>;
  contatos: Map<string, string>;
  rastreio: Map<string, { id: string; posicao: number }>;
}

export const CAMPOS_LANCAMENTOS: CampoCsv[] = [
  { chave: "data", obrigatorio: true, tipo: "data" },
  { chave: "numero", apelidos: ["número", "lancamento", "lançamento"], obrigatorio: true, limite: LIMITES.referencia },
  { chave: "historico", apelidos: ["histórico", "descricao", "descrição"], obrigatorio: true, limite: LIMITES.descricao },
  { chave: "conta", apelidos: ["codigo da conta", "código da conta"], obrigatorio: true, limite: LIMITES.nome },
  { chave: "debito", apelidos: ["débito"], tipo: "dinheiro" },
  { chave: "credito", apelidos: ["crédito"], tipo: "dinheiro" },
  { chave: "contato", limite: LIMITES.nome },
  { chave: "rastreio", apelidos: ["centro de custo"], limite: LIMITES.nome },
];

export const normalizarNome = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

type Erro = { campo: string; mensagem: string };

export function validarLinhaLancamento(l: LinhaLancamento, ctx: ContextoLancamentos): Erro[] {
  const erros: Erro[] = [];
  if (!ctx.contas.has(l.conta)) erros.push({ campo: "conta", mensagem: `Conta não encontrada: ${l.conta}.` });
  const d = l.debito ?? 0;
  const c = l.credito ?? 0;
  if (d < 0 || c < 0) erros.push({ campo: "debito", mensagem: "Valores não podem ser negativos." });
  else if (d && c) erros.push({ campo: "debito", mensagem: "Informe débito ou crédito, não os dois." });
  else if (!d && !c) erros.push({ campo: "debito", mensagem: "Informe o débito ou o crédito." });
  if (l.contato && !ctx.contatos.has(normalizarNome(l.contato))) erros.push({ campo: "contato", mensagem: `Contato não encontrado: ${l.contato}.` });
  if (l.rastreio && !ctx.rastreio.has(normalizarNome(l.rastreio))) erros.push({ campo: "rastreio", mensagem: `Opção de rastreio não encontrada: ${l.rastreio}.` });
  return erros;
}

export interface GrupoLancamento {
  numero: string;
  data: Date;
  historico: string;
  linhas: LinhaLancamento[];
}

/** Junta as linhas pelo número (na ordem do arquivo). Grupo que não fecha, com datas diferentes ou com uma linha só é erro. */
export function agruparLancamentos(linhas: LinhaLancamento[]): { grupos: GrupoLancamento[]; erros: ErroCsv[] } {
  const mapa = new Map<string, LinhaLancamento[]>();
  for (const l of linhas) mapa.set(l.numero, [...(mapa.get(l.numero) ?? []), l]);
  const grupos: GrupoLancamento[] = [];
  const erros: ErroCsv[] = [];
  for (const [numero, ls] of mapa) {
    const primeira = ls[0].linha;
    if (ls.length < 2) {
      erros.push({ linha: primeira, campo: "numero", mensagem: `O lançamento ${numero} precisa de pelo menos duas linhas.` });
      continue;
    }
    if (ls.some((l) => l.data.getTime() !== ls[0].data.getTime())) {
      erros.push({ linha: primeira, campo: "data", mensagem: `O lançamento ${numero} tem datas diferentes.` });
      continue;
    }
    const d = ls.reduce((s, l) => s + (l.debito ?? 0), 0);
    const c = ls.reduce((s, l) => s + (l.credito ?? 0), 0);
    if (d !== c) {
      erros.push({ linha: primeira, campo: "numero", mensagem: `O lançamento ${numero} não fecha: débito ${formatBRL(d)}, crédito ${formatBRL(c)}.` });
      continue;
    }
    grupos.push({ numero, data: ls[0].data, historico: ls[0].historico, linhas: ls });
  }
  return { grupos, erros };
}
