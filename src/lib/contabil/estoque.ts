// Estoque: saldo corrente, custo médio, efeito contábil do ajuste e leitura da contagem por CSV.
// Funções puras; quem grava é src/lib/servicos/estoque.ts.
import type { PostingLine } from "./razao";
import { importar, type CampoCsv, type ErroCsv } from "@/lib/importar/csv";
import { LIMITES } from "@/lib/limites";

/** Quantidade com até 4 casas, para não acumular erro de ponto flutuante. */
export const arredondarQtd = (q: number) => Math.round(q * 10_000) / 10_000;

/** Saldo depois de cada movimento, na ordem recebida (o mais antigo primeiro). */
export function saldoCorrente<T extends { quantity: number }>(movimentos: T[], inicial = 0): (T & { saldo: number })[] {
  let saldo = inicial;
  return movimentos.map((m) => {
    saldo = arredondarQtd(saldo + m.quantity);
    return { ...m, saldo };
  });
}

export interface MovimentoCusto {
  quantity: number;
  unitCost: number;
}

/**
 * Custo médio ponderado das entradas (quantidade positiva) com custo informado, em centavos.
 * Sem entrada com custo, devolve null (quem chama usa o preço de custo do item).
 */
export function custoMedio(movimentos: MovimentoCusto[]): number | null {
  let qtd = 0;
  let valor = 0;
  for (const m of movimentos) {
    if (m.quantity <= 0 || m.unitCost <= 0) continue;
    qtd += m.quantity;
    valor += m.quantity * m.unitCost;
  }
  return qtd > 0 ? Math.round(valor / qtd) : null;
}

export interface LinhaAjuste {
  quantityBefore: number;
  quantityAfter: number;
  unitCost: number;
  description?: string;
}

/** Valor da diferença da linha, em centavos: (contada − atual) × custo. */
export const valorAjuste = (l: LinhaAjuste) => Math.round(arredondarQtd(l.quantityAfter - l.quantityBefore) * l.unitCost);

/**
 * Lançamento do ajuste: por item, aumento debita Estoque e credita Ajustes de estoque; redução o inverso.
 * Linha sem diferença (ou sem custo) não gera partida.
 */
export function efeitoAjuste(linhas: LinhaAjuste[], contas: { estoque: string; ajustes: string }): PostingLine[] {
  const out: PostingLine[] = [];
  for (const l of linhas) {
    const v = valorAjuste(l);
    if (v === 0) continue;
    const description = l.description ?? "";
    out.push(
      { accountId: contas.estoque, debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0, description },
      { accountId: contas.ajustes, debit: v < 0 ? -v : 0, credit: v > 0 ? v : 0, description },
    );
  }
  return out;
}

export interface Contagem {
  codigo: string;
  quantidade: number;
  custo: number | null;
}

export const CAMPOS_CONTAGEM: CampoCsv[] = [
  { chave: "codigo", apelidos: ["código", "sku", "item"], obrigatorio: true, limite: LIMITES.codigo },
  { chave: "quantidade", apelidos: ["quantidade contada", "contada", "qtd"], obrigatorio: true, tipo: "numero" },
  { chave: "custo", apelidos: ["custo unitário", "custo unitario", "preço de custo"], tipo: "dinheiro" },
];

/**
 * Lê a contagem (código; quantidade contada; custo opcional) e confere com os itens da grade.
 * Código desconhecido, quantidade negativa ou código repetido viram erro na linha.
 */
export function lerContagem(texto: string, codigos: string[]): { contagem: Contagem[]; erros: ErroCsv[] } {
  const conhecidos = new Set(codigos.map((c) => c.toUpperCase()));
  const { validas, erros } = importar<Contagem>(texto, {
    campos: CAMPOS_CONTAGEM,
    validar: (l, _linha, anteriores) => {
      const codigo = l.codigo.toUpperCase();
      if (!conhecidos.has(codigo)) return { campo: "codigo", mensagem: `Item ${l.codigo} não está na grade (só itens com controle de estoque).` };
      if (l.quantidade < 0) return { campo: "quantidade", mensagem: "Quantidade contada não pode ser negativa." };
      if (l.custo !== null && l.custo < 0) return { campo: "custo", mensagem: "Custo não pode ser negativo." };
      if (anteriores.some((a) => a.codigo.toUpperCase() === codigo)) return { campo: "codigo", mensagem: `Item ${l.codigo} repetido no arquivo.` };
      return null;
    },
  });
  return { contagem: validas.map((c) => ({ ...c, codigo: c.codigo.toUpperCase() })), erros };
}
