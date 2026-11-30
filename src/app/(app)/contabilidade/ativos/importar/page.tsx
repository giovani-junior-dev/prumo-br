import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { formatDate } from "@/lib/contabil/datas";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { Importador, type CampoImportador } from "@/components/importar/importador";
import { importarAtivos, previaAtivos } from "@/app/acoes/ativos";

export const metadata = { title: "Importar ativos" };

const CAMPOS: CampoImportador[] = [
  { chave: "nome", rotulo: "Nome", obrigatorio: true },
  { chave: "numero", rotulo: "Número" },
  { chave: "tipo", rotulo: "Tipo", obrigatorio: true },
  { chave: "data", rotulo: "Data da compra", obrigatorio: true, tipo: "data" },
  { chave: "custo", rotulo: "Custo", obrigatorio: true, tipo: "dinheiro" },
  { chave: "residual", rotulo: "Residual", tipo: "dinheiro" },
  { chave: "metodo", rotulo: "Método" },
  { chave: "taxa", rotulo: "Taxa anual (%)", tipo: "numero" },
  { chave: "vida", rotulo: "Vida útil (meses)", tipo: "numero" },
  { chave: "rateio", rotulo: "Rateio" },
  { chave: "acumulada", rotulo: "Acumulada até o início", tipo: "dinheiro" },
];

export default async function ImportarAtivos() {
  await exigirEscrita("/contabilidade/ativos");
  const [tipos, company] = await Promise.all([prisma.assetType.findMany({ orderBy: { name: "asc" }, select: { name: true } }), prisma.company.findFirst({ select: { assetStartDate: true } })]);
  return (
    <>
      <PageHeader crumbs={[{ label: "Ativo imobilizado", href: "/contabilidade/ativos" }]} title="Importar ativos" />
      <Page narrow className="space-y-3">
        <Alert tone="info">
          Os ativos entram já registrados. Tipos aceitos: {tipos.map((t) => t.name).join(", ")}. Método, taxa, vida e rateio vazios vêm do tipo. Método: Linha reta, Saldo
          decrescente 150%, Saldo decrescente 200%, Integral na compra ou Sem depreciação. Rateio: Mês cheio ou Dias corridos.{" "}
          {company?.assetStartDate
            ? `A acumulada é a depreciação até ${formatDate(company.assetStartDate)}, data de início da depreciação no sistema.`
            : "Para importar acumulada, defina antes a data de início da depreciação em Configurações › Ativo imobilizado."}
        </Alert>
        <Importador titulo="Ativos imobilizados" campos={CAMPOS} nomeModelo="ativos.csv" previa={previaAtivos} confirmar={importarAtivos} />
      </Page>
    </>
  );
}
