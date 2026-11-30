import type { Metadata } from "next";
import { exigirEscrita } from "@/lib/permissoes";
import { CAMPOS_PRODUTO } from "@/lib/servicos/produtos";
import { importarProdutos, previaProdutos } from "@/app/acoes/produtos";
import { PageHeader, Page } from "@/components/ui/misc";
import { Importador } from "@/components/importar/importador";

export const metadata: Metadata = { title: "Importar produtos" };

export default async function ImportarProdutos() {
  await exigirEscrita("/vendas/produtos");
  return (
    <>
      <PageHeader crumbs={[{ label: "Produtos e serviços", href: "/vendas/produtos" }]} title="Importar produtos" />
      <Page narrow>
        <div className="mb-4 max-w-3xl space-y-1 text-[13px] text-slate-600">
          <p>O código é a chave: se já existe, o item é atualizado (coluna vazia mantém o valor atual); se não existe, o item é criado.</p>
          <p>
            Categoria que não existe é criada. Contas pelo código do plano de contas (ex.: 4.1.02) e alíquota pelo nome. Quantidade inicial só vale para item novo com
            controle de estoque (rastreado = sim) e entra como movimento de saldo inicial; para itens já cadastrados, use o ajuste de estoque.
          </p>
        </div>
        <Importador
          titulo="Produtos e serviços"
          nomeModelo="modelo-produtos.csv"
          campos={CAMPOS_PRODUTO.map((c) => ({ chave: c.chave, rotulo: c.rotulo, obrigatorio: c.obrigatorio, tipo: c.tipo }))}
          previa={previaProdutos}
          confirmar={importarProdutos}
        />
      </Page>
    </>
  );
}
