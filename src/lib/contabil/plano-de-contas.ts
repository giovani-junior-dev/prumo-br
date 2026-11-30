// Importação do plano de contas (spec 08): colunas e validação por linha. Funções puras.
import type { CampoCsv } from "@/lib/importar/csv";
import { TYPE_LABEL } from "@/lib/rotulos";
import { LIMITES } from "@/lib/limites";

export interface ContaImportada {
  codigo: string;
  nome: string;
  tipo: string;
  descricao: string;
  aliquota: string;
  despesas: boolean;
}

/** O que já existe no banco: tipo de cada conta (pelo código) e alíquotas pelo nome normalizado. */
export interface ContextoPlano {
  contas: Map<string, { type: string; comMovimento: boolean; sistema: boolean }>;
  aliquotas: Map<string, string>;
}

export const CAMPOS_PLANO: CampoCsv[] = [
  { chave: "codigo", apelidos: ["código", "code"], obrigatorio: true, limite: LIMITES.codigo },
  { chave: "nome", apelidos: ["name", "conta"], obrigatorio: true, limite: LIMITES.nome },
  { chave: "tipo", apelidos: ["type"], obrigatorio: true, limite: LIMITES.nome },
  { chave: "descricao", apelidos: ["descrição", "description"], limite: LIMITES.descricao },
  { chave: "aliquota", apelidos: ["alíquota", "imposto", "alíquota padrão"], limite: LIMITES.nome },
  { chave: "despesas", apelidos: ["mostrar em despesas", "despesa"], tipo: "booleano" },
];

export const normalizar = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** "Despesa", "despesa" ou "EXPENSE" → EXPENSE; desconhecido → null. */
export function lerTipoConta(s: string): string | null {
  const n = normalizar(s);
  for (const [k, v] of Object.entries(TYPE_LABEL)) if (n === normalizar(v) || n === k.toLowerCase()) return k;
  return null;
}

type Erro = { campo: string; mensagem: string };

export function validarContaImportada(c: ContaImportada, ctx: ContextoPlano, anteriores: ContaImportada[]): Erro[] {
  const erros: Erro[] = [];
  if (!/^\d+(\.\d+)*$/.test(c.codigo)) erros.push({ campo: "codigo", mensagem: "Código no formato 6.1.20." });
  else if (anteriores.some((a) => a.codigo === c.codigo)) erros.push({ campo: "codigo", mensagem: "Código repetido no arquivo." });
  const tipo = lerTipoConta(c.tipo);
  const atual = ctx.contas.get(c.codigo);
  if (!tipo) erros.push({ campo: "tipo", mensagem: `Tipo desconhecido: ${c.tipo}.` });
  else if (tipo === "BANK" && atual?.type !== "BANK") erros.push({ campo: "tipo", mensagem: "Contas bancárias são criadas em Contas bancárias." });
  else if (atual && atual.type !== tipo) {
    if (atual.sistema) erros.push({ campo: "tipo", mensagem: "Conta do sistema não muda de tipo." });
    else if (atual.comMovimento) erros.push({ campo: "tipo", mensagem: "Conta com movimento não muda de tipo." });
  }
  if (c.aliquota && !ctx.aliquotas.has(normalizar(c.aliquota))) erros.push({ campo: "aliquota", mensagem: `Alíquota não encontrada: ${c.aliquota}.` });
  return erros;
}
