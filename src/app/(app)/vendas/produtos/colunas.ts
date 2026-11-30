// Colunas opcionais da lista de produtos (menu Colunas). Módulo comum: usado pela página e pela tabela.

export type ColunaProduto = "categoria" | "custo" | "venda" | "quantidade" | "status";

export const COLUNAS_PRODUTOS: { chave: ColunaProduto; rotulo: string }[] = [
  { chave: "categoria", rotulo: "Categoria" },
  { chave: "custo", rotulo: "Preço de custo" },
  { chave: "venda", rotulo: "Preço de venda" },
  { chave: "quantidade", rotulo: "Qtd. em estoque" },
  { chave: "status", rotulo: "Status" },
];
export const COLUNAS_PADRAO: string[] = COLUNAS_PRODUTOS.map((c) => c.chave);
