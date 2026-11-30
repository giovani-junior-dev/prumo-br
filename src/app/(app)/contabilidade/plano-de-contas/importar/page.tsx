import type { Metadata } from "next";
import { exigirAdmin } from "@/lib/permissoes";
import { PageHeader, Page } from "@/components/ui/misc";
import { Importador, type CampoImportador } from "@/components/importar/importador";
import { confirmarPlanoDeContas, previaPlanoDeContas } from "@/app/acoes/contabilidade";
import { TYPE_LABEL } from "@/lib/rotulos";

export const metadata: Metadata = { title: "Importar plano de contas" };

const CAMPOS: CampoImportador[] = [
  { chave: "codigo", rotulo: "Código", obrigatorio: true },
  { chave: "nome", rotulo: "Nome", obrigatorio: true },
  { chave: "tipo", rotulo: "Tipo", obrigatorio: true },
  { chave: "descricao", rotulo: "Descrição" },
  { chave: "aliquota", rotulo: "Alíquota" },
  { chave: "despesas", rotulo: "Mostrar em despesas", tipo: "booleano" },
];

export default async function ImportarPlano() {
  await exigirAdmin("/contabilidade/plano-de-contas");
  return (
    <>
      <PageHeader crumbs={[{ label: "Plano de contas", href: "/contabilidade/plano-de-contas" }]} title="Importar plano de contas" />
      <Page narrow className="space-y-3">
        <p className="text-[13px] text-slate-600">
          O código é a chave: conta que já existe é atualizada, código novo cria a conta. Tipos aceitos: {Object.values(TYPE_LABEL).filter((t) => t !== "Banco").join(", ")}. Conta com movimento ou do sistema não muda de tipo. A alíquota é pelo nome cadastrado em Impostos.
        </p>
        <Importador titulo="Plano de contas" campos={CAMPOS} nomeModelo="plano-de-contas.csv" previa={previaPlanoDeContas} confirmar={confirmarPlanoDeContas} />
      </Page>
    </>
  );
}
