import type { Metadata } from "next";
import { exigirEscrita } from "@/lib/permissoes";
import { PageHeader, Page } from "@/components/ui/misc";
import { Importador, type CampoImportador } from "@/components/importar/importador";
import { confirmarContas, previaContas } from "@/app/acoes/compras";

export const metadata: Metadata = { title: "Importar contas a pagar" };

const CAMPOS: CampoImportador[] = [
  { chave: "numero", rotulo: "Número" },
  { chave: "contato", rotulo: "Fornecedor (nome ou CPF/CNPJ)", obrigatorio: true },
  { chave: "emissao", rotulo: "Emissão", obrigatorio: true, tipo: "data" },
  { chave: "vencimento", rotulo: "Vencimento", tipo: "data" },
  { chave: "referencia", rotulo: "Referência" },
  { chave: "item", rotulo: "Item" },
  { chave: "descricao", rotulo: "Descrição" },
  { chave: "quantidade", rotulo: "Quantidade", tipo: "numero" },
  { chave: "preco", rotulo: "Preço", tipo: "dinheiro" },
  { chave: "desconto", rotulo: "Desconto %", tipo: "numero" },
  { chave: "conta", rotulo: "Conta" },
  { chave: "aliquota", rotulo: "Alíquota" },
  { chave: "rastreio1", rotulo: "Rastreio 1" },
  { chave: "rastreio2", rotulo: "Rastreio 2" },
  { chave: "moeda", rotulo: "Moeda" },
];

export default async function ImportarContas() {
  await exigirEscrita("/compras/contas");
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Compras", href: "/compras" },
          { label: "Contas a pagar", href: "/compras/contas" },
        ]}
        title="Importar contas a pagar"
      />
      <Page className="space-y-3">
        <p className="max-w-3xl text-[13px] text-slate-600">
          Uma linha do arquivo por linha de conta a pagar. Linhas com o mesmo número formam uma conta; linha sem número vira uma conta com o próximo número da sequência. Fornecedor que não existe é criado. Conta contábil pelo código (ex.: 6.1.99), alíquota e opções de rastreio pelo nome.
        </p>
        <Importador
          titulo="Arquivo de contas a pagar"
          campos={CAMPOS}
          extras={[{ chave: "contatoNovo", rotulo: "Fornecedor novo", tipo: "booleano" }]}
          escolha={{
            nome: "status",
            rotulo: "Gravar como",
            opcoes: [
              { valor: "rascunho", rotulo: "Rascunho" },
              { valor: "aprovada", rotulo: "Aprovada (lança no razão)" },
            ],
          }}
          nomeModelo="modelo-contas-a-pagar.csv"
          previa={previaContas}
          confirmar={confirmarContas}
        />
      </Page>
    </>
  );
}
