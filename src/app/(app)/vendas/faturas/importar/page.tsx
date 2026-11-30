import type { Metadata } from "next";
import { exigirEscrita } from "@/lib/permissoes";
import { PageHeader, Page } from "@/components/ui/misc";
import { Importador, type CampoImportador } from "@/components/importar/importador";
import { confirmarFaturas, previaFaturas } from "@/app/acoes/vendas";

export const metadata: Metadata = { title: "Importar faturas" };

const CAMPOS: CampoImportador[] = [
  { chave: "numero", rotulo: "Número" },
  { chave: "contato", rotulo: "Contato (nome ou CPF/CNPJ)", obrigatorio: true },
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

export default async function ImportarFaturas() {
  await exigirEscrita("/vendas/faturas");
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Vendas", href: "/vendas" },
          { label: "Faturas", href: "/vendas/faturas" },
        ]}
        title="Importar faturas"
      />
      <Page className="space-y-3">
        <p className="max-w-3xl text-[13px] text-slate-600">
          Uma linha do arquivo por linha de fatura. Linhas com o mesmo número formam uma fatura; linha sem número vira uma fatura com o próximo número da sequência. Contato que não existe é criado como cliente. Conta pelo código (ex.: 4.1.01), alíquota e opções de rastreio pelo nome.
        </p>
        <Importador
          titulo="Arquivo de faturas"
          campos={CAMPOS}
          extras={[{ chave: "contatoNovo", rotulo: "Contato novo", tipo: "booleano" }]}
          escolha={{
            nome: "status",
            rotulo: "Gravar como",
            opcoes: [
              { valor: "rascunho", rotulo: "Rascunho" },
              { valor: "aprovada", rotulo: "Aprovada (lança no razão)" },
            ],
          }}
          nomeModelo="modelo-faturas.csv"
          previa={previaFaturas}
          confirmar={confirmarFaturas}
        />
      </Page>
    </>
  );
}
