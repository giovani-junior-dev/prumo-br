// Colunas do editor de documentos [V14]: quais aparecem. Escondida não muda o valor da linha
// (continua o padrão: conta padrão, alíquota da conta...). Preferência por usuário em
// UserPreference "editor:colunas" (lista JSON das colunas visíveis).

export const CHAVE_COLUNAS_EDITOR = "editor:colunas";

export const COLUNAS_EDITOR = [
  { chave: "item", rotulo: "Item", fixa: false },
  { chave: "descricao", rotulo: "Descrição", fixa: true },
  { chave: "quantidade", rotulo: "Quantidade", fixa: true },
  { chave: "preco", rotulo: "Preço", fixa: true },
  { chave: "desconto", rotulo: "Desconto", fixa: false },
  { chave: "conta", rotulo: "Conta", fixa: false },
  { chave: "aliquota", rotulo: "Alíquota", fixa: false },
  { chave: "imposto", rotulo: "Imposto", fixa: false },
  { chave: "projeto", rotulo: "Projeto", fixa: false },
  { chave: "rastreio1", rotulo: "Rastreio 1", fixa: false },
  { chave: "rastreio2", rotulo: "Rastreio 2", fixa: false },
] as const;

export type ColunaEditor = (typeof COLUNAS_EDITOR)[number]["chave"];

/** Colunas visíveis, na ordem do editor: as fixas sempre; das outras, as salvas (sem preferência, todas). */
export function colunasVisiveis(salvas: unknown): ColunaEditor[] {
  if (!Array.isArray(salvas)) return COLUNAS_EDITOR.map((c) => c.chave);
  return COLUNAS_EDITOR.filter((c) => c.fixa || salvas.includes(c.chave)).map((c) => c.chave);
}
